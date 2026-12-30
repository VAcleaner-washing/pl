import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";
import { availableReferralReward, claimReferralReward, registerReferralUse, validateFriendReferral } from "./referral.ts";
import webpush from "npm:web-push@3.6.7";
import { VACLEANER_CONFIG, quoteDeliveryZones, resolveConfirmedDeliveryRoute, DEFAULT_CATALOG, DEFAULT_DELIVERY_FEE, DEFAULT_DELIVERY_PRICING, DEFAULT_DEPOSIT_RULES, DEFAULT_SLOTS, rentalDays, isWeekendDeposit, rentalBase, paidDayMoments, slotIndex, exactClock, peakReservedExact } from "./config.deploy.js";
const ADMIN_PRODUCT_LABELS = {
    puzzi: "Kärcher Puzzi",
    puzzi_jimmy: "Puzzi + Jimmy",
    puzzi_abir: "Puzzi + робот",
    sc2: "Kärcher SC 2",
    abir: "Робот ABIR",
    combo: "Puzzi + SC 2",
    general: "Puzzi + SC 2 + Jimmy",
    ideal_windows: "SC 2 + робот",
    puzzi_sc2_abir: "Puzzi + SC 2 + робот",
    elite: "HOME RESET"
};
const adminProductLabel = (code, fallback)=>ADMIN_PRODUCT_LABELS[String(code ?? "")] || String(fallback ?? "Техніка").trim() || "Техніка";
const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200)=>new Response(JSON.stringify(body), {
        status,
        headers: {
            ...cors,
            "Content-Type": "application/json; charset=utf-8"
        }
    });
