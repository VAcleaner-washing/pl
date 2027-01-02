import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";
import localAddressIndex from "./osm-address-index.json" with {type:"json"};
import ownRoadCertificates from "./osm-route-certificates.json" with {type:"json"};
import { initializeOwnRoadProvider, OWN_ROUTE_PIN } from "./own-road-provider.ts";
import streetRangeArtifact from "./osm-street-range.json" with {type:"json"};
import { initializeStreetRangeProvider } from "./street-range-provider.ts";
import type { StreetRangeProvider } from "./street-range-provider.ts";
import type { AuthoritativeRoadProvider } from "./own-road-provider.ts";
import drvPublicLabels from "./drv-public-label-index.json" with {type:"json"};
import {initializeDrvLabelProvider,DRV_LABEL_TEST_MODE} from "./drv-label-provider.ts";
import type {DrvLabelProvider} from "./drv-label-provider.ts";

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
  for (const candidate of [p.village, p.hamlet, p.town, p.city]) {
    const value = text(candidate);
    if (value) { const key=routeSettlement(value); const local:Record<string,string>={"полтава":"Полтава","розсошенці":"Розсошенці","щербані":"Щербані","горбанівка":"Горбанівка"}; return Object.hasOwn(local,key)?local[key]:value; }
  }
  return "";
}
function isPoltavaSettlement(value: string) {
  const v = value.toLocaleLowerCase("uk-UA");
  return v === "полтава" || v === "poltava" || v.includes("м. полтава");
}
function exactBuildingFeature(feature:any){
  const p=feature?.properties||{};
  // POIs in the same building carry individual shop/office coordinates.
  // They are not evidence of a building point even if Photon returns type=house.
  return p.osm_key==="building"||(p.osm_key==="place"&&p.osm_value==="house");
}
function formatFeature(feature: any) {
  const p = feature?.properties || {}, point = coordinates(feature);
  if (!point) return null;
  const street = text(p.street) || (p.osm_key === "highway" ? text(p.name) : "") || (p.type === "street" ? text(p.name) : "");
  const houseNumber = text(p.housenumber), placeName = text(p.name);
  if(houseNumber&&!exactBuildingFeature(feature))return null;
  const centerDistance = distanceKm(CENTER.lat, CENTER.lon, point.lat, point.lon);
  const settlement = settlementOf(p);
  if (!settlement) return null;
  const main = street || placeName;
  if (!main) return null;
  const base = houseNumber && street ? `${main}, ${houseNumber}` : main;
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
// The same endpoint and distance checks apply to exact and neighbouring roads.
function trustedRoad(payload:any,targetLat:number,targetLon:number){
  const route=payload?.routes?.[0],coords=route?.geometry?.coordinates;
  const point=(value:any)=>Array.isArray(value)&&value.length>=2&&typeof value[0]==="number"&&typeof value[1]==="number"&&Number.isFinite(value[0])&&Number.isFinite(value[1])&&Math.abs(value[0])<=180&&Math.abs(value[1])<=90;
  if(payload?.code!=="Ok"||!Array.isArray(coords)||coords.length<2||!coords.every(point)||!Number.isFinite(route?.distance)||route.distance<=0)throw new Error("road_invalid");
  const first=coords[0],last=coords.at(-1),km=route.distance/1000;
  const direct=distanceKm(SERVICE_ORIGIN.lat,SERVICE_ORIGIN.lon,targetLat,targetLon);
  if(distanceKm(first[1],first[0],SERVICE_ORIGIN.lat,SERVICE_ORIGIN.lon)>ESTIMATE_SNAP_KM||
     distanceKm(last[1],last[0],targetLat,targetLon)>ESTIMATE_SNAP_KM||
     km+2*ESTIMATE_SNAP_KM<direct||km>ADDRESS_SEARCH_RADIUS_KM*2)throw new Error("road_untrusted");
  const length=roadGeometryDistanceKm(coords);
  // Full geometry must not imply a physically longer route than the reported
  // road length (allow small rounding and distance-model differences).
  if(!Number.isFinite(length)||length>km*1.05+.1||km>length*1.05+.1)throw new Error("road_geometry_untrusted");
  return {coords,routeKm:km,meters:route.distance};
}
async function pricingDistance(targetLat: number, targetLon: number) {
  const directFromCenter = distanceKm(CENTER.lat, CENTER.lon, targetLat, targetLon);
  const localCity = directFromCenter <= CITY_BOUNDARY_RADIUS_KM;
  const url = `${OSRM_URL}/${SERVICE_ORIGIN.lon},${SERVICE_ORIGIN.lat};${targetLon},${targetLat}?overview=full&geometries=geojson&steps=false`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { "Accept": "application/json" } });
    if (!response.ok) throw new Error("route_failed");
    const payload = await response.json();
    const {coords,routeKm}=trustedRoad(payload,targetLat,targetLon);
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
  // Use the same Unicode-aware street identity as exact building matching.
  // JavaScript word boundaries (\b) are ASCII-based and can leave Ukrainian
  // type labels such as "вул." / "вулиця" in the scoring tokens.
  const q = routeStreet(queryStreet).name, item = routeStreet(itemStreet).name;
  if (!q || !item) return 0;
  if (q === item) return 4;
  if (q.includes(item) || item.includes(q)) return 3;
  const qTokens = q.split(" ").filter((v) => v.length >= 2), itemTokens = new Set(item.split(" ").filter((v) => v.length >= 2));
  if (!qTokens.length) return 0;
  const overlap = qTokens.filter((token) => itemTokens.has(token)).length / qTokens.length;
  return overlap >= 0.67 ? 2 : 0;
}
// Parse only an explicit settlement. A street/house alone is not evidence of a city.
// Keep this pure parser in sync across the autocomplete and booking Edge contract.
function parseDeliveryAddress(value:unknown) {
  const raw=String(value||"").split(" · ")[0].trim().replace(/\s+/g," ");
  const localityPrefix=/^(?:(?:місто|село|селище|смт)\s+|(?:смт\.|[мс]\.)\s*)/iu;
  const streetPrefix=/^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа|майдан|набережна|узвіз|алея)\s+/iu;
  const housePattern=/^(.*?)[,\s]+(\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?)$/u;
  const houseOnly=/^\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?$/u;
  const contactDetails=/(?:під[’'ʼ`]?їзд|подъезд|квартир|домофон|орієнтир|телефон|поверх|(?:^|[^\p{L}\p{N}])(?:тел|кв)\.?(?=\s*\d)|(?:^|[\s,;])кв\.(?:\s|\d)|\d{6,}|[+@;])/iu;
  const publicStreetShape=/^(?:(?:(?:місто\s+|м\.\s*)?Полтава)(?:,\s*|\s+))?(?:(?:провулок|пров\.?)\s+Телефонний|Телефонний(?:\s+провулок)?)(?:[,\s]+\d{1,5}(?:\p{L}|-\p{L}|[/-]\d{1,5}\p{L}?)?)?(?:(?:,\s*|\s+)(?:місто\s+|м\.\s*)?Полтава)?$/iu;
  const privateDetails={test(value:string){const v=String(value);return contactDetails.test(publicStreetShape.test(v)?v.replace(/Телефонний/iu,""):v)}};
  const known=["Старі Санжари","Rozsoshentsi","Верхні Млини","Нижні Млини","Терентіївка","Horbanivka","Shcherbani","Говтвянчик","Горбанівка","Микільське","Розсошенці","Сем'янівка","Супрунівка","Тахтаулове","Бричківка","Вакуленці","Калашники","Макухівка","Абазівка","Затурине","Кованчик","Кротенки","Poltava","Верхоли","Полтава","Терешки","Шостаки","Щербані","Гожули","Копили","Мачухи","Мильці","Стасі","Гора","Жуки"];
  const norm=(v:unknown)=>String(v||"").normalize("NFKC").toLocaleLowerCase("uk-UA").replace(/[’'ʼ`]/gu,"'");
  const cleanLocal=(v:string)=>v.replace(localityPrefix,"").trim();
  const locality=(v:string)=>Boolean(v&&!streetPrefix.test(v)&&!houseOnly.test(v)&&/^\p{L}[\p{L} .’'ʼ`-]{0,79}$/u.test(cleanLocal(v))&&!privateDetails.test(v));
  let street=raw,settlement="";
  const parts=raw.split(",").map(x=>x.trim()).filter(Boolean);
  if(!privateDetails.test(raw)){
    if(parts.length>=2&&housePattern.test(parts.slice(0,-1).join(", "))&&locality(parts.at(-1))){
      settlement=cleanLocal(parts.at(-1));street=parts.slice(0,-1).join(", ");
    }else if(parts.length>=2&&locality(parts[0])&&!housePattern.test(parts[0])&&!houseOnly.test(parts[1])&&(housePattern.test(parts.slice(1).join(", "))||parts.length===2&&(streetPrefix.test(parts[1])||localityPrefix.test(parts[0])||known.some(n=>norm(n)===norm(cleanLocal(parts[0])))))){
      settlement=cleanLocal(parts[0]);street=parts.slice(1).join(", ");
    }else{
      const bare=cleanLocal(raw),normalized=norm(bare);
      const begin=known.find(n=>normalized.startsWith(norm(n)+" "));
      const suffixStreet=(v:string)=>v.trim().replace(/\s+(?:місто|село|селище|смт\.?|[мс]\.)$/iu,"").trim();
      const end=known.find(n=>normalized.endsWith(" "+norm(n))&&housePattern.test(suffixStreet(bare.slice(0,-n.length))));
      const explicit=localityPrefix.test(raw)&&bare.match(/^(.+?)\s+((?:вулиця|вул\.?|провулок|пров\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа)\s+.+)$/iu);
      if(explicit&&locality(explicit[1])){settlement=explicit[1];street=explicit[2]}
      else if(begin&&!streetPrefix.test(bare)){settlement=begin;street=bare.slice(begin.length).trim()}
      else if(end){settlement=end;street=suffixStreet(bare.slice(0,-end.length))}
    }
  }
  const m=street.match(housePattern);
  const aliases: Record<string,string>={poltava:"Полтава",rozsoshentsi:"Розсошенці",shcherbani:"Щербані",horbanivka:"Горбанівка"};
  const key=norm(settlement);
  return {street:m?m[1].trim():street,house:m?m[2]:"",settlement:Object.hasOwn(aliases,key)?aliases[key]:settlement,safe:!privateDetails.test(raw)};
}

const STREET_TYPE_AT_START = /^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа|майдан|набережна|узвіз|алея)\s+/iu;
function parseHouseQuery(value: string) { const p=parseDeliveryAddress(cleanQuery(value));return {...p,houseNumber:p.house}; }
function searchVariants(value: string) {
  const raw=cleanQuery(value), parsed=parseHouseQuery(raw);
  const typedStreet=(routeStreet(parsed.street,parsed.settlement).canonical||parsed.street.replace(STREET_TYPE_AT_START,"").trim());
  const locality=parsed.settlement? `, ${parsed.settlement}`:"";
  const exact=parsed.houseNumber? `${typedStreet}, ${parsed.houseNumber}${locality}`:"";
  const out=[exact,raw,parsed.houseNumber?`вулиця ${typedStreet}, ${parsed.houseNumber}${locality}`:"",parsed.houseNumber?`провулок ${typedStreet}, ${parsed.houseNumber}${locality}`:"",parsed.street?`${typedStreet}${locality}`:""];
  return [...new Set(out.map(cleanQuery).filter(v=>v.length>=3))].slice(0,5);
}
async function photonSearch(query: string, signal: AbortSignal, buildingsOnly=false, strict=false) {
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
  if(buildingsOnly)url.searchParams.set("osm_tag","building");
  url.searchParams.set("lat", String(CENTER.lat));
  url.searchParams.set("lon", String(CENTER.lon));
  url.searchParams.set("zoom", "10");
  url.searchParams.set("location_bias_scale", "0.15");
  const response = await fetch(url, { signal, headers: { "Accept": "application/json" } });
  if (!response.ok) throw new Error("photon_failed");
  const payload = await response.json();
  if(strict&&!Array.isArray(payload?.features))throw new Error("photon_invalid_response");
  return Array.isArray(payload?.features) ? payload.features : [];
}

// For an explicit settlement, the structured endpoint avoids city-biased
// free-text ranking and returns building candidates for that locality.
async function photonStructuredBuilding(street:string, settlement:string, house:string, signal:AbortSignal) {
  const url=new URL("https://photon.komoot.io/structured");
  for(const [key,value] of Object.entries({city:settlement,street:routeStreet(street,settlement).canonical||street.replace(STREET_TYPE_AT_START,"").trim(),housenumber:house,countrycode:"UA",bbox:SERVICE_BBOX,limit:"16",lat:String(CENTER.lat),lon:String(CENTER.lon),osm_tag:"building"}))url.searchParams.set(key,value);
  const response=await fetch(url,{signal,headers:{"Accept":"application/json"}});
  if(!response.ok)throw new Error("photon_failed");
  const payload=await response.json();
  if(!Array.isArray(payload?.features))throw new Error("photon_invalid_response");
  return payload.features;
}

// Both lookups share the exact municipal building resolver. Historical recovery
// remains authenticated; the public form may use a bounded address-only fallback.
const MUNICIPAL_ADDRESS_URL = "https://mbk.rada-poltava.gov.ua/api/suggest/address_id_map";
const MUNICIPAL_ATTRIBUTION = "ГІС Містобудівного кадастру Полтавської міської ради";
const ROUTE_STREET_TYPES: Record<string,string> = {вулиця:"street",вул:"street",улица:"street",ул:"street",провулок:"lane",пров:"lane",переулок:"lane",пер:"lane",проспект:"avenue",просп:"avenue",бульвар:"boulevard",бул:"boulevard",площа:"square",майдан:"square",шосе:"highway",набережна:"embankment",узвіз:"descent",алея:"alley"};
function routePart(value: unknown) { return text(value).normalize("NFKC").toLocaleLowerCase("uk-UA").replace(/[’'ʼ`]/gu, "").replace(/[^\p{L}\p{N}]+/gu," ").trim(); }
function routeStreet(value: unknown, settlement: unknown="") {
  const tokens = routePart(value).split(" "), i = tokens.findIndex(token => Object.hasOwn(ROUTE_STREET_TYPES, token));
  const type=i<0?"":ROUTE_STREET_TYPES[tokens.splice(i,1)[0]];
  const name=tokens.join(" ");
  // City-scoped, documented exact street aliases; never fuzzy-match a house.
  const aliases: Record<string,string> = {"гулака артемовского":"Гулака-Артемовського","гулака артемовського":"Гулака-Артемовського","богдана хмельницкого":"Богдана Хмельницького","свято макарівський":"Свято-Макаріївський","свято макаріївський":"Свято-Макаріївський","в івасюка":"Володимира Івасюка","г хоткевича":"Гната Хоткевича","небесної стоні":"Небесної Сотні","бідного":"Олександра Бідного","юрія тимошенка тарапуньки":"Юрія Тимошенка","зигіна":"Капітана Володимира Кісельова","кондратенка":"Вокзальна","степана кондратенка":"Вокзальна","вавілова":"Миколи Вавілова","вавілова миколи":"Миколи Вавілова"};
  const town=routeSettlement(settlement);
  const canonical=(!town||town==="полтава")&&Object.hasOwn(aliases,name)?aliases[name]:undefined;
  return {type,name:canonical?routePart(canonical):name,canonical};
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
function exactStreetEvidence(a:unknown,b:unknown,settlement:unknown=""){
  const x=routeStreet(a,settlement),y=routeStreet(b,settlement);
  if(!x.name||x.name!==y.name||x.type&&y.type&&x.type!==y.type)return null;
  if(!x.type||y.type)return {street:text(b)};
  // A missing source type is not evidence of the requested type. An
  // independent local catalogue may establish exactly one matching type.
  const known=localStreetTypes.get(JSON.stringify([routeSettlement(settlement),y.name]));
  return known?.size===1&&known.has(x.type)?{street:known.get(x.type)!}:null;
}
function exactTypedStreet(a:unknown,b:unknown,settlement:unknown=""){
  return Boolean(exactStreetEvidence(a,b,settlement));
}
function withProvenStreet(item:any,street:string){
  const evidence=exactStreetEvidence(street,item.street,item.settlement);
  if(!evidence||evidence.street===item.street)return item;
  // Preserve the proven type on selection; do not downgrade to an untyped
  // canonical address and thereby change the subsequent confirmed-route key.
  const label=`${evidence.street}, ${item.houseNumber}`;
  return {...item,street:evidence.street,label,address:`${item.settlement}, ${label}`};
}
// A duplicated address at distinct coordinates cannot be presented as one verified house.
function withoutAmbiguousHouses(items:any[]){
  const groups=new Map<string,{points:Set<string>,types:Set<string>}>();
  for(const item of items){
    if(!item.houseNumber)continue;
    const street=routeStreet(item.street,item.settlement);
    const key=JSON.stringify([routeSettlement(item.settlement),street.name,routeHouse(item.houseNumber)]);
    if(!groups.has(key))groups.set(key,{points:new Set(),types:new Set()});
    const group=groups.get(key)!;
    group.points.add([Number(item.lat).toFixed(5),Number(item.lon).toFixed(5)].join(","));
    if(street.type)group.types.add(street.type);
  }
  return items.filter(item=>{
    if(!item.houseNumber)return true;
    const street=routeStreet(item.street,item.settlement);
    const group=groups.get(JSON.stringify([routeSettlement(item.settlement),street.name,routeHouse(item.houseNumber)]));
    return group?.points.size===1&&group.types.size<=1;
  });
}
function uniqueExactRoutes(items: any[], street: string, settlement: string, house: string) {
  const target=routeStreet(street,settlement);
  const exact=items.filter(item=>{
    if(!item||item.manualAddress||item.approximateCoordinates)return false;
    return Boolean(target.name&&exactTypedStreet(street,item.street,item.settlement)&&routeHouse(item.houseNumber)===routeHouse(house)&&routeSettlement(item.settlement)===routeSettlement(settlement)&&Number.isFinite(item.lat)&&Number.isFinite(item.lon)&&distanceKm(CENTER.lat,CENTER.lon,item.lat,item.lon)<=ADDRESS_SEARCH_RADIUS_KM);
  }).map(item=>withProvenStreet(item,street));
  // Identical coordinates do not establish identical street identities: an
  // untyped query with distinct explicit street/lane results remains ambiguous.
  const types=new Set(exact.map(item=>routeStreet(item.street,item.settlement).type).filter(Boolean));
  const unique=new Map<string,any>();
  for(const item of exact){
    const type=routeStreet(item.street,item.settlement).type;
    const key=JSON.stringify([item.lat.toFixed(5),item.lon.toFixed(5),types.size>1?type:""]);
    if(!unique.has(key)||type&&!routeStreet(unique.get(key).street,item.settlement).type)unique.set(key,item);
  }
  return [...unique.values()];
}
function exactHouseResolution(items:any[],street:string,settlement:string,house:string){
  const suggestions=uniqueExactRoutes(items,street,settlement,house);
  return {status:suggestions.length===0?"missing":suggestions.length===1?"exact":"ambiguous",suggestions};
}
// Local public building address snapshot. No network, customer data, or road
// distance inference. A missing/ambiguous record is a miss, never a guessed point.
type LocalAddressRow = [string,string,string,number,number,string];
const localBuildingsByHouse = new Map<string,LocalAddressRow[]>();
// Deduplicate street hints from the already shipped public address snapshot.
// A street-only suggestion is deliberately not a verified building or point.
const localStreetNames=new Map<string,{settlement:string,street:string,name:string,type:string}>();
const localStreetTypes=new Map<string,Map<string,string>>();
for(const row of localAddressIndex.rows as LocalAddressRow[]){
  const name=routeStreet(row[1],row[0]).name,house=routeHouse(row[2]);
  if(!name||!house||!Number.isFinite(row[3])||!Number.isFinite(row[4]))continue;
  const key=JSON.stringify([name,house]);
  const t=routeStreet(row[1],row[0]),town=routeSettlement(row[0]);
  if(town){
    const streetKey=JSON.stringify([town,t.name,t.type]);
    if(!localStreetNames.has(streetKey))localStreetNames.set(streetKey,{settlement:row[0],street:row[1],name:t.name,type:t.type});
    if(t.type){
      const typeKey=JSON.stringify([town,t.name]),known=localStreetTypes.get(typeKey)||new Map<string,string>();
      if(!known.has(t.type))known.set(t.type,row[1]);localStreetTypes.set(typeKey,known);
    }
  }
  const group=localBuildingsByHouse.get(key)||[];
  group.push(row);localBuildingsByHouse.set(key,group);
}
function localStreetSearch(street:string,settlement:string){
  const target=routeStreet(street,settlement),town=routeSettlement(settlement);
  if(target.name.length<3||!municipalInputAllowed(street,"1")||!/[\p{L}]{3}/u.test(target.name))return [];
  const matches=[...localStreetNames.values()].filter(item=>
    (!town||routeSettlement(item.settlement)===town)&&(!target.type||item.type===target.type)&&
    (item.name.startsWith(target.name)||(!target.name.includes(" ")&&item.name.split(" ").some(part=>part.startsWith(target.name)))));
  matches.sort((a,b)=>Number(b.name===target.name)-Number(a.name===target.name)||
    Number(routeSettlement(b.settlement)==="полтава")-Number(routeSettlement(a.settlement)==="полтава")||
    a.street.localeCompare(b.street,"uk")||a.settlement.localeCompare(b.settlement,"uk"));
  return matches.slice(0,8).map(item=>({label:`${item.street} · ${item.settlement}`,address:`${item.settlement}, ${item.street} `,meta:"Вулиця · додайте номер будинку",street:item.street,houseNumber:"",settlement:item.settlement,areaType:isPoltavaSettlement(item.settlement)?"city":"outside",lat:null,lon:null,distanceKm:null,provider:"osm_local_street_index"}));
}
function localBuildingSearch(street:string,settlement:string,house:string,allowExplicitCity=false){
  const target=routeStreet(street,settlement),targetHouse=routeHouse(house),town=routeSettlement(settlement);
  if(!target.name||!targetHouse||(town==="полтава"&&!allowExplicitCity))return {suggestions:[],ambiguous:false,cityAmbiguous:false};
  const rawName=routeStreet(street,"__noncity__").name;
  const keys=[target.name,...(!town&&rawName!==target.name?[rawName]:[])];
  const rows=keys.flatMap(name=>localBuildingsByHouse.get(JSON.stringify([name,targetHouse]))||[]);
  const addressed=rows.filter(row=>(!town||routeSettlement(row[0])===town)&&exactTypedStreet(street,row[1],row[0]))
    .filter(row=>distanceKm(CENTER.lat,CENTER.lon,row[3],row[4])<=localAddressIndex.radiusKm)
    .map(row=>{
      const [place,streetName,houseNumber,lat,lon]=row;
      const label=`${streetName}, ${houseNumber}`,areaType=isPoltavaSettlement(place)?"city":"outside";
      return {label,address:`${place}, ${label}`,meta:`${place} · точний будинок · © OpenStreetMap`,street:streetName,houseNumber,settlement:place,areaType,
        distanceKm:Math.round(distanceKm(CENTER.lat,CENTER.lon,lat,lon)*10)/10,lat,lon,provider:"osm_local_index"};
    }).map(item=>withProvenStreet(item,street));
  const safe=withoutAmbiguousHouses(addressed);
  const cityAmbiguous=addressed.some(item=>routeSettlement(item.settlement)==="полтава"&&!safe.includes(item));
  const unique=[...new Map(safe.map(item=>[JSON.stringify([routeSettlement(item.settlement),routeStreet(item.street,item.settlement).name,routeHouse(item.houseNumber),item.lat.toFixed(5),item.lon.toFixed(5)]),item])).values()];
  // Bare exact input may display an unambiguous city candidate as an explicit
  // settlement choice. It must never be silently selected by the frontend.
  // Preserve existing external fallback for ambiguous city-only matches.
  const suburban=addressed.some(item=>routeSettlement(item.settlement)!=="полтава");
  if(!town&&!suburban&&(!allowExplicitCity||unique.length!==1||addressed.some(item=>!safe.includes(item))))return {suggestions:[],ambiguous:false,cityAmbiguous};
  if(town&&unique.length!==1)return {suggestions:[],ambiguous:addressed.length>0,cityAmbiguous};
  const ambiguous=addressed.some(item=>routeSettlement(item.settlement)!=="полтава"&&!safe.includes(item));
  return {suggestions:unique.sort((a,b)=>a.distanceKm-b.distanceKm).slice(0,8),ambiguous,cityAmbiguous};
}
function manualHouseSuggestion(parsed:ReturnType<typeof parseHouseQuery>,q:string){
  return {
    label:`${parsed.street}, ${parsed.houseNumber}`,
    address:parsed.safe?[parsed.settlement,parsed.street,parsed.houseNumber].filter(Boolean).join(", "):q,
    meta:`${parsed.settlement||"Населений пункт уточнить менеджер"} · точний номер введено · менеджер перевірить`,
    street:parsed.street,houseNumber:parsed.houseNumber,settlement:parsed.settlement,
    areaType:parsed.settlement?(isPoltavaSettlement(parsed.settlement)?"city":"outside"):"unknown",
    distanceKm: null, lat: null, lon: null, manualAddress: true, approximateCoordinates: true,
  };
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
async function municipalHistoricalSearch(street: string, house: string, publicLookup=false, budgetMs=publicLookup?11000:8500, signal?:AbortSignal, requireCleanMiss:boolean|"saturated_photon"=false) {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),budgetMs);
  const abort=()=>controller.abort();
  if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
  try {
    // Search the official register using the street name (without street type)
    // and exact house. The response must independently match all fields.
    const url=new URL(MUNICIPAL_ADDRESS_URL);
    url.searchParams.set("limit","20");
    // The registry labels are "Полтава, street, house". Use a type-free query,
    // but retain the original typed street for strict response matching.
    const normalized=routeStreet(street,"Полтава");
    const typeToken=/^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|площа|майдан|шосе|набережна|узвіз|алея)$/iu;
    // The GIS labels usually omit street type, even when OSM puts it at the end.
    const registryStreet=normalized.canonical||street.replace(/^(?:вул\.|ул\.|пров\.|пер\.|просп\.|бул\.)\s*/iu, "").split(/\s+/u).filter(token=>!typeToken.test(token)).join(" ").trim();
    url.searchParams.set("key",`Полтава, ${registryStreet}${house?`, ${routeHouse(house)}`:""}`);
    const response=await fetch(url,{signal:controller.signal,redirect:"error",headers:{Accept:"application/json",Referer:"https://mbk.rada-poltava.gov.ua/"}});
    if(!response.ok)throw new Error("registry_unavailable");
    const payload=await response.json();
    if(!Array.isArray(payload?.data))throw new Error("registry_invalid_response");
    if(requireCleanMiss){
      // Do not lose evidence by filtering untyped/conflicting or malformed
      // target records out of the ordinary exact-resolution result.
      const target=routeStreet(street,"Полтава"),number=routeHouse(house);
      const clean=payload.data.length<20&&payload.data.every((record:any)=>{
        if(typeof record?.text!=="string")return false;
        const parts=record.text.split(",").map(text);
        if(parts.length!==3||!parts.every(Boolean)||!Number.isFinite(record.y)||!Number.isFinite(record.x))return false;
        const name=routeStreet(parts[1],parts[0]).name;
        // Exceptional capped Photon fallback also needs a fully interpretable
        // independent registry miss. Keep ordinary exact searches unchanged.
        if(requireCleanMiss==="saturated_photon"&&
           (routeSettlement(parts[0])!=="полтава"||!validNeighborStreetIdentity(name)||
            Math.abs(record.x)>180||Math.abs(record.y)>90||
            !validNeighborHouseNumber(parts[2])||distanceKm(CENTER.lat,CENTER.lon,record.y,record.x)>ADDRESS_SEARCH_RADIUS_KM))return false;
        return name!==target.name||routeHouse(parts[2])!==number;
      });
      return {suggestions:[],providerUnavailable:!clean};
    }
    if(!house&&publicLookup){
      // Street-only hints contain no building or guessed coordinate.
      const target=routeStreet(street,"Полтава"),seen=new Map<string,any>();
      for(const record of payload.data){
        const parts=String(record?.text||"").split(",").map(text),s=routeStreet(parts[1],parts[0]);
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
  }catch{return {suggestions:[],providerUnavailable:true}}finally{clearTimeout(timer);signal?.removeEventListener("abort",abort)}
}
// Public fallback for a Poltava street fragment or street + building. No
// customer fields, apartment/entrance text, or explicit other settlements.
function publicMunicipalTarget(raw: string) {
  const parsed=parseHouseQuery(raw);
  if(!parsed.safe||parsed.settlement&&routeSettlement(parsed.settlement)!=="полтава")return null;
  const street=parsed.street,house=parsed.houseNumber;
  if(/[,;]/u.test(street))return null;
  return routeStreet(street).name.length>=(house?3:4)&&municipalInputAllowed(street,house||"1")?{street,house}:null;
}
// This is a per-instance concurrency limit, not a global rate limiter. Coalesce
// simultaneous identical requests. Only street-only hints are cached briefly;
// exact customer building lookups are never retained after delivery of the result.
type MunicipalResult=Awaited<ReturnType<typeof municipalHistoricalSearch>>;
type MunicipalLease={promise:Promise<MunicipalResult>,release:()=>void};
type MunicipalFlight={promise:Promise<MunicipalResult>,controller:AbortController,waiters:number,done:boolean};
const publicMunicipalPending=new Map<string,MunicipalFlight>();
const publicStreetHintCache=new Map<string,{until:number,value:MunicipalResult}>();
function acquireMunicipalSearch(street:string,house:string,budgetMs=11000):MunicipalLease{
  const name=routeStreet(street),key=JSON.stringify([name.type,name.name,routeHouse(house),budgetMs]);
  const immediate=(value:MunicipalResult)=>({promise:Promise.resolve(value),release:()=>{}});
  const cached=!house?publicStreetHintCache.get(key):undefined;
  if(cached&&cached.until>Date.now())return immediate(cached.value);
  let flight=publicMunicipalPending.get(key);
  if(!flight){
    if(publicMunicipalPending.size>=4)return immediate({suggestions:[],providerUnavailable:true});
    const controller=new AbortController();
    const entry:MunicipalFlight={promise:municipalHistoricalSearch(street,house,true,budgetMs,controller.signal),controller,waiters:0,done:false};
    entry.promise=entry.promise.then(value=>{
      if(!house&&!controller.signal.aborted&&!value.providerUnavailable){
        if(publicStreetHintCache.size>=100)publicStreetHintCache.delete(publicStreetHintCache.keys().next().value!);
        publicStreetHintCache.set(key,{until:Date.now()+300000,value});
      }
      return value;
    }).finally(()=>{entry.done=true;if(publicMunicipalPending.get(key)===entry)publicMunicipalPending.delete(key)});
    publicMunicipalPending.set(key,entry);flight=entry;
  }
  const entry=flight;
  entry.waiters++;
  let released=false;
  return {promise:entry.promise,release:()=>{
    if(released)return;released=true;
    if(--entry.waiters===0&&!entry.done){
      entry.controller.abort();
      if(publicMunicipalPending.get(key)===entry)publicMunicipalPending.delete(key);
    }
  }};
}
async function publicMunicipalSearch(street:string,house:string){
  const lease=acquireMunicipalSearch(street,house);
  try{return await lease.promise}finally{lease.release()}
}
// A bounded primary search; the old route_search contract remains compatible.
async function historicalRouteSearch(body: any, municipalFallback=false, municipalBudgetMs=8500, canonicalRoute=false) {
  const street = cleanQuery(body?.street), settlement = cleanQuery(body?.settlement), house = cleanQuery(body?.houseNumber);
  if (!street || !settlement || !/^\d+[\p{L}\p{N}/-]*$/u.test(house)) return { suggestions: [] };
  const indexed=localBuildingSearch(street,settlement,house,true);
  if(indexed.ambiguous&&routeSettlement(settlement)!=="полтава")return {suggestions:[],providerUnavailable:false};
  if(indexed.suggestions.length===1)return {suggestions:indexed.suggestions,providerUnavailable:false};
  const allowMunicipal=municipalFallback&&routeSettlement(settlement)==="полтава"&&municipalInputAllowed(street,house);
  let municipalLease:MunicipalLease|undefined;
  const canParallel=allowMunicipal&&canonicalRoute&&!indexed.ambiguous;
  const startMunicipal=()=>{
    if(canonicalRoute){municipalLease??=acquireMunicipalSearch(street,house,municipalBudgetMs);return municipalLease.promise}
    return municipalHistoricalSearch(street,house,false,municipalBudgetMs);
  };
  const municipalTimer=canParallel?setTimeout(startMunicipal,450):undefined;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), allowMunicipal ? 5000 : 9500);
  const structured = new URL("https://photon.komoot.io/structured");
  for (const [key, value] of Object.entries({ city: settlement, street: routeStreet(street,settlement).canonical||street, housenumber: house, countrycode: "UA", bbox: SERVICE_BBOX, limit: "12", lat: String(CENTER.lat), lon: String(CENTER.lon) })) structured.searchParams.set(key, value);
  structured.searchParams.set("osm_tag","building");
  let failed = false, completed = false, suggestions:any[]=[];
  try {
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
        try { features.push(...await photonSearch(`${settlement}, ${routeStreet(street,settlement).canonical||street}, ${house}`, controller.signal)); completed = true; } catch { failed = true; }
      }
      suggestions=uniqueExactRoutes(validFeatures(features),street,settlement,house);
    } finally { clearTimeout(timer); if(municipalTimer!==undefined)clearTimeout(municipalTimer); }
    const resolution=exactHouseResolution(suggestions,street,settlement,house);
    if(resolution.status==="exact")return {suggestions:resolution.suggestions,providerUnavailable:false};
    // An internal customer-facing quote may recover a missing building, not
    // choose between contradictory candidate coordinates.
    if(allowMunicipal&&resolution.status==="missing"&&(!canonicalRoute||!indexed.ambiguous)){
      const municipal=await startMunicipal();
      // If the registry cannot positively identify one exact building, never
      // invent a point. A successful lookup with no exact match is a miss, not
      // a global outage (finance can continue with subsequent addresses).
      return municipal;
    }
    return { suggestions:resolution.suggestions, providerUnavailable: resolution.status==="missing" && (failed || !completed) };
  } finally { municipalLease?.release(); }
}

type ConfirmedHouseRoute = {
  canonicalAddress: string;
  routeKm: number;
  outsideKm: number;
  distanceSource: string;
  verified: true;
};
const confirmedHouseRoutes = new Map<string, { until: number; route: ConfirmedHouseRoute }>();
const houseRoutesInFlight = new Map<string, Promise<ConfirmedHouseRoute | null>>();
const HOUSE_ROUTE_TTL_MS = 5 * 60_000;


// This is a test-only, server-side opt-in. The client cannot select the mode,
// graph, cache digest, coordinates or provider. OFF retains all legacy calls.
function ownRouteTestEnabled(){return Deno.env.get("VACLEANER_ROUTE_PROVIDER")==="own-cache-test"}
// Reference labels require their own explicit opt-in in the own-route mode.
// No labelled-but-unlocated address enters the authoritative route path.
let drvLabelPromise:Promise<DrvLabelProvider|null>|undefined;
async function drvLocalSuggestions(intent:ReturnType<typeof parseHouseQuery>){
  if(!ownRouteTestEnabled()||Deno.env.get("VACLEANER_DRV_LABEL_PROVIDER")!==DRV_LABEL_TEST_MODE)return [];
  drvLabelPromise??=initializeDrvLabelProvider({index:drvPublicLabels,currentMode:()=>ownRouteTestEnabled()?Deno.env.get("VACLEANER_DRV_LABEL_PROVIDER")||"":"off"});
  return (await drvLabelPromise)?.lookup(intent)||[];
}

let ownRoadProviderPromise:Promise<AuthoritativeRoadProvider|null>|undefined;
function ownRoadTrust(){return {mode:Deno.env.get("VACLEANER_ROUTE_PROVIDER")||"",cacheSha256:Deno.env.get("VACLEANER_OWN_ROUTE_CACHE_SHA256")||"",graphSha256:Deno.env.get("VACLEANER_OWN_ROUTE_GRAPH_SHA256")||""}}
const ownRowsByPoint=new Map<string,LocalAddressRow[]>();
let ownPointsIndexed=false;
function ownIdentity(house:any){
  if(house?.provider!=="osm_local_index"||house.manualAddress||house.approximateCoordinates||!Number.isFinite(house.lat)||!Number.isFinite(house.lon))return null;
  if(!ownPointsIndexed){
    for(const row of localAddressIndex.rows as LocalAddressRow[]){
      const point=JSON.stringify([Math.round(row[3]*1e7),Math.round(row[4]*1e7)]),list=ownRowsByPoint.get(point)||[];
      list.push(row);ownRowsByPoint.set(point,list);
    }
    ownPointsIndexed=true;
  }
  const point=JSON.stringify([Math.round(house.lat*1e7),Math.round(house.lon*1e7)]);
  const rows=(ownRowsByPoint.get(point)||[]).filter(row=>routeSettlement(row[0])===routeSettlement(house.settlement)&&exactTypedStreet(house.street,row[1],row[0])&&routeHouse(house.houseNumber)===routeHouse(row[2]));
  if(rows.length!==1)return null;
  return {source:"osm_local_index" as const,status:"exact" as const,id:rows[0][5],lat:house.lat,lon:house.lon};
}
// OSM old_name evidence is separate from canonical address identity. Only
// ON may use it, after exact index/cache pin verification. A bare street
// provides explicit locality suggestions; a confirmed route still requires
// the caller's explicit settlement. Current-name and ambiguous matches win.
type OwnStreetAlias = [string,string,string,string[],string[],string[]];
const oldAliasData=(localAddressIndex as any).oldStreetAliasEvidence;
const ownStreetAliases:OwnStreetAlias[]=oldAliasData?.schema===1&&oldAliasData.pbfSha256===localAddressIndex.pbfSha256&&Array.isArray(oldAliasData.rows)?oldAliasData.rows:[];
function ownAliasMatches(street:string,settlement:string,partial=false){
  const town=routeSettlement(settlement),matches=ownStreetAliases.filter(row=>{
    if(!Array.isArray(row)||row.length!==6||town&&routeSettlement(row[0])!==town)return false;
    const q=routeStreet(street,row[0]),a=routeStreet(row[1],row[0]),b=routeStreet(row[2],row[0]);
    return Boolean(q.name&&a.name&&b.name&&b.type&&(!q.type||q.type===b.type)&&(!a.type||a.type===b.type)&&
      (partial?q.name.length>=3&&a.name.startsWith(q.name):a.name===q.name));
  });
  // Static compatibility aliases and spelling normalization must not merge
  // historically distinct target identities within the same locality.
  const groups=new Map<string,OwnStreetAlias[]>();
  for(const r of matches){const key=JSON.stringify([routeSettlement(r[0]),routeStreet(r[1],r[0]).name]);const g=groups.get(key)||[];g.push(r);groups.set(key,g)}
  return [...groups.values()].flatMap(g=>{
    const unique=new Map(g.map(r=>[JSON.stringify(routeStreet(r[2],r[0])),r]));
    return unique.size===1?[unique.values().next().value!]:[];
  }).slice(0,8);
}
async function ownAliasProvider(){
  ownRoadProviderPromise??=initializeOwnRoadProvider({cache:ownRoadCertificates,index:localAddressIndex,origin:SERVICE_ORIGIN,center:CENTER,currentTrust:ownRoadTrust});
  const provider=await ownRoadProviderPromise;
  return provider?.isAvailable()?provider:null;
}
function aliasSuggestion(item:any,alias:OwnStreetAlias){
  return {...item,matchedStreetAlias:alias[1],meta:`${item.meta} · стара назва: ${alias[1]}`};
}
async function ownLocalBuildingSearch(street:string,settlement:string,house:string){
  const direct=localBuildingSearch(street,settlement,house,true);
  if(direct.ambiguous||direct.cityAmbiguous||settlement&&direct.suggestions.length)return direct;
  const aliases=ownAliasMatches(street,settlement);
  if(!aliases.length||!await ownAliasProvider())return direct;
  const suggestions=[...direct.suggestions];
  for(const alias of aliases){
    const indexed=localBuildingSearch(alias[2],alias[0],house,true);
    if(indexed.ambiguous||indexed.cityAmbiguous||indexed.suggestions.length!==1)continue;
    const [candidate]=indexed.suggestions;
    // For an explicit locality only one exact canonical destination is allowed.
    if(suggestions.some(x=>routeSettlement(x.settlement)===routeSettlement(candidate.settlement)&&x.address!==candidate.address))continue;
    if(!suggestions.some(x=>x.address===candidate.address))suggestions.push(aliasSuggestion(candidate,alias));
  }
  return {...direct,suggestions:suggestions.slice(0,8)};
}
async function ownLocalStreetSearch(street:string,settlement:string){
  const direct=localStreetSearch(street,settlement),aliases=ownAliasMatches(street,settlement,true);
  if(!aliases.length||!await ownAliasProvider())return direct;
  const suggestions=[...direct];
  for(const alias of aliases){
    const indexed=localStreetSearch(alias[2],alias[0]).filter(x=>exactTypedStreet(alias[2],x.street,x.settlement));
    if(indexed.length!==1)continue;
    const [candidate]=indexed;
    if(!suggestions.some(x=>x.address===candidate.address))suggestions.push(aliasSuggestion(candidate,alias));
  }
  return suggestions.slice(0,8);
}
async function ownConfirmedHouseRoute(parsed:ReturnType<typeof parseHouseQuery>):Promise<ConfirmedHouseRoute|null>{
  try{
    const indexed=await ownLocalBuildingSearch(parsed.street,parsed.settlement,parsed.houseNumber);
    if(indexed.ambiguous||indexed.cityAmbiguous||indexed.suggestions.length!==1)return null;
    const house=indexed.suggestions[0];
    if(exactHouseResolution(indexed.suggestions,house.matchedStreetAlias?house.street:parsed.street,parsed.settlement,parsed.houseNumber).status!=="exact")return null;
    const identity=ownIdentity(house);
    if(!identity)return null;
    ownRoadProviderPromise??=initializeOwnRoadProvider({cache:ownRoadCertificates,index:localAddressIndex,origin:SERVICE_ORIGIN,center:CENTER,currentTrust:ownRoadTrust});
    const provider=await ownRoadProviderPromise,road=provider?.resolve(identity);
    if(!road||!ownRouteTestEnabled())return null;
    return {canonicalAddress:house.address,routeKm:Math.round(road.routeKm*10)/10,outsideKm:Math.round(Math.min(road.routeKm,road.outsideKm)*10)/10,distanceSource:road.source,verified:true};
  }catch{return null}
}

async function confirmedHouseRoute(address: string) {
  const parsed = parseHouseQuery(cleanQuery(address));
  if (!parsed.safe || !parsed.settlement || !parsed.street || !parsed.houseNumber) return null;
  // The own provider never uses the legacy TTL cache or external fallback.
  if(ownRouteTestEnabled())return ownConfirmedHouseRoute(parsed);
  // The cache is scoped to this loaded address index and routing origin.
  const street = routeStreet(parsed.street,parsed.settlement);
  const key = JSON.stringify([SERVICE_ORIGIN, routeSettlement(parsed.settlement), street.type, street.name, routeHouse(parsed.houseNumber)]);
  const cached = confirmedHouseRoutes.get(key);
  if (cached && cached.until > Date.now()) return cached.route;
  const pending = houseRoutesInFlight.get(key);
  if (pending) return pending;
  if (houseRoutesInFlight.size >= 24) return null;
  const resolve = async (): Promise<ConfirmedHouseRoute | null> => {
    // Primary and official registry overlap after 450 ms on eligible exact city
    // misses, followed by a bounded 5.5 s verified road lookup. No guessed distance.
    const result = await historicalRouteSearch(parsed, true, 4000, true);
    const [house] = result.suggestions;
    if (exactHouseResolution(result.suggestions,parsed.street,parsed.settlement,parsed.houseNumber).status!=="exact" || result.suggestions.length!==1 || !Number.isFinite(house.lat) || !Number.isFinite(house.lon)) return null;
    const route = await pricingDistance(house.lat, house.lon);
    if (!["road_city", "road"].includes(route.source)) return null;
    const confirmed = { canonicalAddress: house.address, routeKm: Math.round(route.routeKm * 10) / 10,
      outsideKm: Math.round(Math.min(route.routeKm, route.outsideKm) * 10) / 10, distanceSource: route.source, verified: true as const };
    if (confirmedHouseRoutes.size >= 256) confirmedHouseRoutes.delete(confirmedHouseRoutes.keys().next().value!);
    confirmedHouseRoutes.set(key, { until: Date.now() + HOUSE_ROUTE_TTL_MS, route: confirmed });
    return confirmed;
  };
  const request = resolve().catch(() => null).finally(() => houseRoutesInFlight.delete(key));
  houseRoutesInFlight.set(key, request);
  return request;
}

// Deliberately separate from exact address, route and financial contracts.
// A neighbour's road route is evidence about that neighbour, never an inferred
// coordinate or verified distance for the typed building. No customer fields
// or quote are returned or persisted by this action.
type NeighborEstimate={kind:"estimate_only";distanceMinKm:number;distanceMaxKm:number};
// Local-only display fallback. Distances describe sampled roads over a street,
// not a verified missing house. No coordinates, tier, quote or financial state.
let streetRangeProviderPromise:Promise<StreetRangeProvider|null>|undefined;
async function currentStreetRangeProvider(){
  if(!await ownAliasProvider())return null;
  streetRangeProviderPromise??=initializeStreetRangeProvider({artifact:streetRangeArtifact,origin:SERVICE_ORIGIN,currentTrust:ownRoadTrust,expectedCacheSha256:OWN_ROUTE_PIN.cacheSha256});
  const provider=await streetRangeProviderPromise;
  return provider?.isAvailable()?provider:null;
}
async function ownStreetEstimate(q:string){
  try{
    if(!ownRouteTestEnabled()||q.includes(" · "))return null;
    const parsed=parseHouseQuery(q),town=routeSettlement(parsed.settlement);
    const street=routeStreet(parsed.street,parsed.settlement),house=routeHouse(parsed.houseNumber);
    if(!parsed.safe||!town||!validNeighborStreetIdentity(street.name)||street.name.length<3||
       !/^[1-9]\d{0,2}(?:[а-яіїєґ]|[/-][1-9]\d{0,2}[а-яіїєґ]?)?$/u.test(house)||
       !/^[\p{L}\p{N} .’'ʼ`«»"()-]{3,100}$/u.test(parsed.street))return null;
    // Never substitute a hint for an available exact route. Ambiguous
    // building identity can only receive a street-wide, non-house hint.
    const exact=await ownConfirmedHouseRoute(parsed);
    if(exact)return null;
    // Require the exact ON generation to remain valid too. Both artifacts
    // share the same reviewed graph/profile/source/origin and expiry.
    return (await currentStreetRangeProvider())?.resolve(town,street.name,street.type)||null;
  }catch{return null}
}

const neighborEstimatePending=new Map<string,Promise<NeighborEstimate|null>>();
const ESTIMATE_GAP_METERS=250,ESTIMATE_ROUTE_SPREAD_METERS=500,ESTIMATE_PADDING_METERS=500,ESTIMATE_SNAP_KM=.05;
// One micrometre only absorbs floating-point representation at inclusive
// thresholds (geodesic and fractional native OSRM meters); a genuinely larger
// separation or spread still fails the same gate.
const ESTIMATE_NUMERIC_EPSILON_METERS=1e-6;
function neighborAnchors(parsed:ReturnType<typeof parseHouseQuery>){
  const town=routeSettlement(parsed.settlement),street=routeStreet(parsed.street,parsed.settlement),house=routeHouse(parsed.houseNumber);
  // The municipality registry is independent exact-address evidence for Poltava.
  // No estimates outside its coverage until an equivalent source is supported.
  if(!parsed.safe||town!=="полтава"||!street.type||!street.name||!/^[1-9]\d{0,4}$/.test(house)||!municipalInputAllowed(parsed.street,house))return null;
  const types=localStreetTypes.get(JSON.stringify([town,street.name]));
  if(types?.size!==1||!types.has(street.type))return null;
  // Any real target row, even if its identity or coordinate is ambiguous,
  // makes this action ineligible: exact verification remains the sole path.
  const targetRows=localBuildingsByHouse.get(JSON.stringify([street.name,house]))||[];
  if(targetRows.some(row=>routeSettlement(row[0])===town))return null;
  const number=Number(house),groups=new Map<number,LocalAddressRow[]>();
  for(const row of localAddressIndex.rows as LocalAddressRow[]){
    const s=routeStreet(row[1],row[0]),h=routeHouse(row[2]),base=/^([1-9]\d{0,4})(?:[\p{L}])?$/u.exec(h);
    if(routeSettlement(row[0])!==town||s.name!==street.name||!base)continue;
    const n=Number(base[1]);
    if(n===number||Math.abs(n-number)>2)continue;
    const list=groups.get(n)||[];list.push(row);groups.set(n,list);
  }
  const unique=(rows:LocalAddressRow[])=>{
    const ids=new Set(rows.map(row=>row[5])),points=new Set(rows.map(row=>JSON.stringify([row[3],row[4]])));
    // Repeated identical source rows are fine, not distinct anchor evidence.
    if(ids.size!==1||points.size!==1)return null;
    const row=rows[0];
    return routeStreet(row[1],row[0]).type===street.type&&/^[nwr][1-9]\d*$/.test(row[5])&&Number.isFinite(row[3])&&Number.isFinite(row[4])&&distanceKm(CENTER.lat,CENTER.lon,row[3],row[4])<=localAddressIndex.radiusKm?row:null;
  };
  const lower=Array.from(groups.keys()).filter(n=>n<number).sort((a,b)=>b-a)[0];
  const upper=Array.from(groups.keys()).filter(n=>n>number).sort((a,b)=>a-b)[0];
  if(lower===undefined||upper===undefined)return null;
  const a=unique(groups.get(lower)!),b=unique(groups.get(upper)!);
  if(!a||!b||a[5]===b[5])return null;
  const gapMeters=distanceKm(a[3],a[4],b[3],b[4])*1000;
  return gapMeters>0&&gapMeters<=ESTIMATE_GAP_METERS+ESTIMATE_NUMERIC_EPSILON_METERS?[a,b]:null;
}
function validNeighborHouseNumber(value:unknown){
  const typed=typeof value==="string"||typeof value==="number"&&Number.isSafeInteger(value);
  return typed&&/^[1-9]\d{0,4}(?:[\p{L}]|[/-][1-9]\d{0,4}[\p{L}]?)?$/u.test(routeHouse(value));
}
function validNeighborStreetIdentity(name:string){
  return Boolean(name&&/[\p{L}]/u.test(name)&&
    !/^(?:unknown|unnamed|null|undefined|n\s*a|невідомо|невідома|без назви|безіменна|не визначено)$/u.test(name));
}
// A full Photon page is ranked, not an exhaustive absence proof. For a
// display-only estimate it may be non-contradictory evidence only when every
// row is a complete, explicitly different building and the independent
// registry + two already certified local anchors still pass.
function photonUnrelatedBuildings(features:any[],parsed:ReturnType<typeof parseHouseQuery>){
  const target=routeStreet(parsed.street,parsed.settlement).name;
  return features.length<=16&&features.every(feature=>{
    const p=feature?.properties,coords=feature?.geometry?.coordinates;
    if(!p||typeof p!=="object"||!exactBuildingFeature(feature)||!Array.isArray(coords)||
       typeof coords[0]!=="number"||typeof coords[1]!=="number"||Math.abs(coords[0])>180||Math.abs(coords[1])>90||!inSearchArea(feature)||
       !validNeighborHouseNumber(p.housenumber)||typeof p.street!=="string"||
       (p.countrycode!==undefined&&(typeof p.countrycode!=="string"||p.countrycode.toUpperCase()!=="UA")))return false;
    const localities=[p.village,p.hamlet,p.town,p.city].filter(value=>value!==undefined&&value!==null&&value!=="");
    if(!localities.length||localities.some(value=>typeof value!=="string"||!/[\p{L}]/u.test(value)))return false;
    const names=new Set(localities.map(routeSettlement));
    if(names.size!==1||!names.has(routeSettlement(parsed.settlement)))return false;
    const street=routeStreet(p.street,parsed.settlement).name;
    // Unnamed/placeholder and partial matching identities are not evidence
    // that this row belongs to a genuinely different street.
    return Boolean(validNeighborStreetIdentity(street)&&
      !(` ${street} `).includes(` ${target} `)&&!(` ${target} `).includes(` ${street} `));
  });
}
function photonCleanMiss(features:any[],parsed:ReturnType<typeof parseHouseQuery>){
  const name=routeStreet(parsed.street,parsed.settlement).name,house=routeHouse(parsed.houseNumber);
  return features.length<16&&features.every(feature=>{
    const p=feature?.properties;
    if(!p||typeof p!=="object"||!coordinates(feature))return false;
    // A result with the requested house but missing fields is not a clean
    // miss. Reject any candidate with the target street+number, even a
    // wrong/unknown type/locality or non-building result.
    const building=exactBuildingFeature(feature)||p.type==="house";
    const streetOnly=!building&&(p.osm_key==="highway"||p.type==="street");
    const sourceTown=settlementOf(p),sourceName=typeof p.street==="string"?routeStreet(p.street,sourceTown).name:"";
    const otherStreet=Boolean(sourceTown&&sourceName&&sourceName!==name);
    const missing=p.housenumber==null||p.housenumber==="";
    if(missing&&streetOnly)return Boolean(sourceTown&&(sourceName||typeof p.name==="string"&&text(p.name)));
    const typedNumber=typeof p.housenumber==="string"||typeof p.housenumber==="number"&&Number.isSafeInteger(p.housenumber);
    const candidate=typedNumber?routeHouse(p.housenumber):"";
    const validNumber=/^\d{1,5}(?:[\p{L}]|[/-]\d{1,5}[\p{L}]?)?$/u.test(candidate);
    // A building without a well-formed house number is incomplete evidence,
    // not a clean miss, unless its different street identity is explicit.
    if(!validNumber)return building&&otherStreet;
    if(candidate!==house)return true;
    return otherStreet;
  });
}
async function neighborRoadDistance(row:LocalAddressRow,signal:AbortSignal){
  const [, , ,lat,lon]=row;
  const url=`${OSRM_URL}/${SERVICE_ORIGIN.lon},${SERVICE_ORIGIN.lat};${lon},${lat}?overview=full&geometries=geojson&steps=false`;
  const res=await fetch(url,{signal,headers:{Accept:"application/json"}});
  if(!res.ok)throw new Error("road_unavailable");
  const data=await res.json();
  return trustedRoad(data,lat,lon).meters;
}
async function neighborEstimate(q:string):Promise<NeighborEstimate|null>{
  const parsed=parseHouseQuery(q),anchors=neighborAnchors(parsed);
  if(!anchors)return null;
  const street=routeStreet(parsed.street,parsed.settlement);
  const key=JSON.stringify([routeSettlement(parsed.settlement),street.type,street.name,routeHouse(parsed.houseNumber)]);
  const prior=neighborEstimatePending.get(key);
  if(prior)return prior;
  if(neighborEstimatePending.size>=2)return null;
  const resolve=async():Promise<NeighborEstimate|null>=>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    try{
      const structured=await photonStructuredBuilding(parsed.street,parsed.settlement,parsed.houseNumber,controller.signal);
      if(structured.length===16?!photonUnrelatedBuildings(structured,parsed):!photonCleanMiss(structured,parsed))return null;
      const free=await photonSearch(`${parsed.settlement}, ${parsed.street}, ${parsed.houseNumber}`,controller.signal,true,true);
      const capped=structured.length===16||free.length===16;
      if(capped?(!photonUnrelatedBuildings(structured,parsed)||!photonUnrelatedBuildings(free,parsed)):!photonCleanMiss(free,parsed))return null;
      const registry=await municipalHistoricalSearch(parsed.street,parsed.houseNumber,true,4000,controller.signal,capped?"saturated_photon":true);
      if(registry.providerUnavailable||controller.signal.aborted)return null;
    }finally{clearTimeout(timer)}
    const roads=new AbortController(),roadTimer=setTimeout(()=>roads.abort(),5500);
    try{
      // Serial requests, never a deliberate neighbour burst. A permitted
      // routing provider and a shared cross-instance quota are still needed.
      const distances:number[]=[];
      for(const row of anchors){
        if(distances.length)await new Promise(resolve=>setTimeout(resolve,1000));
        if(roads.signal.aborted)return null;
        distances.push(await neighborRoadDistance(row,roads.signal));
      }
      const minMeters=Math.min(...distances),maxMeters=Math.max(...distances);
      // OSRM distances are meters. Keep them in their native unit for the
      // inclusive spread boundary and outward rounding to 100m.
      if(maxMeters-minMeters>ESTIMATE_ROUTE_SPREAD_METERS+ESTIMATE_NUMERIC_EPSILON_METERS)return null;
      if(roads.signal.aborted)return null;
      return {kind:"estimate_only",distanceMinKm:Math.floor(Math.max(0,minMeters-ESTIMATE_PADDING_METERS)/100)/10,distanceMaxKm:Math.ceil((maxMeters+ESTIMATE_PADDING_METERS)/100)/10};
    }finally{roads.abort();clearTimeout(roadTimer)}
  };
  const request=resolve().catch(()=>null).finally(()=>neighborEstimatePending.delete(key));
  neighborEstimatePending.set(key,request);
  return request;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json(req, { error: "origin_not_allowed", suggestions: [] }, 403);
  if (!["GET", "POST"].includes(req.method)) return json(req, { error: "method_not_allowed", suggestions: [] }, 405);

  let body: any = {};
  if (req.method === "POST") { try { body = await req.json(); } catch { body = {}; } }
  const action = String(body?.action || "search");

  // Own-route test traffic must carry address text only in POST bodies; no
  // external address/route lookups and no unverified neighbour estimates.
  if(ownRouteTestEnabled()&&req.method!=="POST")return json(req,{error:"method_not_allowed",suggestions:[]},405);
  if(action==="neighbor_estimate"){
    if(req.method!=="POST")return json(req,{estimate:null},405);
    if(body?.publicLookup!==true||!origin||!ALLOWED_ORIGINS.has(origin)){
      const status=await municipalAdminAuthorized(req);
      if(status!==200)return json(req,{estimate:null},status);
    }
    const q=body?.q;
    if(typeof q!=="string"||q.length>140||/[<>\u0000-\u001f]/u.test(q))return json(req,{estimate:null});
    if(ownRouteTestEnabled())return json(req,{estimate:await ownStreetEstimate(q)});
    return json(req,{estimate:await neighborEstimate(q)});
  }

  if (action === "confirmed_house_route") {
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!service || req.headers.get("Authorization") !== `Bearer ${service}`)
      return json(req, { error: "unauthorized" }, 401);
    const address = typeof body?.address === "string" ? body.address : "";
    return json(req, { route: await confirmedHouseRoute(address) });
  }

  if (action === "route_search") {
    const municipalRequested=body?.municipalFallback===true;
    if(municipalRequested){const status=await municipalAdminAuthorized(req);if(status!==200)return json(req,{error:status===401?"unauthorized":status===403?"forbidden":"authorization_unavailable",suggestions:[]},status);}
    if(ownRouteTestEnabled()){
      const street=cleanQuery(body?.street),settlement=cleanQuery(body?.settlement),house=cleanQuery(body?.houseNumber);
      if(!street||!settlement||!/^\d+[\p{L}\p{N}/-]*$/u.test(house))return json(req,{suggestions:[]});
      const local=await ownLocalBuildingSearch(street,settlement,house);
      return json(req,{suggestions:!local.ambiguous&&!local.cityAmbiguous&&local.suggestions.length===1?local.suggestions:[],providerUnavailable:false});
    }
    return json(req, await historicalRouteSearch(body,municipalRequested));
  }

  if (action === "quote") {
    // Legacy coordinate-only requests cannot prove an exact canonical address
    // and never authorize cached pricing in the own-route experiment.
    if(ownRouteTestEnabled())return json(req,{pricingDistanceKm:null,routeKm:null,distanceSource:"manual_required",cityBoundaryModelKm:CITY_BOUNDARY_RADIUS_KM});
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
  const intent=parseHouseQuery(q);
  if(ownRouteTestEnabled()){
    let suggestions:any[]=[];
    if(intent.safe&&!intent.houseNumber){
      suggestions=await ownLocalStreetSearch(intent.street,intent.settlement);
      if(suggestions.length<8){
        const official=await drvLocalSuggestions(intent);
        const seen=new Set(suggestions.map(item=>JSON.stringify([routeSettlement(item.settlement),routeStreet(item.street,item.settlement).name,routeStreet(item.street,item.settlement).type])));
        suggestions.push(...official.filter(item=>!seen.has(JSON.stringify([routeSettlement(item.settlement),routeStreet(item.street,item.settlement).name,routeStreet(item.street,item.settlement).type]))).slice(0,8-suggestions.length));
      }
    }
    if(intent.safe&&intent.houseNumber){
      const local=await ownLocalBuildingSearch(intent.street,intent.settlement,intent.houseNumber);
      suggestions=!local.ambiguous&&!local.cityAmbiguous?local.suggestions:[];
      if(!suggestions.length)suggestions=await drvLocalSuggestions(intent);
      if(!suggestions.length)suggestions=[manualHouseSuggestion(intent,q)];
    }
    return json(req,{suggestions,provider:"OpenStreetMap / local address index",quoteProvider:"Own OSRM test",streetEstimateAvailable:Boolean(await currentStreetRangeProvider()),addressSearchRadiusKm:ADDRESS_SEARCH_RADIUS_KM,providerDegraded:false});
  }
  if(intent.safe&&!intent.houseNumber){
    const streets=localStreetSearch(intent.street,intent.settlement);
    if(streets.length)return json(req,{suggestions:streets,provider:"OpenStreetMap / local street index",quoteProvider:"OSRM",addressSearchRadiusKm:ADDRESS_SEARCH_RADIUS_KM,providerDegraded:false});
  }
  let cityIndexAmbiguous=false;
  if(intent.safe&&intent.houseNumber){
    const indexed=localBuildingSearch(intent.street,intent.settlement,intent.houseNumber,true);
    cityIndexAmbiguous=indexed.cityAmbiguous;
    // Exact local city records are already accepted by confirmed_house_route.
    // A conflicting city snapshot still uses the existing independent provider
    // fallback; an ambiguous suburb retains its existing manual-only behavior.
    if(indexed.suggestions.length||(indexed.ambiguous&&routeSettlement(intent.settlement)!=="полтава")){
      const suggestions=indexed.suggestions.length?indexed.suggestions:[manualHouseSuggestion(intent,q)];
      return json(req,{suggestions,provider:"OpenStreetMap / local address index",quoteProvider:"OSRM",addressSearchRadiusKm:ADDRESS_SEARCH_RADIUS_KM,providerDegraded:false});
    }
  }
  const municipalTarget=publicLookup&&(!intent.settlement||routeSettlement(intent.settlement)==="полтава")?publicMunicipalTarget(q):null;
  let municipalLease:MunicipalLease|undefined;
  const startMunicipal=()=>{
    municipalLease??=acquireMunicipalSearch(municipalTarget!.street,municipalTarget!.house);
    return municipalLease.promise;
  };
  // Local index already had its chance. Avoid waiting for a slow Photon before
  // beginning the exact official lookup; fast primary matches still need no extra call.
  const municipalTimer=municipalTarget?.house&&!cityIndexAmbiguous?setTimeout(startMunicipal,450):undefined;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), intent.houseNumber?(municipalTarget?5000:9500):municipalTarget?2400:5200);
  try {
    const parsed = parseHouseQuery(q);
    const seenFeatures = new Set<string>();
    const features: any[] = [];
    let providerFailed = false, exactRelevantHouseFound = false;
    const variants=parsed.safe?searchVariants(q):[];
    for (const [index,candidate] of variants.entries()) {
      try {
        const batch = index===0&&parsed.houseNumber&&parsed.settlement ? await photonStructuredBuilding(parsed.street,parsed.settlement,parsed.houseNumber,controller.signal) : await photonSearch(candidate, controller.signal, Boolean(parsed.houseNumber)&&index===0);
        for (const feature of batch) {
          const point = coordinates(feature);
          const p = feature?.properties || {};
          const featureStreet = text(p.street) || (p.osm_key === "highway" ? text(p.name) : "") || (p.type === "street" ? text(p.name) : "");
          const identity=routeStreet(featureStreet,settlementOf(p));
          const key=JSON.stringify([p.osm_type||"",p.osm_id||"",point?.lat??null,point?.lon??null,routeSettlement(settlementOf(p)),identity.name,identity.type,routeHouse(p.housenumber)]);
          if (seenFeatures.has(key)) continue;
          seenFeatures.add(key);
          features.push(feature);
          if (exactBuildingFeature(feature) && parsed.houseNumber && exactTypedStreet(parsed.street, featureStreet,settlementOf(p)) && routeHouse(parsed.houseNumber) === routeHouse(p.housenumber) && settlementOf(p) && (!parsed.settlement || routeSettlement(parsed.settlement)===routeSettlement(settlementOf(p))) && inSearchArea(feature)) exactRelevantHouseFound = true;
        }
      } catch (err) {
        if ((err as any)?.name === "AbortError"&&!publicLookup) throw err;
        providerFailed = true;
        if(publicLookup)break;
      }
      if (exactRelevantHouseFound) break;
    }

    const seen = new Set<string>();
    const formatted=features.filter(inSearchArea).map(formatFeature).filter(Boolean) as any[];
    // Each settlement is resolved by the exact same missing/exact/ambiguous
    // decision as the confirmed-route endpoint. An untyped query may display
    // distinct settlement choices, never conflicting points within one town.
    const towns=[...new Map(formatted.filter(item=>item.settlement).map(item=>[routeSettlement(item.settlement),String(item.settlement)])).values()];
    const exactOptions=parsed.houseNumber?towns.flatMap(town=>{
      const result=exactHouseResolution(formatted,parsed.street,town,parsed.houseNumber);
      return result.status==="exact"?result.suggestions:[];
    }):[];
    let suggestions: any[] = (parsed.houseNumber?[...exactOptions,...formatted.filter(item=>!item.houseNumber)]:withoutAmbiguousHouses(formatted))
      .map((item: any) => ({ ...item, streetScore: streetMatchScore(parsed.street, item.street || item.label), exactHouse: normalizeHouse(parsed.houseNumber) && routeHouse(parsed.houseNumber) === routeHouse(item.houseNumber) }))
      .filter((item: any) => (!parsed.street || item.streetScore > 0) && (!parsed.settlement || routeSettlement(item.settlement)===routeSettlement(parsed.settlement)))
      .sort((a: any, b: any) => Number(Boolean(b.exactHouse)) - Number(Boolean(a.exactHouse)) || b.streetScore - a.streetScore || Number(Boolean(b.houseNumber)) - Number(Boolean(a.houseNumber)) || a.distanceKm - b.distanceKm)
      .filter((item: any) => { const key = String(item.address).toLocaleLowerCase("uk-UA"); if (seen.has(key)) return false; seen.add(key); return true; })
      .map(({ streetScore, exactHouse, ...item }: any) => item);

    // Do not offer an unconfirmed nearby house in a public exact-address lookup.
    // The primary route may be unavailable or only know the street. The customer
    // can continue with their typed address while this independent lookup runs.
    if(municipalTarget&&!municipalTarget.house){
      const name=routeStreet(municipalTarget.street).name;
      if(!suggestions.some(item=>routeSettlement(item.settlement)==="полтава"&&routeStreet(item.street,item.settlement).name.startsWith(name))){
        clearTimeout(timer);
        const registry=await publicMunicipalSearch(municipalTarget.street,"");
        suggestions=[...registry.suggestions,...suggestions];
        if(registry.providerUnavailable)providerFailed=true;
      }
    } else if(municipalTarget){
      clearTimeout(timer);
      const exact=exactHouseResolution(formatted,municipalTarget.street,"Полтава",municipalTarget.house);
      const verifiedElsewhere=!parsed.settlement&&suggestions.some(item=>routeSettlement(item.settlement)!=="полтава"&&routeHouse(item.houseNumber)===routeHouse(parsed.houseNumber)&&exactTypedStreet(parsed.street,item.street,item.settlement));
      if(exact.status!=="exact"&&!verifiedElsewhere){
        suggestions=suggestions.filter(item=>!item.houseNumber||routeSettlement(item.settlement)!=="полтава");
        // Registry may recover a primary miss, not resolve contradictory
        // primary building coordinates or a conflicting local city snapshot.
        if(exact.status==="missing"&&!cityIndexAmbiguous){
          const registry=await startMunicipal();
          const resolved=exactHouseResolution(registry.suggestions,municipalTarget.street,"Полтава",municipalTarget.house);
          if(resolved.status==="exact")suggestions=[resolved.suggestions[0],...suggestions.filter(item=>!item.houseNumber)];
          if(registry.providerUnavailable)providerFailed=true;
        }
      }
    }

    // Autocomplete is an assistant, not a gate. If OSM/Photon knows the street but
    // misses the typed building (or returns only neighbouring houses), put the
    // user's own address first as a manual option. It has no invented
    // coordinates and therefore can never pollute route/fuel analytics.
    if(parsed.houseNumber) suggestions=suggestions.filter(item=>!item.houseNumber||(exactTypedStreet(parsed.street,item.street||item.label,item.settlement)&&routeHouse(item.houseNumber)===routeHouse(parsed.houseNumber)));
    const exactHouse = parsed.houseNumber && suggestions.some((item: any) => exactTypedStreet(parsed.street, item.street || item.label,item.settlement) && routeHouse(parsed.houseNumber) === routeHouse(item.houseNumber));
    if (parsed.houseNumber && !exactHouse) {
      suggestions.unshift(manualHouseSuggestion(parsed,q));
    }

    suggestions = suggestions.slice(0, 8);
    return json(req, { suggestions, provider: "OpenStreetMap / Photon", quoteProvider: "OSRM", addressSearchRadiusKm: ADDRESS_SEARCH_RADIUS_KM, retried: true, providerDegraded: providerFailed && !suggestions.length });
  } catch {
    return json(req, { suggestions: [], providerUnavailable: true });
  } finally {
    if(municipalTimer!==undefined)clearTimeout(municipalTimer);
    municipalLease?.release();
    clearTimeout(timer);
  }
});
