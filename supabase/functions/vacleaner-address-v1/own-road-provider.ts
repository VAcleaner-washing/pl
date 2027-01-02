// Own routing experiment. Public OSM-only derivative, no outbound transport.
// Production activation is explicitly NOT authorized by this code.
export const OWN_ROUTE_TEST_MODE = "own-cache-test";
export const OWN_ROUTE_PIN = Object.freeze({
  cacheSha256: "763d20be87efce679eb811c765e65ce970c962f10a56aa2962f927046a39dc82",
  addressIndexSha256: "6e53d6e7dfe0ab4cc6a1703f20fb6f7160110cd75fded024ae59cf9c141ca55b",
  graphSha256: "ab69ef8f53483588c1a12e8a4e4630378d2b0bd8ab7831eb955379db9bae7b0a",
  profileSha256: "bf10327d79739e9ff0c2131639455032b44287afb5226f0d0d590f5f9d533230",
  pbfSha256: "ee0ce3ffcd14dee4fdf4b8be721e3998f0235dd05637f07f146cd41eb472ff3a",
  originSha256: "c62def0fcc1ec09e5c266ee3e76253eb80e9e608b29d6ad9fa378ff364463a25",
  ruleVersion: "astra-50m-geometry-v1",
  snapshot: "2026-12-31",
  addressResolverSha256: "2c9197e63cf66af71c164bb20e4e0241d6db446cea9c5fbe6f3ec9fae3741e87",
  validationCodeSha256: "1f8bf97f0c3917e8a5cccc456b7c745e39a2ccc63ab705bb2ad1f5d02b92b3c9",
  identityCodeSha256: "43552a1fb18e53a28c807609f0962f4a1f2632a83e1498e4a5ba3ae102d9a8ca",
  engineSha256: "a56650324ebfe15920ccdc06758238baf05ae80b110a3bf14e603f1131a40f3a",
  rowCount: 9849,
});
type Trust = {mode:string;cacheSha256:string;graphSha256:string};
type Identity = {source:"osm_local_index";status:"exact";id:string;lat:number;lon:number};
export type VerifiedRoad = {routeKm:number;outsideKm:number;source:"road"|"road_city"};
export type AuthoritativeRoadProvider = {isAvailable():boolean;resolve(identity:Identity):VerifiedRoad|null};
const sha256=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,"0")).join("");
const finitePoint=(lat:number,lon:number)=>typeof lat==="number"&&typeof lon==="number"&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
const e7=(n:number)=>Math.round(n*1e7);
function distanceMm(aLat:number,aLon:number,bLat:number,bLon:number){
  const rad=(n:number)=>n*Math.PI/180;
  const q=Math.sin(rad(bLat-aLat)/2)**2+Math.cos(rad(aLat))*Math.cos(rad(bLat))*Math.sin(rad(bLon-aLon)/2)**2;
  return 6371000000*2*Math.asin(Math.min(1,Math.sqrt(q)));
}
// Pins are reviewed code, while the separate server-side deployment state must
// explicitly select that same artifact+graph. No caller-supplied trust/digest.
export async function initializeOwnRoadProvider({
  cache,index,origin,center,currentTrust,clock=Date.now,
}:{cache:any;index:any;origin:{lat:number;lon:number};center:{lat:number;lon:number};currentTrust:()=>Trust;clock?:()=>number}):Promise<AuthoritativeRoadProvider|null>{
  try{
    const m=cache?.manifest,rows=cache?.rows;
    const trust=()=>{try{const a=currentTrust();return a?.mode===OWN_ROUTE_TEST_MODE&&a.cacheSha256===OWN_ROUTE_PIN.cacheSha256&&a.graphSha256===OWN_ROUTE_PIN.graphSha256}catch{return false}};
    // Outside-distance evidence was computed against this exact 7km legacy
    // city-circle model. A future center change requires a new reviewed cache.
    if(center.lat!==49.5883||center.lon!==34.5514)return null;
    if(!trust()||!m||m.schema!==1||!Array.isArray(rows)||!Array.isArray(index?.rows))return null;
    if(!Object.entries(OWN_ROUTE_PIN).every(([key,value])=>key==="cacheSha256"||m[key]===value))return null;
    // The index is canonical compact JSON followed by one LF; cache is compact
    // JSON without LF. Both exact serialized hashes verified before use.
    if(await sha256(JSON.stringify(cache))!==OWN_ROUTE_PIN.cacheSha256||
       await sha256(JSON.stringify(index)+"\n")!==OWN_ROUTE_PIN.addressIndexSha256||
       await sha256(JSON.stringify([origin.lon,origin.lat]))!==OWN_ROUTE_PIN.originSha256||
       index.pbfSha256!==OWN_ROUTE_PIN.pbfSha256||index.snapshot!==OWN_ROUTE_PIN.snapshot)return null;
    const generated=Date.parse(m.generatedAt),expires=Date.parse(m.expiresAt),snapshot=Date.parse(m.snapshot+"T00:00:00Z");
    const fresh=()=>{try{const at=clock();return Number.isFinite(at)&&Number.isFinite(generated)&&Number.isFinite(expires)&&generated<=at&&at<expires&&generated<expires&&expires<=snapshot+30*86400e3&&trust()}catch{return false}};
    if(!fresh()||m.rowCount!==index.rows.length||rows.length!==index.rows.length)return null;
    const indexed=new Map<string,[number,number]>();
    for(const a of index.rows){const [,,,lat,lon,id]=a;
      if(!/^[nwr][1-9]\d*$/.test(id)||!finitePoint(lat,lon)||indexed.has(id))return null;
      indexed.set(id,[e7(lat),e7(lon)]);
    }
    const verified=new Map<string,number[]>(),seen=new Set<string>();
    for(const r of rows){
      if(!Array.isArray(r)||typeof r[0]!=="string"||seen.has(r[0])||r.slice(1).some((n:any)=>!Number.isSafeInteger(n)))return null;
      const [id,lat,lon,status,flags,road,outside,startSnap,endSnap,geom]=r;
      const xy=indexed.get(id);
      if(!xy||xy[0]!==lat||xy[1]!==lon||status<0||status>6||flags<0||flags>1)return null;
      seen.add(id);
      if(status!==0){if(r.length!==5)return null;continue}
      if(r.length!==10||road<=0||road>84e6||outside<0||outside>road||startSnap<0||startSnap>50e3||endSnap<0||endSnap>50e3||
         geom<0||geom>road*1.05+100001||road>geom*1.05+100001||road+100001<distanceMm(origin.lat,origin.lon,lat/1e7,lon/1e7))return null;
      if(flags===0)verified.set(id,[lat,lon,road,outside]);
    }
    if(!fresh())return null;
    let retired=false;
    const isAvailable=()=>{if(retired||!fresh()){retired=true;return false}return true};
    return Object.freeze({isAvailable,resolve(identity:Identity):VerifiedRoad|null{
      if(!isAvailable())return null;
      if(identity?.source!=="osm_local_index"||identity.status!=="exact"||!finitePoint(identity.lat,identity.lon))return null;
      const r=verified.get(identity.id);
      if(!r||r[0]!==e7(identity.lat)||r[1]!==e7(identity.lon))return null;
      const city=distanceMm(center.lat,center.lon,identity.lat,identity.lon)<=7e6;
      return {routeKm:r[2]/1e6,outsideKm:r[3]/1e6,source:city?"road_city":"road"};
    }});
  }catch{return null}
}
