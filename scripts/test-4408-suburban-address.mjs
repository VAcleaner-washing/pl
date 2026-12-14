import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

const root=process.argv[2]||process.cwd();
const source=stripTypeScriptTypes(fs.readFileSync(root+'/supabase/functions/vacleaner-address-v1/index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
let handler,fixture=[],calls=[];
const feature=(settlement,street='Перспективна',house='2',coords=[34.515,49.546])=>({geometry:{coordinates:coords},properties:{osm_key:"building",osm_value:"yes",street,housenumber:house,...(settlement?{village:settlement}:{district:'Полтавський район'})}});
vm.runInNewContext(source,{localAddressIndex:{rows:[],radiusKm:20},Deno:{env:{get:()=> 'fixture'},serve:fn=>{handler=fn}},createClient:()=>null,Request,Response,URL,AbortController,setTimeout,clearTimeout,console,fetch:async(url)=>{
 const u=new URL(url);calls.push(u);
 if(u.hostname==='mbk.rada-poltava.gov.ua')return Response.json({data:[]});
 if(u.hostname==='photon.komoot.io')return Response.json({features:fixture});
 throw Error('Unexpected provider: '+u.hostname);
}});
async function search(q,features){fixture=features;calls=[];const res=await handler(new Request('https://fixture.invalid',{method:'POST',headers:{Origin:'https://vacleaner.pp.ua'},body:JSON.stringify({publicLookup:true,q})}));assert.equal(res.status,200);return (await res.json()).suggestions;}
const cases=[
 ['exact suburban bare street','Перспективна 2',[feature('Розсошенці')],s=>s.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress&&x.houseNumber==='2')],
 ['exact suburban prefix','Розсошенці, Перспективна 2',[feature('Розсошенці')],s=>s.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress&&x.houseNumber==='2')],
 ['exact suburban suffix','Перспективна 2, Розсошенці',[feature('Розсошенці')],s=>calls[0].pathname==='/structured'&&calls[0].searchParams.get('city')==='Розсошенці'&&s.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress&&x.houseNumber==='2')],
 ['explicit suburb when no result','Розсошенці, Перспективна 2',[],s=>s.some(x=>x.settlement==='Розсошенці'&&x.manualAddress&&x.lat===null)&&!s.some(x=>x.settlement==='Полтава')],
 ['wrong settlement not accepted','Розсошенці, Перспективна 2',[feature('Полтава')],s=>!s.some(x=>x.settlement==='Полтава'&&!x.manualAddress)&&s.some(x=>x.settlement==='Розсошенці'&&x.manualAddress)],
 ['unknown town when no source','Перспективна 2',[],s=>!s.some(x=>x.settlement==='Полтава')&&s.some(x=>x.manualAddress&&x.lat===null)],
 ['district does not prove city','Перспективна 2',[feature(null)],s=>!s.some(x=>x.settlement==='Полтава'&&!x.manualAddress)],
 ['suburban typo or suffix must not use nearby house','Розсошенці, Перспективна 7А',[feature('Розсошенці','Перспективна','7')],s=>!s.some(x=>x.houseNumber==='7'&&!x.manualAddress)&&s.some(x=>x.settlement==='Розсошенці'&&x.manualAddress)],
 ['unqualified street hint never establishes locality','Перспективна 2',[feature('Розсошенці','Перспективна','')],s=>s.some(x=>x.manualAddress&&x.settlement===''&&x.lat===null)],
 ['ambiguous same address never picks a coordinate','Горбанівка, Миру 1',[feature('Горбанівка','Миру','1',[34.51,49.54]),feature('Горбанівка','Миру','1',[34.52,49.55])],s=>s.every(x=>x.manualAddress||!x.houseNumber)&&s.some(x=>x.manualAddress&&x.settlement==='Горбанівка')],
 ['street type mismatch prevents incorrect building','Розсошенці, вул. Перспективна 2',[feature('Розсошенці','провулок Перспективна','2')],s=>s.every(x=>x.manualAddress||!x.houseNumber)],
 ['explicit arbitrary nearby settlement keeps identity','с. Абазівка, вул. Миру 2',[feature('Абазівка','Миру','2')],s=>s.some(x=>x.settlement==='Абазівка'&&!x.manualAddress)],
 ['no-comma suffix locality','Перспективна 2 Розсошенці',[feature('Розсошенці')],s=>s.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress)],
 ['no-comma prefix locality','Розсошенці Перспективна 2',[feature('Розсошенці')],s=>s.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress)],
 ['private entrance never forwarded','Полтава, Перспективна 2, під’їзд 3',[],s=>calls.length===0&&s.every(x=>x.manualAddress)],
 ['real public building fixture beats shops with same address','Перспективна 2',[
 {geometry:{coordinates:[34.5118202,49.5461079]},properties:{osm_key:'shop',osm_value:'hardware',type:'house',street:'Перспективна вулиця',housenumber:'2',city:'Розсошенці',locality:'Садовий'}},
 {geometry:{coordinates:[34.5119665,49.5459877]},properties:{osm_key:'building',osm_value:'apartments',type:'house',street:'Перспективна вулиця',housenumber:'2',city:'Розсошенці',locality:'Садовий'}}
 ],s=>s.length===1&&s[0].settlement==='Розсошенці'&&s[0].lon===34.5119665&&!s[0].manualAddress&&calls[0].searchParams.get('osm_tag')==='building'],
 ['shop-only POI cannot verify a building','Розсошенці, Перспективна 2',[{...feature('Розсошенці'),properties:{...feature('Розсошенці').properties,osm_key:'shop'}}],s=>s.some(x=>x.manualAddress)&&s.every(x=>x.manualAddress||!x.houseNumber)],
 ['neighborhood-only feature is not a settlement','Перспективна 2',[{...feature(''),properties:{...feature('').properties,locality:'Садовий'}}],s=>s.every(x=>x.manualAddress||!x.houseNumber)],
 ['typed and untyped duplicate coordinates remain ambiguous','Розсошенці, Перспективна 2',[feature('Розсошенці','Перспективна','2'),feature('Розсошенці','вул. Перспективна','2',[34.52,49.55])],s=>s.every(x=>x.manualAddress||!x.houseNumber)],
 ['duplicate street offers both explicit settlements','Перспективна 2',[feature('Розсошенці'),feature('Полтава','Перспективна','2',[34.55,49.58])],s=>s.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress)&&s.some(x=>x.settlement==='Полтава'&&!x.manualAddress)]
];
let passed=0;
for(const [name,q,features,check] of cases){
 try {const s=await search(q,features);assert(check(s),JSON.stringify(s.map(x=>({settlement:x.settlement,address:x.address,house:x.houseNumber,manual:x.manualAddress}))));passed++;console.log('PASS '+name)}
 catch(e){console.log('FAIL '+name+': '+e.message)}
}
console.log(passed+'/'+cases.length+' passed');if(passed!==cases.length)process.exitCode=1;

