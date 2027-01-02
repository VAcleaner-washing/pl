// Offline official address labels only. Deliberately not a geocoder or route provider.
// CC Attribution: Центральна виборча комісія / Державний реєстр виборців.
// Source: https://data.gov.ua/dataset/0c2e49b0-5420-4ae0-9c6a-b633108cdfab
export const DRV_LABEL_TEST_MODE="local-registry-test";
export const DRV_LABEL_PIN="2bbba524e50f949fb8088f16c0cf5e7a9875a6cb6d12696222bcde7f92cf77c3";
const DATASET="https://data.gov.ua/dataset/0c2e49b0-5420-4ae0-9c6a-b633108cdfab";
const TYPES:Record<string,string>={вулиця:"street",вул:"street",улица:"street",ул:"street",провулок:"lane",пров:"lane",переулок:"lane",пер:"lane",проспект:"avenue",просп:"avenue",бульвар:"boulevard",бульв:"boulevard",бул:"boulevard",площа:"square",пл:"square",майдан:"square",шосе:"highway",набережна:"embankment",узвіз:"descent",алея:"alley"};
const norm=(x:unknown)=>String(x??"").normalize("NFKC").toLocaleLowerCase("uk-UA").replace(/[’'ʼ`]/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
export function drvStreetIdentity(x:unknown){
  const tokens=norm(x).split(" ").filter(Boolean);
  const items=tokens.map((v,i)=>Object.hasOwn(TYPES,v)?i:-1).filter(i=>i>=0);
  if(items.length>1||items.length===1&&items[0]!==0&&items[0]!==tokens.length-1)return {name:"",type:""};
  const type=items.length?TYPES[tokens.splice(items[0],1)[0]]:"";
  return {name:tokens.join(" "),type};
}
function town(x:unknown){const v=norm(x).replace(/^(?:місто|село|селище|смт|м|с) /u,"");return ({poltava:"полтава",rozsoshentsi:"розсошенці",shcherbani:"щербані",horbanivka:"горбанівка"} as Record<string,string>)[v]||v}
const housePattern=/^[1-9]\d{0,4}(?:\p{L}|-\p{L}|[/-][1-9]\d{0,4}\p{L}?)?$/u;
function house(x:unknown){
  const v=String(x??"").normalize("NFKC");
  if(!housePattern.test(v))return "";
  const aliases:Record<string,string>={a:"а",c:"с",e:"е",i:"і",o:"о",p:"р",x:"х",b:"в",h:"н",k:"к",m:"м",t:"т"};
  return v.toLocaleLowerCase("uk-UA").replace(/([0-9])-(?=\p{L}$)/u,"$1").replace(/[aceiopxbhkmt]/g,ch=>aliases[ch]||ch);
}
type Row=[string,string,string,string[],[string,string][]];
type Entry={settlement:string;street:string;id:string;name:string;type:string;aliases:{street:string;name:string;type:string}[];houses:Map<string,[string,string][]>};
type Input={safe:boolean;street:string;settlement:string;houseNumber?:string};
export type DrvLabelProvider={lookup(input:Input):any[]};
const digest=async(json:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(json)))).map(x=>x.toString(16).padStart(2,"0")).join("");
export async function initializeDrvLabelProvider({index,currentMode,clock=Date.now}:{index:any;currentMode:()=>string;clock?:()=>number}):Promise<DrvLabelProvider|null>{
  try{
    if(index.schema!==1||index.dataset!==DATASET||index.scope!=="address labels only; no coordinates; no election metadata; no personal records"||!Array.isArray(index.rows)||index.rows.length!==1501)return null;
    if(await digest(JSON.stringify(index)+"\n")!==DRV_LABEL_PIN)return null;
    const fetched=Date.parse(index.fetchedAt),expires=Date.parse(index.expiresAt);
    const fresh=()=>Number.isFinite(fetched)&&Number.isFinite(expires)&&expires===fetched+30*86400e3&&clock()>=fetched&&clock()<expires&&currentMode()===DRV_LABEL_TEST_MODE;
    if(!fresh())return null;
    const groups=new Map<string,Entry[]>(),ids=new Set<string>();
    const key=(settlement:string,name:string)=>JSON.stringify([town(settlement),name]);
    const write=(map:Map<string,Entry[]>,k:string,e:Entry)=>{const g=map.get(k)||[];g.push(e);map.set(k,g)};
    for(const row of index.rows as Row[]){
      const [settlement,street,id,old,addresses]=row,ident=drvStreetIdentity(street);
      if(!town(settlement)||!ident.name||!ident.type||!/^\d+$/.test(id)||ids.has(id)||!Array.isArray(old)||!Array.isArray(addresses))return null;
      ids.add(id);const houses=new Map<string,[string,string][]>();
      for(const a of addresses){if(!Array.isArray(a)||a.length!==2||typeof a[0]!=="string"||typeof a[1]!=="string")return null;const h=house(a[0]);if(!h)continue;const g=houses.get(h)||[];g.push(a);houses.set(h,g)}
      const aliases=old.map(value=>({street:value,...drvStreetIdentity(value)})).filter(x=>x.name&&x.name!==ident.name&&x.type===ident.type);
      write(groups,key(settlement,ident.name),{settlement,street,id,...ident,aliases,houses});
    }
    // Current name always wins. Do not silently redirect to a different geonym:
    // old/current collision in the same settlement or repeated old alias -> no alias.
    const aliases=new Map<string,{entry:Entry,matched:string,type:string}[]>();
    for(const g of groups.values()){
      if(g.length!==1)continue;
      const e=g[0];
      for(const a of e.aliases){
        const k=key(e.settlement,a.name);
        if(groups.has(k))continue;
        const list=aliases.get(k)||[];
        if(!list.some(x=>x.entry.id===e.id))list.push({entry:e,matched:a.street,type:a.type});
        aliases.set(k,list);
      }
    }
    const candidates=[...groups.entries()].flatMap(([k,g])=>g.map(e=>({entry:e,key:k,matched:e.street,type:e.type})));
    for(const [k,list] of aliases)if(list.length===1)candidates.push({...list[0],key:k});
    let retired=false;
    return Object.freeze({lookup(input:Input){
      if(retired||!fresh()){retired=true;return []}
      if(!input?.safe||typeof input.street!=="string"||input.street.length>100||/[<>@;+\u0000-\u001f]/u.test(input.street))return [];
      const q=drvStreetIdentity(input.street),wantedTown=town(input.settlement),wantedHouse=house(input.houseNumber);
      if(q.name.length<3||!/\p{L}{3}/u.test(q.name)||input.houseNumber&&!wantedHouse)return [];
      const exact=Boolean(input.houseNumber);
      const matched=candidates.filter(({entry:e,matched:m,type})=>{
        if(wantedTown&&town(e.settlement)!==wantedTown||q.type&&type!==q.type)return false;
        const current=groups.get(key(e.settlement,drvStreetIdentity(m).name))||[];
        if(!q.type&&new Set(current.map(x=>x.type)).size>1)return false;
        if(!exact&&current.filter(x=>x.type===type).length>1)return false;
        const label=drvStreetIdentity(m).name;
        return exact?q.name===label:label.startsWith(q.name)||!q.name.includes(" ")&&label.split(" ").some(p=>p.startsWith(q.name));
      });
      // A street can occur via its current name and multiple historical names;
      // select unique official geonym identities only, never an implicit city.
      const byId=new Map<string,typeof matched[number]>();
      for(const m of matched){
        const old=byId.get(m.entry.id);
        if(!old||drvStreetIdentity(m.matched).name===q.name&&drvStreetIdentity(old.matched).name!==q.name)byId.set(m.entry.id,m);
      }
      const result:any[]=[];
      for(const m of byId.values()){
        const e=m.entry;
        const base={street:e.street,settlement:e.settlement,areaType:town(e.settlement)==="полтава"?"city":"outside",lat:null,lon:null,distanceKm:null,drvMatchedStreet:m.matched};
        if(!exact){result.push({...base,label:e.street+" · "+e.settlement,address:e.settlement+", "+e.street+" ",meta:"Вулиця · адресний реєстр ДРВ",houseNumber:"",provider:"drv_local_street_index"});continue}
        const hits=e.houses.get(wantedHouse)||[];
        // Some geonyms share a spelling across city districts. The typed house
        // can disambiguate exactly one official entry, but repeated numbers or
        // corpus records across matching geonyms remain ambiguous.
        const same=[...byId.values()].filter(x=>town(x.entry.settlement)===town(e.settlement));
        if(same.reduce((count,x)=>count+(x.entry.houses.get(wantedHouse)||[]).length,0)!==1)continue;
        // Never guess corpus, or collapse a duplicate number. Explicit corpus
        // is unsupported by the existing booking parser; those remain manual.
        if(hits.length!==1||hits[0][1]!=="")continue;
        const number=hits[0][0],label=e.street+", "+number;
        result.push({...base,label:label+" · "+e.settlement,address:e.settlement+", "+label,meta:"Адреса є в реєстрі · тариф уточнимо",houseNumber:number,provider:"drv_local_label_index",manualAddress:true,approximateCoordinates:true});
      }
      result.sort((a,b)=>Number(drvStreetIdentity(b.drvMatchedStreet).name===q.name)-Number(drvStreetIdentity(a.drvMatchedStreet).name===q.name)||a.settlement.localeCompare(b.settlement,"uk")||a.street.localeCompare(b.street,"uk"));
      return result.slice(0,8);
    }});
  }catch{return null}
}
