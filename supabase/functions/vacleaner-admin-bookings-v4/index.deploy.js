import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";
import { VACLEANER_CONFIG, quoteDeliveryZones, resolveConfirmedDeliveryRoute, estimateDeliveryFuel, DEFAULT_CATALOG, DEFAULT_DELIVERY_FEE, DEFAULT_DELIVERY_PRICING, DEFAULT_DEPOSIT_RULES, DEFAULT_SLOTS, rentalDays, rentalBase, paidDayMoments, isWeekendDeposit, exactClock, peakReservedExact, exactSlotBounds } from "./config.deploy.js";
import { productUsesPuzzi, settlementConfirmation, settlementFromBooking, returnDeliveryQuote } from "./settlement.mjs";
import { discountInfo, financeDiscountDecision } from "./pricing.mjs";
import { availableReferralReward, claimReferralReward, completeReferralForBooking, ensureReferralCode, expireReferralRewards, registerReferralUse, releaseClaimedReferralReward, releaseReferralForCancelledBooking, validateFriendReferral } from "./referral.ts";
const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200)=>new Response(JSON.stringify(body), {
        status,
        headers: {
            ...corsHeaders,
            "Content-Type": "application/json; charset=utf-8"
        }
    });
const defaultCatalog = structuredClone(DEFAULT_CATALOG);
const defaultDepositRules = structuredClone(DEFAULT_DEPOSIT_RULES);
const defaultSlots = structuredClone(DEFAULT_SLOTS);
const defaultDeliveryFee = Number(DEFAULT_DELIVERY_FEE) || 250;
const defaultDeliveryPricing = structuredClone(DEFAULT_DELIVERY_PRICING);
const cleanInt = (value, max = 100000)=>Math.max(0, Math.min(max, Math.floor(Number(value) || 0)));
const cleanText = (value, max)=>typeof value === "string" ? value.trim().replace(/[<>]/g, "").slice(0, max) : "";
const cleanAdminAlias = (value)=>{
    const alias = cleanText(value, 40).toLowerCase();
    return alias === "vacleaner" || alias === "annanevidoma" ? alias : "";
};
const legacyWorkflowNotes = new Set([
    "Документи нового клієнта перевірено й збережено",
    "Повторний клієнт — документи повторно не запитували",
    "З клієнтом зв’язались",
    "Умови оренди та сума залогового платежу надіслані",
    "Передплата 200 грн отримана"
]);
const cleanAdminNote = (value, max = 800)=>cleanText(value, max).split(/\r?\n/).map((line)=>line.trim()).filter((line)=>line && !legacyWorkflowNotes.has(line) && !line.startsWith("[[VAC_PROCESS:")).join("\n").slice(0, max);
const validBookingId = (value)=>/^[0-9a-f-]{36}$/i.test(String(value ?? ""));
const dateValue = (value)=>typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
const validTime = (value)=>typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const normalizePhone = (value)=>{
    const digits = String(value ?? "").replace(/\D/g, "");
    if (digits.length === 10 && digits.startsWith("0")) return `+38${digits}`;
    if (digits.length === 12 && digits.startsWith("380")) return `+${digits}`;
    return "";
};
const safeBooking = (booking)=>{
    const out = {
        ...booking
    };
    delete out.ip_hash;
    return out;
};
function mergeCatalog(value) {
    const out = structuredClone(defaultCatalog);
    if (!value || typeof value !== "object") return out;
    const pp = Number(value.puzziPacketPrice);
    if (Number.isFinite(pp) && pp >= 0) out.puzziPacketPrice = pp;
    for (const [code, item] of Object.entries(value.products || {})){
        if (!item || typeof item !== "object") continue;
        out.products[code] = {
            ...out.products[code] || {},
            ...item
        };
    }
    for (const [code, item] of Object.entries(value.extras || {})){
        if (!item || typeof item !== "object") continue;
        out.extras[code] = {
            ...out.extras[code] || {},
            ...item
        };
    }
    return out;
}
function normalizeDepositRules(value) {
    const out = structuredClone(defaultDepositRules);
    if (!value || typeof value !== "object") return out;
    for (const key of Object.keys(out)){
        const day = cleanInt(value?.[key]?.day, 100000), weekend = cleanInt(value?.[key]?.weekend, 100000);
        if (day > 0) out[key].day = day;
        if (weekend > 0) out[key].weekend = weekend;
    }
    return out;
}
function normalizeDeliveryPricing(value) {
    const source = value && typeof value === "object" ? value : {
        local: value
    };
    const amount = (raw, fallback, min = 0, max = 100000)=>{
        const n = Number(raw);
        return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : fallback;
    };
    const local = amount(source?.local ?? source?.amount ?? source, defaultDeliveryFee);
    const defaultsZones = Array.isArray(defaultDeliveryPricing.zones) && defaultDeliveryPricing.zones.length ? defaultDeliveryPricing.zones : [
        {
            maxKm: 15,
            amount: 350
        },
        {
            maxKm: 20,
            amount: 500
        },
        {
            maxKm: 30,
            amount: 700
        },
        {
            maxKm: 40,
            amount: 900
        }
    ];
    const rawZones = Array.isArray(source?.zones) && source.zones.length ? source.zones : defaultsZones;
    const zones = rawZones.map((row)=>({
            maxKm: amount(row?.maxKm, 0, 1, 200),
            amount: amount(row?.amount, 0, 1, 100000)
        })).filter((row)=>row.maxKm > 0 && row.amount > 0).sort((a, b)=>a.maxKm - b.maxKm);
    const validZones = zones.length ? zones : defaultsZones.map((x)=>({
            ...x
        }));
    const maxRouteKm = amount(source?.maxRouteKm, Number(validZones[validZones.length - 1].maxKm) || 40, Number(validZones[validZones.length - 1].maxKm) || 1, 200);
    const fuelSource = source?.fuel && typeof source.fuel === 'object' ? source.fuel : {};
    return {
        local,
        zones: validZones,
        maxRouteKm,
        distanceBasis: 'route_one_way',
        localSettlements: Array.isArray(defaultDeliveryPricing.localSettlements) ? [
            ...defaultDeliveryPricing.localSettlements
        ] : [
            "Полтава",
            "Розсошенці",
            "Щербані",
            "Горбанівка"
        ],
        outsideZone: 'agreement',
        fuel: {
            petrolPerL: Number(fuelSource.petrolPerL ?? defaultDeliveryPricing.fuel?.petrolPerL ?? 83) || 83,
            lpgPerL: Number(fuelSource.lpgPerL ?? defaultDeliveryPricing.fuel?.lpgPerL ?? 45) || 45,
            consumptionL100: Number(fuelSource.consumptionL100 ?? defaultDeliveryPricing.fuel?.consumptionL100 ?? 7) || 7,
            tripMultiplier: 4
        }
    };
}
function equipmentRevenueAllocationSnapshot(booking, catalog, now = new Date().toISOString()) {
    const current = booking?.extras?.equipment_revenue_allocation;
    if (current && typeof current === "object" && current.amounts && typeof current.amounts === "object") return current;
    const revenue = Math.max(0, Math.round(Number(booking?.base_amount) || 0));
    const product = catalog?.products?.[String(booking?.product_code || "")];
    const resources = product?.resources && typeof product.resources === "object" ? product.resources : {};
    const args = [
        String(booking?.start_date || ""),
        String(booking?.return_date || ""),
        String(booking?.pickup_window || "morning"),
        String(booking?.return_window || "evening")
    ];
    const price = (code)=>{
        const item = catalog?.products?.[code];
        const value = Number(item ? rentalBase(item, ...args) : 0);
        return Number.isFinite(value) && value > 0 ? value : 0;
    };
    const puzzi = Math.max(1, price("puzzi") || Number(catalog?.products?.puzzi?.weekday) || 700);
    const sc2 = Math.max(1, price("sc2") || Number(catalog?.products?.sc2?.weekday) || 500);
    const abir = Math.max(1, price("abir") || Number(catalog?.products?.abir?.weekday) || 800);
    const puzziJimmy = price("puzzi_jimmy");
    const jimmy = Math.max(1, puzziJimmy > puzzi ? puzziJimmy - puzzi : (Number(catalog?.products?.puzzi_jimmy?.weekday) || 1050) - (Number(catalog?.products?.puzzi?.weekday) || 700) || 350);
    const weights = {
        puzzi,
        sc2,
        jimmy,
        abir
    };
    const parts = Object.entries(resources).filter(([key, qty])=>Object.prototype.hasOwnProperty.call(weights, key) && Number(qty) > 0).map(([key, qty])=>({
            key,
            weight: Math.max(1, Number(weights[key]) || 1) * Math.max(1, Number(qty) || 1)
        }));
    if (!revenue || !parts.length) return null;
    const totalWeight = parts.reduce((sum, row)=>sum + row.weight, 0), amounts = {};
    let used = 0;
    parts.forEach((row, index)=>{
        const amount = index === parts.length - 1 ? revenue - used : Math.round(revenue * row.weight / totalWeight);
        amounts[row.key] = Math.max(0, amount);
        used += amount;
    });
    return {
        model: "proportional_standalone_tariffs_v1",
        rental_amount: revenue,
        amounts,
        calculated_at: now
    };
}
function normalizeSettlement(value) {
    const key = String(value || "").normalize("NFKC").trim().toLocaleLowerCase("uk-UA").replace(/^(?:місто|село|селище|смт\.?|[мс]\.)\s+/iu, "").replace(/[’ʼ`]/gu, "'").replace(/\s+/g, " ").trim();
    const aliases = {
        poltava: "полтава",
        rozsoshentsi: "розсошенці",
        shcherbani: "щербані",
        horbanivka: "горбанівка"
    };
    return Object.hasOwn(aliases, key) ? aliases[key] : key;
}
function parseDeliveryAddress(value) {
    const raw = String(value || "").split(" · ")[0].trim().replace(/\s+/g, " ");
    const localityPrefix = /^(?:(?:місто|село|селище|смт)\s+|(?:смт\.|[мс]\.)\s*)/iu;
    const streetPrefix = /^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа|майдан|набережна|узвіз|алея)\s+/iu;
    const housePattern = /^(.*?)[,\s]+(\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?)$/u;
    const houseOnly = /^\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?$/u;
    const contactDetails=/(?:під[’'ʼ`]?їзд|подъезд|квартир|домофон|орієнтир|телефон|поверх|(?:^|[^\p{L}\p{N}])(?:тел|кв)\.?(?=\s*\d)|(?:^|[\s,;])кв\.(?:\s|\d)|\d{6,}|[+@;])/iu;
    const publicStreetShape=/^(?:(?:(?:місто\s+|м\.\s*)?Полтава)(?:,\s*|\s+))?(?:(?:провулок|пров\.?)\s+Телефонний|Телефонний(?:\s+провулок)?)(?:[,\s]+\d{1,5}(?:\p{L}|-\p{L}|[/-]\d{1,5}\p{L}?)?)?(?:(?:,\s*|\s+)(?:місто\s+|м\.\s*)?Полтава)?$/iu;
    const privateDetails={test(value){const v=String(value);return contactDetails.test(publicStreetShape.test(v)?v.replace(/Телефонний/iu,""):v)}};
    const known = [
        "Старі Санжари",
        "Rozsoshentsi",
        "Верхні Млини",
        "Нижні Млини",
        "Терентіївка",
        "Horbanivka",
        "Shcherbani",
        "Говтвянчик",
        "Горбанівка",
        "Микільське",
        "Розсошенці",
        "Сем'янівка",
        "Супрунівка",
        "Тахтаулове",
        "Бричківка",
        "Вакуленці",
        "Калашники",
        "Макухівка",
        "Абазівка",
        "Затурине",
        "Кованчик",
        "Кротенки",
        "Poltava",
        "Верхоли",
        "Полтава",
        "Терешки",
        "Шостаки",
        "Щербані",
        "Гожули",
        "Копили",
        "Мачухи",
        "Мильці",
        "Стасі",
        "Гора",
        "Жуки"
    ];
    const norm = (v)=>String(v || "").normalize("NFKC").toLocaleLowerCase("uk-UA").replace(/[’'ʼ`]/gu, "'");
    const cleanLocal = (v)=>v.replace(localityPrefix, "").trim();
    const locality = (v)=>Boolean(v && !streetPrefix.test(v) && !houseOnly.test(v) && /^\p{L}[\p{L} .’'ʼ`-]{0,79}$/u.test(cleanLocal(v)) && !privateDetails.test(v));
    let street = raw, settlement = "";
    const parts = raw.split(",").map((x)=>x.trim()).filter(Boolean);
    if (!privateDetails.test(raw)) {
        if (parts.length >= 2 && housePattern.test(parts.slice(0, -1).join(", ")) && locality(parts.at(-1))) {
            settlement = cleanLocal(parts.at(-1));
            street = parts.slice(0, -1).join(", ");
        } else if (parts.length >= 2 && locality(parts[0]) && !housePattern.test(parts[0]) && !houseOnly.test(parts[1]) && (housePattern.test(parts.slice(1).join(", ")) || parts.length === 2 && (streetPrefix.test(parts[1]) || localityPrefix.test(parts[0]) || known.some((n)=>norm(n) === norm(cleanLocal(parts[0])))))) {
            settlement = cleanLocal(parts[0]);
            street = parts.slice(1).join(", ");
        } else {
            const bare = cleanLocal(raw), normalized = norm(bare);
            const begin = known.find((n)=>normalized.startsWith(norm(n) + " "));
            const suffixStreet = (v)=>v.trim().replace(/\s+(?:місто|село|селище|смт\.?|[мс]\.)$/iu, "").trim();
            const end = known.find((n)=>normalized.endsWith(" " + norm(n)) && housePattern.test(suffixStreet(bare.slice(0, -n.length))));
            const explicit = localityPrefix.test(raw) && bare.match(/^(.+?)\s+((?:вулиця|вул\.?|провулок|пров\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа)\s+.+)$/iu);
            if (explicit && locality(explicit[1])) {
                settlement = explicit[1];
                street = explicit[2];
            } else if (begin && !streetPrefix.test(bare)) {
                settlement = begin;
                street = bare.slice(begin.length).trim();
            } else if (end) {
                settlement = end;
                street = suffixStreet(bare.slice(0, -end.length));
            }
        }
    }
    const m = street.match(housePattern);
    const aliases = {
        poltava: "Полтава",
        rozsoshentsi: "Розсошенці",
        shcherbani: "Щербані",
        horbanivka: "Горбанівка"
    };
    const key = norm(settlement);
    return {
        street: m ? m[1].trim() : street,
        house: m ? m[2] : "",
        settlement: Object.hasOwn(aliases, key) ? aliases[key] : settlement,
        safe: !privateDetails.test(raw)
    };
}
function deliveryRouteSnapshot(existing, address, body, pricingDistance) {
    const source = cleanText(body.deliveryDistanceSource, 24) || null;
    const value = body.deliveryRouteKm == null || body.deliveryRouteKm === "" ? null : Number(body.deliveryRouteKm);
    const route = value !== null && Number.isFinite(value) && value > 0 && value <= 500 ? value : null;
    const old = existing?.extras?.delivery;
    const addressKey = (v)=>String(v || "").split(" · ")[0].trim().replace(/\s+/g, " ").replace(/\s*,\s*/g, ",").toLocaleLowerCase("uk-UA");
    const sameAddress = existing?.fulfillment === "delivery" && addressKey(existing.fulfillment_address) === addressKey(address);
    const oldRoad = sameAddress && [
        "road",
        "road_city",
        "manual_map"
    ].includes(String(old?.distance_source)) && Number(old?.route_km) > 0 && Number(old?.route_km) <= 500;
    if (oldRoad) return {
        route_km: old.route_km,
        distance_source: old.distance_source,
        pricing_distance_km: old.pricing_distance_km ?? pricingDistance,
        ...old.route_backfilled_at ? {
            route_backfilled_at: old.route_backfilled_at
        } : {}
    };
    return {
        route_km: route,
        distance_source: source,
        pricing_distance_km: pricingDistance
    };
}
function deliveryQuote(fulfillment, address, verified, routeDistanceValue, pricing) {
    if (fulfillment !== "delivery") return {
        amount: 0,
        zone: "pickup",
        quoteRequired: false,
        settlement: "",
        distanceKm: null,
        extraKm: 0
    };
    const base = String(address || "").split(" · ")[0].trim();
    if (!base) return {
        amount: pricing.local,
        zone: "pending",
        quoteRequired: false,
        settlement: "",
        distanceKm: null,
        extraKm: 0
    };
    const settlement = parseDeliveryAddress(base).settlement, normalized = normalizeSettlement(settlement);
    const local = (pricing.localSettlements || []).some((item)=>normalizeSettlement(item) === normalized);
    if (local) return {
        amount: pricing.local,
        zone: "local",
        quoteRequired: false,
        settlement,
        distanceKm: 0,
        extraKm: 0
    };
    const distanceKm = routeDistanceValue == null || routeDistanceValue === "" ? NaN : Number(routeDistanceValue);
    if (verified && Number.isFinite(distanceKm) && distanceKm >= 0) {
        const tier = (pricing.zones || []).find((row)=>distanceKm <= Number(row.maxKm));
        if (!tier || distanceKm > pricing.maxRouteKm) return {
            amount: 0,
            zone: "agreement",
            quoteRequired: true,
            settlement,
            distanceKm,
            extraKm: 0
        };
        return {
            amount: Number(tier.amount) || 0,
            zone: "route_zone",
            quoteRequired: false,
            settlement,
            distanceKm,
            extraKm: 0,
            maxKm: Number(tier.maxKm) || 0
        };
    }
    return {
        amount: 0,
        zone: "agreement",
        quoteRequired: true,
        settlement,
        distanceKm: Number.isFinite(distanceKm) ? distanceKm : null,
        extraKm: 0
    };
}
function normalizeSlots(value) {
    if (!value || typeof value !== "object") return structuredClone(defaultSlots);
    const out = {
        morningStart: String(value.morningStart ?? defaultSlots.morningStart),
        morningEnd: String(value.morningEnd ?? defaultSlots.morningEnd),
        eveningStart: String(value.eveningStart ?? defaultSlots.eveningStart),
        eveningEnd: String(value.eveningEnd ?? defaultSlots.eveningEnd)
    };
    if (!Object.values(out).every(validTime)) return structuredClone(defaultSlots);
    if (!(out.morningStart < out.morningEnd && out.morningEnd < out.eveningStart && out.eveningStart < out.eveningEnd)) return structuredClone(defaultSlots);
    return out;
}
function inWindow(time, window, slots) {
    return window === "morning" ? time >= slots.morningStart && time <= slots.morningEnd : time >= slots.eveningStart && time <= slots.eveningEnd;
}
function depositGroup(productCode, catalog = defaultCatalog) {
    return catalog?.products?.[productCode]?.depositGroup || defaultCatalog.products?.[productCode]?.depositGroup || "oneUnit";
}
function calculateDeposit(productCode, startDate, returnDate, pickupWindow, returnWindow, rules, catalog) {
    const group = depositGroup(productCode, catalog);
    const row = rules[group] || defaultDepositRules[group];
    return Number(isWeekendDeposit(startDate, returnDate, pickupWindow, returnWindow) ? row.weekend : row.day) || 0;
}
function canonicalExtraLookup(code) {
    return code === "premium_sc2" ? "premium_nozzles" : code;
}
function sameRentalTerms(existing, productCode, period) {
    return Boolean(existing && existing.product_code === productCode && existing.start_date === period.startDate && existing.return_date === period.returnDate && existing.pickup_window === period.pickupWindow && existing.return_window === period.returnWindow);
}
function savedRawRentalBase(existing) {
    const fallback = Math.max(0, Number(existing.base_amount || 0) + Number(existing.extras?.discount?.amount || 0));
    const raw = Number(existing.extras?.base_before_discount ?? fallback);
    return Number.isFinite(raw) && raw >= 0 ? raw : Number.isFinite(fallback) ? fallback : 0;
}
function savedSelectedItems(existing) {
    if (Array.isArray(existing?.extras?.selected_items)) return existing.extras.selected_items;
    const legacy = existing?.extras?.items;
    if (!Array.isArray(legacy)) return [];
    return legacy.filter((item)=>item && ![
            "carpet_chemistry_kit",
            "story_mention_bonus",
            "story_mention_bonus_diffuser_50",
            "home_reset_diffuser_gift"
        ].includes(item.code)).map((item)=>({
            ...item,
            price: Math.max(0, Number(item.amount ?? item.price ?? Number(item.unitPrice || 0) * Number(item.quantity ?? 1)) || 0),
            payment_mode: "upfront"
        }));
}
function normalizeSelectedExtras(value, productCode, catalog, existing, removedSavedExtraCodes) {
    const prior = savedSelectedItems(existing);
    const keys = (items)=>new Set(items.filter((code)=>typeof code === "string").map(canonicalExtraLookup));
    const priorCodes = keys(prior.map((item)=>item?.code));
    const requested = !Array.isArray(value) && existing ? new Set(priorCodes) : keys(Array.isArray(value) ? value : []);
    const removed = keys(Array.isArray(removedSavedExtraCodes) ? removedSavedExtraCodes : []);
    const itemFor = (code)=>Object.hasOwn(catalog?.extras || {}, code) ? catalog.extras[code] : Object.hasOwn(defaultCatalog.extras || {}, code) ? defaultCatalog.extras[code] : undefined;
    const compatible = (item, sku)=>!Array.isArray(item?.requires) || !item.requires.length || item.requires.includes(sku);
    const hiddenPreviously = (item)=>!item || item.active === false || !compatible(item, existing?.product_code);
    const items = prior.filter((row)=>{
        if (!row || typeof row.code !== "string") return true;
        const key = canonicalExtraLookup(row.code), item = itemFor(key), hidden = hiddenPreviously(item);
        if (requested.has(key)) return hidden || existing?.product_code === productCode || compatible(item, productCode);
        return hidden && !removed.has(key);
    });
    const seen = new Set(priorCodes);
    for (const code of Array.isArray(value) ? value : []){
        if (typeof code !== "string") continue;
        const key = canonicalExtraLookup(code);
        if (seen.has(key)) continue;
        seen.add(key);
        const item = itemFor(key);
        if (!item || item.active === false || !compatible(item, productCode)) continue;
        items.push({
            code,
            label: String(item.label || code),
            price: Math.max(0, Number(item.price || 0)),
            payment_mode: "upfront"
        });
    }
    const preserveSnapshot = Boolean(existing && items.length === prior.length && items.every((row, index)=>row === prior[index]));
    return {
        items,
        amount: items.reduce((sum, item)=>sum + Math.max(0, Number(item?.price) || 0), 0),
        preserveSnapshot
    };
}
function periodFromBody(body, slots, existing) {
    const startDate = dateValue(body.startDate), returnDate = dateValue(body.returnDate);
    const requestedPickupWindow = body.pickupWindow === "evening" ? "evening" : "morning";
    const requestedReturnWindow = body.returnWindow === "evening" ? "evening" : "morning";
    const pickupTime = String(body.pickupTime || (requestedPickupWindow === "morning" ? slots.morningStart : slots.eveningStart));
    const returnTime = String(body.returnTime || (requestedReturnWindow === "morning" ? slots.morningEnd : slots.eveningEnd));
    if (!startDate || !returnDate) throw new Error("invalid_dates");
    if (!validTime(pickupTime) || !validTime(returnTime)) throw new Error("invalid_exact_time");
    const unchangedPickup = Boolean(existing && existing.start_date === startDate && String(existing.extras?.pickup_time || String(existing.start_at || "").slice(11, 16)) === pickupTime && [
        "morning",
        "evening"
    ].includes(existing.pickup_window));
    const unchangedReturn = Boolean(existing && existing.return_date === returnDate && String(existing.extras?.return_time || String(existing.end_at || "").slice(11, 16)) === returnTime && [
        "morning",
        "evening"
    ].includes(existing.return_window));
    const pickupWindow = unchangedPickup ? existing.pickup_window : pickupTime >= slots.eveningStart ? "evening" : "morning";
    const returnWindow = unchangedReturn ? existing.return_window : returnTime >= slots.eveningStart ? "evening" : "morning";
    const days = rentalDays(startDate, returnDate, pickupWindow, returnWindow);
    if (days < 1 || days > 14) throw new Error("invalid_rental_period");
    return {
        startDate,
        returnDate,
        pickupWindow,
        returnWindow,
        pickupTime,
        returnTime,
        days
    };
}
function isActiveBooking(row) {
    if ([
        "confirmed",
        "issued"
    ].includes(String(row.status))) return true;
    return row.status === "waiting_payment" && row.hold_expires_at && new Date(row.hold_expires_at).getTime() > Date.now();
}
async function availability(supabase, product, period, slots, excludeId = "") {
    const codes = Object.keys(product?.resources || {});
    if (!codes.length) return {
        available: false,
        remaining: {}
    };
    const requestStart = exactClock(period.startDate, period.pickupTime), requestEnd = exactClock(period.returnDate, period.returnTime);
    if (!Number.isFinite(requestStart) || !Number.isFinite(requestEnd) || requestEnd <= requestStart) return {
        available: false,
        remaining: {}
    };
    const [{ data: inventory, error: inventoryError }, { data: bookings, error: bookingsError }] = await Promise.all([
        supabase.from("vacleaner_inventory").select("resource_code,capacity").in("resource_code", codes).eq("active", true),
        supabase.from("vacleaner_bookings").select("id,status,hold_expires_at,start_date,return_date,start_at,end_at,pickup_window,return_window,vacleaner_booking_resources(resource_code,quantity)").in("status", [
            "waiting_payment",
            "confirmed",
            "issued"
        ])
    ]);
    if (inventoryError || bookingsError) throw inventoryError ?? bookingsError;
    const active = (bookings || []).filter((row)=>row.id !== excludeId && isActiveBooking(row));
    const remaining = {};
    let available = true;
    for (const code of codes){
        const capacity = Number(inventory?.find((row)=>row.resource_code === code)?.capacity || 0);
        const minimum = Math.max(0, capacity - peakReservedExact(active, code, requestStart, requestEnd, slots));
        remaining[code] = minimum;
        if (minimum < Number(product.resources?.[code] || 0)) available = false;
    }
    return {
        available,
        remaining
    };
}
function resourcePayload(product) {
    return Object.entries(product?.resources || {}).map(([resource_code, quantity])=>({
            resource_code,
            quantity: Number(quantity || 0)
        })).filter((row)=>row.quantity > 0);
}
async function applyReservation(supabase, bookingId, period, product, targetStatus, holdExpiresAt = null, expectedCurrent) {
    const rpcName = expectedCurrent ? "vacleaner_apply_reservation_if_current" : "vacleaner_apply_reservation";
    const { data, error } = await supabase.rpc(rpcName, {
        p_booking_id: bookingId,
        ...expectedCurrent ? {
            p_expected_status: expectedCurrent.status,
            p_expected_updated_at: expectedCurrent.updated_at ?? null
        } : {},
        p_start_date: period.startDate,
        p_return_date: period.returnDate,
        p_pickup_window: period.pickupWindow,
        p_return_window: period.returnWindow,
        p_start_at: `${period.startDate}T${period.pickupTime}:00.000Z`,
        p_end_at: `${period.returnDate}T${period.returnTime}:00.000Z`,
        p_rental_days: period.days,
        p_resources: resourcePayload(product),
        p_target_status: targetStatus,
        p_hold_expires_at: holdExpiresAt
    });
    if (error) {
        if (String(error.message || "").includes("inventory_conflict")) throw new Error("inventory_conflict");
        if (String(error.message || "").includes("booking_edit_conflict")) throw new Error("booking_edit_conflict");
        throw error;
    }
    return Array.isArray(data) ? data[0] : data;
}
async function tagAudit(supabase, bookingId, actorId, source, since) {
    if (!validBookingId(bookingId)) return;
    const { error } = await supabase.from("vacleaner_booking_audit").update({
        actor_id: actorId,
        source
    }).eq("booking_id", bookingId).is("actor_id", null).gte("created_at", since);
    if (error) console.warn("audit_tag_failed", error.message);
}
async function notifyPeerAdmin(request, supabaseUrl, bookingId, eventType, body) {
    const adminAlias = cleanAdminAlias(body.adminAlias), actorDeviceId = cleanText(body.actorDeviceId, 128);
    if (!validBookingId(bookingId) || !adminAlias && actorDeviceId.length < 8) return;
    try {
        const authorization = request.headers.get("Authorization") || "";
        const apiKey = request.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
        const response = await fetch(`${supabaseUrl}/functions/v1/vacleaner-push`, {
            method: "POST",
            headers: {
                Authorization: authorization,
                apikey: apiKey,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                action: "notify_admin_event",
                bookingId,
                eventType,
                adminAlias,
                actorDeviceId
            }),
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) console.warn("peer_push_failed", eventType, response.status);
    } catch (error) {
        console.warn("peer_push_failed", eventType, error instanceof Error ? error.message : "unknown_error");
    }
}
function promoExtraFromCandidate(promo, applied = false) {
    return promo ? {
        code: String(promo.code || ""),
        campaign_id: String(promo.campaignId || ""),
        campaign_name: String(promo.campaignName || ""),
        campaign_type: String(promo.campaignType || ""),
        discount_type: promo.discountType === "fixed" ? "fixed" : "percent",
        discount_value: Math.max(0, Number(promo.discountValue || 0)),
        applied: applied === true
    } : null;
}
function promoScore(promo, rawBase = 0) {
    const value = Math.max(0, Number(promo.discountValue || 0));
    return promo.discountType === "fixed" ? value : rawBase > 0 ? Math.round(rawBase * Math.min(100, value) / 100) : value * 10;
}
async function resolvePhonePromo(supabase, args) {
    const phone = normalizePhone(args.phone);
    if (!phone) return null;
    const { data: promoCodes, error: codeError } = await supabase.from("vacleaner_promo_codes").select("id,campaign_id,code,customer_phone,active,expires_at,usage_limit,created_at").eq("customer_phone", phone).eq("active", true).order("created_at", {
        ascending: false
    }).limit(20);
    if (codeError) throw codeError;
    if (!promoCodes?.length) return null;
    const campaignIds = [
        ...new Set(promoCodes.map((row)=>String(row.campaign_id || "")).filter(Boolean))
    ];
    if (!campaignIds.length) return null;
    const historyPromise = Array.isArray(args.history) ? Promise.resolve({
        data: args.history,
        error: null
    }) : supabase.from("vacleaner_bookings").select("id,status,hold_expires_at,start_date,return_date,completed_at,created_at").eq("customer_phone", phone).order("created_at", {
        ascending: false
    }).limit(200);
    const [{ data: campaigns, error: campaignError }, { data: redemptions, error: redemptionError }, historyResult] = await Promise.all([
        supabase.from("vacleaner_campaigns").select("id,name,campaign_type,status,discount_type,discount_value,dormant_days,allowed_product_codes,allowed_weekdays,min_completed_orders,starts_at,ends_at,usage_limit_total,usage_limit_per_customer").in("id", campaignIds),
        supabase.from("vacleaner_promo_redemptions").select("promo_code_id,campaign_id,customer_phone").in("campaign_id", campaignIds),
        historyPromise
    ]);
    if (campaignError || redemptionError || historyResult.error) throw campaignError || redemptionError || historyResult.error;
    const history = Array.isArray(historyResult.data) ? historyResult.data : [];
    const completed = history.filter((row)=>String(row.status) === "completed");
    const lastCompleted = completed.reduce((latest, row)=>{
        const value = String(row.completed_at || row.return_date || row.start_date || "").slice(0, 10);
        return value > latest ? value : latest;
    }, "");
    const excludeBookingId = String(args.excludeBookingId || "");
    const hasActiveBooking = history.some((row)=>String(row.id || "") !== excludeBookingId && [
            "pending",
            "waiting_payment",
            "confirmed",
            "issued"
        ].includes(String(row.status)));
    const now = Date.now(), productCode = String(args.productCode || ""), rawBase = Math.max(0, Number(args.rawBase || 0));
    const hasRentalContext = Boolean(productCode && dateValue(args.startDate) && dateValue(args.returnDate));
    const pickupWindow = args.pickupWindow === "evening" ? "evening" : "morning", returnWindow = args.returnWindow === "evening" ? "evening" : "morning";
    const candidates = [];
    for (const promoCode of promoCodes){
        const campaign = campaigns?.find((row)=>String(row.id) === String(promoCode.campaign_id));
        if (!campaign || campaign.status !== "active") continue;
        const starts = new Date(campaign.starts_at).getTime(), ends = campaign.ends_at ? new Date(campaign.ends_at).getTime() : 0, codeEnds = promoCode.expires_at ? new Date(promoCode.expires_at).getTime() : 0;
        if (Number.isFinite(starts) && starts > now || ends && ends <= now || codeEnds && codeEnds <= now) continue;
        const codeUses = (redemptions || []).filter((row)=>String(row.promo_code_id) === String(promoCode.id)).length;
        const customerUses = (redemptions || []).filter((row)=>String(row.campaign_id) === String(campaign.id) && normalizePhone(row.customer_phone) === phone).length;
        const campaignUses = (redemptions || []).filter((row)=>String(row.campaign_id) === String(campaign.id)).length;
        if (codeUses >= Math.max(1, Number(promoCode.usage_limit || 1))) continue;
        if (customerUses >= Math.max(1, Number(campaign.usage_limit_per_customer || 1))) continue;
        if (campaign.usage_limit_total && campaignUses >= Number(campaign.usage_limit_total)) continue;
        if (campaign.campaign_type === "personal" && normalizePhone(promoCode.customer_phone) !== phone) continue;
        let blockedReason = "";
        if (completed.length < Number(campaign.min_completed_orders || 0)) blockedReason = "not_eligible";
        if (!blockedReason && campaign.campaign_type === "return") {
            if (!lastCompleted) blockedReason = "not_eligible";
            else {
                const dormantDays = Math.max(1, Number(campaign.dormant_days || 180)), cutoff = now - dormantDays * 86400000;
                if (new Date(lastCompleted + "T12:00:00Z").getTime() > cutoff) blockedReason = "not_dormant_long_enough";
                else if (hasActiveBooking) blockedReason = "active_booking";
            }
        }
        if (!blockedReason && hasRentalContext) {
            const products = Array.isArray(campaign.allowed_product_codes) ? campaign.allowed_product_codes.map(String) : [];
            if (products.length && !products.includes(productCode)) blockedReason = "product_not_eligible";
            const weekdays = Array.isArray(campaign.allowed_weekdays) ? campaign.allowed_weekdays.map(Number) : [];
            if (!blockedReason && weekdays.length) {
                const moments = paidDayMoments(String(args.startDate), String(args.returnDate), pickupWindow, returnWindow);
                if (!moments.length || moments.some((item)=>!weekdays.includes(new Date(item.date + "T12:00:00Z").getUTCDay()))) blockedReason = "weekday_not_eligible";
            }
        }
        candidates.push({
            code: String(promoCode.code || ""),
            promoCodeId: promoCode.id,
            campaignId: campaign.id,
            campaignName: campaign.name,
            campaignType: campaign.campaign_type,
            discountType: campaign.discount_type === "fixed" ? "fixed" : "percent",
            discountValue: Number(campaign.discount_value || 0),
            expiresAt: promoCode.expires_at || campaign.ends_at || null,
            eligible: !blockedReason,
            blockedReason
        });
    }
    if (!candidates.length) return null;
    const eligible = candidates.filter((row)=>row.eligible).sort((a, b)=>promoScore(b, rawBase) - promoScore(a, rawBase));
    if (eligible.length) return eligible[0];
    if (args.includeBlocked === true) return candidates.sort((a, b)=>promoScore(b, rawBase) - promoScore(a, rawBase))[0];
    return null;
}
async function upsertCustomer(supabase, body, fallback = {}) {
    const phone = normalizePhone(body.customerPhone ?? fallback.customer_phone);
    if (!phone) return;
    const customer = {
        phone,
        name: cleanText(body.customerName ?? fallback.customer_name, 120),
        telegram: cleanText(body.customerTelegram ?? fallback.customer_telegram, 80) || null,
        instagram: cleanText(body.customerInstagram ?? fallback.customer_instagram, 80).replace(/^@/, "") || null,
        preferred_contact: [
            "phone",
            "telegram",
            "instagram"
        ].includes(String(body.preferredContact ?? fallback.preferred_contact ?? "")) ? String(body.preferredContact ?? fallback.preferred_contact) : "phone",
        updated_at: new Date().toISOString()
    };
    const address = cleanText(body.customerAddress ?? body.deliveryAddress, 220);
    if (address) customer.address = address;
    if (body.customerAddressDetail !== undefined || body.deliveryAddressDetail !== undefined) customer.address_detail = cleanText(body.customerAddressDetail ?? body.deliveryAddressDetail, 180) || null;
    const documentNumber = cleanText(body.documentNumber, 80), documentType = cleanText(body.documentType, 40);
    if (documentNumber) {
        customer.document_number = documentNumber;
        customer.document_type = [
            "Паспорт",
            "ID-картка",
            "Водійське посвідчення"
        ].includes(documentType) ? documentType : "Паспорт";
        customer.document_updated_at = new Date().toISOString();
        if (body.identityVerified === true) customer.document_verified_at = new Date().toISOString();
    }
    const { error } = await supabase.from("vacleaner_customers").upsert(customer, {
        onConflict: "phone"
    });
    if (error) throw error;
}
async function referralSummaryForPhone(supabase, phoneValue) {
    const phone = normalizePhone(phoneValue);
    if (!phone) return null;
    await expireReferralRewards(supabase);
    const [{ count: completed, error: completedError }, { data: profile, error: profileError }, { data: rewards, error: rewardsError }, { data: uses, error: usesError }, { data: messages, error: messagesError }] = await Promise.all([
        supabase.from("vacleaner_bookings").select("id", {
            count: "exact",
            head: true
        }).eq("customer_phone", phone).eq("status", "completed"),
        supabase.from("vacleaner_customers").select("phone,name,telegram,instagram,preferred_contact,referral_sent_at,referral_sent_channel").eq("phone", phone).maybeSingle(),
        supabase.from("vacleaner_referral_rewards").select("id,amount,status,activated_at,expires_at,used_at,used_booking_id,reminded_at,referred_phone,source_booking_id").eq("referrer_phone", phone).order("activated_at", {
            ascending: false
        }).limit(200),
        supabase.from("vacleaner_referral_uses").select("id,referral_code,status,created_at,completed_at,cancelled_at,referred_phone,booking_id,friend_discount_amount").eq("referrer_phone", phone).order("created_at", {
            ascending: false
        }).limit(200),
        supabase.from("vacleaner_referral_messages").select("id,kind,channel,reward_id,sent_at").eq("customer_phone", phone).order("sent_at", {
            ascending: false
        }).limit(200)
    ]);
    if (completedError || profileError || rewardsError || usesError || messagesError) throw completedError || profileError || rewardsError || usesError || messagesError;
    const referredPhones = [
        ...new Set([
            ...(uses || []).map((row)=>normalizePhone(row.referred_phone)),
            ...(rewards || []).map((row)=>normalizePhone(row.referred_phone))
        ].filter(Boolean))
    ];
    const bookingIds = [
        ...new Set([
            ...(uses || []).map((row)=>String(row.booking_id || "")),
            ...(rewards || []).flatMap((row)=>[
                    String(row.source_booking_id || ""),
                    String(row.used_booking_id || "")
                ])
        ].filter(validBookingId))
    ];
    let referredMap = new Map(), bookingMap = new Map();
    const [referredResult, bookingResult] = await Promise.all([
        referredPhones.length ? supabase.from("vacleaner_customers").select("phone,name,instagram,telegram").in("phone", referredPhones) : Promise.resolve({
            data: [],
            error: null
        }),
        bookingIds.length ? supabase.from("vacleaner_bookings").select("id,booking_code,status,total_amount,created_at,start_date,return_date,completed_at,customer_name,customer_phone,source").in("id", bookingIds) : Promise.resolve({
            data: [],
            error: null
        })
    ]);
    if (referredResult.error || bookingResult.error) throw referredResult.error || bookingResult.error;
    referredMap = new Map((referredResult.data || []).map((row)=>[
            normalizePhone(row.phone),
            row
        ]));
    bookingMap = new Map((bookingResult.data || []).map((row)=>[
            String(row.id),
            row
        ]));
    const enrichedUses = (uses || []).map((row)=>({
            ...row,
            referred: referredMap.get(normalizePhone(row.referred_phone)) || null,
            booking: bookingMap.get(String(row.booking_id || "")) || null
        }));
    const enrichedRewards = (rewards || []).map((row)=>({
            ...row,
            referred: referredMap.get(normalizePhone(row.referred_phone)) || null,
            sourceBooking: bookingMap.get(String(row.source_booking_id || "")) || null,
            usedBooking: bookingMap.get(String(row.used_booking_id || "")) || null
        }));
    const code = Number(completed || 0) > 0 ? await ensureReferralCode(supabase, phone) : null;
    const activeRewards = enrichedRewards.filter((row)=>row.status === "active" && new Date(row.expires_at).getTime() > Date.now());
    const inviteMessages = (messages || []).filter((row)=>row.kind === "program_invite");
    const earnedRewardAmount = enrichedRewards.filter((row)=>row.status !== "cancelled").reduce((sum, row)=>sum + Number(row.amount || 0), 0);
    return {
        phone,
        code: code?.code || null,
        completedOrders: Number(completed || 0),
        profile: profile || null,
        messages: messages || [],
        inviteCount: inviteMessages.length,
        lastInvite: inviteMessages[0] || null,
        referrals: enrichedUses,
        completedReferrals: enrichedUses.filter((row)=>row.status === "completed").length,
        rewards: enrichedRewards,
        activeRewards,
        activeRewardCount: activeRewards.length,
        activeRewardAmount: activeRewards.reduce((sum, row)=>sum + Number(row.amount || 0), 0),
        earnedRewardAmount,
        nextExpiry: activeRewards.slice().sort((a, b)=>String(a.expires_at).localeCompare(String(b.expires_at)))[0]?.expires_at || null
    };
}
Deno.serve(async (request)=>{
    if (request.method === "OPTIONS") return new Response("ok", {
        headers: corsHeaders
    });
    if (request.method !== "POST") return json({
        error: "method_not_allowed"
    }, 405);
    try {
        const supabaseUrl = Deno.env.get("SUPABASE_URL"), serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        const authHeader = request.headers.get("Authorization") ?? "", token = authHeader.replace(/^Bearer\s+/i, "");
        if (!supabaseUrl || !serviceRoleKey || !token) return json({
            error: "unauthorized"
        }, 401);
        const supabase = createClient(supabaseUrl, serviceRoleKey, {
            auth: {
                persistSession: false,
                autoRefreshToken: false
            }
        });
        const { data: userData, error: userError } = await supabase.auth.getUser(token);
        if (userError || !userData.user) return json({
            error: "unauthorized"
        }, 401);
        const { data: admin } = await supabase.from("admin_users").select("user_id").eq("user_id", userData.user.id).maybeSingle();
        if (!admin) return json({
            error: "forbidden"
        }, 403);
        const body = await request.json();
        const action = String(body.action || "");
        const useZones = Deno.env.get("VACLEANER_DELIVERY_ZONES") === "test";
        const actionStartedAt = new Date(Date.now() - 1500).toISOString();
        const { data: settingsRows } = await supabase.from("vacleaner_settings").select("key,value").in("key", [
            "deposit_rules",
            "catalog",
            "booking_slots",
            "delivery_fee"
        ]);
        const settingsMap = Object.fromEntries((settingsRows || []).map((row)=>[
                row.key,
                row.value
            ]));
        const depositRules = normalizeDepositRules(settingsMap.deposit_rules), catalog = mergeCatalog(settingsMap.catalog), slots = normalizeSlots(settingsMap.booking_slots), deliveryPricing = normalizeDeliveryPricing(settingsMap.delivery_fee);
        if (action === "list") {
            const { data, error } = await supabase.from("vacleaner_bookings").select("*,vacleaner_booking_resources(resource_code,quantity)").order("start_at", {
                ascending: false
            }).limit(1000);
            if (error) throw error;
            return json({
                bookings: (data || []).map((row)=>safeBooking(row))
            });
        }
        if (action === "calendar") {
            const from = dateValue(body.from) || new Date().toISOString().slice(0, 10), requestedDays = Math.max(7, Math.min(31, cleanInt(body.days, 31) || 14));
            const [{ data: inventory, error: ie }, { data: bookings, error: be }] = await Promise.all([
                supabase.from("vacleaner_inventory").select("resource_code,label,capacity").eq("active", true).order("resource_code"),
                supabase.from("vacleaner_bookings").select("id,status,hold_expires_at,start_date,return_date,start_at,end_at,pickup_window,return_window,vacleaner_booking_resources(resource_code,quantity)").in("status", [
                    "waiting_payment",
                    "confirmed",
                    "issued"
                ])
            ]);
            if (ie || be) throw ie ?? be;
            const active = (bookings || []).filter((row)=>isActiveBooking(row));
            const base = Date.parse(`${from}T12:00:00Z`);
            const days = Array.from({
                length: requestedDays
            }, (_, index)=>{
                const date = new Date(base + index * 86400000).toISOString().slice(0, 10), resources = {};
                for (const item of inventory || []){
                    const capacity = Number(item.capacity || 0);
                    const countAt = (window)=>{
                        const [start, end] = exactSlotBounds(date, window, slots);
                        return peakReservedExact(active, item.resource_code, start, end, slots);
                    };
                    resources[item.resource_code] = {
                        label: item.label,
                        capacity,
                        morning: Math.max(0, capacity - countAt("morning")),
                        evening: Math.max(0, capacity - countAt("evening"))
                    };
                }
                return {
                    date,
                    resources
                };
            });
            return json({
                days
            });
        }
        if (action === "clients") {
            const { data, error } = await supabase.from("vacleaner_customers").select("phone,name,telegram,instagram,preferred_contact,referral_sent_at,referral_sent_channel,address,address_detail,document_type,document_number,document_verified_at,document_updated_at,document_photo_path,document_photo_name,document_photo_mime,document_photo_uploaded_at,created_at,updated_at").order("updated_at", {
                ascending: false
            }).limit(1000);
            if (error) throw error;
            return json({
                customers: data || []
            });
        }
        if (action === "save_customer") {
            const originalPhone = normalizePhone(body.originalPhone), customerPhone = normalizePhone(body.customerPhone), customerName = cleanText(body.customerName, 120);
            if (!originalPhone || !customerPhone || customerName.length < 2) return json({
                error: "invalid_customer_data"
            }, 400);
            const { data: existing, error: existingError } = await supabase.from("vacleaner_customers").select("*").eq("phone", originalPhone).maybeSingle();
            if (existingError) throw existingError;
            if (customerPhone !== originalPhone) {
                const { data: conflict, error: conflictError } = await supabase.from("vacleaner_customers").select("phone").eq("phone", customerPhone).maybeSingle();
                if (conflictError) throw conflictError;
                if (conflict) return json({
                    error: "customer_phone_exists"
                }, 409);
            }
            const now = new Date().toISOString(), documentNumber = cleanText(body.documentNumber, 80), requestedType = cleanText(body.documentType, 40);
            const documentType = documentNumber && [
                "Паспорт",
                "ID-картка",
                "Водійське посвідчення"
            ].includes(requestedType) ? requestedType : documentNumber ? "Паспорт" : null;
            const verified = documentNumber && body.identityVerified === true;
            const row = {
                phone: customerPhone,
                name: customerName,
                telegram: cleanText(body.customerTelegram, 80) || null,
                instagram: cleanText(body.customerInstagram, 80).replace(/^@/, "") || null,
                preferred_contact: [
                    "phone",
                    "telegram",
                    "instagram"
                ].includes(String(body.preferredContact || "")) ? String(body.preferredContact) : existing?.preferred_contact || "phone",
                address: cleanText(body.customerAddress, 220) || null,
                address_detail: cleanText(body.customerAddressDetail, 180) || null,
                document_type: documentType,
                document_number: documentNumber || null,
                document_verified_at: verified ? existing?.document_verified_at || now : null,
                document_updated_at: documentNumber !== String(existing?.document_number || "") ? now : existing?.document_updated_at || (documentNumber ? now : null),
                updated_at: now
            };
            if (existing) {
                const { error } = await supabase.from("vacleaner_customers").update(row).eq("phone", originalPhone);
                if (error) throw error;
            } else {
                const { error } = await supabase.from("vacleaner_customers").upsert({
                    ...row,
                    created_at: now
                }, {
                    onConflict: "phone"
                });
                if (error) throw error;
            }
            const bookingPatch = {
                customer_name: customerName,
                customer_phone: customerPhone,
                customer_telegram: row.telegram,
                customer_instagram: row.instagram,
                preferred_contact: row.preferred_contact,
                updated_at: now
            };
            const { error: bookingsError } = await supabase.from("vacleaner_bookings").update(bookingPatch).eq("customer_phone", originalPhone);
            if (bookingsError) throw bookingsError;
            return json({
                customer: {
                    phone: customerPhone,
                    name: customerName,
                    telegram: row.telegram,
                    instagram: row.instagram,
                    preferred_contact: row.preferred_contact,
                    address: row.address,
                    address_detail: row.address_detail,
                    document_type: row.document_type,
                    document_number: row.document_number,
                    document_verified_at: row.document_verified_at,
                    updated_at: now
                }
            });
        }
        if (action === "lookup_customer") {
            const phone = normalizePhone(body.phone);
            if (!phone) return json({
                customer: null
            });
            const [{ data: profile }, { data: orders, error }] = await Promise.all([
                supabase.from("vacleaner_customers").select("phone,name,telegram,instagram,preferred_contact,referral_sent_at,referral_sent_channel,address,address_detail,document_type,document_number,document_verified_at,document_photo_path,document_photo_name,document_photo_mime,document_photo_uploaded_at,updated_at").eq("phone", phone).maybeSingle(),
                supabase.from("vacleaner_bookings").select("id,customer_name,customer_telegram,customer_instagram,preferred_contact,fulfillment,fulfillment_address,fulfillment_address_detail,product_label,start_date,return_date,status,hold_expires_at,total_amount,created_at").eq("customer_phone", phone).order("created_at", {
                    ascending: false
                }).limit(100)
            ]);
            if (error) throw error;
            let promoRawBase = 0;
            const promoProductCode = String(body.productCode || ""), promoProduct = catalog.products?.[promoProductCode];
            if (promoProduct && dateValue(body.startDate) && dateValue(body.returnDate)) {
                promoRawBase = rentalBase(promoProduct, String(body.startDate), String(body.returnDate), body.pickupWindow === "evening" ? "evening" : "morning", body.returnWindow === "evening" ? "evening" : "morning");
            }
            const promo = await resolvePhonePromo(supabase, {
                phone,
                productCode: promoProductCode,
                startDate: body.startDate,
                returnDate: body.returnDate,
                pickupWindow: body.pickupWindow,
                returnWindow: body.returnWindow,
                rawBase: promoRawBase,
                history: orders || [],
                includeBlocked: true,
                excludeBookingId: body.bookingId
            });
            if (!profile && !orders?.length && !promo) return json({
                customer: null
            });
            const completed = (orders || []).filter((row)=>row.status === "completed"), latest = orders?.[0], latestDelivery = (orders || []).find((row)=>row.fulfillment === "delivery" && row.fulfillment_address);
            const completedOrders = completed.length, loyalty = completedOrders >= 6 ? {
                level: "VIP",
                percent: 10
            } : completedOrders >= 3 ? {
                level: "Regular",
                percent: 5
            } : {
                level: "Start",
                percent: 0
            };
            const hasDocument = Boolean(profile?.document_number), isRepeatCustomer = completedOrders > 0;
            const referral = await referralSummaryForPhone(supabase, phone);
            return json({
                customer: {
                    phone,
                    name: profile?.name || latest?.customer_name || "",
                    telegram: profile?.telegram || latest?.customer_telegram || "",
                    instagram: profile?.instagram || latest?.customer_instagram || "",
                    preferredContact: profile?.preferred_contact || latest?.preferred_contact || "phone",
                    address: profile?.address || latestDelivery?.fulfillment_address || "",
                    addressDetail: profile?.address_detail || latestDelivery?.fulfillment_address_detail || "",
                    documentType: profile?.document_type || "",
                    documentNumber: profile?.document_number || "",
                    documentVerifiedAt: profile?.document_verified_at || null,
                    documentPhotoName: profile?.document_photo_name || "",
                    documentPhotoMime: profile?.document_photo_mime || "",
                    documentPhotoUploadedAt: profile?.document_photo_uploaded_at || null,
                    hasDocumentPhoto: Boolean(profile?.document_photo_path),
                    hasDocument,
                    isRepeatCustomer,
                    documentsRequired: !hasDocument && !isRepeatCustomer,
                    completedOrders,
                    totalOrders: (orders || []).filter((row)=>![
                            "cancelled",
                            "declined"
                        ].includes(row.status)).length,
                    totalSpent: completed.reduce((sum, row)=>sum + Number(row.total_amount || 0), 0),
                    lastDate: latest?.start_date || "",
                    lastProduct: latest?.product_label || "",
                    loyalty,
                    promo,
                    referral
                }
            });
        }
        if (action === "referral_summary") {
            const summary = await referralSummaryForPhone(supabase, body.phone);
            return json({
                referral: summary
            });
        }
        if (action === "referral_analytics") {
            await expireReferralRewards(supabase);
            const [{ data: messages, error: messagesError }, { data: uses, error: usesError }, { data: rewards, error: rewardsError }] = await Promise.all([
                supabase.from("vacleaner_referral_messages").select("id,customer_phone,kind,channel,reward_id,sent_at").order("sent_at", {
                    ascending: false
                }).limit(5000),
                supabase.from("vacleaner_referral_uses").select("id,referral_code,referrer_phone,referred_phone,booking_id,friend_discount_amount,status,created_at,completed_at,cancelled_at").order("created_at", {
                    ascending: false
                }).limit(5000),
                supabase.from("vacleaner_referral_rewards").select("id,referrer_phone,referred_phone,source_booking_id,amount,status,activated_at,expires_at,used_booking_id,used_at,reminded_at").order("activated_at", {
                    ascending: false
                }).limit(5000)
            ]);
            if (messagesError || usesError || rewardsError) throw messagesError || usesError || rewardsError;
            const phones = [
                ...new Set([
                    ...(messages || []).map((row)=>normalizePhone(row.customer_phone)),
                    ...(uses || []).flatMap((row)=>[
                            normalizePhone(row.referrer_phone),
                            normalizePhone(row.referred_phone)
                        ]),
                    ...(rewards || []).flatMap((row)=>[
                            normalizePhone(row.referrer_phone),
                            normalizePhone(row.referred_phone)
                        ])
                ].filter(Boolean))
            ];
            const bookingIds = [
                ...new Set([
                    ...(uses || []).map((row)=>String(row.booking_id || "")),
                    ...(rewards || []).flatMap((row)=>[
                            String(row.source_booking_id || ""),
                            String(row.used_booking_id || "")
                        ])
                ].filter(validBookingId))
            ];
            const [customerResult, bookingResult] = await Promise.all([
                phones.length ? supabase.from("vacleaner_customers").select("phone,name,instagram,telegram,preferred_contact").in("phone", phones) : Promise.resolve({
                    data: [],
                    error: null
                }),
                bookingIds.length ? supabase.from("vacleaner_bookings").select("id,booking_code,status,total_amount,created_at,start_date,return_date,completed_at,customer_name,customer_phone,source").in("id", bookingIds) : Promise.resolve({
                    data: [],
                    error: null
                })
            ]);
            if (customerResult.error || bookingResult.error) throw customerResult.error || bookingResult.error;
            return json({
                messages: messages || [],
                uses: uses || [],
                rewards: rewards || [],
                customers: customerResult.data || [],
                bookings: bookingResult.data || []
            });
        }
        if (action === "referrals_expiring") {
            await expireReferralRewards(supabase);
            const now = new Date(), until = new Date(now.getTime() + 30 * 86400000).toISOString();
            const { data: rewards, error: rewardError } = await supabase.from("vacleaner_referral_rewards").select("id,referrer_phone,referred_phone,amount,activated_at,expires_at,reminded_at").eq("status", "active").is("reminded_at", null).gt("expires_at", now.toISOString()).lte("expires_at", until).order("expires_at", {
                ascending: true
            }).limit(200);
            if (rewardError) throw rewardError;
            const phones = [
                ...new Set((rewards || []).map((row)=>normalizePhone(row.referrer_phone)).filter(Boolean))
            ];
            let customerMap = new Map();
            if (phones.length) {
                const { data: customers, error: customerError } = await supabase.from("vacleaner_customers").select("phone,name,telegram,instagram,preferred_contact").in("phone", phones);
                if (customerError) throw customerError;
                customerMap = new Map((customers || []).map((row)=>[
                        normalizePhone(row.phone),
                        row
                    ]));
            }
            return json({
                rewards: (rewards || []).map((row)=>({
                        ...row,
                        customer: customerMap.get(normalizePhone(row.referrer_phone)) || null
                    }))
            });
        }
        if (action === "referral_mark_sent") {
            const phone = normalizePhone(body.phone), channel = [
                "telegram",
                "instagram"
            ].includes(String(body.channel || "")) ? String(body.channel) : "";
            if (!phone || !channel) return json({
                error: "invalid_referral_contact"
            }, 400);
            if (body.confirmed !== true) return json({
                error: "confirmation_required"
            }, 409);
            const now = new Date().toISOString(), rewardId = String(body.rewardId || ""), isReminder = validBookingId(rewardId), kind = isReminder ? "reward_reminder" : "program_invite";
            const cutoff = new Date(Date.now() - 2 * 60 * 1000).toISOString();
            let recentQuery = supabase.from("vacleaner_referral_messages").select("id,sent_at").eq("customer_phone", phone).eq("kind", kind).eq("channel", channel).gte("sent_at", cutoff).order("sent_at", {
                ascending: false
            }).limit(1);
            recentQuery = isReminder ? recentQuery.eq("reward_id", rewardId) : recentQuery.is("reward_id", null);
            const { data: recentMessage, error: recentError } = await recentQuery.maybeSingle();
            if (recentError) throw recentError;
            const applyConfirmedState = async (sentAt)=>{
                const customerPatch = {
                    updated_at: sentAt
                };
                if (!isReminder) {
                    customerPatch.referral_sent_at = sentAt;
                    customerPatch.referral_sent_channel = channel;
                }
                const { error: customerError } = await supabase.from("vacleaner_customers").update(customerPatch).eq("phone", phone);
                if (customerError) throw customerError;
                if (isReminder) {
                    const { error: rewardError } = await supabase.from("vacleaner_referral_rewards").update({
                        reminded_at: sentAt,
                        updated_at: sentAt
                    }).eq("id", rewardId).eq("referrer_phone", phone).eq("status", "active");
                    if (rewardError) throw rewardError;
                }
            };
            if (recentMessage) {
                await applyConfirmedState(recentMessage.sent_at);
                return json({
                    ok: true,
                    sentAt: recentMessage.sent_at,
                    channel,
                    kind,
                    alreadySent: true
                });
            }
            const { error: messageError } = await supabase.from("vacleaner_referral_messages").insert({
                customer_phone: phone,
                kind,
                channel,
                reward_id: isReminder ? rewardId : null,
                sent_at: now
            });
            if (messageError) throw messageError;
            await applyConfirmedState(now);
            return json({
                ok: true,
                sentAt: now,
                channel,
                kind
            });
        }
        if (action === "detach_promo") {
            const bookingId = String(body.bookingId || "");
            if (!validBookingId(bookingId)) return json({
                error: "invalid_booking"
            }, 400);
            const { data: booking, error: bookingError } = await supabase.from("vacleaner_bookings").select("*").eq("id", bookingId).maybeSingle();
            if (bookingError) throw bookingError;
            if (!booking) return json({
                error: "invalid_booking"
            }, 404);
            if (![
                "pending",
                "waiting_payment",
                "confirmed"
            ].includes(String(booking.status || ""))) return json({
                error: "invalid_transition"
            }, 409);
            const currentExtras = booking.extras && typeof booking.extras === "object" ? booking.extras : {};
            if (!currentExtras?.promo) return json({
                booking: safeBooking(booking),
                detached: false
            });
            const rawBase = savedRawRentalBase(booking);
            const pricingExtras = {
                ...currentExtras,
                promo: null
            };
            const discount = discountInfo({}, rawBase, pricingExtras);
            const extras = {
                ...currentExtras,
                promo: null,
                discount: {
                    type: discount.type,
                    percent: discount.percent,
                    amount: discount.amount,
                    source: discount.source,
                    reason: discount.source === "manual" ? discount.manualReason : ""
                },
                base_before_discount: rawBase
            };
            const baseAmount = discount.baseAmount, totalAmount = baseAmount + Math.max(0, Number(booking.extras_amount || 0)) + Math.max(0, Number(booking.delivery_amount || 0));
            const { error: detachError } = await supabase.rpc("vacleaner_admin_detach_booking_promo", {
                p_booking_id: bookingId,
                p_extras: extras,
                p_base_amount: baseAmount,
                p_total_amount: totalAmount
            });
            if (detachError) throw detachError;
            const { data: saved, error: savedError } = await supabase.from("vacleaner_bookings").select("*").eq("id", bookingId).single();
            if (savedError || !saved) throw savedError || new Error("update_failed");
            await tagAudit(supabase, bookingId, userData.user.id, "edge:detach_promo", actionStartedAt);
            return json({
                booking: safeBooking(saved),
                detached: true
            });
        }
        if (action === "attach_promo") {
            const bookingId = String(body.bookingId || "");
            if (!validBookingId(bookingId)) return json({
                error: "invalid_booking"
            }, 400);
            const { data: booking, error: bookingError } = await supabase.from("vacleaner_bookings").select("*").eq("id", bookingId).maybeSingle();
            if (bookingError) throw bookingError;
            if (!booking) return json({
                error: "invalid_booking"
            }, 404);
            if (![
                "pending",
                "waiting_payment",
                "confirmed"
            ].includes(String(booking.status || ""))) return json({
                error: "invalid_transition"
            }, 409);
            const currentExtras = booking.extras && typeof booking.extras === "object" ? booking.extras : {};
            if (currentExtras?.promo) return json({
                error: "booking_promo_already_attached"
            }, 409);
            const product = catalog.products?.[String(booking.product_code || "")];
            if (!product) return json({
                error: "invalid_product"
            }, 400);
            const rawBase = savedRawRentalBase(booking);
            const promo = await resolvePhonePromo(supabase, {
                phone: booking.customer_phone,
                productCode: booking.product_code,
                startDate: booking.start_date,
                returnDate: booking.return_date,
                pickupWindow: booking.pickup_window,
                returnWindow: booking.return_window,
                rawBase,
                includeBlocked: false,
                excludeBookingId: bookingId
            });
            if (!promo?.promoCodeId || !promo?.campaignId) return json({
                error: "promo_unavailable"
            }, 409);
            const pricingExtras = {
                ...currentExtras,
                promo: promoExtraFromCandidate(promo, true)
            };
            const discount = discountInfo({}, rawBase, pricingExtras);
            if (discount.source !== "promo" || discount.amount <= 0) return json({
                error: "promo_not_best_discount"
            }, 409);
            const extras = {
                ...currentExtras,
                promo: promoExtraFromCandidate(promo, true),
                discount: {
                    type: discount.type,
                    percent: discount.percent,
                    amount: discount.amount,
                    source: discount.source,
                    reason: ""
                },
                base_before_discount: rawBase
            };
            const baseAmount = discount.baseAmount, totalAmount = baseAmount + Math.max(0, Number(booking.extras_amount || 0)) + Math.max(0, Number(booking.delivery_amount || 0));
            const { error: attachError } = await supabase.rpc("vacleaner_admin_attach_booking_promo", {
                p_booking_id: bookingId,
                p_promo_code_id: promo.promoCodeId,
                p_campaign_id: promo.campaignId,
                p_customer_phone: normalizePhone(booking.customer_phone),
                p_discount_amount: discount.amount,
                p_base_before_discount: rawBase,
                p_extras: extras,
                p_base_amount: baseAmount,
                p_total_amount: totalAmount
            });
            if (attachError) return json({
                error: String(attachError.message || "promo_unavailable").includes("promo_") ? "promo_unavailable" : "service_error"
            }, 409);
            const { data: saved, error: savedError } = await supabase.from("vacleaner_bookings").select("*").eq("id", bookingId).single();
            if (savedError || !saved) throw savedError || new Error("update_failed");
            await tagAudit(supabase, bookingId, userData.user.id, "edge:attach_promo", actionStartedAt);
            return json({
                booking: safeBooking(saved),
                attached: true,
                promo: {
                    ...promo,
                    applied: true
                }
            });
        }
        if (action === "audit_log") {
            const bookingId = String(body.bookingId || "");
            if (!validBookingId(bookingId)) return json({
                error: "invalid_booking"
            }, 400);
            const limit = Math.max(1, Math.min(100, cleanInt(body.limit, 100) || 60));
            const { data, error } = await supabase.from("vacleaner_booking_audit").select("id,booking_id,booking_code,event_type,changed_fields,old_values,new_values,actor_id,source,created_at").eq("booking_id", bookingId).order("created_at", {
                ascending: false
            }).limit(limit);
            if (error) throw error;
            return json({
                entries: data || []
            });
        }
        if (action === "create" || action === "edit") {
            const clientRequestId = action === "create" && validBookingId(body.clientRequestId) ? String(body.clientRequestId) : "";
            if (clientRequestId) {
                const { data: prior, error: priorError } = await supabase.from("vacleaner_bookings").select("*").eq("client_request_id", clientRequestId).maybeSingle();
                if (priorError) throw priorError;
                if (prior) return json({
                    booking: safeBooking(prior),
                    promo: prior.extras?.promo || null,
                    idempotent: true
                }, 200);
            }
            const productCode = String(body.productCode || ""), product = catalog.products?.[productCode];
            if (!product) return json({
                error: "invalid_product"
            }, 400);
            const bookingId = action === "edit" ? String(body.bookingId || "") : "";
            if (action === "edit" && !validBookingId(bookingId)) return json({
                error: "invalid_booking"
            }, 400);
            const existing = action === "edit" ? (await supabase.from("vacleaner_bookings").select("*").eq("id", bookingId).single()).data : null;
            if (action === "edit" && !existing) return json({
                error: "invalid_booking"
            }, 404);
            const period = periodFromBody(body, slots, existing);
            const av = await availability(supabase, product, period, slots, bookingId);
            if (!av.available) return json({
                error: "inventory_conflict",
                availability: av
            }, 409);
            const currentExtras = existing?.extras && typeof existing.extras === "object" ? existing.extras : {};
            const customerName = cleanText(body.customerName, 120), customerPhone = normalizePhone(body.customerPhone);
            const requestedFulfillment = body.fulfillment === "delivery" ? "delivery" : "pickup";
            const savedDelivery = existing?.fulfillment === requestedFulfillment ? currentExtras?.delivery : null;
            const savedOutbound = savedDelivery?.outbound_method, savedReturn = savedDelivery?.return_method;
            const outboundMethod = body.deliveryOutboundMethod === "pickup" ? "pickup" : body.deliveryOutboundMethod === "delivery" ? "delivery" : savedOutbound === "pickup" || savedOutbound === "delivery" ? savedOutbound : requestedFulfillment === "delivery" ? "delivery" : "pickup";
            const returnMethod = body.deliveryReturnMethod === "return_to_location" ? "return_to_location" : body.deliveryReturnMethod === "pickup" ? "pickup" : savedReturn === "return_to_location" || savedReturn === "pickup" ? savedReturn : requestedFulfillment === "delivery" ? "pickup" : "return_to_location";
            const deliveryLegs = Number(outboundMethod === "delivery") + Number(returnMethod === "pickup"), deliveryFactor = deliveryLegs / 2;
            const fulfillment = deliveryLegs > 0 ? "delivery" : "pickup";
            const address = fulfillment === "delivery" ? cleanText(body.deliveryAddress, 220) : "Полтава, вул. Європейська, 146Е", addressDetail = fulfillment === "delivery" ? cleanText(body.deliveryAddressDetail, 180) : "";
            if (customerName.length < 2 || !customerPhone || fulfillment === "delivery" && address.length < 8) return json({
                error: "invalid_customer_data"
            }, 400);
            const unchangedRental = sameRentalTerms(existing, productCode, period);
            const sameCustomer = Boolean(existing && normalizePhone(existing.customer_phone) === customerPhone);
            const rawBase = unchangedRental ? savedRawRentalBase(existing) : rentalBase(product, period.startDate, period.returnDate, period.pickupWindow, period.returnWindow);
            let enteredReferral = null;
            if (action === "create" && cleanText(body.referralCode, 32)) {
                const { count: completedCount, error: completedError } = await supabase.from("vacleaner_bookings").select("id", {
                    count: "exact",
                    head: true
                }).eq("customer_phone", customerPhone).eq("status", "completed");
                if (completedError) throw completedError;
                enteredReferral = await validateFriendReferral(supabase, body.referralCode, customerPhone, completedCount || 0);
                if (!enteredReferral?.valid) return json({
                    error: enteredReferral?.reason || "invalid_referral",
                    referral: enteredReferral
                }, 409);
            }
            const phonePromo = action === "create" ? await resolvePhonePromo(supabase, {
                phone: customerPhone,
                productCode,
                startDate: period.startDate,
                returnDate: period.returnDate,
                pickupWindow: period.pickupWindow,
                returnWindow: period.returnWindow,
                rawBase,
                includeBlocked: false
            }) : null;
            const autoPromo = action === "create" ? enteredReferral || phonePromo : null;
            const rewardCandidate = action === "create" && !enteredReferral ? await availableReferralReward(supabase, customerPhone) : null;
            const promoPricingExtras = autoPromo ? {
                ...currentExtras,
                promo: promoExtraFromCandidate(autoPromo, true)
            } : currentExtras;
            const pricingBody = rewardCandidate ? {
                ...body,
                referralRewardAmount: Number(rewardCandidate.amount || 150)
            } : body;
            const preserveEntitlements = unchangedRental && sameCustomer;
            const effectivePricingBody = preserveEntitlements ? {
                ...pricingBody,
                loyaltyPercent: currentExtras?.loyalty?.percent ?? 0,
                loyaltyLevel: currentExtras?.loyalty?.level,
                completedOrders: currentExtras?.loyalty?.completed_orders,
                referralRewardAmount: currentExtras?.referral_reward?.amount ?? 0
            } : pricingBody;
            const discount = discountInfo(effectivePricingBody, rawBase, promoPricingExtras);
            const storedDecision = preserveEntitlements ? discountInfo({}, rawBase, currentExtras) : null;
            const preserveDiscount = Boolean(storedDecision && discount.manualType === storedDecision.manualType && discount.manualValue === storedDecision.manualValue);
            const rentalAmount = preserveDiscount ? Math.max(0, Number(existing.base_amount) || 0) : discount.baseAmount;
            const promoApplied = Boolean(autoPromo && discount.primarySource === "promo");
            const priorSelected = savedSelectedItems(existing);
            const editedSelection = normalizeSelectedExtras(body.selectedExtras, productCode, catalog, existing, body.removedSavedExtraCodes);
            const preserveSelected = editedSelection.preserveSnapshot;
            const priorSelectedAmount = Math.max(0, Number(currentExtras.selected_items_amount ?? priorSelected.reduce((sum, item)=>sum + Math.max(0, Number(item?.price) || 0), 0)) || 0);
            const selected = preserveSelected ? {
                items: priorSelected,
                amount: priorSelectedAmount
            } : editedSelection;
            const otherStoredExtras = existing && existing.product_code === productCode ? Math.max(0, Number(existing.extras_amount || 0) - priorSelectedAmount) : 0;
            const bookingExtrasAmount = preserveSelected && existing.product_code === productCode ? Math.max(0, Number(existing.extras_amount) || 0) : selected.amount + otherStoredExtras;
            const depositSnapshotLocked = Boolean(existing && (currentExtras?.processing?.confirmation_sent === true || [
                "waiting_payment",
                "confirmed",
                "issued",
                "completed"
            ].includes(String(existing.status || ""))));
            const calculatedDeposit = calculateDeposit(productCode, period.startDate, period.returnDate, period.pickupWindow, period.returnWindow, depositRules, catalog);
            const depositAmount = depositSnapshotLocked || unchangedRental ? Math.max(0, Number(existing?.deposit_amount ?? calculatedDeposit) || 0) : calculatedDeposit;
            let requestedDeliveryOverride = body.deliveryAmountOverride === undefined || body.deliveryAmountOverride === null || body.deliveryAmountOverride === "" ? null : cleanInt(body.deliveryAmountOverride, 100000);
            const autoDelivery = deliveryQuote(fulfillment, address, body.deliveryAddressVerified === true, body.deliveryRouteKm ?? body.deliveryDistanceKm, deliveryPricing);
            const sameDeliveryTerms = Boolean(existing?.fulfillment === "delivery" && fulfillment === "delivery" && String(existing.fulfillment_address || "").split(" · ")[0].trim() === address && (savedOutbound || "delivery") === outboundMethod && (savedReturn || "pickup") === returnMethod);
            const existingV2 = currentExtras.delivery?.tariff_version === 2;
            if ((useZones || existingV2) && sameDeliveryTerms && requestedDeliveryOverride === Number(existing?.delivery_amount) && !cleanAdminNote(body.deliveryOverrideReason, 300)) requestedDeliveryOverride = null;
            const preserveExistingDelivery = Boolean(existing?.fulfillment === "delivery" && requestedDeliveryOverride === null && sameDeliveryTerms);
            if (!useZones && existingV2 && fulfillment === "delivery" && !preserveExistingDelivery) return json({
                error: "delivery_quote_refresh_required"
            }, 409);
            const reprice = useZones && fulfillment === "delivery" && !preserveExistingDelivery;
            const confirmedRoute = reprice ? await resolveConfirmedDeliveryRoute(supabaseUrl, serviceRoleKey, address) : null;
            let zoned = null;
            let tariffRevision = null;
            let tariffPolicy = null;
            if (reprice) {
                const { data: fee, error: feeError } = await supabase.from("vacleaner_settings").select("value,updated_at").eq("key", "delivery_fee").maybeSingle();
                if (feeError || !fee?.updated_at) return json({
                    error: "delivery_settings_unavailable"
                }, 503);
                tariffRevision = fee.updated_at;
                tariffPolicy = fee.value?.deliveryZonesV2 ?? null;
                zoned = quoteDeliveryZones(fee?.value?.deliveryZonesV2, confirmedRoute, deliveryLegs, VACLEANER_CONFIG.deliveryZonesV2);
            }
            const overrideReason = reprice && requestedDeliveryOverride !== null ? cleanAdminNote(body.deliveryOverrideReason, 300) : "";
            if (reprice && requestedDeliveryOverride !== null && (!overrideReason || !requestedDeliveryOverride)) return json({
                error: "delivery_override_reason_required"
            }, 400);
            if (zoned && requestedDeliveryOverride === null && (body.deliveryQuoteAcceptance?.policyVersion !== 2 || body.deliveryQuoteAcceptance?.revision !== tariffRevision || body.deliveryQuoteAcceptance?.address !== address || body.deliveryQuoteAcceptance?.amount !== zoned.amount || body.deliveryQuoteAcceptance?.outbound !== outboundMethod || body.deliveryQuoteAcceptance?.return !== returnMethod)) return json({
                error: "delivery_quote_changed",
                deliveryQuote: {
                    ...zoned,
                    address,
                    outbound: outboundMethod,
                    return: returnMethod,
                    policyVersion: 2,
                    revision: tariffRevision
                }
            }, 409);
            const unresolved = Boolean(zoned?.quoteRequired && requestedDeliveryOverride === null);
            if (unresolved && existing && existing.status !== "pending") return json({
                error: "delivery_quote_required"
            }, 409);
            const automaticDeliveryAmount = Math.round((Number(autoDelivery.amount) || 0) * deliveryFactor);
            const proposedDeliveryAmount = zoned ? zoned.amount ?? 0 : automaticDeliveryAmount;
            if (body.prepaymentPaid === true && (unresolved || preserveExistingDelivery && currentExtras.delivery?.tariff_version === 2 && currentExtras.delivery.quote_required === true)) return json({
                error: "delivery_quote_required"
            }, 409);
            const deliveryAmount = fulfillment === "delivery" ? requestedDeliveryOverride !== null ? requestedDeliveryOverride : preserveExistingDelivery ? Math.max(0, Number(existing.delivery_amount) || 0) : proposedDeliveryAmount : 0, prepaymentPaid = body.prepaymentPaid === true || existing?.prepayment_paid === true;
            const requestedProcessing = body.processing && typeof body.processing === "object" ? body.processing : null;
            const processing = requestedProcessing ? {
                contacted: requestedProcessing.contacted === true,
                confirmation_sent: requestedProcessing.confirmation_sent === true,
                documents_required: requestedProcessing.documents_required === true,
                identity_verified: requestedProcessing.identity_verified === true,
                customer_kind: [
                    "new",
                    "repeat",
                    "known"
                ].includes(String(requestedProcessing.customer_kind || "")) ? String(requestedProcessing.customer_kind) : "known",
                updated_at: new Date().toISOString()
            } : currentExtras?.processing;
            const selectedItems = selected.items;
            const selectedAmount = selected.amount;
            const extras = {
                ...currentExtras,
                pickup_time: period.pickupTime,
                return_time: period.returnTime,
                slot_config: unchangedRental ? currentExtras.slot_config || slots : slots,
                ...processing ? {
                    processing
                } : {},
                discount: preserveDiscount ? currentExtras.discount && discount.manualReason !== storedDecision?.manualReason && (currentExtras.discount.primary_source === "manual" || currentExtras.discount.source === "manual") ? {
                    ...currentExtras.discount,
                    reason: discount.manualReason
                } : currentExtras.discount : {
                    type: discount.type,
                    percent: discount.percent,
                    amount: discount.amount,
                    source: discount.source,
                    primary_source: discount.primarySource,
                    loyalty_amount: discount.loyaltyAmount,
                    referral_reward_amount: discount.referralRewardAmount,
                    reason: discount.primarySource === "manual" ? discount.manualReason : ""
                },
                manual_discount: preserveDiscount && discount.manualReason === storedDecision?.manualReason ? currentExtras.manual_discount : discount.manualType === "none" ? null : {
                    type: discount.manualType,
                    value: discount.manualValue,
                    amount: discount.manualAmount,
                    reason: discount.manualReason
                },
                loyalty: preserveEntitlements ? currentExtras.loyalty : {
                    level: String(body.loyaltyLevel || currentExtras?.loyalty?.level || (discount.loyaltyPercent === 10 ? "VIP" : discount.loyaltyPercent === 5 ? "Regular" : "Start")),
                    percent: discount.loyaltyPercent,
                    completed_orders: cleanInt(body.completedOrders ?? currentExtras?.loyalty?.completed_orders, 10000)
                },
                promo: promoApplied ? {
                    ...promoExtraFromCandidate(autoPromo, true),
                    kind: autoPromo?.kind || "campaign",
                    referrer_phone: autoPromo?.referrerPhone || null
                } : currentExtras?.promo || null,
                referral_friend: enteredReferral?.valid ? {
                    code: enteredReferral.code,
                    referrer_phone: enteredReferral.referrerPhone,
                    discount_amount: 100
                } : currentExtras?.referral_friend || null,
                referral_reward: discount.referralRewardAmount > 0 && rewardCandidate ? {
                    id: rewardCandidate.id,
                    amount: discount.referralRewardAmount,
                    expires_at: rewardCandidate.expires_at,
                    applied: true
                } : currentExtras?.referral_reward || null,
                delivery: preserveExistingDelivery ? currentExtras.delivery : zoned ? {
                    tariff_version: 2,
                    quote_id: crypto.randomUUID(),
                    tariff_revision: tariffRevision,
                    quote_policy: tariffPolicy,
                    canonical_address: confirmedRoute?.canonicalAddress ?? null,
                    calculated_at: new Date().toISOString(),
                    zone: overrideReason ? "manual" : zoned.zone,
                    quote_required: unresolved,
                    verified: Boolean(confirmedRoute),
                    amount: deliveryAmount,
                    round_trip_amount: overrideReason ? deliveryLegs === 2 ? deliveryAmount : null : zoned.fullCycleAmount,
                    outbound_method: outboundMethod,
                    return_method: returnMethod,
                    legs: deliveryLegs,
                    factor: deliveryFactor,
                    trip_multiplier: deliveryLegs * 2,
                    route_km: zoned.routeKm,
                    pricing_distance_km: zoned.routeKm,
                    distance_source: confirmedRoute?.distanceSource ?? null,
                    quote_route: confirmedRoute,
                    ...overrideReason ? {
                        manual_agreement: {
                            reason: overrideReason,
                            admin_id: userData.user.id,
                            previous_amount: existing?.delivery_amount ?? null
                        }
                    } : {}
                } : fulfillment === "delivery" ? {
                    zone: requestedDeliveryOverride !== null ? "manual" : autoDelivery.zone,
                    quote_required: requestedDeliveryOverride !== null ? false : autoDelivery.quoteRequired,
                    verified: body.deliveryAddressVerified === true,
                    settlement: autoDelivery.settlement,
                    amount: deliveryAmount,
                    round_trip_amount: Number(autoDelivery.amount) || 0,
                    outbound_method: outboundMethod,
                    return_method: returnMethod,
                    legs: deliveryLegs,
                    factor: deliveryFactor,
                    trip_multiplier: deliveryLegs * 2,
                    extra_km: autoDelivery.extraKm,
                    ...deliveryRouteSnapshot(existing, address, body, autoDelivery.distanceKm)
                } : {
                    zone: "pickup",
                    quote_required: false,
                    amount: 0,
                    outbound_method: outboundMethod,
                    return_method: returnMethod,
                    legs: 0,
                    factor: 0,
                    trip_multiplier: 0
                },
                base_before_discount: rawBase,
                selected_items: selectedItems,
                selected_items_amount: selectedAmount
            };
            const common = {
                product_code: productCode,
                product_label: product.label || productCode,
                start_date: period.startDate,
                return_date: period.returnDate,
                start_at: `${period.startDate}T${period.pickupTime}:00.000Z`,
                end_at: `${period.returnDate}T${period.returnTime}:00.000Z`,
                pickup_window: period.pickupWindow,
                return_window: period.returnWindow,
                rental_days: period.days,
                fulfillment,
                fulfillment_address: address,
                fulfillment_address_detail: addressDetail || null,
                customer_name: customerName,
                customer_phone: customerPhone,
                customer_telegram: cleanText(body.customerTelegram, 80) || null,
                customer_instagram: cleanText(body.customerInstagram, 80).replace(/^@/, "") || null,
                preferred_contact: [
                    "phone",
                    "telegram",
                    "instagram"
                ].includes(String(body.preferredContact || "")) ? String(body.preferredContact) : "phone",
                customer_comment: cleanText(body.customerComment, 800) || null,
                source: cleanText(body.source, 30) || "instagram",
                extras,
                base_amount: rentalAmount,
                extras_amount: bookingExtrasAmount,
                delivery_amount: deliveryAmount,
                total_amount: existing && rentalAmount === Number(existing.base_amount) && bookingExtrasAmount === Number(existing.extras_amount) && deliveryAmount === Number(existing.delivery_amount) ? Number(existing.total_amount) : rentalAmount + bookingExtrasAmount + deliveryAmount,
                prepayment_amount: existing?.prepayment_amount ?? 200,
                prepayment_paid: prepaymentPaid,
                deposit_amount: depositAmount,
                admin_note: cleanAdminNote(body.adminNote, 800) || null,
                updated_at: new Date().toISOString()
            };
            let saved;
            if (action === "create") {
                const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase(), now = new Date();
                const holdExpiresAt = prepaymentPaid ? null : new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
                const insert = {
                    ...common,
                    booking_code: `VAC-${period.startDate.replaceAll("-", "").slice(2)}-${suffix}`,
                    deposit_paid: false,
                    deposit_returned: false,
                    client_request_id: clientRequestId || null,
                    status: "pending",
                    prepayment_paid: false,
                    prepayment_paid_at: null,
                    confirmed_at: null,
                    hold_expires_at: null
                };
                const { data, error } = await supabase.from("vacleaner_bookings").insert(insert).select("*").single();
                if (error || !data) {
                    if (error?.message === "delivery_quote_changed") return json({
                        error: "delivery_quote_refresh_required"
                    }, 409);
                    if (clientRequestId && String(error?.code || "") === "23505") {
                        const { data: prior } = await supabase.from("vacleaner_bookings").select("*").eq("client_request_id", clientRequestId).maybeSingle();
                        if (prior) return json({
                            booking: safeBooking(prior),
                            promo: prior.extras?.promo || null,
                            idempotent: true
                        }, 200);
                    }
                    throw error || new Error("insert_failed");
                }
                try {
                    if (unresolved) saved = data;
                    else saved = await applyReservation(supabase, data.id, period, product, prepaymentPaid ? "confirmed" : "waiting_payment", holdExpiresAt);
                } catch (reservationError) {
                    await supabase.from("vacleaner_bookings").delete().eq("id", data.id);
                    throw reservationError;
                }
            } else {
                if (![
                    "pending",
                    "waiting_payment",
                    "confirmed"
                ].includes(String(existing.status || ""))) return json({
                    error: "invalid_transition"
                }, 409);
                const targetStatus = String(existing.status || "pending"), holdExpiresAt = targetStatus === "waiting_payment" ? existing.hold_expires_at || new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() : null;
                const { data, error } = await supabase.rpc("vacleaner_admin_edit_booking", {
                    p_booking_id: bookingId,
                    p_expected_booking: existing,
                    p_patch: common,
                    p_resources: resourcePayload(product),
                    p_hold_expires_at: holdExpiresAt
                });
                if (error) {
                    if ([
                        "delivery_quote_changed",
                        "delivery_quote_refresh_required"
                    ].includes(error.message)) return json({
                        error: "delivery_quote_refresh_required"
                    }, 409);
                    if (error.message === "delivery_quote_required") return json({
                        error: "delivery_quote_required"
                    }, 409);
                    if (String(error.message || "").includes("booking_edit_conflict")) return json({
                        error: "booking_edit_conflict"
                    }, 409);
                    if (String(error.message || "").includes("inventory_conflict")) return json({
                        error: "inventory_conflict"
                    }, 409);
                    throw error;
                }
                saved = Array.isArray(data) ? data[0] : data;
                if (!saved) throw new Error("update_failed");
            }
            await upsertCustomer(supabase, body, saved);
            if (action === "create" && enteredReferral?.valid) {
                try {
                    await registerReferralUse(supabase, {
                        code: enteredReferral.code,
                        referrerPhone: enteredReferral.referrerPhone,
                        referredPhone: customerPhone,
                        bookingId: saved.id
                    });
                } catch (referralError) {
                    await supabase.from("vacleaner_booking_resources").delete().eq("booking_id", saved.id);
                    await supabase.from("vacleaner_bookings").delete().eq("id", saved.id);
                    return json({
                        error: referralError instanceof Error ? referralError.message : "referral_unavailable"
                    }, 409);
                }
            }
            if (action === "create" && discount.referralRewardAmount > 0 && rewardCandidate?.id) {
                try {
                    await claimReferralReward(supabase, rewardCandidate.id, saved.id);
                } catch  {
                    await supabase.from("vacleaner_booking_resources").delete().eq("booking_id", saved.id);
                    await supabase.from("vacleaner_bookings").delete().eq("id", saved.id);
                    return json({
                        error: "referral_reward_unavailable"
                    }, 409);
                }
            }
            if (action === "create" && promoApplied && autoPromo?.promoCodeId && autoPromo?.campaignId) {
                const { error: promoError } = await supabase.rpc("vacleaner_redeem_promo", {
                    p_promo_code_id: autoPromo.promoCodeId,
                    p_campaign_id: autoPromo.campaignId,
                    p_booking_id: saved.id,
                    p_customer_phone: customerPhone,
                    p_discount_amount: discount.amount,
                    p_base_before_discount: rawBase
                });
                if (promoError) {
                    await supabase.from("vacleaner_booking_resources").delete().eq("booking_id", saved.id);
                    await supabase.from("vacleaner_bookings").delete().eq("id", saved.id);
                    return json({
                        error: "promo_unavailable"
                    }, 409);
                }
            }
            await tagAudit(supabase, saved.id, userData.user.id, `edge:${action}`, actionStartedAt);
            if (action === "create") await notifyPeerAdmin(request, supabaseUrl, saved.id, "new", body);
            return json({
                booking: safeBooking(saved),
                promo: autoPromo ? {
                    ...autoPromo,
                    applied: promoApplied
                } : null
            }, action === "create" ? 201 : 200);
        }
        if (action === "update") {
            const bookingId = String(body.bookingId || ""), nextStatus = String(body.status || "");
            if (!validBookingId(bookingId)) return json({
                error: "invalid_booking"
            }, 400);
            const { data: current, error } = await supabase.from("vacleaner_bookings").select("*,vacleaner_booking_resources(resource_code,quantity)").eq("id", bookingId).single();
            if (error || !current) return json({
                error: "invalid_booking"
            }, 404);
            if (nextStatus === "issued" && String(current.status || "") === "issued") return json({
                booking: safeBooking(current),
                alreadyApplied: true
            });
            if (nextStatus === "completed") return json({
                error: "settlement_required"
            }, 409);
            if (nextStatus === "issued") {
                const currentExtras = current.extras && typeof current.extras === "object" ? current.extras : {};
                const prepaymentSatisfied = current.prepayment_paid === true || currentExtras?.prepayment_waiver?.active === true;
                if (!prepaymentSatisfied || current.deposit_paid !== true) return json({
                    error: "issue_payment_required"
                }, 409);
            }
            if ([
                "confirmed",
                "waiting_payment",
                "issued"
            ].includes(nextStatus) && current.extras?.delivery?.tariff_version === 2 && current.extras.delivery.quote_required === true) return json({
                error: "delivery_quote_required"
            }, 409);
            if (nextStatus === "confirmed" || nextStatus === "waiting_payment") {
                const reservationAllowed = nextStatus === "confirmed" ? [
                    "pending",
                    "waiting_payment",
                    "confirmed"
                ] : [
                    "pending",
                    "waiting_payment"
                ];
                if (!reservationAllowed.includes(String(current.status || ""))) return json({
                    error: "invalid_transition"
                }, 409);
                const product = catalog.products?.[current.product_code];
                if (!product) return json({
                    error: "invalid_product"
                }, 400);
                const period = {
                    startDate: String(current.start_date),
                    returnDate: String(current.return_date),
                    pickupWindow: current.pickup_window || "morning",
                    returnWindow: current.return_window || "evening",
                    pickupTime: current.extras?.pickup_time || (current.pickup_window === "evening" ? slots.eveningStart : slots.morningStart),
                    returnTime: current.extras?.return_time || (current.return_window === "evening" ? slots.eveningEnd : slots.morningEnd),
                    days: current.rental_days
                };
                const hold = nextStatus === "waiting_payment" ? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() : null;
                try {
                    const reserved = await applyReservation(supabase, bookingId, period, product, nextStatus, hold, {
                        status: current.status,
                        updated_at: current.updated_at
                    });
                    await tagAudit(supabase, bookingId, userData.user.id, `edge:update`, actionStartedAt);
                    return json({
                        booking: safeBooking(reserved)
                    });
                } catch (reservationError) {
                    if (reservationError instanceof Error && reservationError.message === "inventory_conflict") return json({
                        error: "inventory_conflict"
                    }, 409);
                    if (reservationError instanceof Error && reservationError.message === "booking_edit_conflict") return json({
                        error: "booking_edit_conflict"
                    }, 409);
                    throw reservationError;
                }
            }
            const allowed = nextStatus === "issued" ? [
                "confirmed"
            ] : [
                "pending",
                "waiting_payment",
                "confirmed",
                "issued"
            ];
            if (![
                "issued",
                "declined",
                "cancelled"
            ].includes(nextStatus) || !allowed.includes(current.status)) return json({
                error: "invalid_transition"
            }, 409);
            const now = new Date().toISOString(), patch = {
                status: nextStatus,
                admin_note: cleanAdminNote(body.adminNote, 800) || cleanAdminNote(current.admin_note, 800) || null,
                updated_at: now
            };
            if (nextStatus === "cancelled") {
                const currentExtras = current.extras && typeof current.extras === "object" ? current.extras : {};
                const startMs = new Date(current.start_at || `${current.start_date}T${current.pickup_window === "evening" ? slots.eveningStart : slots.morningStart}:00.000Z`).getTime();
                const hoursBefore = Number.isFinite(startMs) ? Math.max(0, (startMs - Date.now()) / 3600000) : 0;
                const refundable = current.prepayment_paid !== true || hoursBefore >= 72;
                patch.extras = {
                    ...currentExtras,
                    cancellation: {
                        policy_days: 3,
                        cancelled_at: now,
                        hours_before_start: Math.round(hoursBefore * 10) / 10,
                        prepayment_refundable: refundable,
                        prepayment_retained: current.prepayment_paid === true && !refundable ? Math.max(0, Number(current.prepayment_amount || 200)) : 0
                    }
                };
            }
            if (nextStatus === "waiting_payment") patch.hold_expires_at = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
            else patch.hold_expires_at = null;
            if (nextStatus === "confirmed") {
                patch.prepayment_paid = true;
                patch.prepayment_amount = 200;
                patch.prepayment_paid_at = current.prepayment_paid_at || now;
                patch.confirmed_at = current.confirmed_at || now;
            }
            if (nextStatus === "issued") patch.issued_at = current.issued_at || now;
            let statusWrite = supabase.from("vacleaner_bookings").update(patch).eq("id", bookingId).eq("status", current.status);
            statusWrite = current.updated_at == null ? statusWrite.is("updated_at", null) : statusWrite.eq("updated_at", current.updated_at);
            const { data, error: updateError } = await statusWrite.select("*").maybeSingle();
            if (!data && (!updateError || updateError.code === "PGRST116")) return json({
                error: "booking_edit_conflict"
            }, 409);
            if (updateError) throw updateError;
            await tagAudit(supabase, bookingId, userData.user.id, `edge:update`, actionStartedAt);
            if ([
                "cancelled",
                "declined"
            ].includes(nextStatus)) await releaseReferralForCancelledBooking(supabase, bookingId);
            if (nextStatus === "issued") await notifyPeerAdmin(request, supabaseUrl, bookingId, nextStatus, body);
            return json({
                booking: safeBooking(data)
            });
        }
        if (action === "save_finance") {
            const bookingId = String(body.bookingId || "");
            if (!validBookingId(bookingId)) return json({
                error: "invalid_booking"
            }, 400);
            const { data: current, error: currentError } = await supabase.from("vacleaner_bookings").select("*").eq("id", bookingId).single();
            if (currentError || !current) return json({
                error: "invalid_booking"
            }, 404);
            if (current.status === "completed" || current.deposit_returned === true) return json({
                error: "settlement_already_completed"
            }, 409);
            const packetLimit = productUsesPuzzi(String(current.product_code || ""), catalog, defaultCatalog) ? 100 : 0, usedPackets = cleanInt(body.usedPackets, packetLimit);
            const depositAmount = cleanInt(body.depositAmount ?? current.deposit_amount, 100000), depositPaid = body.depositPaid === true || current.deposit_paid === true;
            const currentExtras = current.extras && typeof current.extras === "object" ? current.extras : {};
            const actualProvided = Object.prototype.hasOwnProperty.call(body, "actualDeliveryOutbound") || Object.prototype.hasOwnProperty.call(body, "actualDeliveryReturn") || Object.prototype.hasOwnProperty.call(body, "actualDeliveryRoundTripAmount") || Object.hasOwn(body, "actualDeliveryMileageKm");
            const hasActualDelivery = Boolean(currentExtras.delivery?.actual && typeof currentExtras.delivery.actual === "object");
            if ((actualProvided || hasActualDelivery) && (current.status !== "issued" || current.deposit_returned === true)) return json({
                error: "invalid_actual_delivery_status"
            }, 409);
            const hasFinanceRevision = Object.prototype.hasOwnProperty.call(body, "expectedBookingUpdatedAt");
            if ((actualProvided || hasActualDelivery || hasFinanceRevision) && (typeof current.updated_at !== "string" || !Number.isFinite(Date.parse(current.updated_at)) || body.expectedBookingUpdatedAt !== current.updated_at)) return json({
                error: "booking_edit_conflict"
            }, 409);
            const actualQuote = actualProvided ? returnDeliveryQuote(current, body.actualDeliveryOutbound, body.actualDeliveryReturn, body.actualDeliveryRoundTripAmount) : null;
            if (actualQuote && !actualQuote.ok) return json({
                error: actualQuote.error
            }, 400);
            const zonedDelivery = currentExtras.delivery?.tariff_version === 2;
            const vehicle = body.actualDeliveryVehicle ?? currentExtras.delivery?.actual?.vehicle ?? "anna";
            if (zonedDelivery && actualQuote?.ok && ![
                "anna",
                "vadym"
            ].includes(vehicle)) return json({
                error: "invalid_delivery_vehicle"
            }, 400);
            const mileageEntered = Object.hasOwn(body, "actualDeliveryMileageKm");
            const mileageKm = mileageEntered ? body.actualDeliveryMileageKm : currentExtras.delivery?.actual?.mileage?.km ?? null;
            if (mileageEntered && (!zonedDelivery || !actualQuote?.ok || mileageKm !== null && (typeof mileageKm !== "number" || !Number.isFinite(mileageKm) || mileageKm <= 0 || mileageKm > 1000 || Math.round(mileageKm * 10) / 10 !== mileageKm || !actualQuote.legs))) return json({
                error: "invalid_delivery_mileage"
            }, 400);
            const mileage = zonedDelivery && actualQuote?.ok && actualQuote.legs && mileageKm !== null ? mileageEntered ? {
                km: mileageKm,
                source: "manager_reported",
                actor_id: userData.user.id,
                recorded_at: new Date().toISOString()
            } : currentExtras.delivery?.actual?.mileage ?? null : null;
            const fuelRoute = mileage && actualQuote?.ok ? {
                routeKm: mileage.km / (actualQuote.legs * 2)
            } : currentExtras.delivery?.quote_route;
            const economics = zonedDelivery && actualQuote?.ok ? estimateDeliveryFuel(fuelRoute, actualQuote.legs, vehicle, settingsMap.delivery_fee?.fuel) : null;
            const revisedDeliveryAmount = actualQuote?.ok ? actualQuote.amount : current.delivery_amount;
            const revisedDelivery = actualQuote?.ok ? {
                ...currentExtras.delivery,
                amount: actualQuote.amount,
                round_trip_amount: actualQuote.fullAmount,
                outbound_method: actualQuote.actual.outbound ? "delivery" : "pickup",
                return_method: actualQuote.actual.return ? "pickup" : "return_to_location",
                legs: actualQuote.legs,
                factor: actualQuote.legs / 2,
                trip_multiplier: actualQuote.legs * 2,
                zone: actualQuote.legs ? actualQuote.actual.planned.zone === "pickup" ? "manual" : actualQuote.actual.planned.zone || "snapshot" : "pickup",
                quote_required: false,
                actual: zonedDelivery ? {
                    ...actualQuote.actual,
                    vehicle,
                    mileage,
                    economics: economics ? {
                        ...economics,
                        retainedAfterFuel: actualQuote.amount - economics.fuelCost
                    } : null
                } : actualQuote.actual
            } : null;
            const chargeProvided = Object.prototype.hasOwnProperty.call(body, "manualChargeAmount");
            const manualChargeAmount = cleanInt(chargeProvided ? body.manualChargeAmount : currentExtras?.manual_charge?.amount, 100000);
            const manualChargeReason = cleanText(chargeProvided ? body.manualChargeReason : currentExtras?.manual_charge?.reason, 160);
            if (manualChargeAmount > 0 && !manualChargeReason) return json({
                error: "manual_charge_reason_required"
            }, 400);
            const rawBase = Math.max(0, Number(currentExtras.base_before_discount ?? Number(current.base_amount || 0) + Number(currentExtras?.discount?.amount || 0)) || 0);
            const currentStory = currentExtras?.gifts?.story && typeof currentExtras.gifts.story === "object" ? currentExtras.gifts.story : null;
            const legacyStoryChemistry = currentExtras?.chemistry?.story_mention === true;
            const requestedStoryMention = body.storyMention === true;
            const requestedStoryChoice = [
                "diffuser50",
                "chemistry2"
            ].includes(String(body.storyGiftChoice || "")) ? String(body.storyGiftChoice) : "";
            const homeReset = String(current.product_code || "") === "elite";
            const storyEligible = homeReset || packetLimit > 0 || rawBase >= 1000;
            const actualStoryMention = requestedStoryMention && storyEligible;
            let storyGiftChoice = "";
            if (actualStoryMention) {
                if (homeReset) storyGiftChoice = "chemistry2";
                else if (packetLimit > 0 && rawBase >= 1000) storyGiftChoice = requestedStoryChoice || ([
                    "diffuser50",
                    "chemistry2"
                ].includes(String(currentStory?.choice || "")) ? String(currentStory.choice) : legacyStoryChemistry ? "chemistry2" : "diffuser50");
                else if (packetLimit > 0) storyGiftChoice = "chemistry2";
                else if (rawBase >= 1000) storyGiftChoice = "diffuser50";
            }
            const storyMention = actualStoryMention && storyGiftChoice === "chemistry2" && packetLimit > 0;
            const selectedItems = Array.isArray(currentExtras.selected_items) ? currentExtras.selected_items.map((item)=>{
                const { opened: _opened, ...rest } = item || {};
                return {
                    ...rest,
                    payment_mode: "upfront"
                };
            }) : [];
            const discount = financeDiscountDecision(body, current);
            if (!discount) return json({
                error: "finance_discount_snapshot_invalid"
            }, 409);
            const shouldReleaseReferral = Boolean(!discount.preserved && currentExtras?.referral_reward?.id && discount.referralRewardAmount <= 0);
            const discountedExtras = {
                ...currentExtras,
                ...revisedDelivery ? {
                    delivery: revisedDelivery
                } : {},
                selected_items: selectedItems,
                manual_charge: manualChargeAmount ? {
                    amount: manualChargeAmount,
                    reason: manualChargeReason
                } : null,
                referral_reward: discount.preserved || discount.referralRewardAmount > 0 ? currentExtras?.referral_reward : null,
                discount: discount.discountSnapshot,
                manual_discount: discount.manualSnapshot,
                base_before_discount: rawBase
            };
            const calculationInput = {
                ...current,
                delivery_amount: revisedDeliveryAmount,
                base_amount: discount.baseAmount,
                deposit_amount: depositAmount,
                deposit_paid: depositPaid,
                extras: {
                    ...discountedExtras,
                    chemistry: {
                        used_packets: usedPackets,
                        story_mention: storyMention,
                        price_per_packet: currentExtras.chemistry?.price_per_packet
                    }
                }
            };
            const finance = settlementFromBooking(calculationInput, catalog, defaultCatalog), now = new Date(Math.max(Date.now(), (Date.parse(current.updated_at || "") || 0) + 1)).toISOString();
            const extras = {
                ...discountedExtras,
                gifts: {
                    ...currentExtras.gifts || {},
                    story: actualStoryMention ? {
                        mention: true,
                        eligible: true,
                        choice: storyGiftChoice,
                        scent: storyGiftChoice === "diffuser50" ? currentStory?.scent || null : null
                    } : null
                },
                chemistry: {
                    used_packets: finance.usedPackets,
                    story_mention: finance.storyMention,
                    free_packets: finance.freePackets,
                    paid_packets: finance.paidPackets,
                    price_per_packet: finance.packetPrice,
                    amount: finance.chemistryAmount
                },
                settlement: {
                    ...currentExtras.settlement || {},
                    model: "prepayment_plus_deposit",
                    prepayment_amount: finance.prepaymentAmount,
                    deposit_amount: finance.depositPaid ? finance.securityDeposit : 0,
                    received_amount: finance.receivedAmount,
                    expenses_amount: finance.totalAmount,
                    refund_amount: finance.refundAmount,
                    due_amount: finance.dueAmount,
                    completed: false,
                    completed_at: null,
                    calculated_at: now
                }
            };
            let financeWrite = supabase.from("vacleaner_bookings").update({
                extras,
                ...actualQuote?.ok ? {
                    delivery_amount: revisedDeliveryAmount,
                    fulfillment: actualQuote.legs ? "delivery" : "pickup"
                } : {},
                base_amount: discount.baseAmount,
                extras_amount: finance.totalExtras,
                total_amount: finance.totalAmount,
                deposit_amount: depositAmount,
                deposit_paid: depositPaid,
                deposit_paid_at: depositPaid ? current.deposit_paid_at || now : null,
                issue_payment_amount: 0,
                issue_payment_paid: false,
                issue_payment_paid_at: null,
                updated_at: now
            }).eq("id", bookingId);
            financeWrite = financeWrite.eq("status", current.status);
            financeWrite = current.updated_at == null ? financeWrite.is("updated_at", null) : financeWrite.eq("updated_at", current.updated_at);
            if (typeof current.deposit_returned === "boolean") financeWrite = financeWrite.eq("deposit_returned", current.deposit_returned);
            const { data, error } = await financeWrite.select("*").maybeSingle();
            if (!data && (!error || error.code === "PGRST116")) return json({
                error: "booking_edit_conflict"
            }, 409);
            if (error) throw error;
            if (shouldReleaseReferral) await releaseClaimedReferralReward(supabase, bookingId);
            await tagAudit(supabase, bookingId, userData.user.id, "edge:save_finance", actionStartedAt);
            return json({
                booking: data,
                finance
            });
        }
        if (action === "save_deposit_return") {
            const bookingId = String(body.bookingId || "");
            if (!validBookingId(bookingId)) return json({
                error: "invalid_booking"
            }, 400);
            const { data: current, error: currentError } = await supabase.from("vacleaner_bookings").select("*").eq("id", bookingId).single();
            if (currentError || !current) return json({
                error: "invalid_booking"
            }, 404);
            if (current.status === "completed" || current.deposit_returned === true) {
                const saved = current.extras?.settlement;
                const validAmount = (v)=>typeof v === "number" && Number.isFinite(v) && v >= 0;
                const legacyRetry = current.status === "completed" && current.deposit_returned === true && saved?.completed === true && !current.extras?.delivery?.actual && !Object.hasOwn(body, "expectedFinanceUpdatedAt") && [
                    saved.expenses_amount,
                    saved.received_amount,
                    saved.refund_amount,
                    saved.due_amount
                ].every(validAmount);
                if (!legacyRetry) return json({
                    error: "settlement_already_completed"
                }, 409);
                const finance = {
                    totalAmount: saved.expenses_amount,
                    receivedAmount: saved.received_amount,
                    refundAmount: saved.refund_amount,
                    dueAmount: saved.due_amount
                };
                const confirmation = settlementConfirmation(body, finance);
                if (!confirmation.ok) return json({
                    error: confirmation.error,
                    finance
                }, 409);
                if ((Object.hasOwn(body, "expectedRefundAmount") || Object.hasOwn(body, "expectedDueAmount")) && (body.expectedRefundAmount !== finance.refundAmount || body.expectedDueAmount !== finance.dueAmount)) return json({
                    error: "settlement_mismatch",
                    finance
                }, 409);
                return json({
                    booking: current,
                    finance,
                    alreadyApplied: true
                });
            }
            if (current.deposit_paid !== true) return json({
                error: "deposit_not_received"
            }, 409);
            if (![
                "confirmed",
                "issued"
            ].includes(String(current.status || ""))) return json({
                error: "invalid_transition"
            }, 409);
            const finance = settlementFromBooking(current, catalog, defaultCatalog), confirmation = settlementConfirmation(body, finance);
            if (!confirmation.ok) return json({
                error: confirmation.error,
                finance
            }, 409);
            const amountsConfirmed = Object.prototype.hasOwnProperty.call(body, "expectedRefundAmount") || Object.prototype.hasOwnProperty.call(body, "expectedDueAmount");
            const currentExtras = current.extras && typeof current.extras === "object" ? current.extras : {};
            const hasActualDelivery = Boolean(currentExtras.delivery?.actual && typeof currentExtras.delivery.actual === "object");
            const revisionConfirmed = Object.prototype.hasOwnProperty.call(body, "expectedFinanceUpdatedAt");
            if ((hasActualDelivery || amountsConfirmed) && (body.expectedRefundAmount !== finance.refundAmount || body.expectedDueAmount !== finance.dueAmount)) return json({
                error: "settlement_mismatch",
                finance
            }, 409);
            if ((hasActualDelivery || revisionConfirmed) && (typeof current.updated_at !== "string" || !Number.isFinite(Date.parse(current.updated_at)) || body.expectedFinanceUpdatedAt !== current.updated_at)) return json({
                error: "settlement_mismatch",
                finance
            }, 409);
            if (hasActualDelivery && (current.status !== "issued" || current.deposit_returned === true)) return json({
                error: "invalid_transition",
                finance
            }, 409);
            const now = new Date(Math.max(Date.now(), (Date.parse(current.updated_at || "") || 0) + 1)).toISOString();
            const allocation = equipmentRevenueAllocationSnapshot(current, catalog, now);
            const extras = {
                ...currentExtras,
                ...allocation ? {
                    equipment_revenue_allocation: allocation
                } : {},
                settlement: {
                    ...currentExtras.settlement || {},
                    model: "prepayment_plus_deposit",
                    prepayment_amount: finance.prepaymentAmount,
                    deposit_amount: finance.depositPaid ? finance.securityDeposit : 0,
                    received_amount: finance.receivedAmount,
                    expenses_amount: finance.totalAmount,
                    refund_amount: finance.refundAmount,
                    due_amount: finance.dueAmount,
                    refund_paid: finance.refundAmount > 0 ? confirmation.refundPaid : false,
                    due_paid: finance.dueAmount > 0 ? confirmation.duePaid : false,
                    completed: true,
                    completed_at: now,
                    calculated_at: now
                }
            };
            let settlementWrite = supabase.from("vacleaner_bookings").update({
                extras,
                extras_amount: finance.totalExtras,
                total_amount: finance.totalAmount,
                deposit_returned: true,
                deposit_returned_at: now,
                return_payment_amount: finance.dueAmount,
                return_payment_paid: finance.dueAmount > 0 ? confirmation.duePaid : false,
                return_payment_paid_at: finance.dueAmount > 0 && confirmation.duePaid ? now : null,
                status: "completed",
                completed_at: current.completed_at || now,
                hold_expires_at: null,
                updated_at: now
            }).eq("id", bookingId);
            settlementWrite = settlementWrite.eq("status", current.status);
            settlementWrite = current.updated_at == null ? settlementWrite.is("updated_at", null) : settlementWrite.eq("updated_at", current.updated_at);
            if (typeof current.deposit_returned === "boolean") settlementWrite = settlementWrite.eq("deposit_returned", current.deposit_returned);
            const { data, error } = await settlementWrite.select("*").maybeSingle();
            if (!data && (!error || error.code === "PGRST116")) return json({
                error: "settlement_mismatch",
                finance
            }, 409);
            if (error) throw error;
            await tagAudit(supabase, bookingId, userData.user.id, "edge:save_deposit_return", actionStartedAt);
            await completeReferralForBooking(supabase, data);
            if (current.status !== "completed") await notifyPeerAdmin(request, supabaseUrl, bookingId, "completed", body);
            return json({
                booking: data,
                finance
            });
        }
        return json({
            error: "invalid_action"
        }, 400);
    } catch (error) {
        const message = error instanceof Error ? error.message : "service_error";
        if (message === "inventory_conflict") return json({
            error: "inventory_conflict"
        }, 409);
        if ([
            "invalid_dates",
            "invalid_exact_time",
            "invalid_rental_period"
        ].includes(message)) return json({
            error: message
        }, 400);
        console.error("vacleaner-admin-bookings-v4", message);
        return json({
            error: "service_error"
        }, 500);
    }
});
