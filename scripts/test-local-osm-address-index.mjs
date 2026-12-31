import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {performance} from 'node:perf_hooks';
const fn='supabase/functions/vacleaner-address-v1/';
const snapshot=JSON.parse(fs.readFileSync(fn+'osm-address-index.json','utf8'));
const source=stripTypeScriptTypes(fs.readFileSync(fn+'index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
assert.equal(snapshot.schema,1);
assert.equal(snapshot.attribution,'© OpenStreetMap contributors');
assert.match(snapshot.license,/odbl\/1-0/);
assert.match(snapshot.pbfMd5,/^[a-f0-9]{32}$/);
assert(snapshot.rows.length>=7000);
for(const [town,street,house,lat,lon,id] of snapshot.rows){
 assert(town&&street&&/^\d/.test(house)&&Number.isFinite(lat)&&Number.isFinite(lon)&&/^[nwr]\d+$/.test(id));
 assert(Math.hypot((lon-34.5514)*72.4,(lat-49.5883)*111.2)<=20.0001);
}
let count=0;
function harness(index=snapshot){
 let handler;let external=0;
 vm.runInNewContext(source,{localAddressIndex:index,Deno:{env:{get:()=> 'fixture'},serve:fn=>handler=fn},createClient:()=>null,Request,Response,URL,AbortController,setTimeout,clearTimeout,console,fetch:async()=>{external++;return Response.json({features:[]})}});
 return {calls:()=>external,send:async(body)=>{const r=await handler(new Request('https://fixture.invalid',{method:'POST',headers:{Origin:'https://vacleaner.pp.ua'},body:JSON.stringify(body)}));assert.equal(r.status,200);return r.json()}};
}
const h=harness();
for(const house of ['2','8']){
 for(const q of [`Перспективна ${house}`,`Розсошенці, Перспективна ${house}`,`Перспективна ${house}, Розсошенці`,`Розсошенці Перспективна ${house}`,`Розсошенці, вул. Перспективна ${house}`]){
  const start=performance.now();const payload=await h.send({q,publicLookup:true});const found=payload.suggestions.filter(x=>x.settlement==='Розсошенці');
  assert.equal(found.length,1,q);assert.equal(found[0].houseNumber,house);assert.equal(found[0].provider,'osm_local_index');assert.equal(found[0].manualAddress,undefined);
  assert(!('routeKm' in found[0]));assert(!('pricingDistanceKm' in found[0]));assert.equal(h.calls(),0);
  console.log('PASS local exact: '+q+' · '+(performance.now()-start).toFixed(1)+' ms (in-process, no network)');count++;
 }
 const r=await h.send({action:'route_search',settlement:'Розсошенці',street:'Перспективна',houseNumber:house});
 assert.equal(r.suggestions.length,1);assert.equal(r.suggestions[0].houseNumber,house);assert.equal(h.calls(),0);count++;
}
// Production regression: the snapshot contains 3 and 3-А as distinct buildings.
for(const q of ['Полтава, вулиця Кузьми Скрябіна 3а','Полтава, вулиця Кузьми Скрябіна 3-А','Полтава, вулиця Кузьми Скрябіна 3a','Кузьми Скрябіна 3а','Кузьми Скрябіна 3-А, Полтава']){
 const start=performance.now();const r=await h.send({q,publicLookup:true});
 assert.equal(r.suggestions.length,1,q);const row=r.suggestions[0];assert.equal(row.provider,'osm_local_index');assert.equal(row.houseNumber,'3-А');assert.equal(row.settlement,'Полтава');assert.equal(row.lat,49.5838373);assert.equal(row.lon,34.4839961);assert.equal(h.calls(),0);count++;
 console.log('PASS local city exact: '+q+' · '+(performance.now()-start).toFixed(1)+' ms (in-process, no network)');
}
const city3=await h.send({q:'Полтава, Кузьми Скрябіна 3',publicLookup:true});assert.equal(city3.suggestions[0].houseNumber,'3');assert.notEqual(city3.suggestions[0].lon,34.4839961);assert.equal(h.calls(),0);count++;
const route=await h.send({action:'route_search',street:'Кузьми Скрябіна',settlement:'Полтава',houseNumber:'3a'});assert.equal(route.suggestions.length,1);assert.equal(route.suggestions[0].houseNumber,'3-А');assert.equal(h.calls(),0);count++;
for(const q of ['Розсошенці, Перспективна 99999','Розсошенці, пров. Перспективна 2','Терешки, Перспективна 2']){
 const r=await h.send({q,publicLookup:true});
 assert(r.suggestions.every(x=>x.manualAddress||!x.houseNumber),q);count++;
}
assert(h.calls()>0,'unmapped requests must still try existing provider');
const before=h.calls();const privateInput=await h.send({q:'Розсошенці, Перспективна 2, під’їзд 3',publicLookup:true});
 assert(privateInput.suggestions.every(x=>x.manualAddress));assert.equal(h.calls(),before);count++;
const fixture={...snapshot,rows:[
 ['Розсошенці','Тестова вулиця','1',49.55,34.51,'w1'],
 ['Розсошенці','Тестова','1',49.56,34.52,'w2'],
 ['Щербані','Тестова вулиця','1',49.54,34.52,'w3'],
 ['Полтава','Тестова вулиця','1',49.58,34.55,'w4'],
 ['Розсошенці','Тестова вулиця','7А',49.55,34.51,'w5'],
 ['Розсошенці','Тестова вулиця','7',49.55,34.52,'w6']
]};
const f=harness(fixture);
const ambiguous=await f.send({q:'Розсошенці, Тестова 1',publicLookup:true});
assert(ambiguous.suggestions[0].manualAddress&&ambiguous.suggestions[0].lat===null);assert.equal(f.calls(),0);count++;
const hist=await f.send({action:'route_search',settlement:'Розсошенці',street:'Тестова',houseNumber:'1'});
assert.equal(hist.suggestions.length,0);assert.equal(f.calls(),0);count++;
const choices=await f.send({q:'Тестова 1',publicLookup:true});
assert.deepEqual(new Set(choices.suggestions.map(x=>x.settlement)),new Set(['Щербані','Полтава']));assert.equal(f.calls(),0);count++;
const suffix=await f.send({q:'Розсошенці, Тестова 7a',publicLookup:true});
assert.equal(suffix.suggestions.length,1);assert.equal(suffix.suggestions[0].houseNumber,'7А');assert.equal(f.calls(),0);count++;
const cityConflict=harness({...fixture,rows:[['Полтава','вулиця Тестова','1',49.58,34.55,'w1'],['Полтава','вулиця Тестова','1',49.581,34.551,'w2']]});
for(const q of ['Полтава, Тестова 1','Тестова 1']){const r=await cityConflict.send({q,publicLookup:true});assert(r.suggestions.every(x=>x.manualAddress||!x.houseNumber),q);count++;}
assert(cityConflict.calls()>0,'ambiguous city still falls through to independent providers');
// Verify against the shipped public index, without querying a house or provider.
const streetOnly=harness();
const hints=await streetOnly.send({q:'Гулака',publicLookup:true});
assert.deepEqual(new Set(hints.suggestions.map(x=>x.street)),new Set(['вулиця Гулака-Артемовського','провулок Гулака-Артемовського']));
assert(hints.suggestions.every(x=>!x.houseNumber&&x.lat===null&&x.lon===null&&x.distanceKm===null));
assert.equal(streetOnly.calls(),0);count++;
console.log('PASS actual public snapshot street prefix: city street and lane, no provider requests');
console.log(count+'/'+count+' index tests passed');
