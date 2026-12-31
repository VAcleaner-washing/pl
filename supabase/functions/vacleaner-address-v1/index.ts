import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";
import localAddressIndex from "./osm-address-index.json" with {type:"json"};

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

    if (typeof route.distance !== "number" || !Number.isFinite(route.distance) || route.distance < 0) throw new Error("route_missing");
    const routeKm = route.distance / 1000;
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
  const localityPrefix=/^(?:місто|село|селище|смт\.?|[мс]\.)\s+/iu;
  const streetPrefix=/^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа|майдан|набережна|узвіз|алея)\s+/iu;
  const housePattern=/^(.*?)[,\s]+(\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?)$/u;
  const houseOnly=/^\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?$/u;
  const privateDetails=/(?:під[’'ʼ`]?їзд|подъезд|квартир|домофон|орієнтир|телефон|поверх|(?:^|[\s,;])кв\.(?:\s|\d)|\d{6,}|[+@;])/iu;
  const known=["Нижні Млини","Верхні Млини","Розсошенці","Щербані","Горбанівка","Супрунівка","Терешки","Копили","Гора","Мачухи","Тахтаулове","Сем'янівка","Кротенки","Затурине","Вакуленці","Полтава","Poltava","Rozsoshentsi","Shcherbani","Horbanivka"];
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
  const typedStreet=parsed.street.replace(STREET_TYPE_AT_START,"").trim();
  const locality=parsed.settlement? `, ${parsed.settlement}`:"";
  const exact=parsed.houseNumber? `${typedStreet}, ${parsed.houseNumber}${locality}`:"";
  const out=[exact,raw,parsed.houseNumber?`вулиця ${typedStreet}, ${parsed.houseNumber}${locality}`:"",parsed.houseNumber?`провулок ${typedStreet}, ${parsed.houseNumber}${locality}`:"",parsed.street?`${typedStreet}${locality}`:""];
  return [...new Set(out.map(cleanQuery).filter(v=>v.length>=3))].slice(0,5);
}
async function photonSearch(query: string, signal: AbortSignal, buildingsOnly=false) {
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
  return Array.isArray(payload?.features) ? payload.features : [];
}

// For an explicit settlement, the structured endpoint avoids city-biased
// free-text ranking and returns building candidates for that locality.
async function photonStructuredBuilding(street:string, settlement:string, house:string, signal:AbortSignal) {
  const url=new URL("https://photon.komoot.io/structured");
  for(const [key,value] of Object.entries({city:settlement,street:street.replace(STREET_TYPE_AT_START,"").trim(),housenumber:house,countrycode:"UA",bbox:SERVICE_BBOX,limit:"16",lat:String(CENTER.lat),lon:String(CENTER.lon),osm_tag:"building"}))url.searchParams.set(key,value);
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
function routeStreet(value: unknown) {
  const tokens = routePart(value).split(" "), i = tokens.findIndex(token => Object.hasOwn(ROUTE_STREET_TYPES, token));
  const type=i<0?"":ROUTE_STREET_TYPES[tokens.splice(i,1)[0]];
  const name=tokens.join(" ");
  // One documented spelling alias only; a general letter substitution could
  // incorrectly validate an unrelated street or different settlement.
  return {type,name:name==="гулака артемовского"?"гулака артемовського":name};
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
function exactTypedStreet(a:unknown,b:unknown){
  const x=routeStreet(a),y=routeStreet(b);
  return Boolean(x.name&&x.name===y.name&&(!x.type||!y.type||x.type===y.type));
}
// A duplicated address at distinct coordinates cannot be presented as one verified house.
function withoutAmbiguousHouses(items:any[]){
  const groups=new Map<string,Set<string>>();
  for(const item of items){
    if(!item.houseNumber)continue;
    const street=routeStreet(item.street);
    const key=JSON.stringify([routeSettlement(item.settlement),street.name,routeHouse(item.houseNumber)]);
    if(!groups.has(key))groups.set(key,new Set());
    groups.get(key)!.add([Number(item.lat).toFixed(5),Number(item.lon).toFixed(5)].join(","));
  }
  return items.filter(item=>{
    const street=routeStreet(item.street);
    return !item.houseNumber||groups.get(JSON.stringify([routeSettlement(item.settlement),street.name,routeHouse(item.houseNumber)]))?.size===1;
  });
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
// Local public building address snapshot. No network, customer data, or road
// distance inference. A missing/ambiguous record is a miss, never a guessed point.
type LocalAddressRow = [string,string,string,number,number,string];
const localBuildingsByHouse = new Map<string,LocalAddressRow[]>();
// Deduplicate street hints from the already shipped public address snapshot.
// A street-only suggestion is deliberately not a verified building or point.
const localStreetNames=new Map<string,{settlement:string,street:string,name:string,type:string}>();
for(const row of localAddressIndex.rows as LocalAddressRow[]){
  const name=routeStreet(row[1]).name,house=routeHouse(row[2]);
  if(!name||!house||!Number.isFinite(row[3])||!Number.isFinite(row[4]))continue;
  const key=JSON.stringify([name,house]);
  const t=routeStreet(row[1]),town=routeSettlement(row[0]);
  if(town){
    const streetKey=JSON.stringify([town,t.name,t.type]);
    if(!localStreetNames.has(streetKey))localStreetNames.set(streetKey,{settlement:row[0],street:row[1],name:t.name,type:t.type});
  }
  const group=localBuildingsByHouse.get(key)||[];
  group.push(row);localBuildingsByHouse.set(key,group);
}
function localStreetSearch(street:string,settlement:string){
  const target=routeStreet(street),town=routeSettlement(settlement);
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
  const target=routeStreet(street),targetHouse=routeHouse(house),town=routeSettlement(settlement);
  if(!target.name||!targetHouse||(town==="полтава"&&!allowExplicitCity))return {suggestions:[],ambiguous:false};
  const rows=localBuildingsByHouse.get(JSON.stringify([target.name,targetHouse]))||[];
  const addressed=rows.filter(row=>(!town||routeSettlement(row[0])===town)&&exactTypedStreet(street,row[1]))
    .filter(row=>distanceKm(CENTER.lat,CENTER.lon,row[3],row[4])<=localAddressIndex.radiusKm)
    .map(row=>{
      const [place,streetName,houseNumber,lat,lon]=row;
      const label=`${streetName}, ${houseNumber}`,areaType=isPoltavaSettlement(place)?"city":"outside";
      return {label,address:`${place}, ${label}`,meta:`${place} · точний будинок · © OpenStreetMap`,street:streetName,houseNumber,settlement:place,areaType,
        distanceKm:Math.round(distanceKm(CENTER.lat,CENTER.lon,lat,lon)*10)/10,lat,lon,provider:"osm_local_index"};
    });
  const safe=withoutAmbiguousHouses(addressed);
  const unique=[...new Map(safe.map(item=>[JSON.stringify([routeSettlement(item.settlement),routeStreet(item.street).name,routeHouse(item.houseNumber),item.lat.toFixed(5),item.lon.toFixed(5)]),item])).values()];
  // Bare exact input may display an unambiguous city candidate as an explicit
  // settlement choice. It must never be silently selected by the frontend.
  // Preserve existing external fallback for ambiguous city-only matches.
  const suburban=addressed.some(item=>routeSettlement(item.settlement)!=="полтава");
  if(!town&&!suburban&&(!allowExplicitCity||unique.length!==1||addressed.some(item=>!safe.includes(item))))return {suggestions:[],ambiguous:false};
  if(town&&unique.length!==1)return {suggestions:[],ambiguous:addressed.length>0};
  const ambiguous=addressed.some(item=>routeSettlement(item.settlement)!=="полтава"&&!safe.includes(item));
  return {suggestions:unique.sort((a,b)=>a.distanceKm-b.distanceKm).slice(0,8),ambiguous};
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
async function municipalHistoricalSearch(street: string, house: string, publicLookup=false, budgetMs=publicLookup?11000:8500) {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),budgetMs);
  try {
    // Search the official register using the street name (without street type)
    // and exact house. The response must independently match all fields.
    const url=new URL(MUNICIPAL_ADDRESS_URL);
    url.searchParams.set("limit","20");
    // The registry labels are "Полтава, street, house". Use a type-free query,
    // but retain the original typed street for strict response matching.
    const registryStreet=routeStreet(street).name==="гулака артемовського"?"Гулака-Артемовського":street.replace(/^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|проспект|просп\.?|бульвар|бул\.?|площа|майдан|шосе|набережна|узвіз|алея)\s+/iu, "");
    url.searchParams.set("key",`Полтава, ${registryStreet}${house?`, ${routeHouse(house)}`:""}`);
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
  const parsed=parseHouseQuery(raw);
  if(!parsed.safe||parsed.settlement&&routeSettlement(parsed.settlement)!=="полтава")return null;
  const street=parsed.street,house=parsed.houseNumber;
  if(/[,;]/u.test(street))return null;
  return routeStreet(street).name.length>=(house?3:4)&&municipalInputAllowed(street,house||"1")?{street,house}:null;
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
async function historicalRouteSearch(body: any, municipalFallback=false, municipalBudgetMs=8500, canonicalRoute=false) {
  const street = cleanQuery(body?.street), settlement = cleanQuery(body?.settlement), house = cleanQuery(body?.houseNumber);
  if (!street || !settlement || !/^\d+[\p{L}\p{N}/-]*$/u.test(house)) return { suggestions: [] };
  const indexed=localBuildingSearch(street,settlement,house,true);
  if(indexed.ambiguous&&routeSettlement(settlement)!=="полтава")return {suggestions:[],providerUnavailable:false};
  if(indexed.suggestions.length===1)return {suggestions:indexed.suggestions,providerUnavailable:false};
  const allowMunicipal=municipalFallback&&routeSettlement(settlement)==="полтава"&&municipalInputAllowed(street,house);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), allowMunicipal ? 5000 : 9500);
  const structured = new URL("https://photon.komoot.io/structured");
  for (const [key, value] of Object.entries({ city: settlement, street, housenumber: house, countrycode: "UA", bbox: SERVICE_BBOX, limit: "12", lat: String(CENTER.lat), lon: String(CENTER.lon) })) structured.searchParams.set(key, value);
  structured.searchParams.set("osm_tag","building");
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
  // An internal customer-facing quote may recover a missing building, not
  // choose between contradictory candidate coordinates.
  if(allowMunicipal&&(!canonicalRoute||(!indexed.ambiguous&&!suggestions.length))){
    const municipal=await municipalHistoricalSearch(street,house,false,municipalBudgetMs);
    // If the registry cannot positively identify one exact building, never
    // invent a point. A successful lookup with no exact match is a miss, not
    // a global outage (finance can continue with subsequent addresses).
    return municipal;
  }
  return { suggestions, providerUnavailable: !suggestions.length && (failed || !completed) };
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

async function confirmedHouseRoute(address: string) {
  const parsed = parseHouseQuery(cleanQuery(address));
  if (!parsed.safe || !parsed.settlement || !parsed.street || !parsed.houseNumber) return null;
  // The cache is scoped to this loaded address index and routing origin.
  const street = routeStreet(parsed.street);
  const key = JSON.stringify([SERVICE_ORIGIN, routeSettlement(parsed.settlement), street.type, street.name, routeHouse(parsed.houseNumber)]);
  const cached = confirmedHouseRoutes.get(key);
  if (cached && cached.until > Date.now()) return cached.route;
  const pending = houseRoutesInFlight.get(key);
  if (pending) return pending;
  if (houseRoutesInFlight.size >= 24) return null;
  const resolve = async (): Promise<ConfirmedHouseRoute | null> => {
    // Keep primary (5s), registry (4s), and OSRM (4.2s) within the
    // existing 14.5s internal caller budget, without changing public/manual lookup.
    const result = await historicalRouteSearch(parsed, true, 4000, true);
    const [house] = result.suggestions;
    if (result.suggestions.length !== 1 || !Number.isFinite(house.lat) || !Number.isFinite(house.lon)) return null;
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json(req, { error: "origin_not_allowed", suggestions: [] }, 403);
  if (!["GET", "POST"].includes(req.method)) return json(req, { error: "method_not_allowed", suggestions: [] }, 405);

  let body: any = {};
  if (req.method === "POST") { try { body = await req.json(); } catch { body = {}; } }
  const action = String(body?.action || "search");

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
  const intent=parseHouseQuery(q);
  if(intent.safe&&!intent.houseNumber){
    const streets=localStreetSearch(intent.street,intent.settlement);
    if(streets.length)return json(req,{suggestions:streets,provider:"OpenStreetMap / local street index",quoteProvider:"OSRM",addressSearchRadiusKm:ADDRESS_SEARCH_RADIUS_KM,providerDegraded:false});
  }
  if(intent.safe&&intent.houseNumber){
    const indexed=localBuildingSearch(intent.street,intent.settlement,intent.houseNumber,true);
    // Exact local city records are already accepted by confirmed_house_route.
    // A conflicting city snapshot still uses the existing independent provider
    // fallback; an ambiguous suburb retains its existing manual-only behavior.
    if(indexed.suggestions.length||(indexed.ambiguous&&routeSettlement(intent.settlement)!=="полтава")){
      const suggestions=indexed.suggestions.length?indexed.suggestions:[manualHouseSuggestion(intent,q)];
      return json(req,{suggestions,provider:"OpenStreetMap / local address index",quoteProvider:"OSRM",addressSearchRadiusKm:ADDRESS_SEARCH_RADIUS_KM,providerDegraded:false});
    }
  }
  const municipalTarget=publicLookup&&(!intent.settlement||routeSettlement(intent.settlement)==="полтава")?publicMunicipalTarget(q):null;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), intent.houseNumber?9500:municipalTarget?2400:5200);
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
          const key = `${p.osm_type || ""}:${p.osm_id || ""}:${point?.lat || ""}:${point?.lon || ""}`;
          if (seenFeatures.has(key)) continue;
          seenFeatures.add(key);
          features.push(feature);
          const featureStreet = text(p.street) || (p.osm_key === "highway" ? text(p.name) : "") || (p.type === "street" ? text(p.name) : "");
          if (exactBuildingFeature(feature) && parsed.houseNumber && exactTypedStreet(parsed.street, featureStreet) && routeHouse(parsed.houseNumber) === routeHouse(p.housenumber) && settlementOf(p) && (!parsed.settlement || routeSettlement(parsed.settlement)===routeSettlement(settlementOf(p))) && inSearchArea(feature)) exactRelevantHouseFound = true;
        }
      } catch (err) {
        if ((err as any)?.name === "AbortError"&&!publicLookup) throw err;
        providerFailed = true;
        if(publicLookup)break;
      }
      if (exactRelevantHouseFound) break;
    }

    const seen = new Set<string>();
    let suggestions: any[] = withoutAmbiguousHouses(features.filter(inSearchArea).map(formatFeature).filter(item=>item&&(!parsed.houseNumber||!item.houseNumber||exactTypedStreet(parsed.street,item.street))))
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
      if(!suggestions.some(item=>routeSettlement(item.settlement)==="полтава"&&routeStreet(item.street).name.startsWith(name))){
        clearTimeout(timer);
        const registry=await publicMunicipalSearch(municipalTarget.street,"");
        suggestions=[...registry.suggestions,...suggestions];
        if(registry.providerUnavailable)providerFailed=true;
      }
    } else if(municipalTarget){
      clearTimeout(timer);
      const exact=uniqueExactRoutes(features.filter(inSearchArea).map(formatFeature).filter(Boolean),municipalTarget.street,"Полтава",municipalTarget.house);
      const verifiedElsewhere=!parsed.settlement&&suggestions.some(item=>routeSettlement(item.settlement)!=="полтава"&&routeHouse(item.houseNumber)===routeHouse(parsed.houseNumber)&&exactTypedStreet(parsed.street,item.street));
      if(exact.length!==1&&!verifiedElsewhere){
        suggestions=suggestions.filter(item=>!item.houseNumber||routeSettlement(item.settlement)!=="полтава");
        const registry=await publicMunicipalSearch(municipalTarget.street,municipalTarget.house);
        if(registry.suggestions.length===1)suggestions=[registry.suggestions[0],...suggestions.filter(item=>!item.houseNumber)];
        if(registry.providerUnavailable)providerFailed=true;
      }
    }

    // Autocomplete is an assistant, not a gate. If OSM/Photon knows the street but
    // misses the typed building (or returns only neighbouring houses), put the
    // user's own address first as a manual option. It has no invented
    // coordinates and therefore can never pollute route/fuel analytics.
    if(parsed.houseNumber) suggestions=suggestions.filter(item=>!item.houseNumber||(exactTypedStreet(parsed.street,item.street||item.label)&&routeHouse(item.houseNumber)===routeHouse(parsed.houseNumber)));
    const exactHouse = parsed.houseNumber && suggestions.some((item: any) => exactTypedStreet(parsed.street, item.street || item.label) && routeHouse(parsed.houseNumber) === routeHouse(item.houseNumber));
    if (parsed.houseNumber && !exactHouse) {
      suggestions.unshift(manualHouseSuggestion(parsed,q));
    }

    suggestions = suggestions.slice(0, 8);
    return json(req, { suggestions, provider: "OpenStreetMap / Photon", quoteProvider: "OSRM", addressSearchRadiusKm: ADDRESS_SEARCH_RADIUS_KM, retried: true, providerDegraded: providerFailed && !suggestions.length });
  } catch {
    return json(req, { suggestions: [], providerUnavailable: true });
  } finally {
    clearTimeout(timer);
  }
});
