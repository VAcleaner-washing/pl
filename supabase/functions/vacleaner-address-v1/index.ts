import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";

const ALLOWED_ORIGINS = new Set([
  "https://vacleaner.pp.ua",
  "https://www.vacleaner.pp.ua",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

const CENTER = { lat: 49.5883, lon: 34.5514 };
// Internal service origin. Only coordinates are used; the public response never exposes it.
const SERVICE_ORIGIN = { lat: 49.5590151, lon: 34.5220309 };
const CITY_BOUNDARY_RADIUS_KM = 7;
const ADDRESS_SEARCH_RADIUS_KM = 42;
const SERVICE_BBOX = "33.96,49.20,35.15,49.98";
const PHOTON_URL = "https://photon.komoot.io/api/";
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving";

function cors(req: Request) {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://vacleaner.pp.ua",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function cleanQuery(value: unknown) {
  return String(value || "").replace(/[<>\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
}
function text(value: unknown) { return String(value || "").replace(/\s+/g, " ").trim(); }
function num(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const toRad = (v: number) => v * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function coordinates(feature: any) {
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
  const lon = Number(coords[0]), lat = Number(coords[1]);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}
function inSearchArea(feature: any) {
  const point = coordinates(feature);
  return Boolean(point && distanceKm(CENTER.lat, CENTER.lon, point.lat, point.lon) <= ADDRESS_SEARCH_RADIUS_KM);
}
function settlementOf(p: Record<string, unknown>) {
  for (const candidate of [p.city, p.locality, p.town, p.village, p.hamlet, p.municipality]) {
    const value = text(candidate);
    if (value) return value;
  }
  const district = text(p.district);
  if (/полтав/i.test(district)) return "Полтава";
  return "";
}
function isPoltavaSettlement(value: string) {
  const v = value.toLocaleLowerCase("uk-UA");
  return v === "полтава" || v === "poltava" || v.includes("м. полтава");
}
function formatFeature(feature: any) {
  const p = feature?.properties || {}, point = coordinates(feature);
  if (!point) return null;
  const street = text(p.street) || (p.osm_key === "highway" ? text(p.name) : "") || (p.type === "street" ? text(p.name) : "");
  const houseNumber = text(p.housenumber), placeName = text(p.name);
  const centerDistance = distanceKm(CENTER.lat, CENTER.lon, point.lat, point.lon);
  const settlement = settlementOf(p) || (centerDistance < CITY_BOUNDARY_RADIUS_KM ? "Полтава" : "Населений пункт біля Полтави");
  const main = street || placeName;
  if (!main) return null;
  const base = houseNumber && !main.includes(houseNumber) ? `${main}, ${houseNumber}` : main;
  const address = `${settlement}, ${base}`;
  const areaType = isPoltavaSettlement(settlement) ? "city" : "outside";
  const meta = [settlement, areaType === "outside" ? "за межами Полтави" : "Полтава", houseNumber ? "точний будинок" : "вулиця"]
    .filter((v, i, a) => v && a.indexOf(v) === i).join(" · ");
  return {
    label: base, address, meta, street: street || main, houseNumber, settlement, areaType,
    distanceKm: Math.round(centerDistance * 10) / 10,
    lat: point.lat, lon: point.lon,
  };
}

function roadGeometryDistanceKm(coords: any[], startIndex = 0) {
  let total = 0;
  for (let i = Math.max(1, startIndex + 1); i < coords.length; i++) {
    const a = coords[i - 1], b = coords[i];
    if (!Array.isArray(a) || !Array.isArray(b)) continue;
    total += distanceKm(Number(a[1]), Number(a[0]), Number(b[1]), Number(b[0]));
  }
  return total;
}
async function pricingDistance(targetLat: number, targetLon: number) {
  const directFromCenter = distanceKm(CENTER.lat, CENTER.lon, targetLat, targetLon);
  const localCity = directFromCenter <= CITY_BOUNDARY_RADIUS_KM;
  const url = `${OSRM_URL}/${SERVICE_ORIGIN.lon},${SERVICE_ORIGIN.lat};${targetLon},${targetLat}?overview=full&geometries=geojson&steps=false`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4200);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { "Accept": "application/json" } });
    if (!response.ok) throw new Error("route_failed");
    const payload = await response.json();
    const route = payload?.routes?.[0];
    const coords = Array.isArray(route?.geometry?.coordinates) ? route.geometry.coordinates : [];
    if (coords.length < 2) throw new Error("route_missing");

    const routeKm = Math.max(0, Number(route.distance || 0) / 1000);
    if (localCity) return { outsideKm: 0, routeKm, source: "road_city" };

    let exitIndex = 0;
    for (let i = 0; i < coords.length; i++) {
      const c = coords[i];
      const d = distanceKm(CENTER.lat, CENTER.lon, Number(c[1]), Number(c[0]));
      if (d > CITY_BOUNDARY_RADIUS_KM) { exitIndex = Math.max(0, i - 1); break; }
    }
    const outsideKm = Math.max(0, roadGeometryDistanceKm(coords, exitIndex));
    return { outsideKm, routeKm, source: "road" };
  } catch {
    // If OSRM is temporarily unavailable, keep a clearly marked estimate so the
    // admin can refresh it later; never present straight-line city distance as a road route.
    const outsideKm = localCity ? 0 : Math.max(0, directFromCenter - CITY_BOUNDARY_RADIUS_KM) * 1.18;
    const routeKm = distanceKm(SERVICE_ORIGIN.lat, SERVICE_ORIGIN.lon, targetLat, targetLon) * 1.18;
    return { outsideKm, routeKm, source: localCity ? "estimate_city" : "estimate" };
  } finally {
    clearTimeout(timer);
  }
}


const STREET_TYPE_RE = /\b(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа|майдан|набережна|узвіз|алея)\b/giu;
function normalizeStreet(value: unknown) {
  return text(value).toLocaleLowerCase("uk-UA").replace(/[’`]/g, "'").replace(STREET_TYPE_RE, " ").replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
}
function normalizeHouse(value: unknown) { return text(value).toLocaleLowerCase("uk-UA").replace(/\s+/g, ""); }
function streetMatchScore(queryStreet: unknown, itemStreet: unknown) {
  const q = normalizeStreet(queryStreet), item = normalizeStreet(itemStreet);
  if (!q || !item) return 0;
  if (q === item) return 4;
  if (q.includes(item) || item.includes(q)) return 3;
  const qTokens = q.split(" ").filter((v) => v.length >= 2), itemTokens = new Set(item.split(" ").filter((v) => v.length >= 2));
  if (!qTokens.length) return 0;
  const overlap = qTokens.filter((token) => itemTokens.has(token)).length / qTokens.length;
  return overlap >= 0.67 ? 2 : 0;
}
function parseHouseQuery(value: string) {
  const q = cleanQuery(value).replace(/^(?:м\.?\s*)?полтава\s*[,;-]?\s*/i, "").trim();
  const m = q.match(/^(.*?)[,\s]+(\d+[\p{L}\p{N}/-]*)$/u);
  return m ? { street: m[1].trim(), houseNumber: m[2].trim() } : { street: q, houseNumber: "" };
}
function searchVariants(value: string) {
  const raw = cleanQuery(value);
  const parsed = parseHouseQuery(raw);
  const typedStreet = parsed.street.replace(/^(?:вул\.?|вулиця|ул\.?|улица|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?)\s+/i, "").trim();
  const exact = parsed.houseNumber ? `${typedStreet}, ${parsed.houseNumber}, Полтава` : "";
  const out = [
    raw,
    exact,
    parsed.houseNumber ? `вулиця ${typedStreet}, ${parsed.houseNumber}, Полтава` : "",
    parsed.houseNumber ? `провулок ${typedStreet}, ${parsed.houseNumber}, Полтава` : "",
    parsed.street ? `${typedStreet}, Полтава` : "",
  ];
  return [...new Set(out.map(cleanQuery).filter((v) => v.length >= 3))].slice(0, 5);
}
async function photonSearch(query: string, signal: AbortSignal) {
  const url = new URL(PHOTON_URL);
  url.searchParams.set("q", `${query}, Полтавська область`);
  url.searchParams.set("bbox", SERVICE_BBOX);
  url.searchParams.set("countrycode", "UA");
  // Photon currently accepts only its documented language values. Passing
  // `lang=uk` makes the whole request fail with HTTP 400, even though the OSM
  // result itself contains the Ukrainian street name. Let Photon use the
  // native/default OSM names; forcing a fallback language can transliterate
  // Ukrainian settlements (for example, Rozsoshentsi instead of Розсошенці).
  url.searchParams.set("limit", "16");
  url.searchParams.set("lat", String(CENTER.lat));
  url.searchParams.set("lon", String(CENTER.lon));
  url.searchParams.set("zoom", "10");
  url.searchParams.set("location_bias_scale", "0.15");
  const response = await fetch(url, { signal, headers: { "Accept": "application/json" } });
  if (!response.ok) throw new Error("photon_failed");
  const payload = await response.json();
  return Array.isArray(payload?.features) ? payload.features : [];
}

// Both lookups share the exact municipal building resolver. Historical recovery
// remains authenticated; the public form may use a bounded address-only fallback.
const MUNICIPAL_ADDRESS_URL = "https://mbk.rada-poltava.gov.ua/api/suggest/address_id_map";
const MUNICIPAL_ATTRIBUTION = "ГІС Містобудівного кадастру Полтавської міської ради";
const ROUTE_STREET_TYPES: Record<string,string> = {вулиця:"street",вул:"street",улица:"street",ул:"street",провулок:"lane",пров:"lane",переулок:"lane",пер:"lane",проспект:"avenue",просп:"avenue",бульвар:"boulevard",бул:"boulevard",площа:"square",майдан:"square",шосе:"highway",набережна:"embankment",узвіз:"descent",алея:"alley"};
function routePart(value: unknown) { return text(value).normalize("NFKC").toLocaleLowerCase("uk-UA").replace(/[’'ʼ`]/gu, "").replace(/[^\p{L}\p{N}]+/gu," ").trim(); }
function routeStreet(value: unknown) {
  const tokens = routePart(value).split(" "), i = tokens.findIndex(token => Object.hasOwn(ROUTE_STREET_TYPES, token));
  return { type: i < 0 ? "" : ROUTE_STREET_TYPES[tokens.splice(i,1)[0]], name: tokens.join(" ") };
}
function routeHouse(value: unknown) {
  const aliases: Record<string,string> = {a:"а",c:"с",e:"е",i:"і",o:"о",p:"р",x:"х",b:"в",h:"н",k:"к",m:"м",t:"т"};
  return text(value).normalize("NFKC").toLocaleLowerCase("uk-UA").replace(/\s+/gu, "").replace(/([0-9])-(?=\p{L}$)/u,"$1").replace(/[aceiopxbhkmt]/g,ch=>aliases[ch]);
}
function routeSettlement(value: unknown) {
  const v=routePart(value).replace(/^(?:місто|село|селище|смт|м|с) /u, "");
  const aliases: Record<string,string> = {poltava:"полтава",rozsoshentsi:"розсошенці",shcherbani:"щербані",horbanivka:"горбанівка"};
  return aliases[v] || v;
}
function uniqueExactRoutes(items: any[], street: string, settlement: string, house: string) {
  const target=routeStreet(street);
  const exact=items.filter(item=>{
    if(!item||item.manualAddress||item.approximateCoordinates)return false;
    const s=routeStreet(item.street);
    return Boolean(target.name&&s.name===target.name&&(!s.type||!target.type||s.type===target.type)&&routeHouse(item.houseNumber)===routeHouse(house)&&routeSettlement(item.settlement)===routeSettlement(settlement)&&Number.isFinite(item.lat)&&Number.isFinite(item.lon)&&distanceKm(CENTER.lat,CENTER.lon,item.lat,item.lon)<=ADDRESS_SEARCH_RADIUS_KM);
  });
  return [...new Map(exact.map(item=>[item.lat.toFixed(5)+","+item.lon.toFixed(5),item])).values()];
}
async function municipalAdminAuthorized(req: Request) {
  const token=(req.headers.get("Authorization")||"").match(/^Bearer (.+)$/i)?.[1];
  const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!token)return 401;
  if(!url||!key)return 503;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4000);
  try {
    const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:controller.signal})}});
    const {data:userData,error:userError}=await db.auth.getUser(token);
    if(userError||!userData.user)return 401;
    const {data:admin,error}=await db.from("admin_users").select("user_id").eq("user_id",userData.user.id).maybeSingle();
    return error?503:admin?200:403;
  }catch{return 503}finally{clearTimeout(timer)}
}
function municipalInputAllowed(street: string, house: string) {
  // No raw address, access instructions, identity or phone fields are forwarded.
  return street.length<=100 && !/\d{6,}/u.test(street) && /^[\p{L}\p{N} .’'ʼ`«»"()-]+$/u.test(street) && /^\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?$/u.test(house);
}
async function municipalHistoricalSearch(street: string, house: string, publicLookup=false) {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),publicLookup?11000:8500);
  try {
    // Search the official register using the street name (without street type)
    // and exact house. The response must independently match all fields.
    const url=new URL(MUNICIPAL_ADDRESS_URL);
    url.searchParams.set("limit","20");
    // The registry labels are "Полтава, street, house". Use a type-free query,
    // but retain the original typed street for strict response matching.
    url.searchParams.set("key",`Полтава, ${street.replace(/^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|проспект|просп\.?|бульвар|бул\.?|площа|майдан|шосе|набережна|узвіз|алея)\s+/iu, "")}${house?`, ${routeHouse(house)}`:""}`);
    const response=await fetch(url,{signal:controller.signal,redirect:"error",headers:{Accept:"application/json",Referer:"https://mbk.rada-poltava.gov.ua/"}});
    if(!response.ok)throw new Error("registry_unavailable");
    const payload=await response.json();
    if(!Array.isArray(payload?.data))throw new Error("registry_invalid_response");
    if(!house&&publicLookup){
      // Street-only hints contain no building or guessed coordinate.
      const target=routeStreet(street),seen=new Map<string,any>();
      for(const record of payload.data){
        const parts=String(record?.text||"").split(",").map(text),s=routeStreet(parts[1]);
        if(parts.length<3||routeSettlement(parts[0])!=="полтава"||!s.name.startsWith(target.name)||target.type&&s.type&&target.type!==s.type)continue;
        if(!seen.has(s.name))seen.set(s.name,{label:parts[1],address:`Полтава, ${parts[1]} `,meta:"Вулиця · додайте номер будинку",street:parts[1],houseNumber:"",settlement:"Полтава",areaType:"city",lat:null,lon:null,distanceKm:null,provider:"poltava_municipal_registry"});
      }
      return {suggestions:[...seen.values()].slice(0,8),providerUnavailable:false};
    }
    const candidates=payload.data.flatMap((record:any)=>{
      const parts=String(record?.text||"").split(",").map(text);
      const lat=record?.y,lon=record?.x;
      if(parts.length!==3||!Number.isFinite(lat)||!Number.isFinite(lon)||distanceKm(CENTER.lat,CENTER.lon,lat,lon)>ADDRESS_SEARCH_RADIUS_KM)return [];
      return [{label:`${parts[1]}, ${parts[2]}`,address:parts.join(", "),meta:MUNICIPAL_ATTRIBUTION,street:parts[1],houseNumber:parts[2],settlement:parts[0],areaType:"city",distanceKm:Math.round(distanceKm(CENTER.lat,CENTER.lon,lat,lon)*10)/10,lat,lon,provider:"poltava_municipal_registry"}];
    });
    return {suggestions:uniqueExactRoutes(candidates,street,"Полтава",house),providerUnavailable:false};
  }catch{return {suggestions:[],providerUnavailable:true}}finally{clearTimeout(timer)}
}
// Public fallback for a Poltava street fragment or street + building. No
// customer fields, apartment/entrance text, or explicit other settlements.
function publicMunicipalTarget(raw: string) {
  const q=cleanQuery(raw);
  const match=q.match(/^(.*?)[,\s]+(\d+[\p{L}\p{N}/-]*)$/u);
  const house=match?.[2]||"";
  let street=(match?.[1]||q).trim().replace(/^(?:місто\s+|м\.\s*)?полтава(?:\s*,\s*|\s+)/iu,"");
  if(/[,;]|^(?:місто|село|селище|смт\.?|[мс]\.)\s+|^(?:Розсошенці|Щербані|Горбанівка)\s+/iu.test(street))return null;
  if(/під[’'ʼ`]?їзд|подъезд|квартир|код\s+домофон|орієнтир|телефон|поверх|(?:^|\s)кв\.(?:\s|$)/iu.test(street))return null;
  const minimum=house?3:4;
  return routeStreet(street).name.length>=minimum&&municipalInputAllowed(street,house||"1")?{street,house}:null;
}
// This is a per-instance concurrency limit, not a global rate limiter. Coalesce
// simultaneous identical requests. Only street-only hints are cached briefly;
// exact customer building lookups are never retained after delivery of the result.
const publicMunicipalPending=new Map<string,ReturnType<typeof municipalHistoricalSearch>>();
const publicStreetHintCache=new Map<string,{until:number,value:Awaited<ReturnType<typeof municipalHistoricalSearch>>}>();
async function publicMunicipalSearch(street:string,house:string){
  const name=routeStreet(street),key=JSON.stringify([name.type,name.name,routeHouse(house)]);
  const cached=!house?publicStreetHintCache.get(key):undefined;if(cached&&cached.until>Date.now())return cached.value;
  const active=publicMunicipalPending.get(key);if(active)return active;
  if(publicMunicipalPending.size>=4)return {suggestions:[],providerUnavailable:true};
  const pending=municipalHistoricalSearch(street,house,true);
  publicMunicipalPending.set(key,pending);
  try{const value=await pending;if(!house&&!value.providerUnavailable){if(publicStreetHintCache.size>=100)publicStreetHintCache.delete(publicStreetHintCache.keys().next().value!);publicStreetHintCache.set(key,{until:Date.now()+300000,value})}return value}finally{publicMunicipalPending.delete(key)}
}
// A bounded primary search; the old route_search contract remains compatible.
async function historicalRouteSearch(body: any, municipalFallback=false) {
  const street = cleanQuery(body?.street), settlement = cleanQuery(body?.settlement), house = cleanQuery(body?.houseNumber);
  if (!street || !settlement || !/^\d+[\p{L}\p{N}/-]*$/u.test(house)) return { suggestions: [] };
  const allowMunicipal=municipalFallback&&routeSettlement(settlement)==="полтава"&&municipalInputAllowed(street,house);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), allowMunicipal ? 5000 : 9500);
  const structured = new URL("https://photon.komoot.io/structured");
  for (const [key, value] of Object.entries({ city: settlement, street, housenumber: house, countrycode: "UA", bbox: SERVICE_BBOX, limit: "12", lat: String(CENTER.lat), lon: String(CENTER.lon) })) structured.searchParams.set(key, value);
  let failed = false, completed = false, suggestions:any[]=[];
  try {
    let features: any[] = [];
    const validFeatures=(items:any[])=>items.filter(inSearchArea).filter(f=>{
      const p=f?.properties||{};
      return text(p.housenumber)&&text(p.street)&&[p.city,p.locality,p.town,p.village,p.hamlet,p.municipality].some(v=>text(v));
    }).map(formatFeature).filter(Boolean);
    try {
      const response = await fetch(structured, { signal: controller.signal, headers: { "Accept": "application/json" } });
      if (!response.ok) throw new Error("photon_failed");
      const payload = await response.json();
      if(!Array.isArray(payload?.features))throw new Error("photon_invalid_response");
      features = payload.features;
      completed = true;
    } catch { failed = true; }
    if (!controller.signal.aborted && uniqueExactRoutes(validFeatures(features),street,settlement,house).length!==1) {
      try { features.push(...await photonSearch(`${settlement}, ${street}, ${house}`, controller.signal)); completed = true; } catch { failed = true; }
    }
    suggestions=uniqueExactRoutes(validFeatures(features),street,settlement,house);
  } finally { clearTimeout(timer); }
  if(suggestions.length===1)return {suggestions,providerUnavailable:false};
  if(allowMunicipal){
    const municipal=await municipalHistoricalSearch(street,house);
    // If the registry cannot positively identify one exact building, never
    // invent a point. A successful lookup with no exact match is a miss, not
    // a global outage (finance can continue with subsequent addresses).
    return municipal;
  }
  return { suggestions, providerUnavailable: !suggestions.length && (failed || !completed) };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json(req, { error: "origin_not_allowed", suggestions: [] }, 403);
  if (!["GET", "POST"].includes(req.method)) return json(req, { error: "method_not_allowed", suggestions: [] }, 405);

  let body: any = {};
  if (req.method === "POST") { try { body = await req.json(); } catch { body = {}; } }
  const action = String(body?.action || "search");

  if (action === "route_search") {
    const municipalRequested=body?.municipalFallback===true;
    if(municipalRequested){const status=await municipalAdminAuthorized(req);if(status!==200)return json(req,{error:status===401?"unauthorized":status===403?"forbidden":"authorization_unavailable",suggestions:[]},status);}
    return json(req, await historicalRouteSearch(body,municipalRequested));
  }

  if (action === "quote") {
    const lat = num(body?.lat), lon = num(body?.lon);
    if (lat === null || lon === null || lat < 48.8 || lat > 50.4 || lon < 33.2 || lon > 36.0) return json(req, { error: "invalid_coordinates" }, 400);
    const quote = await pricingDistance(lat, lon);
    return json(req, {
      pricingDistanceKm: Math.round(quote.outsideKm * 10) / 10,
      routeKm: Math.round(quote.routeKm * 10) / 10,
      distanceSource: quote.source,
      cityBoundaryModelKm: CITY_BOUNDARY_RADIUS_KM,
    });
  }

  const q = req.method === "GET" ? cleanQuery(new URL(req.url).searchParams.get("q")) : cleanQuery(body?.q);
  if (q.length < 3) return json(req, { suggestions: [], minChars: 3 });

  const publicLookup=body?.publicLookup===true&&req.method==="POST"&&ALLOWED_ORIGINS.has(req.headers.get("origin")||"");
  const municipalTarget=publicLookup?publicMunicipalTarget(q):null;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), municipalTarget?2400:5200);
  try {
    const parsed = parseHouseQuery(q);
    const seenFeatures = new Set<string>();
    const features: any[] = [];
    let providerFailed = false, exactRelevantHouseFound = false;
    for (const candidate of searchVariants(q)) {
      try {
        const batch = await photonSearch(candidate, controller.signal);
        for (const feature of batch) {
          const point = coordinates(feature);
          const p = feature?.properties || {};
          const key = `${p.osm_type || ""}:${p.osm_id || ""}:${point?.lat || ""}:${point?.lon || ""}`;
          if (seenFeatures.has(key)) continue;
          seenFeatures.add(key);
          features.push(feature);
          const featureStreet = text(p.street) || (p.osm_key === "highway" ? text(p.name) : "") || (p.type === "street" ? text(p.name) : "");
          if (parsed.houseNumber && streetMatchScore(parsed.street, featureStreet) >= 3 && routeHouse(parsed.houseNumber) === routeHouse(p.housenumber)) exactRelevantHouseFound = true;
        }
      } catch (err) {
        if ((err as any)?.name === "AbortError"&&!publicLookup) throw err;
        providerFailed = true;
        if(publicLookup)break;
      }
      if (exactRelevantHouseFound) break;
    }

    const seen = new Set<string>();
    let suggestions: any[] = features.filter(inSearchArea).map(formatFeature).filter(Boolean)
      .map((item: any) => ({ ...item, streetScore: streetMatchScore(parsed.street, item.street || item.label), exactHouse: normalizeHouse(parsed.houseNumber) && routeHouse(parsed.houseNumber) === routeHouse(item.houseNumber) }))
      .filter((item: any) => !parsed.street || item.streetScore > 0)
      .sort((a: any, b: any) => Number(Boolean(b.exactHouse)) - Number(Boolean(a.exactHouse)) || b.streetScore - a.streetScore || Number(Boolean(b.houseNumber)) - Number(Boolean(a.houseNumber)) || a.distanceKm - b.distanceKm)
      .filter((item: any) => { const key = String(item.address).toLocaleLowerCase("uk-UA"); if (seen.has(key)) return false; seen.add(key); return true; })
      .map(({ streetScore, exactHouse, ...item }: any) => item);

    // Do not offer an unconfirmed nearby house in a public exact-address lookup.
    // The primary route may be unavailable or only know the street. The customer
    // can continue with their typed address while this independent lookup runs.
    if(municipalTarget&&!municipalTarget.house){
      const name=routeStreet(municipalTarget.street).name;
      if(!suggestions.some(item=>routeSettlement(item.settlement)==="полтава"&&routeStreet(item.street).name.startsWith(name))){
        clearTimeout(timer);
        const registry=await publicMunicipalSearch(municipalTarget.street,"");
        suggestions=[...registry.suggestions,...suggestions];
        if(registry.providerUnavailable)providerFailed=true;
      }
    } else if(municipalTarget){
      clearTimeout(timer);
      const exact=uniqueExactRoutes(features.filter(inSearchArea).map(formatFeature).filter(Boolean),municipalTarget.street,"Полтава",municipalTarget.house);
      if(exact.length!==1){
        suggestions=suggestions.filter(item=>!item.houseNumber||routeSettlement(item.settlement)!=="полтава");
        const registry=await publicMunicipalSearch(municipalTarget.street,municipalTarget.house);
        if(registry.suggestions.length===1)suggestions=[registry.suggestions[0],...suggestions.filter(item=>!item.houseNumber)];
        if(registry.providerUnavailable)providerFailed=true;
      }
    }

    // Autocomplete is an assistant, not a gate. If OSM/Photon knows the street but
    // misses the typed building (or returns only neighbouring houses), put the
    // user's own Poltava address first as a manual option. It has no invented
    // coordinates and therefore can never pollute route/fuel analytics.
    const exactHouse = parsed.houseNumber && suggestions.some((item: any) => streetMatchScore(parsed.street, item.street || item.label) >= 3 && routeHouse(parsed.houseNumber) === routeHouse(item.houseNumber));
    if (parsed.houseNumber && !exactHouse) {
      const streetItem = suggestions.find((item: any) => streetMatchScore(parsed.street, item.street || item.label) >= 2);
      const canonicalStreet = municipalTarget?municipalTarget.street:text(streetItem?.street || streetItem?.label || parsed.street);
      const settlement = municipalTarget?"Полтава":text(streetItem?.settlement) || "Полтава";
      suggestions.unshift({
        label: `${canonicalStreet}, ${parsed.houseNumber}`,
        address: `${settlement}, ${canonicalStreet}, ${parsed.houseNumber}`,
        meta: `${settlement} · точний номер введено · менеджер перевірить`,
        street: canonicalStreet, houseNumber: parsed.houseNumber, settlement,
        areaType: isPoltavaSettlement(settlement) ? "city" : "outside",
        distanceKm: null, lat: null, lon: null, manualAddress: true, approximateCoordinates: true,
      });
    }

    suggestions = suggestions.slice(0, 8);
    return json(req, { suggestions, provider: "OpenStreetMap / Photon", quoteProvider: "OSRM", addressSearchRadiusKm: ADDRESS_SEARCH_RADIUS_KM, retried: true, providerDegraded: providerFailed && !suggestions.length });
  } catch {
    return json(req, { suggestions: [], providerUnavailable: true });
  } finally {
    clearTimeout(timer);
  }
});