const frontend=fs.readFileSync(root+'/assets/address-autocomplete.js','utf8');
const booking=stripTypeScriptTypes(fs.readFileSync(root+'/supabase/functions/vacleaner-booking-v5/index.ts','utf8'),{mode:'transform'});
const take=(source,a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const front=vm.createContext({});
vm.runInContext(take(frontend,'function parseDeliveryAddress(','window.__VAC_PARSE_DELIVERY_ADDRESS__=')+take(frontend,'function normalizeAddressStreet(','async function search(ctx)')+take(frontend,'function historicalRouteStreet(','function historicalRouteTarget('),front);
const backend=vm.createContext({});
vm.runInContext(take(booking,'function normalizeSettlement(','async function authoritativeDistanceQuote('),backend);
const fixtures=[
 ['Перспективна 2','', '2'],['Розсошенці, Перспективна 2','Розсошенці','2'],
 ['Перспективна 2, Розсошенці','Розсошенці','2'],['Розсошенці Перспективна 2','Розсошенці','2'],
 ['Перспективна 2 Розсошенці','Розсошенці','2'],['с. Абазівка, вул. Миру 3','Абазівка','3'],
 ['Полтава, Перспективний 7-А','Полтава','7-А'],['Миру 1','','1'],
 ['Полтава, Перспективний','Полтава',''],['Терешки, Шевченка 12/2','Терешки','12/2'],
 ['Вул. Миру, 1','','1'],['Полтава, Миру 2 · під’їзд 3','Полтава','2']
];
for(const [query,settlement,house] of fixtures){
 const a=front.parseDeliveryAddress(query),b=backend.parseDeliveryAddress(query);
 assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)),query);
 assert.equal(a.settlement,settlement,query);assert.equal(a.house,house,query);
}
console.log('PASS '+fixtures.length+' client/server parser parity fixtures');
const correct={houseNumber:'2',street:'Перспективна',settlement:'Розсошенці',lat:49.55,lon:34.51};
assert.equal(front.relevantSuggestions('Розсошенці, Перспективна 2',[correct,{...correct,settlement:'Полтава'},{...correct,houseNumber:'3'}]).length,1);
assert.equal(front.relevantSuggestions('Перспективна 2, Розсошенці',[correct]).length,1);
assert(!front.addressVariants('Розсошенці Перспективна 2').some(x=>x.includes('Полтава')));
const pricing={local:250,localSettlements:['Полтава','Розсошенці','Щербані','Горбанівка'],zones:[{amount:350,maxKm:15}],maxRouteKm:15};
assert.equal(backend.deliveryQuote('delivery','Перспективна 2',false,null,pricing).quoteRequired,true);
assert.equal(backend.deliveryQuote('delivery','Перспективна 2, Розсошенці',false,null,pricing).amount,250);
assert.equal(backend.deliveryQuote('delivery','Терешки, Шевченка 12/2',true,null,pricing).quoteRequired,true);
assert.equal(backend.deliveryQuote('delivery','Терешки, Шевченка 12/2',true,12,pricing).amount,350);
console.log('PASS exact frontend suggestion filter, no city injection, and existing explicit-zone tariff values');

const staleManual={...correct,manualAddress:true,settlement:'Полтава',address:'Полтава, Перспективна, 2'};
const manual=front.relevantSuggestions('Перспективна 2',[staleManual])[0];
assert.equal(manual.address,'Перспективна 2');assert.equal(manual.settlement,'');assert.equal(manual.lat,null);
console.log('PASS staggered deploy cannot inject incorrect city from old manual suggestion');
