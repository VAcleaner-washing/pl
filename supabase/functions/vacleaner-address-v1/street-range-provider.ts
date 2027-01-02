// Public OSM road-sample artifact. Its lookup never confirms a house,
// computes an authoritative tariff, returns coordinates or writes a quote.
export const STREET_RANGE_PIN=Object.freeze({
  sha256:"b835d591f9dfccafa21405aed0090dd02792d16f0fc5f6f8594f16bafeffa8fe",
  pbfSha256:"ee0ce3ffcd14dee4fdf4b8be721e3998f0235dd05637f07f146cd41eb472ff3a",
  graphSha256:"ab69ef8f53483588c1a12e8a4e4630378d2b0bd8ab7831eb955379db9bae7b0a",
  profileSha256:"bf10327d79739e9ff0c2131639455032b44287afb5226f0d0d590f5f9d533230",
  engineSha256:"a56650324ebfe15920ccdc06758238baf05ae80b110a3bf14e603f1131a40f3a",
  originSha256:"c62def0fcc1ec09e5c266ee3e76253eb80e9e608b29d6ad9fa378ff364463a25",
  snapshot:"2026-12-31",ruleVersion:"street-road-sample-100m-all-verified-v1",
  rowCount:1389,sampleCount:21120
});
type Trust={mode:string;cacheSha256:string;graphSha256:string};
export type StreetEstimate={kind:"street_estimate_only";distanceMinKm:number;distanceMaxKm:number};
export type StreetRangeProvider={isAvailable():boolean;resolve(town:string,street:string,type:string):StreetEstimate|null};
const digest=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))).map(n=>n.toString(16).padStart(2,"0")).join("");
const TYPES=new Set(["street","lane","avenue","boulevard","square","highway","embankment","descent","alley"]);
const keySafe=(value:unknown)=>typeof value==="string"&&value.length>=2&&value.length<=100&&/^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u.test(value);
export async function initializeStreetRangeProvider({
  artifact,origin,currentTrust,expectedCacheSha256,clock=Date.now
}:{artifact:any;origin:{lat:number;lon:number};currentTrust:()=>Trust;expectedCacheSha256:string;clock?:()=>number}):Promise<StreetRangeProvider|null>{
  try{
    const m=artifact?.manifest,rows=artifact?.rows;
    const trust=()=>{try{const active=currentTrust();return active.mode==="own-cache-test"&&
      /^[a-f0-9]{64}$/.test(expectedCacheSha256)&&active.cacheSha256===expectedCacheSha256&&active.graphSha256===STREET_RANGE_PIN.graphSha256;}catch{return false}};
    if(!trust()||!m||m.schema!==1||!Array.isArray(rows)||
       !Object.entries(STREET_RANGE_PIN).every(([key,v])=>key==="sha256"||m[key]===v)||
       await digest(JSON.stringify(artifact))!==STREET_RANGE_PIN.sha256||
       await digest(JSON.stringify([origin.lon,origin.lat]))!==STREET_RANGE_PIN.originSha256)return null;
    const start=Date.parse(m.validFrom),expires=Date.parse(m.expiresAt),snapshot=Date.parse(m.snapshot+"T00:00:00Z");
    const fresh=()=>{try{const now=clock();return trust()&&Number.isFinite(now)&&Number.isFinite(start)&&Number.isFinite(expires)&&Number.isFinite(snapshot)&&snapshot<=start&&start<=now&&now<expires&&expires<=snapshot+30*86400e3}catch{return false}};
    if(!fresh()||rows.length!==STREET_RANGE_PIN.rowCount)return null;
    const unique=new Map<string,[string,number,number]>();
    let samples=0;
    for(const row of rows){
      if(!Array.isArray(row)||row.length!==7)return null;
      const [town,street,type,lo,hi,sampleCount,ways]=row;
      if(!keySafe(town)||!keySafe(street)||!TYPES.has(type)||
         ![lo,hi,sampleCount,ways].every(Number.isSafeInteger)||lo<=0||hi<lo||hi>84e6||
         sampleCount<3||sampleCount>3000||ways<1)return null;
      const key=JSON.stringify([town,street]);
      // Even if a duplicate is same type, this is ambiguous artifact identity.
      if(unique.has(key))return null;
      unique.set(key,[type,lo,hi]);samples+=sampleCount;
    }
    if(samples!==STREET_RANGE_PIN.sampleCount||!fresh())return null;
    let retired=false;
    const isAvailable=()=>{if(retired||!fresh()){retired=true;return false}return true};
    return Object.freeze({isAvailable,resolve(town:string,street:string,type:string):StreetEstimate|null{
      if(!isAvailable())return null;
      if(!keySafe(town)||!keySafe(street)||typeof type!=="string"||type&&!TYPES.has(type))return null;
      const row=unique.get(JSON.stringify([town,street]));
      if(!row||type&&type!==row[0])return null;
      // Outward tenths plus an illustrative 500m buffer. This is only the
      // observed roadway range, not a proved bound on a particular house.
      return {kind:"street_estimate_only",distanceMinKm:Math.max(0,Math.floor((row[1]-500000)/100000)/10),distanceMaxKm:Math.ceil((row[2]+500000)/100000)/10};
    }});
  }catch{return null}
}