const defaults = structuredClone(DEFAULT_CATALOG);
const defaultDepositRules = structuredClone(DEFAULT_DEPOSIT_RULES);
const defaultSlots = structuredClone(DEFAULT_SLOTS);
const defaultDeliveryFee = Number(DEFAULT_DELIVERY_FEE) || 250;
const defaultDeliveryPricing = structuredClone(DEFAULT_DELIVERY_PRICING);
const cleanText = (value, max)=>typeof value === "string" ? value.trim().replace(/[<>]/g, "").slice(0, max) : "";
const normalizePhone = (value)=>{
    const digits = String(value ?? "").replace(/\D/g, "");
    if (digits.length === 10 && digits.startsWith("0")) return `+38${digits}`;
    if (digits.length === 12 && digits.startsWith("380")) return `+${digits}`;
    return "";
};
const isDate = (value)=>typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const requestIp = (req)=>String(req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "unknown").trim();
const sha256 = async (value)=>{
    const bytes = new TextEncoder().encode(`vacleaner-public-v1:${value}`);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte)=>byte.toString(16).padStart(2, "0")).join("");
};
async function consumeRateLimit(db, scope, identity, limit, windowSeconds) {
    const { data, error } = await db.rpc("consume_public_endpoint_rate_limit", {
        p_scope: scope,
        p_ip_hash: await sha256(identity),
        p_limit: limit,
        p_window_seconds: windowSeconds
    });
    if (error) throw error;
    return data === true;
}
function mergeCatalog(value) {
    const out = structuredClone(defaults);
    if (!value || typeof value !== "object") return out;
    const pp = Number(value.puzziPacketPrice);
    if (Number.isFinite(pp) && pp >= 0) out.puzziPacketPrice = pp;
    for (const [code, item] of Object.entries(value.products || {}))if (item && typeof item === "object") out.products[code] = {
        ...out.products[code] || {},
        ...item
    };
    for (const [code, item] of Object.entries(value.extras || {}))if (item && typeof item === "object") out.extras[code] = {
        ...out.extras[code] || {},
        ...item
    };
    return out;
}
function normalizeSlots(value) {
    const out = {
        ...defaultSlots
    };
    if (!value || typeof value !== "object") return out;
    for (const key of [
        "morningStart",
        "morningEnd",
        "eveningStart",
        "eveningEnd"
    ])if (/^\d{2}:\d{2}$/.test(String(value[key] || ""))) out[key] = String(value[key]);
    return out.morningStart < out.morningEnd && out.morningEnd < out.eveningStart && out.eveningStart < out.eveningEnd ? out : {
        ...defaultSlots
    };
}
function normalizeDepositRules(value) {
    const out = structuredClone(defaultDepositRules);
    if (!value || typeof value !== "object") return out;
    for (const key of Object.keys(out)){
        const day = Number(value?.[key]?.day), weekend = Number(value?.[key]?.weekend);
        if (Number.isFinite(day) && day > 0) out[key].day = Math.round(day);
        if (Number.isFinite(weekend) && weekend > 0) out[key].weekend = Math.round(weekend);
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
    const localityPrefix = /^(?:місто|село|селище|смт\.?|[мс]\.)\s+/iu;
    const streetPrefix = /^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа|майдан|набережна|узвіз|алея)\s+/iu;
    const housePattern = /^(.*?)[,\s]+(\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?)$/u;
    const houseOnly = /^\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?$/u;
    const privateDetails = /(?:під[’'ʼ`]?їзд|подъезд|квартир|домофон|орієнтир|телефон|поверх|(?:^|[\s,;])кв\.(?:\s|\d)|\d{6,}|[+@;])/iu;
    const known = [
        "Нижні Млини",
        "Верхні Млини",
        "Розсошенці",
        "Щербані",
        "Горбанівка",
        "Супрунівка",
        "Терешки",
        "Копили",
        "Гора",
        "Мачухи",
        "Тахтаулове",
        "Сем'янівка",
        "Кротенки",
        "Затурине",
        "Вакуленці",
        "Полтава",
        "Poltava",
        "Rozsoshentsi",
        "Shcherbani",
        "Horbanivka"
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
function inferredDeliverySettlement(address, pricing) {
    return parseDeliveryAddress(address).settlement;
}
function deliveryQuote(fulfillment, address, verified, routeDistanceValue, pricing) {
    if (fulfillment !== "delivery") return {
        amount: 0,
        zone: "pickup",
        quoteRequired: false,
        pending: false,
        settlement: "",
        distanceKm: null,
        extraKm: 0
    };
    const base = String(address || "").split(" · ")[0].trim();
    if (!base) return {
        amount: pricing.local,
        zone: "pending",
        quoteRequired: false,
        pending: true,
        settlement: "",
        distanceKm: null,
        extraKm: 0
    };
    const settlement = inferredDeliverySettlement(base, pricing), normalized = normalizeSettlement(settlement);
    const local = (pricing.localSettlements || []).some((item)=>normalizeSettlement(item) === normalized);
    if (local) return {
        amount: pricing.local,
        zone: "local",
        quoteRequired: false,
        pending: false,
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
            pending: false,
            settlement,
            distanceKm,
            extraKm: 0
        };
        return {
            amount: Number(tier.amount) || 0,
            zone: "route_zone",
            quoteRequired: false,
            pending: false,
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
        pending: false,
        settlement,
        distanceKm: Number.isFinite(distanceKm) ? distanceKm : null,
        extraKm: 0
    };
}
async function authoritativeDistanceQuote(supabaseUrl, serviceKey, latValue, lonValue) {
    const lat = latValue == null || latValue === "" ? NaN : Number(latValue), lon = lonValue == null || lonValue === "" ? NaN : Number(lonValue);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    try {
        const response = await fetch(`${supabaseUrl}/functions/v1/vacleaner-address-v1`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "apikey": serviceKey
            },
            body: JSON.stringify({
                action: "quote",
                lat,
                lon
            }),
            signal: AbortSignal.timeout(5500)
        });
        if (!response.ok) return null;
        const data = await response.json();
        const distanceKm = data?.pricingDistanceKm == null || data.pricingDistanceKm === "" ? NaN : Number(data.pricingDistanceKm);
        return Number.isFinite(distanceKm) && distanceKm >= 0 ? {
            distanceKm,
            routeKm: Number(data?.routeKm) || null,
            source: String(data?.distanceSource || "")
        } : null;
    } catch  {
        return null;
    }
}
function depositAmount(code, startDate, returnDate, pickupWindow, returnWindow, rules, catalog) {
    const group = catalog?.products?.[code]?.depositGroup || defaults.products?.[code]?.depositGroup || "oneUnit";
    const source = rules?.[group] || defaultDepositRules[group];
    return Math.max(0, Number(isWeekendDeposit(startDate, returnDate, pickupWindow, returnWindow) ? source.weekend : source.day) || 0);
}
function selectedExtras(value, productCode, catalog) {
    const rows = Array.isArray(value) ? value : [];
    const items = [];
    for (const raw of rows){
        if (!raw || typeof raw !== "object") continue;
        const rawCode = String(raw.code || ""), code = rawCode === "premium_sc2" ? "premium_nozzles" : rawCode;
        const quantity = Math.max(0, Math.min(3, Math.floor(Number(raw.quantity) || 0)));
        const item = Object.hasOwn(catalog?.extras || {}, code) ? catalog.extras[code] : Object.hasOwn(defaults.extras || {}, code) ? defaults.extras[code] : undefined;
        if (!item || item.active === false || quantity < 1) continue;
        const requires = Array.isArray(item.requires) ? item.requires.map(String) : [];
        if (requires.length && !requires.includes(productCode)) continue;
        const unitPrice = Math.max(0, Number(item.price || 0));
        items.push({
            code,
            label: String(item.label || code),
            quantity,
            unitPrice,
            amount: unitPrice * quantity
        });
    }
    return {
        items,
        amount: items.reduce((sum, item)=>sum + item.amount, 0)
    };
}
const loyaltyFor = (completed)=>completed >= 6 ? {
        level: "VIP",
        percent: 10
    } : completed >= 3 ? {
        level: "Regular",
        percent: 5
    } : {
        level: "Start",
        percent: 0
    };
const normalizePromoCode = (value)=>cleanText(value, 32).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
const GIFT_SCENTS = {
    signature_relax: "Signature Relax",
    forbidden_fruit: "Forbidden Fruit",
    doux_moment: "DOUX Moment",
    wild_berry_way: "Wild Berry Way",
    hotel_spring: "Hotel Spring",
    later: "Обрати після підтвердження"
};
const normalizeGiftScent = (value)=>{
    const code = cleanText(value, 40).toLowerCase().replace(/[^a-z0-9_]/g, "");
    return GIFT_SCENTS[code] ? {
        code,
        label: GIFT_SCENTS[code]
    } : {
        code: "later",
        label: GIFT_SCENTS.later
    };
};
function promoDiscountAmount(campaign, rawBase) {
    if (!campaign) return 0;
    const value = Math.max(0, Number(campaign.discount_value || 0));
    return campaign.discount_type === "percent" ? Math.min(rawBase, Math.round(rawBase * Math.min(100, value) / 100)) : Math.min(rawBase, Math.round(value));
}
async function validatePromo(db, args) {
    const code = normalizePromoCode(args.code);
    if (!code) return null;
    const friendReferral = await validateFriendReferral(db, code, args.phone, args.completed);
    if (friendReferral) return friendReferral;
    const { data: promoCode, error: codeError } = await db.from("vacleaner_promo_codes").select("id,campaign_id,code,customer_phone,active,expires_at,usage_limit").ilike("code", code).maybeSingle();
    if (codeError) throw codeError;
    if (!promoCode || !promoCode.active) return {
        valid: false,
        code,
        reason: "invalid_code"
    };
    const { data: campaign, error: campaignError } = await db.from("vacleaner_campaigns").select("*").eq("id", promoCode.campaign_id).maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign || campaign.status !== "active") return {
        valid: false,
        code,
        reason: "campaign_inactive"
    };
    const now = Date.now(), starts = new Date(campaign.starts_at).getTime(), ends = campaign.ends_at ? new Date(campaign.ends_at).getTime() : 0, codeEnds = promoCode.expires_at ? new Date(promoCode.expires_at).getTime() : 0;
    if (Number.isFinite(starts) && starts > now || ends && ends <= now || codeEnds && codeEnds <= now) return {
        valid: false,
        code,
        reason: "expired"
    };
    if (promoCode.customer_phone && !args.phone) return {
        valid: false,
        code,
        reason: "phone_required"
    };
    if (promoCode.customer_phone && promoCode.customer_phone !== args.phone) return {
        valid: false,
        code,
        reason: "customer_mismatch"
    };
    if (Number(args.completed || 0) < Number(campaign.min_completed_orders || 0)) return {
        valid: false,
        code,
        reason: "not_eligible"
    };
    const products = Array.isArray(campaign.allowed_product_codes) ? campaign.allowed_product_codes.map(String) : [];
    if (products.length && !products.includes(args.productCode)) return {
        valid: false,
        code,
        reason: "product_not_eligible"
    };
    const weekdays = Array.isArray(campaign.allowed_weekdays) ? campaign.allowed_weekdays.map(Number) : [];
    if (weekdays.length) {
        const moments = paidDayMoments(args.startDate, args.returnDate, args.pickupWindow, args.returnWindow);
        if (!moments.length || moments.some((item)=>!weekdays.includes(new Date(item.date + "T12:00:00Z").getUTCDay()))) return {
            valid: false,
            code,
            reason: "weekday_not_eligible"
        };
    }
    if (campaign.campaign_type === "return") {
        if (!args.phone || !args.lastCompleted) return {
            valid: false,
            code,
            reason: "not_eligible"
        };
        const dormantDays = Math.max(1, Number(campaign.dormant_days || 180)), cutoff = now - dormantDays * 86400000;
        if (new Date(args.lastCompleted + "T12:00:00Z").getTime() > cutoff) return {
            valid: false,
            code,
            reason: "not_dormant_long_enough"
        };
        const { count: activeCount, error: activeError } = await db.from("vacleaner_bookings").select("id", {
            count: "exact",
            head: true
        }).eq("customer_phone", args.phone).in("status", [
            "waiting_payment",
            "confirmed",
            "issued"
        ]);
        if (activeError) throw activeError;
        if ((activeCount || 0) > 0) return {
            valid: false,
            code,
            reason: "active_booking"
        };
    }
    if (campaign.campaign_type === "personal" && !promoCode.customer_phone) return {
        valid: false,
        code,
        reason: "invalid_personal_code"
    };
    const [{ count: codeUses, error: codeUsesError }, { count: customerUses, error: customerUsesError }, { count: campaignUses, error: campaignUsesError }] = await Promise.all([
        db.from("vacleaner_promo_redemptions").select("id", {
            count: "exact",
            head: true
        }).eq("promo_code_id", promoCode.id),
        args.phone ? db.from("vacleaner_promo_redemptions").select("id", {
            count: "exact",
            head: true
        }).eq("campaign_id", campaign.id).eq("customer_phone", args.phone) : Promise.resolve({
            count: 0,
            error: null
        }),
        db.from("vacleaner_promo_redemptions").select("id", {
            count: "exact",
            head: true
        }).eq("campaign_id", campaign.id)
    ]);
    if (codeUsesError || customerUsesError || campaignUsesError) throw codeUsesError || customerUsesError || campaignUsesError;
    if ((codeUses || 0) >= Number(promoCode.usage_limit || 1)) return {
        valid: false,
        code,
        reason: "used"
    };
    if (args.phone && (customerUses || 0) >= Number(campaign.usage_limit_per_customer || 1)) return {
        valid: false,
        code,
        reason: "used"
    };
    if (campaign.usage_limit_total && (campaignUses || 0) >= Number(campaign.usage_limit_total)) return {
        valid: false,
        code,
        reason: "campaign_limit"
    };
    return {
        valid: true,
        code,
        promoCodeId: promoCode.id,
        campaignId: campaign.id,
        campaignType: campaign.campaign_type,
        campaignName: campaign.name,
        discountType: campaign.discount_type,
        discountValue: Number(campaign.discount_value || 0)
    };
}
function activeBooking(row) {
    if ([
        "confirmed",
        "issued"
    ].includes(String(row.status))) return true;
    return row.status === "waiting_payment" && row.hold_expires_at && new Date(row.hold_expires_at).getTime() > Date.now();
}
function slotMoment(slot) {
    const day = Math.floor(slot / 2);
    return {
        date: new Date(day * 86400000 + 12 * 3600000).toISOString().slice(0, 10),
        window: slot % 2 === 0 ? "morning" : "evening"
    };
}
async function availability(db, product, startDate, returnDate, pickupWindow, returnWindow, slots) {
    const codes = Object.keys(product?.resources || {}), requestStart = slotIndex(startDate, pickupWindow), requestEnd = slotIndex(returnDate, returnWindow);
    if (!codes.length || !Number.isFinite(requestStart) || !Number.isFinite(requestEnd) || requestEnd <= requestStart) return {
        available: false,
        remaining: {},
        nextAvailable: null
    };
    const [{ data: inventory, error: ie }, { data: bookings, error: be }] = await Promise.all([
        db.from("vacleaner_inventory").select("resource_code,capacity").in("resource_code", codes).eq("active", true),
        db.from("vacleaner_bookings").select("id,status,hold_expires_at,start_date,return_date,start_at,end_at,pickup_window,return_window,vacleaner_booking_resources(resource_code,quantity)").in("status", [
            "waiting_payment",
            "confirmed",
            "issued"
        ])
    ]);
    if (ie || be) throw ie ?? be;
    const active = (bookings || []).filter(activeBooking);
    const measure = (startSlot, endSlot)=>{
        const remaining = {};
        let available = true;
        const first = slotMoment(startSlot), last = slotMoment(endSlot);
        const start = exactClock(first.date, first.window === "morning" ? slots.morningStart : slots.eveningStart);
        const end = exactClock(last.date, last.window === "morning" ? slots.morningEnd : slots.eveningEnd);
        for (const code of codes){
            const capacity = Number(inventory?.find((row)=>row.resource_code === code)?.capacity || 0);
            const minimum = Math.max(0, capacity - peakReservedExact(active, code, start, end, slots));
            remaining[code] = minimum;
            if (minimum < Number(product.resources?.[code] || 0)) available = false;
        }
        return {
            available,
            remaining
        };
    };
    const current = measure(requestStart, requestEnd);
    if (current.available) return {
        ...current,
        nextAvailable: null
    };
    const durationSlots = requestEnd - requestStart;
    let nextAvailable = null;
    for(let candidateStart = requestStart + 1; candidateStart <= requestStart + 62; candidateStart += 1){
        const candidateEnd = candidateStart + durationSlots, candidate = measure(candidateStart, candidateEnd);
        if (!candidate.available) continue;
        const start = slotMoment(candidateStart), finish = slotMoment(candidateEnd);
        nextAvailable = {
            startDate: start.date,
            pickupWindow: start.window,
            returnDate: finish.date,
            returnWindow: finish.window
        };
        break;
    }
    return {
        ...current,
        nextAvailable
    };
}
async function notifyTelegram(booking) {
    const token = Deno.env.get("VACLEANER_TELEGRAM_BOT_TOKEN"), chatId = Deno.env.get("VACLEANER_TELEGRAM_CHAT_ID");
    if (!token || !chatId) return;
    const text = [
        `Нова заявка ${booking.booking_code}`,
        adminProductLabel(booking.product_code, booking.product_label),
        `${booking.start_date} → ${booking.return_date}`,
        `${booking.customer_name} · ${booking.customer_phone}`,
        `Орієнтовно: ${booking.total_amount} грн`
    ].join("\n");
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            chat_id: chatId,
            text
        })
    });
}
async function claimDispatch(db, eventKey, bookingId, eventType) {
    const { data, error } = await db.rpc("vacleaner_claim_notification_dispatch", {
        p_event_key: eventKey,
        p_booking_id: bookingId,
        p_event_type: eventType,
        p_lease_seconds: 120
    });
    if (error) throw error;
    return data === true;
}
async function finishDispatch(db, eventKey, delivered) {
    const { error } = await db.rpc("vacleaner_finish_notification_dispatch", {
        p_event_key: eventKey,
        p_delivered: delivered
    });
    if (error) console.warn("notification_dispatch_finish_failed", eventKey, error.message);
}
async function notifyWebPush(db, booking) {
    const [{ data: config }, { data: subs }] = await Promise.all([
        db.from("vacleaner_push_config").select("vapid_public_key,vapid_private_key").eq("singleton", true).maybeSingle(),
        db.from("vacleaner_push_subscriptions").select("id,endpoint,p256dh,auth_key").eq("active", true)
    ]);
    if (!config || !subs?.length) return;
    const eventKey = `public:new:${booking.id}`;
    if (!await claimDispatch(db, eventKey, booking.id, "new_booking")) return;
    webpush.setVapidDetails("https://vacleaner.pp.ua", config.vapid_public_key, config.vapid_private_key);
    const payload = JSON.stringify({
        title: "Нове бронювання VAcleaner",
        body: `${adminProductLabel(booking.product_code, booking.product_label)} · ${booking.start_date} · ${booking.total_amount} грн`,
        tag: String(booking.booking_code),
        data: {
            url: `/admin/bronuvannia/?booking=${booking.id}`,
            bookingId: booking.id
        }
    });
    let delivered = 0;
    try {
        await Promise.allSettled(subs.map(async (sub)=>{
            try {
                await webpush.sendNotification({
                    endpoint: sub.endpoint,
                    keys: {
                        p256dh: sub.p256dh,
                        auth: sub.auth_key
                    }
                }, payload, {
                    TTL: 3600,
                    urgency: "high"
                });
                delivered += 1;
                await db.from("vacleaner_push_subscriptions").update({
                    active: true,
                    last_success_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                }).eq("id", sub.id);
            } catch (error) {
                const code = Number(error.statusCode || 0);
                await db.from("vacleaner_push_subscriptions").update({
                    active: code !== 404 && code !== 410,
                    last_failure_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                }).eq("id", sub.id);
            }
        }));
    } finally{
        await finishDispatch(db, eventKey, delivered > 0);
    }
}
Deno.serve(async (req)=>{
    if (req.method === "OPTIONS") return new Response("ok", {
        headers: cors
    });
    if (req.method !== "POST") return json({
        error: "method_not_allowed"
    }, 405);
    try {
        const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if (!url || !key) return json({
            error: "service_unavailable"
        }, 503);
        const db = createClient(url, key, {
            auth: {
                persistSession: false,
                autoRefreshToken: false
            }
        });
        const body = await req.json();
        const ip = requestIp(req);
        const publicAction = String(body.action || "");
        const phone = normalizePhone(body.customerPhone);
        const clientRequestId = publicAction === "create" && /^[0-9a-f-]{36}$/i.test(String(body.clientRequestId || "")) ? String(body.clientRequestId) : "";
        if (clientRequestId) {
            const { data: prior, error: priorError } = await db.from("vacleaner_bookings").select("id,booking_code,status,customer_phone,total_amount").eq("client_request_id", clientRequestId).maybeSingle();
            if (priorError) throw priorError;
            if (prior) {
                if (normalizePhone(prior.customer_phone) !== phone) return json({
                    error: "idempotency_conflict"
                }, 409);
                return json({
                    success: true,
                    bookingCode: prior.booking_code,
                    status: prior.status,
                    idempotent: true
                }, 200);
            }
        }
        const actionAllowed = await consumeRateLimit(db, `vacleaner-booking-v5:${publicAction || "unknown"}:ip`, ip, publicAction === "create" ? 5 : publicAction === "loyalty_lookup" ? 20 : 120, publicAction === "create" ? 3600 : 900);
        if (!actionAllowed) return json({
            error: "rate_limited"
        }, 429);
        const { data: settings } = await db.from("vacleaner_settings").select("key,value,updated_at").in("key", [
            "catalog",
            "deposit_rules",
            "booking_slots",
            "delivery_fee"
        ]);
        const map = Object.fromEntries((settings || []).map((row)=>[
                row.key,
                row.value
            ]));
        const catalog = mergeCatalog(map.catalog), rules = normalizeDepositRules(map.deposit_rules), slots = normalizeSlots(map.booking_slots), deliveryPricing = normalizeDeliveryPricing(map.delivery_fee);
        if (publicAction === "delivery_quote") {
            if (Deno.env.get("VACLEANER_DELIVERY_ZONES") !== "test") return json({
                error: "delivery_quote_required"
            }, 409);
            const address = cleanText(body.deliveryAddress, 180).split(" · ")[0];
            const route = await resolveConfirmedDeliveryRoute(url, key, address);
            const quote = quoteDeliveryZones(map.delivery_fee?.deliveryZonesV2, route, 2, VACLEANER_CONFIG.deliveryZonesV2);
            return json({
                deliveryQuote: quote
            });
        }
        let completed = 0, lastCompleted = null;
        if ((publicAction === "create" || publicAction === "loyalty_lookup") && phone) {
            const phoneAllowed = await consumeRateLimit(db, `vacleaner-booking-v5:${publicAction}:phone`, phone, publicAction === "create" ? 5 : 10, publicAction === "create" ? 3600 : 900);
            if (!phoneAllowed) return json({
                error: "rate_limited"
            }, 429);
        }
        if (phone) {
            const { data: completedRows, count, error } = await db.from("vacleaner_bookings").select("return_date", {
                count: "exact"
            }).eq("customer_phone", phone).eq("status", "completed").order("return_date", {
                ascending: false
            }).limit(1);
            if (error) throw error;
            completed = count || 0;
            lastCompleted = completedRows?.[0]?.return_date || null;
        }
        const loyalty = loyaltyFor(completed);
        if (body.action === "loyalty_lookup") return json({
            loyalty: {
                ...loyalty,
                completedOrders: completed
            }
        });
        const productCode = cleanText(body.productCode, 40), product = catalog.products?.[productCode];
        if (!product || !Object.hasOwn(defaults.products, productCode) || productCode === "puzzi_jimmy_abir" || product.adminOnly === true || productCode === "puzzi_sc2_abir" && map.catalog?.products?.puzzi_sc2_abir?.adminOnly !== false) return json({
            error: "invalid_product"
        }, 400);
        if (productCode === "puzzi_sc2_abir") {
            const saved = map.catalog.products.puzzi_sc2_abir;
            if ([
                "weekday",
                "weekend",
                "saturdaySunday"
            ].some((k)=>typeof saved[k] !== "number" || !Number.isInteger(saved[k]) || saved[k] < 0 || saved[k] > 100000)) return json({
                error: "invalid_product"
            }, 400);
            Object.assign(product, defaults.products[productCode], {
                weekday: saved.weekday,
                weekend: saved.weekend,
                saturdaySunday: saved.saturdaySunday
            });
            const nozzle = catalog.extras?.premium_nozzles;
            if (nozzle) nozzle.requires = [
                ...new Set([
                    ...defaults.extras.premium_nozzles.requires || [],
                    "puzzi_sc2_abir"
                ])
            ];
        }
        const startDate = body.startDate, returnDate = body.returnDate, pickupWindow = body.pickupWindow === "evening" ? "evening" : "morning", returnWindow = body.returnWindow === "evening" ? "evening" : "morning";
        if (!isDate(startDate) || !isDate(returnDate)) return json({
            error: "invalid_rental_period"
        }, 400);
        const days = rentalDays(startDate, returnDate, pickupWindow, returnWindow);
        if (days < 1 || days > 14) return json({
            error: "invalid_rental_period"
        }, 400);
        const av = await availability(db, product, startDate, returnDate, pickupWindow, returnWindow, slots);
        const selected = selectedExtras(body.extras, productCode, catalog), rawBase = rentalBase(product, startDate, returnDate, pickupWindow, returnWindow);
        const hasPuzzi = Boolean(product.resources?.puzzi);
        const storyGiftEligible = rawBase >= 1000;
        const storyMention = storyGiftEligible && body.storyMention === true;
        const requestedStoryGift = cleanText(body.storyGiftChoice, 24);
        const storyGiftChoice = !storyMention ? "" : productCode === "elite" ? "chemistry2" : !hasPuzzi ? "diffuser50" : [
            "diffuser50",
            "chemistry2"
        ].includes(requestedStoryGift) ? requestedStoryGift : "";
        const storyDiffuserScent = normalizeGiftScent(body.storyDiffuserScent);
        const homeResetDiffuserScent = normalizeGiftScent(body.homeResetDiffuserScent);
        const promo = await validatePromo(db, {
            code: String(body.promoCode || ""),
            phone,
            productCode,
            startDate,
            returnDate,
            pickupWindow,
            returnWindow,
            completed,
            lastCompleted
        });
        const referralReward = phone ? await availableReferralReward(db, phone) : null;
        const loyaltyDiscount = Math.round(rawBase * loyalty.percent / 100), promoDiscount = promo?.valid ? promoDiscountAmount({
            discount_type: promo.discountType,
            discount_value: promo.discountValue
        }, rawBase) : 0;
        const referralCandidateDiscount = referralReward ? Math.min(Math.max(0, rawBase - loyaltyDiscount), Number(referralReward.amount || 150)) : 0;
        const loyaltyReferralBundle = loyaltyDiscount + referralCandidateDiscount;
        const promoApplied = Boolean(promo?.valid && promoDiscount > 0 && (promoDiscount > loyaltyReferralBundle || referralCandidateDiscount > 0 && promoDiscount === loyaltyReferralBundle));
        const primaryDiscount = promoApplied ? promoDiscount : loyaltyDiscount;
        const referralRewardDiscount = !promoApplied ? referralCandidateDiscount : 0;
        const discount = primaryDiscount + referralRewardDiscount;
        const discountSource = promoApplied ? "promo" : referralRewardDiscount && loyaltyDiscount ? "loyalty_referral" : referralRewardDiscount ? "referral_reward" : loyalty.percent ? "loyalty" : "none";
        const fulfillmentForEstimate = body.fulfillment === "delivery" ? "delivery" : body.fulfillment === "pickup" ? "pickup" : "";
        const estimateAddress = fulfillmentForEstimate === "delivery" ? cleanText(body.deliveryAddress, 180) : "";
        const tariffRevision = settings?.find((row)=>row.key === "delivery_fee")?.updated_at ?? null;
        const useZones = Deno.env.get("VACLEANER_DELIVERY_ZONES") === "test" && fulfillmentForEstimate === "delivery";
        const confirmedRoute = useZones ? await resolveConfirmedDeliveryRoute(url, key, estimateAddress) : null;
        const zonedQuote = useZones ? quoteDeliveryZones(map.delivery_fee?.deliveryZonesV2, confirmedRoute, 2, VACLEANER_CONFIG.deliveryZonesV2) : null;
        const delivery = zonedQuote ? {
            ...zonedQuote,
            pending: false,
            settlement: parseDeliveryAddress(estimateAddress).settlement,
            distanceKm: zonedQuote.routeKm,
            extraKm: 0
        } : deliveryQuote(fulfillmentForEstimate, estimateAddress, body.deliveryAddressVerified === true, body.deliveryRouteKm ?? body.deliveryDistanceKm, deliveryPricing);
        const baseAmount = Math.max(0, rawBase - discount), deliveryAmount = delivery.amount, totalAmount = deliveryAmount === null ? null : baseAmount + selected.amount + deliveryAmount;
        const securityDeposit = depositAmount(productCode, startDate, returnDate, pickupWindow, returnWindow, rules, catalog);
        const estimate = {
            ...useZones ? {
                deliveryPolicyVersion: 2,
                deliveryTariffRevision: tariffRevision,
                subtotalAmount: baseAmount + selected.amount
            } : {},
            rentalDays: days,
            baseBeforeDiscount: rawBase,
            baseAmount,
            extrasAmount: selected.amount,
            deliveryAmount,
            deliveryZone: delivery.zone,
            deliveryDistanceKm: delivery.distanceKm,
            deliveryExtraKm: delivery.extraKm,
            deliveryQuoteRequired: delivery.quoteRequired,
            deliveryQuotePending: delivery.pending,
            totalAmount,
            prepaymentAmount: 200,
            loyaltyDiscountAmount: loyaltyDiscount,
            promoDiscountAmount: promoDiscount,
            referralRewardDiscountAmount: referralRewardDiscount,
            discountAmount: discount,
            discountSource,
            promo: promo ? {
                ...promo,
                applied: promoApplied
            } : null,
            referralReward: referralRewardDiscount && referralReward ? {
                id: referralReward.id,
                amount: referralRewardDiscount,
                expiresAt: referralReward.expires_at,
                applied: true
            } : null,
            depositAmount: securityDeposit,
            loyalty: {
                ...loyalty,
                completedOrders: completed
            },
            hasPuzzi,
            storyGiftEligible,
            homeResetGiftIncluded: productCode === "elite",
            storyGiftChoice: storyMention ? storyGiftChoice : "",
            storyChemistryFreePortions: storyMention && storyGiftChoice === "chemistry2" ? 2 : 0
        };
        if (body.action === "availability" || body.action === "promo_lookup") return json({
            ...av,
            estimate
        });
        if (body.action !== "create") return json({
            error: "invalid_action"
        }, 400);
        if (storyMention && hasPuzzi && productCode !== "elite" && !storyGiftChoice) return json({
            error: "gift_choice_required",
            estimate
        }, 400);
        if (body.promoCode && !promo?.valid) return json({
            error: "invalid_promo",
            promo: promo || {
                valid: false,
                reason: "invalid_code"
            },
            estimate
        }, 400);
        if (!av.available) return json({
            error: "not_available",
            ...av,
            estimate
        }, 409);
        const customerName = cleanText(body.customerName, 80), fulfillment = body.fulfillment === "delivery" ? "delivery" : body.fulfillment === "pickup" ? "pickup" : "", address = fulfillment === "delivery" ? cleanText(body.deliveryAddress, 180) : fulfillment === "pickup" ? "Полтава, вул. Європейська, 146Е" : "", addressDetail = fulfillment === "delivery" ? cleanText(body.deliveryAddressDetail, 180) : "";
        if (customerName.length < 2 || !phone || !fulfillment || body.privacyAccepted !== true || fulfillment === "delivery" && address.length < 8) return json({
            error: "invalid_customer_data"
        }, 400);
        let finalDistanceKm = body.deliveryDistanceKm;
        let finalRouteKm = body.deliveryRouteKm != null && body.deliveryRouteKm !== "" && Number.isFinite(Number(body.deliveryRouteKm)) && Number(body.deliveryRouteKm) > 0 ? Number(body.deliveryRouteKm) : null;
        let finalDistanceSource = cleanText(body.deliveryDistanceSource, 24);
        let finalTariff = null;
        if (useZones) {
            const { data: currentFee, error: feeError } = await db.from("vacleaner_settings").select("value,updated_at").eq("key", "delivery_fee").maybeSingle();
            if (feeError || !currentFee?.updated_at) return json({
                error: "delivery_settings_unavailable"
            }, 503);
            const currentQuote = quoteDeliveryZones(currentFee?.value?.deliveryZonesV2, confirmedRoute, 2, VACLEANER_CONFIG.deliveryZonesV2);
            const accepted = body.deliveryQuoteAcceptance;
            if (currentQuote.amount !== zonedQuote?.amount || tariffRevision !== currentFee.updated_at || accepted?.revision !== currentFee.updated_at || accepted?.policyVersion !== 2 || accepted?.address !== address || accepted?.amount !== currentQuote.amount) {
                return json({
                    error: "delivery_quote_changed",
                    estimate: {
                        ...estimate,
                        deliveryTariffRevision: currentFee.updated_at,
                        deliveryAmount: currentQuote.amount,
                        deliveryZone: currentQuote.zone,
                        deliveryQuoteRequired: currentQuote.quoteRequired,
                        totalAmount: currentQuote.amount === null ? null : baseAmount + selected.amount + currentQuote.amount
                    }
                }, 409);
            }
            finalTariff = {
                revision: currentFee.updated_at,
                policy: currentFee.value?.deliveryZonesV2 ?? null
            };
            finalRouteKm = confirmedRoute?.routeKm ?? null;
            finalDistanceKm = finalRouteKm;
            finalDistanceSource = confirmedRoute?.distanceSource ?? "";
        } else if (fulfillment === "delivery" && body.deliveryAddressVerified === true) {
            const normalizedSettlement = normalizeSettlement(inferredDeliverySettlement(address, deliveryPricing));
            const isLocal = (deliveryPricing.localSettlements || []).some((item)=>normalizeSettlement(item) === normalizedSettlement);
            if (!isLocal) {
                const authoritative = await authoritativeDistanceQuote(url, key, body.deliveryLat, body.deliveryLon);
                if (authoritative) {
                    finalDistanceKm = authoritative.distanceKm;
                    finalRouteKm = authoritative.routeKm;
                    finalDistanceSource = authoritative.source || "server";
                }
            }
        }
        const finalDelivery = useZones ? delivery : deliveryQuote(fulfillment, address, body.deliveryAddressVerified === true, finalRouteKm ?? finalDistanceKm, deliveryPricing);
        const finalDeliveryAmount = finalDelivery.amount ?? 0;
        const finalTotalAmount = baseAmount + selected.amount + finalDeliveryAmount;
        const chemistry = hasPuzzi ? [
            {
                code: "carpet_chemistry_kit",
                label: "Хімія для Puzzi · 8 запечатаних порцій · оплата після повернення лише за використані",
                quantity: 8,
                unitPrice: 0,
                amount: 0
            },
            ...storyMention && storyGiftChoice === "chemistry2" ? [
                {
                    code: "story_mention_bonus",
                    label: "Сторіс-бонус · 2 використані порції Puzzi безкоштовно",
                    quantity: 1,
                    unitPrice: 0,
                    amount: 0
                }
            ] : []
        ] : [];
        const giftItems = [
            ...storyMention && storyGiftChoice === "diffuser50" ? [
                {
                    code: "story_mention_bonus_diffuser_50",
                    label: `Сторіс-бонус · аромадифузор VA HOME 50 мл · ${storyDiffuserScent.label}`,
                    quantity: 1,
                    unitPrice: 0,
                    amount: 0
                }
            ] : [],
            ...productCode === "elite" ? [
                {
                    code: "home_reset_diffuser_gift",
                    label: `HOME RESET · аромадифузор VA HOME Entry · ${homeResetDiffuserScent.label}`,
                    quantity: 1,
                    unitPrice: 0,
                    amount: 0
                }
            ] : []
        ];
        const discountPercent = discountSource === "promo" && promo?.discountType === "percent" ? Number(promo.discountValue || 0) : [
            "loyalty",
            "loyalty_referral"
        ].includes(discountSource) ? loyalty.percent : 0;
        const extras = {
            items: [
                ...selected.items,
                ...chemistry,
                ...giftItems
            ],
            delivery: {
                ...zonedQuote && finalTariff ? {
                    tariff_version: 2,
                    quote_id: crypto.randomUUID(),
                    tariff_revision: finalTariff.revision,
                    quote_policy: finalTariff.policy,
                    canonical_address: confirmedRoute?.canonicalAddress ?? null,
                    calculated_at: new Date().toISOString(),
                    round_trip_amount: zonedQuote.fullCycleAmount,
                    quote_route: confirmedRoute,
                    outbound_method: "delivery",
                    return_method: "pickup",
                    legs: 2,
                    factor: 1,
                    trip_multiplier: 4
                } : {},
                zone: finalDelivery.zone,
                quote_required: finalDelivery.quoteRequired,
                verified: useZones ? confirmedRoute?.verified === true : body.deliveryAddressVerified === true,
                settlement: finalDelivery.settlement,
                amount: finalDeliveryAmount,
                pricing_distance_km: finalDelivery.distanceKm,
                extra_km: finalDelivery.extraKm,
                route_km: finalRouteKm,
                distance_source: finalDistanceSource || null
            },
            selected_items: selected.items.map((item)=>({
                    code: item.code,
                    label: item.label,
                    price: item.unitPrice * item.quantity,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    payment_mode: "upfront"
                })),
            selected_items_amount: selected.amount,
            gifts: {
                story: storyMention ? {
                    mention: true,
                    eligible: true,
                    choice: storyGiftChoice,
                    scent: storyGiftChoice === "diffuser50" ? storyDiffuserScent : null
                } : null,
                home_reset: productCode === "elite" ? {
                    included: true,
                    scent: homeResetDiffuserScent
                } : null
            },
            loyalty: {
                ...loyalty,
                completed_orders: completed
            },
            discount: {
                source: discountSource,
                percent: discountPercent,
                amount: discount,
                loyalty_amount: promoApplied ? 0 : loyaltyDiscount,
                referral_reward_amount: referralRewardDiscount,
                primary_amount: primaryDiscount
            },
            promo: promo?.valid ? {
                code: promo.code,
                campaign_id: promo.campaignId || null,
                campaign_name: promo.campaignName,
                campaign_type: promo.campaignType,
                discount_type: promo.discountType,
                discount_value: promo.discountValue,
                kind: promo.kind || "campaign",
                referrer_phone: promo.referrerPhone || null,
                applied: promoApplied
            } : null,
            referral_friend: promoApplied && promo?.kind === "referral_friend" ? {
                code: promo.code,
                referrer_phone: promo.referrerPhone,
                discount_amount: promoDiscount
            } : null,
            referral_reward: referralRewardDiscount && referralReward ? {
                id: referralReward.id,
                amount: referralRewardDiscount,
                expires_at: referralReward.expires_at,
                applied: true
            } : null,
            base_before_discount: rawBase
        };
        const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase(), bookingCode = `VAC-${startDate.replaceAll("-", "").slice(2)}-${suffix}`;
        const pickupTime = pickupWindow === "morning" ? slots.morningStart : slots.eveningStart, returnTime = returnWindow === "morning" ? slots.morningEnd : slots.eveningEnd;
        const { data: booking, error } = await db.from("vacleaner_bookings").insert({
            booking_code: bookingCode,
            product_code: productCode,
            product_label: product.label || productCode,
            start_date: startDate,
            return_date: returnDate,
            start_at: `${startDate}T${pickupTime}:00.000Z`,
            end_at: `${returnDate}T${returnTime}:00.000Z`,
            pickup_window: pickupWindow,
            return_window: returnWindow,
            rental_days: days,
            fulfillment,
            fulfillment_address: address,
            fulfillment_address_detail: addressDetail || null,
            customer_name: customerName,
            customer_phone: phone,
            customer_telegram: cleanText(body.customerTelegram, 80) || null,
            customer_instagram: cleanText(body.customerInstagram, 80).replace(/^@/, "") || null,
            preferred_contact: [
                "phone",
                "telegram",
                "instagram"
            ].includes(String(body.preferredContact || "")) ? String(body.preferredContact) : null,
            customer_comment: cleanText(body.customerComment, 800) || null,
            extras,
            base_amount: baseAmount,
            extras_amount: selected.amount,
            delivery_amount: finalDeliveryAmount,
            total_amount: finalTotalAmount,
            prepayment_amount: 200,
            prepayment_paid: false,
            deposit_amount: securityDeposit,
            deposit_paid: false,
            deposit_returned: false,
            status: "pending",
            source: "vacleaner_website",
            client_request_id: clientRequestId || null
        }).select("*").single();
        if (error || !booking) {
            if (error?.message === "delivery_quote_changed") return json({
                error: "delivery_quote_refresh_required"
            }, 409);
            if (clientRequestId && String(error?.code || "") === "23505") {
                const { data: prior } = await db.from("vacleaner_bookings").select("booking_code,status,customer_phone").eq("client_request_id", clientRequestId).maybeSingle();
                if (prior && normalizePhone(prior.customer_phone) === phone) return json({
                    success: true,
                    bookingCode: prior.booking_code,
                    status: prior.status,
                    idempotent: true
                }, 200);
            }
            throw error || new Error("insert_failed");
        }
        const resources = Object.entries(product.resources || {}).map(([resource_code, quantity])=>({
                booking_id: booking.id,
                resource_code,
                quantity: Number(quantity || 0)
            })).filter((row)=>row.quantity > 0);
        const { error: resourceError } = await db.from("vacleaner_booking_resources").insert(resources);
        if (resourceError) {
            await db.from("vacleaner_bookings").delete().eq("id", booking.id);
            throw resourceError;
        }
        const now = new Date().toISOString();
        const telegram = cleanText(body.customerTelegram, 80), instagram = cleanText(body.customerInstagram, 80).replace(/^@/, "");
        const preferredContact = [
            "phone",
            "telegram",
            "instagram"
        ].includes(String(body.preferredContact || "")) ? String(body.preferredContact) : "phone";
        const profilePatch = {
            name: customerName,
            preferred_contact: preferredContact,
            updated_at: now
        };
        if (telegram) profilePatch.telegram = telegram;
        if (instagram) profilePatch.instagram = instagram;
        if (fulfillment === "delivery" && address) {
            profilePatch.address = address;
            profilePatch.address_detail = addressDetail || null;
        }
        const { data: existingCustomer, error: customerReadError } = await db.from("vacleaner_customers").select("phone").eq("phone", phone).maybeSingle();
        if (customerReadError) {
            await db.from("vacleaner_bookings").delete().eq("id", booking.id);
            throw customerReadError;
        }
        const customerWrite = existingCustomer ? db.from("vacleaner_customers").update(profilePatch).eq("phone", phone) : db.from("vacleaner_customers").insert({
            phone,
            ...profilePatch,
            telegram: telegram || null,
            instagram: instagram || null,
            preferred_contact: preferredContact,
            address: fulfillment === "delivery" ? address || null : null,
            address_detail: fulfillment === "delivery" ? addressDetail || null : null,
            created_at: now
        });
        const { error: customerError } = await customerWrite;
        if (customerError) {
            await db.from("vacleaner_bookings").delete().eq("id", booking.id);
            throw customerError;
        }
        if (promoApplied && promo?.kind === "referral_friend") {
            try {
                await registerReferralUse(db, {
                    code: promo.code,
                    referrerPhone: promo.referrerPhone,
                    referredPhone: phone,
                    bookingId: booking.id
                });
            } catch (referralError) {
                await db.from("vacleaner_booking_resources").delete().eq("booking_id", booking.id);
                await db.from("vacleaner_bookings").delete().eq("id", booking.id);
                return json({
                    error: referralError instanceof Error ? referralError.message : "referral_unavailable",
                    promo: {
                        ...promo,
                        valid: false,
                        reason: "referral_already_used"
                    }
                }, 409);
            }
        }
        if (referralRewardDiscount && referralReward?.id) {
            try {
                await claimReferralReward(db, referralReward.id, booking.id);
            } catch  {
                await db.from("vacleaner_booking_resources").delete().eq("booking_id", booking.id);
                await db.from("vacleaner_bookings").delete().eq("id", booking.id);
                return json({
                    error: "referral_reward_unavailable"
                }, 409);
            }
        }
        if (promoApplied && promo?.promoCodeId && promo?.campaignId) {
            const { error: promoError } = await db.rpc("vacleaner_redeem_promo", {
                p_promo_code_id: promo.promoCodeId,
                p_campaign_id: promo.campaignId,
                p_booking_id: booking.id,
                p_customer_phone: phone,
                p_discount_amount: discount,
                p_base_before_discount: rawBase
            });
            if (promoError) {
                await db.from("vacleaner_booking_resources").delete().eq("booking_id", booking.id);
                await db.from("vacleaner_bookings").delete().eq("id", booking.id);
                return json({
                    error: "promo_unavailable",
                    promo: {
                        ...promo,
                        valid: false,
                        reason: "used_or_expired"
                    }
                }, 409);
            }
        }
        await Promise.allSettled([
            notifyTelegram(booking),
            notifyWebPush(db, booking)
        ]);
        return json({
            success: true,
            bookingCode,
            status: "pending",
            estimate,
            loyalty: {
                ...loyalty,
                completedOrders: completed
            },
            promo: estimate.promo,
            telegramText: `Вітаю! Створив(ла) заявку ${bookingCode} на ${product.label}. Прошу підтвердити дату.`
        }, 201);
    } catch (error) {
        console.error("vacleaner-booking-v5", error instanceof Error ? error.message : error);
        return json({
            error: "service_error"
        }, 500);
    }
});
