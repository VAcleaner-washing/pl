import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";
import { DEFAULT_CATALOG, DEFAULT_DELIVERY_FEE, DEFAULT_DELIVERY_PRICING, DEFAULT_DEPOSIT_RULES, DEFAULT_SLOTS, normalizeDeliveryZones, VACLEANER_CONFIG, VACLEANER_RELEASE_VERSION } from "./config.deploy.js";
const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Cache-Control": "no-store"
};
const json = (body, status = 200)=>new Response(JSON.stringify(body), {
        status,
        headers: {
            ...cors,
            "Content-Type": "application/json; charset=utf-8"
        }
    });
const defaultSlots = structuredClone(DEFAULT_SLOTS);
const defaultDeliveryFee = Number(DEFAULT_DELIVERY_FEE) || 250;
const defaultDeliveryPricing = structuredClone(DEFAULT_DELIVERY_PRICING);
const defaultDepositRules = structuredClone(DEFAULT_DEPOSIT_RULES);
const defaultCatalog = structuredClone(DEFAULT_CATALOG);
const defaultEquipmentBaselines = {
    puzzi: {
        qty: 2,
        unitCost: 0
    },
    sc2: {
        qty: 2,
        unitCost: 0
    },
    jimmy: {
        qty: 2,
        unitCost: 0
    },
    abir: {
        qty: 2,
        unitCost: 0
    }
};
const defaultCityCars = [
    {
        id: "vadym",
        label: "Passat CC",
        fuelType: "petrol",
        consumptionL100: 11
    },
    {
        id: "anna",
        label: "Fiesta",
        fuelType: "lpg",
        consumptionL100: 10
    }
];
const validTime = (v)=>typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
const num = (v)=>{
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n) : null;
};
const cleanLabel = (v, max = 140)=>String(v ?? "").replace(/[<>]/g, "").trim().slice(0, max);
function normSlots(v) {
    if (!v || typeof v !== "object") return defaultSlots;
    const s = {
        morningStart: String(v.morningStart ?? defaultSlots.morningStart),
        morningEnd: String(v.morningEnd ?? defaultSlots.morningEnd),
        eveningStart: String(v.eveningStart ?? defaultSlots.eveningStart),
        eveningEnd: String(v.eveningEnd ?? defaultSlots.eveningEnd)
    };
    if (!Object.values(s).every(validTime) || !(s.morningStart < s.morningEnd && s.morningEnd < s.eveningStart && s.eveningStart < s.eveningEnd)) return null;
    return s;
}
function normDepositRules(v) {
    if (!v || typeof v !== "object") return defaultDepositRules;
    const out = structuredClone(defaultDepositRules);
    for (const group of Object.keys(out)){
        const day = num(v?.[group]?.day);
        const weekend = num(v?.[group]?.weekend);
        if (day === null || weekend === null) return null;
        out[group] = {
            day,
            weekend
        };
    }
    return out;
}
function normCatalog(v, includeAdmin = false, writing = false, publicActive = false) {
    const out = structuredClone(defaultCatalog);
    const canonical = out.products.puzzi_sc2_abir;
    delete out.products.puzzi_sc2_abir;
    delete out.products.puzzi_jimmy_abir;
    out.extras.premium_nozzles.requires = (out.extras.premium_nozzles.requires || []).filter((code)=>code !== "puzzi_sc2_abir" && code !== "puzzi_jimmy_abir");
    const premium = v?.products?.puzzi_sc2_abir;
    if (premium && (writing || includeAdmin || premium.adminOnly === false)) {
        if (!canonical || [
            "weekday",
            "weekend",
            "saturdaySunday"
        ].some((k)=>typeof premium[k] !== "number" || !Number.isInteger(premium[k]) || num(premium[k]) === null)) return null;
        out.products.puzzi_sc2_abir = {
            ...canonical,
            adminOnly: writing ? !publicActive : premium.adminOnly !== false
        };
        out.extras.premium_nozzles.requires.push("puzzi_sc2_abir");
    }
    if (!v || typeof v !== "object") return out;
    for (const k of Object.keys(out.products)){
        const src = v.products?.[k];
        if (!src) continue;
        const wd = num(src.weekday), we = num(src.weekend), ss = src.saturdaySunday === undefined ? undefined : num(src.saturdaySunday);
        if (wd === null || we === null || src.saturdaySunday !== undefined && ss === null) return null;
        out.products[k] = {
            ...out.products[k],
            weekday: wd,
            weekend: we,
            ...ss !== undefined ? {
                saturdaySunday: ss
            } : {}
        };
    }
    for (const k of Object.keys(out.extras)){
        const p = num(v.extras?.[k]?.price);
        if (p !== null) out.extras[k].price = p;
    }
    const pp = num(v.puzziPacketPrice);
    if (pp !== null) out.puzziPacketPrice = pp;
    return out;
}
function normEquipmentBaselines(v) {
    const source = v && typeof v === "object" ? v : {};
    const out = structuredClone(defaultEquipmentBaselines);
    for (const key of Object.keys(out)){
        const qty = num(source?.[key]?.qty ?? out[key].qty);
        const unitCost = num(source?.[key]?.unitCost ?? source?.[key]?.unit_price ?? out[key].unitCost);
        if (qty === null || unitCost === null || qty > 100) return null;
        out[key] = {
            qty,
            unitCost,
            total: qty * unitCost
        };
    }
    return out;
}
function hasConfirmedDeliveryFuel(fuel) {
    const valid = (n)=>typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 1000;
    if (!fuel || ![
        fuel.petrolPerL,
        fuel.lpgPerL,
        fuel.consumptionL100
    ].every(valid) || fuel.tripMultiplier !== 4 || !Array.isArray(fuel.cityCars) || fuel.cityCars.length !== 2) return false;
    return [
        [
            "vadym",
            "petrol"
        ],
        [
            "anna",
            "lpg"
        ]
    ].every(([id, type])=>fuel.cityCars.filter((car)=>car?.id === id && car.fuelType === type && valid(car.consumptionL100)).length === 1);
}
function sameConfirmedDeliveryFuel(a, b) {
    return hasConfirmedDeliveryFuel(a) && hasConfirmedDeliveryFuel(b) && a.petrolPerL === b.petrolPerL && a.lpgPerL === b.lpgPerL && a.consumptionL100 === b.consumptionL100 && a.tripMultiplier === b.tripMultiplier && a.cityCars.every((car)=>b.cityCars.some((prior)=>car.id === prior.id && car.fuelType === prior.fuelType && car.consumptionL100 === prior.consumptionL100));
}
function normDeliveryPricing(v) {
    const source = v && typeof v === "object" ? v : {
        local: v
    };
    const local = num(source?.local ?? source?.amount ?? source);
    if (local === null) return null;
    const defaultZones = Array.isArray(defaultDeliveryPricing.zones) && defaultDeliveryPricing.zones.length ? defaultDeliveryPricing.zones : [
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
    const rawZones = Array.isArray(source?.zones) && source.zones.length ? source.zones : defaultZones;
    const zones = rawZones.map((row)=>({
            maxKm: num(row?.maxKm),
            amount: num(row?.amount)
        })).filter((row)=>row.maxKm !== null && row.amount !== null && row.maxKm > 0 && row.amount > 0).sort((a, b)=>a.maxKm - b.maxKm);
    if (!zones.length) return null;
    for(let i = 1; i < zones.length; i++)if (zones[i].maxKm <= zones[i - 1].maxKm) return null;
    const maxRouteKm = num(source?.maxRouteKm ?? zones[zones.length - 1].maxKm);
    if (maxRouteKm === null || maxRouteKm < zones[zones.length - 1].maxKm) return null;
    const fuelSource = source?.fuel && typeof source.fuel === "object" ? source.fuel : {};
    const rawCars = Array.isArray(fuelSource.cityCars) && fuelSource.cityCars.length ? fuelSource.cityCars : defaultCityCars;
    const cityCars = rawCars.slice(0, 4).map((car, index)=>{
        const id = cleanLabel(car?.id, 40) || defaultCityCars[index]?.id || `car_${index + 1}`;
        const canonical = defaultCityCars.find((item)=>item.id === id);
        return {
            id,
            label: canonical?.label || cleanLabel(car?.label, 80) || `Авто ${index + 1}`,
            fuelType: canonical?.fuelType || (car?.fuelType === "lpg" || id === "anna" ? "lpg" : "petrol"),
            consumptionL100: Number(car?.consumptionL100 ?? canonical?.consumptionL100 ?? defaultCityCars[index]?.consumptionL100 ?? 10)
        };
    });
    const fuel = {
        petrolPerL: Number(fuelSource.petrolPerL ?? defaultDeliveryPricing.fuel?.petrolPerL ?? 83),
        lpgPerL: Number(fuelSource.lpgPerL ?? defaultDeliveryPricing.fuel?.lpgPerL ?? 45),
        consumptionL100: Number(fuelSource.consumptionL100 ?? defaultDeliveryPricing.fuel?.consumptionL100 ?? 7),
        tripMultiplier: 4,
        cityCars
    };
    if (![
        fuel.petrolPerL,
        fuel.lpgPerL,
        fuel.consumptionL100,
        ...cityCars.map((car)=>car.consumptionL100)
    ].every((x)=>Number.isFinite(x) && x > 0 && x <= 1000)) return null;
    const savedZones = source.deliveryZonesV2;
    const deliveryZonesV2 = savedZones === undefined ? undefined : normalizeDeliveryZones(savedZones, VACLEANER_CONFIG.deliveryZonesV2);
    if (savedZones !== undefined && !deliveryZonesV2) return null;
    return {
        ...deliveryZonesV2 ? {
            deliveryZonesV2
        } : {},
        local,
        zones,
        maxRouteKm,
        distanceBasis: "route_one_way",
        originLabel: cleanLabel(source?.originLabel, 140) || "Європейська, 146Е",
        localSettlements: Array.isArray(defaultDeliveryPricing.localSettlements) ? [
            ...defaultDeliveryPricing.localSettlements
        ] : [
            "Полтава",
            "Розсошенці",
            "Щербані",
            "Горбанівка"
        ],
        outsideZone: "agreement",
        fuel
    };
}
function normDeliveryFee(v) {
    return normDeliveryPricing(v)?.local ?? null;
}
Deno.serve(async (req)=>{
    if (req.method === "OPTIONS") return new Response("ok", {
        headers: cors
    });
    const url = Deno.env.get("SUPABASE_URL"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !service) return json({
        error: "service_unavailable"
    }, 503);
    const db = createClient(url, service, {
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    });
    if (req.method === "GET") {
        const requireAdmin = new URL(req.url).searchParams.get("scope") === "admin";
        const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
        let includeAdmin = false;
        if (requireAdmin && !token) return json({
            error: "unauthorized"
        }, 401);
        if (token) {
            const { data: userData, error } = await db.auth.getUser(token);
            if (!error && userData?.user) {
                const { data: admin, error: adminError } = await db.from("admin_users").select("user_id").eq("user_id", userData.user.id).maybeSingle();
                if (requireAdmin && adminError) return json({
                    error: "settings_read_failed"
                }, 503);
                includeAdmin = !!admin;
                if (requireAdmin && !includeAdmin) return json({
                    error: "forbidden"
                }, 403);
            } else if (requireAdmin) return json({
                error: "unauthorized"
            }, 401);
        }
        const { data, error: readError } = await db.from("vacleaner_settings").select("key,value,updated_at").in("key", [
            "booking_slots",
            "catalog",
            "deposit_rules",
            "delivery_fee",
            "equipment_baselines"
        ]);
        const map = Object.fromEntries((data ?? []).map((x)=>[
                x.key,
                x.value
            ]));
        const catalog = normCatalog(map.catalog, includeAdmin);
        if (requireAdmin && (readError || !catalog?.products?.puzzi_sc2_abir)) return json({
            error: "settings_read_failed"
        }, 503);
        const configuredDelivery = normDeliveryPricing(map.delivery_fee);
        if (map.delivery_fee?.deliveryZonesV2 !== undefined && !configuredDelivery) return json({
            error: "invalid_delivery_policy"
        }, 503);
        const normalizedDelivery = configuredDelivery ?? normDeliveryPricing(defaultDeliveryPricing) ?? defaultDeliveryPricing;
        const testZonesEnabled = Deno.env.get("VACLEANER_DELIVERY_ZONES") === "test";
        return json({
            ...testZonesEnabled ? {
                deliveryPolicy: {
                    ...configuredDelivery?.deliveryZonesV2 ?? {
                        policyVersion: 2,
                        unavailable: true
                    },
                    revision: data?.find((row)=>row.key === "delivery_fee")?.updated_at ?? null
                }
            } : {},
            slots: normSlots(map.booking_slots) ?? defaultSlots,
            catalog: catalog ?? normCatalog(null),
            ...requireAdmin ? {
                settingsScope: "admin",
                deliveryFuelConfirmed: !!configuredDelivery && hasConfirmedDeliveryFuel(map.delivery_fee?.fuel)
            } : {},
            depositRules: normDepositRules(map.deposit_rules) ?? defaultDepositRules,
            deliveryPricing: includeAdmin ? normalizedDelivery : {
                local: normalizedDelivery.local,
                zones: normalizedDelivery.zones,
                localSettlements: normalizedDelivery.localSettlements,
                maxRouteKm: normalizedDelivery.maxRouteKm,
                distanceBasis: normalizedDelivery.distanceBasis,
                outsideZone: normalizedDelivery.outsideZone
            },
            deliveryFee: normalizedDelivery.local ?? defaultDeliveryFee,
            equipmentBaselines: map.equipment_baselines ? normEquipmentBaselines(map.equipment_baselines) : null,
            version: VACLEANER_RELEASE_VERSION
        });
    }
    if (req.method !== "POST") return json({
        error: "method_not_allowed"
    }, 405);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({
        error: "unauthorized"
    }, 401);
    const { data: userData, error: userError } = await db.auth.getUser(token);
    if (userError || !userData.user) return json({
        error: "unauthorized"
    }, 401);
    const { data: admin } = await db.from("admin_users").select("user_id").eq("user_id", userData.user.id).maybeSingle();
    if (!admin) return json({
        error: "forbidden"
    }, 403);
    const body = await req.json().catch(()=>({}));
    const rows = [];
    const response = {};
    if (body.slots !== undefined) {
        const slots = normSlots(body.slots);
        if (!slots) return json({
            error: "invalid_slots"
        }, 400);
        rows.push({
            key: "booking_slots",
            value: slots,
            updated_at: new Date().toISOString()
        });
        response.slots = slots;
    }
    if (body.catalog !== undefined) {
        const { data: persistedRows, error: persistedError } = await db.from("vacleaner_settings").select("key,value").in("key", [
            "catalog"
        ]);
        if (persistedError) return json({
            error: "settings_read_failed"
        }, 503);
        const persistedCatalog = persistedRows?.find((row)=>row.key === "catalog")?.value;
        const catalog = normCatalog(body.catalog, true, true, persistedCatalog?.products?.puzzi_sc2_abir?.adminOnly === false);
        if (!catalog) return json({
            error: "invalid_catalog"
        }, 400);
        rows.push({
            key: "catalog",
            value: catalog,
            updated_at: new Date().toISOString()
        });
        response.catalog = catalog;
    }
    if (body.depositRules !== undefined) {
        const depositRules = normDepositRules(body.depositRules);
        if (!depositRules) return json({
            error: "invalid_deposit_rules"
        }, 400);
        rows.push({
            key: "deposit_rules",
            value: depositRules,
            updated_at: new Date().toISOString()
        });
        response.depositRules = depositRules;
    }
    if (body.deliveryZonesV2 !== undefined) {
        if (Deno.env.get("VACLEANER_DELIVERY_ZONES") !== "test" || Object.keys(body).some((key)=>![
                "deliveryZonesV2",
                "deliveryOperations"
            ].includes(key))) return json({
            error: "invalid_delivery_policy"
        }, 400);
        const policy = normalizeDeliveryZones(body.deliveryZonesV2, VACLEANER_CONFIG.deliveryZonesV2);
        if (!policy) return json({
            error: "invalid_delivery_policy"
        }, 400);
        const { data: previous, error: previousError } = await db.from("vacleaner_settings").select("value,updated_at").eq("key", "delivery_fee").maybeSingle();
        if (previousError || !previous || typeof previous.value !== "object" || !previous.value) return json({
            error: "settings_read_failed"
        }, 503);
        const operations = body.deliveryOperations;
        if (operations !== undefined && (!operations || typeof operations !== "object" || Object.keys(operations).some((key)=>![
                "fuel",
                "fuelConfirmed"
            ].includes(key)) || !operations.fuel)) return json({
            error: "invalid_delivery_operations"
        }, 400);
        const explicitFuel = operations?.fuelConfirmed === true;
        if (operations && !explicitFuel && !sameConfirmedDeliveryFuel(operations.fuel, previous.value.fuel)) return json({
            error: "delivery_fuel_confirmation_required"
        }, 409);
        if (explicitFuel && !hasConfirmedDeliveryFuel(operations.fuel)) return json({
            error: "invalid_delivery_operations"
        }, 400);
        const merged = {
            ...previous.value,
            deliveryZonesV2: policy,
            ...explicitFuel ? {
                fuel: operations.fuel
            } : {}
        };
        const normalized = normDeliveryPricing(merged);
        if (!normalized) return json({
            error: "invalid_delivery_fee"
        }, 400);
        const { data: saved, error: writeError } = await db.from("vacleaner_settings").update({
            value: {
                ...merged,
                ...explicitFuel ? {
                    fuel: normalized.fuel
                } : {}
            },
            updated_at: new Date().toISOString()
        }).eq("key", "delivery_fee").eq("updated_at", previous.updated_at).eq("value", JSON.stringify(previous.value)).select("value").maybeSingle();
        if (writeError) return json({
            error: "save_failed"
        }, 500);
        if (!saved) return json({
            error: "delivery_settings_conflict"
        }, 409);
        return json({
            deliveryPolicy: saved.value.deliveryZonesV2,
            deliveryPricing: normDeliveryPricing(saved.value)
        });
    }
    if (body.deliveryPricing !== undefined || body.deliveryFee !== undefined) {
        const { data: current, error: deliveryReadError } = await db.from("vacleaner_settings").select("value,updated_at").eq("key", "delivery_fee").maybeSingle();
        if (deliveryReadError) return json({
            error: "settings_read_failed"
        }, 503);
        if (Deno.env.get("VACLEANER_DELIVERY_ZONES") === "test") return json({
            error: "delivery_policy_write_requires_current_client"
        }, 409);
        const supplied = body.deliveryPricing ?? body.deliveryFee;
        const prior = current?.value && typeof current.value === "object" ? current.value : {};
        const change = supplied && typeof supplied === "object" ? supplied : {
            local: supplied
        };
        if (change.deliveryZonesV2 !== undefined || body.deliveryOperations !== undefined) return json({
            error: "invalid_delivery_policy"
        }, 400);
        const suppliedFuel = Object.hasOwn(change, "fuel"), explicitFuel = change.fuelConfirmed === true;
        if (suppliedFuel && !explicitFuel && !sameConfirmedDeliveryFuel(change.fuel, prior.fuel)) return json({
            error: "delivery_fuel_confirmation_required"
        }, 409);
        if (explicitFuel && (!suppliedFuel || !hasConfirmedDeliveryFuel(change.fuel))) return json({
            error: "invalid_delivery_fee"
        }, 400);
        const tariffChange = {
            ...change
        };
        delete tariffChange.fuelConfirmed;
        if (!explicitFuel) delete tariffChange.fuel;
        const deliveryPricing = normDeliveryPricing({
            ...prior,
            ...tariffChange,
            ...prior.deliveryZonesV2 !== undefined ? {
                deliveryZonesV2: prior.deliveryZonesV2
            } : {}
        });
        if (!deliveryPricing) return json({
            error: "invalid_delivery_fee"
        }, 400);
        const persistedPricing = {
            ...deliveryPricing
        };
        if (!explicitFuel) {
            if (Object.hasOwn(prior, "fuel")) persistedPricing.fuel = prior.fuel;
            else delete persistedPricing.fuel;
        }
        if (prior.deliveryZonesV2 !== undefined) {
            if (rows.length || Object.keys(body).length !== 1 || !current?.updated_at) return json({
                error: "delivery_settings_conflict"
            }, 409);
            if (deliveryPricing.originLabel !== normDeliveryPricing(prior)?.originLabel) return json({
                error: "delivery_origin_requires_verified_coordinates"
            }, 409);
            const { data: saved, error: writeError } = await db.from("vacleaner_settings").update({
                value: {
                    ...prior,
                    ...persistedPricing
                },
                updated_at: new Date().toISOString()
            }).eq("key", "delivery_fee").eq("updated_at", current.updated_at).eq("value", JSON.stringify(current.value)).select("value").maybeSingle();
            if (writeError) return json({
                error: "save_failed"
            }, 500);
            if (!saved) return json({
                error: "delivery_settings_conflict"
            }, 409);
            return json({
                deliveryPricing: normDeliveryPricing(saved.value),
                deliveryFee: deliveryPricing.local
            });
        }
        rows.push({
            key: "delivery_fee",
            value: persistedPricing,
            updated_at: new Date().toISOString()
        });
        response.deliveryPricing = deliveryPricing;
        response.deliveryFee = deliveryPricing.local;
    }
    if (body.equipmentBaselines !== undefined) return json({
        error: "equipment_baselines_read_only"
    }, 409);
    if (!rows.length) return json({
        error: "nothing_to_save"
    }, 400);
    const { error } = await db.from("vacleaner_settings").upsert(rows);
    if (error) return json({
        error: "save_failed"
    }, 500);
    return json(response);
});
