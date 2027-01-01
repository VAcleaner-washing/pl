import assert from 'node:assert/strict';
import fs from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {syntheticRoad} from './synthetic-road.mjs';

const compile=file=>stripTypeScriptTypes(fs.readFileSync(file,'utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
const actor='00000000-0000-4000-8000-000000004401',bookingId='00000000-0000-4000-8000-000000004402';
const initial={id:bookingId,fulfillment:'delivery',fulfillment_address:'Полтава, Тестова, 1',updated_at:'2026-12-14T08:00:00Z',delivery_amount:250,total_amount:950,status:'completed',extras:{delivery:{amount:250,legs:2},financial_snapshot:{rental:700}}};
let row=structuredClone(initial),writes=0,race=null,handler;
const db={auth:{getUser:async token=>({data:{user:token==='invalid'?null:{id:token}}})},from(table){
 if(table==='admin_users')return{select:()=>({eq:(key,id)=>({maybeSingle:async()=>({data:id===actor?{user_id:id}:null})})})};
 assert.equal(table,'vacleaner_bookings');let patch=null,filters=[];
 const q={select(){return q},eq(key,value){filters.push([key,value]);return q},update(value){patch=value;return q},async maybeSingle(){
   if(patch&&race){race(row);race=null}
   if(!filters.every(([key,value])=>key==="extras"?JSON.stringify(row[key])===value:row[key]===value))return{data:null};
   if(patch){writes++;Object.assign(row,structuredClone(patch))}
   return{data:structuredClone(row)};
 }};return q;
}};
vm.runInNewContext(compile('supabase/functions/vacleaner-admin-data-v1/index.ts'),{createClient:()=>db,Deno:{env:{get:()=>'test-only'},serve:fn=>{handler=fn}},Request,Response,console});
const payload={action:'save_delivery_route',bookingId,expectedAddress:initial.fulfillment_address,routeKm:6.54,pricingDistanceKm:0,distanceSource:'road_city'};
const send=async(body,token=actor)=>handler(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)}));
for(const [token,status] of [['invalid',401],['outsider',403]])assert.equal((await send(payload,token)).status,status);
for(const extra of [{expectedAddress:undefined},{distanceSource:'estimate_city'},{distanceSource:'manual_map'},{routeKm:0},{routeKm:501}])assert.equal((await send({...payload,...extra})).status,400);
assert.equal((await send({...payload,expectedAddress:'Інша, 2'})).status,409);assert.equal(writes,0);
race=r=>{r.fulfillment_address='Інша, 2';r.updated_at='2026-12-14T08:01:00Z'};
assert.equal((await send(payload)).status,409);assert.equal(writes,0);assert.equal(row.fulfillment_address,'Інша, 2');
row=structuredClone(initial);race=r=>{r.extras.delivery.amount=400;r.updated_at='2026-12-14T08:01:00Z'};
assert.equal((await send(payload)).status,409);assert.equal(writes,0);assert.equal(row.extras.delivery.amount,400);
row=structuredClone(initial);race=r=>{r.extras.delivery.amount=425}; // same millisecond revision, different extras
assert.equal((await send(payload)).status,409);assert.equal(writes,0);assert.equal(row.extras.delivery.amount,425);
row=structuredClone(initial);const ack=await send(payload);assert.equal(ack.status,200);const result=await ack.json();
assert.equal(result.bookingId,bookingId);assert.equal(result.delivery.route_km,6.5);assert.equal(result.delivery.distance_source,'road_city');
assert.equal(writes,1);assert.equal(row.total_amount,950);assert.equal(row.delivery_amount,250);assert.equal(row.status,'completed');assert.deepEqual(row.extras.financial_snapshot,initial.extras.financial_snapshot);
row=structuredClone(initial);row.extras.delivery={...row.extras.delivery,tariff_version:2,quote_id:'accepted',route_km:8};
const immutable=await send(payload);assert.equal(immutable.status,409);
assert.equal((await immutable.json()).error,'delivery_quote_refresh_required');assert.equal(writes,1);assert.equal(row.extras.delivery.route_km,8);
console.log('PASS route save endpoint: authorization, road-only input, exact booking address, CAS race, financial snapshot and actual receipt');
let addressHandler,requests=[],fixture='structured',municipalFixture=[];
const feature=(housenumber='1',properties={})=>({geometry:{coordinates:[34.55,49.58]},properties:{osm_key:'building',osm_value:'yes',street:'Тестова',city:'Полтава',housenumber,...properties}});
const stubFetch=async(url,opts)=>{
 const u=new URL(url);requests.push(u);assert(opts.signal);
 if(u.hostname==='router.project-osrm.org'){
   if(fixture==='road-unavailable')return Response.json({}, {status:503});
   return Response.json({code:"Ok",routes:[{distance:6480,geometry:{coordinates:fixture==='road-bad-length'?[[34.5220309,49.5590151],[34.55,49.58]]:syntheticRoad([34.55,fixture==='road-bad-end'?49.59:49.58],6480)}}]});
 }
 if(u.hostname==='mbk.rada-poltava.gov.ua'){assert.equal(opts.redirect,'error');if(fixture==='municipal-offline')return Response.json({}, {status:503});return Response.json({data:municipalFixture});}
 if(u.pathname==='/structured'){if(fixture==='contradictory'){return Response.json({features:[feature('76'),{...feature('76'),geometry:{coordinates:[34.551,49.581]}}]})}if(fixture.startsWith('municipal'))return Response.json({}, {status:503});return Response.json({features:fixture==='structured'?[feature()]:fixture==='ambiguous'?[feature('2')]:[]});}
 if(u.pathname==='/api/'){if(fixture==='contradictory')return Response.json({features:[]});if(fixture.startsWith('municipal'))return Response.json({}, {status:503});return Response.json({features:[feature(),feature('1',{city:'',locality:'',town:'',village:'',district:'Полтавський'})]});}
 throw new Error('unexpected provider');
};
vm.runInNewContext(compile('supabase/functions/vacleaner-address-v1/index.ts'),{localAddressIndex:{rows:[['Полтава','вулиця Прикладна','42А',49.58,34.55,'fixture-1'],['Полтава','вулиця Неоднозначна','5',49.58,34.55,'fixture-2'],['Полтава','вулиця Неоднозначна','5',49.581,34.551,'fixture-3']],radiusKm:20},Deno:{env:{get:()=> 'fixture'},serve:fn=>{addressHandler=fn}},createClient:()=>db,Request,Response,URL,AbortController,setTimeout,clearTimeout,fetch:stubFetch,console});
const search=async(body)=>addressHandler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(body)}));
const target={action:'route_search',street:'Тестова',settlement:'Полтава',houseNumber:'1'};
const found=await (await search(target)).json();assert.equal(found.suggestions.length,1);assert.equal(found.suggestions[0].houseNumber,'1');assert.equal(requests.length,1);
assert.equal(requests[0].searchParams.get('city'),'Полтава');assert.equal(requests[0].searchParams.get('housenumber'),'1');
fixture='empty';requests=[];const fallback=await (await search(target)).json();assert.equal(requests.length,2);assert.equal(fallback.suggestions.length,1,'missing settlement is not fabricated');
requests=[];assert.equal((await (await search({...target,houseNumber:'not-a-house'})).json()).suggestions.length,0);assert.equal(requests.length,0);
console.log('PASS dedicated address endpoint: structured exact lookup, bounded fallback, no fabricated settlement, invalid requests do not reach provider');

const authSearch=(body,token=actor)=>addressHandler(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:`Bearer ${token}`},body:JSON.stringify(body)}));
const optIn={...target,municipalFallback:true,houseNumber:'7a',street:'Вул. Тестова',q:'ignored',customer_name:'DO_NOT_SEND',customer_phone:'DO_NOT_SEND',detail:'DO_NOT_SEND'};
fixture='municipal';municipalFixture=[{text:'Полтава, вулиця Тестова, 7-А',x:34.55,y:49.58}];requests=[];
const denied=await search(optIn);assert.equal(denied.status,401);assert.equal(requests.length,0);
const forbidden=await authSearch(optIn,'not-admin');assert.equal(forbidden.status,403);assert.equal(requests.length,0);
const recovered=await (await authSearch(optIn)).json();assert.equal(recovered.suggestions.length,1);assert.equal(recovered.suggestions[0].provider,'poltava_municipal_registry');assert.equal(recovered.suggestions[0].houseNumber,'7-А');assert.equal(recovered.providerUnavailable,false);
const registry=requests.filter(u=>u.hostname==='mbk.rada-poltava.gov.ua');assert.equal(registry.length,1);assert.equal(registry[0].searchParams.get('key'),'Полтава, Тестова, 7а');assert(!registry[0].href.includes('DO_NOT_SEND'));
requests=[];municipalFixture=[{text:'Полтава, Тестова, 7',x:34.55,y:49.58},{text:'Полтава, Тестова, 70А',x:34.55,y:49.58},{text:'Полтава, Провулок Тестова, 7А',x:34.55,y:49.58},{text:'Щербані, Тестова, 7А',x:34.55,y:49.58},{text:'Полтава, Тестова, 7А',x:null,y:null}];const miss=await (await authSearch(optIn)).json();assert.equal(miss.suggestions.length,0);assert.equal(miss.providerUnavailable,false);
municipalFixture=[{text:'Полтава, вулиця Тестова, 7А',x:34.55,y:49.58},{text:'Полтава, вулиця Тестова, 7А',x:34.551,y:49.581}];assert.equal((await (await authSearch(optIn)).json()).suggestions.length,2,'ambiguous registry coordinates remain distinct and client rejects them');
municipalFixture=[{text:'Полтава, Тестова, 7А',x:34.55,y:49.58}];assert.equal((await (await authSearch(optIn)).json()).suggestions.length,0,'untyped registry row cannot establish explicit street type without local catalogue evidence');
fixture='municipal-offline';assert.equal((await (await authSearch(optIn)).json()).providerUnavailable,true);
fixture='municipal';requests=[];await authSearch({...optIn,settlement:'Щербані'});assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
fixture='structured';requests=[];await authSearch({...target,municipalFallback:true});assert.equal(requests.length,1);assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
fixture='municipal';requests=[];await search(target);assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
console.log('PASS municipal fallback: auth, exact house/suffix, no personal fields, misses, ambiguity, outage, city-only, primary-first, legacy compatibility');

const publicSearch=(q,extra={},origin='https://vacleaner.pp.ua')=>addressHandler(new Request('https://fixture.invalid',{method:'POST',headers:{Origin:origin},body:JSON.stringify({q,publicLookup:true,...extra})}));
fixture='municipal';municipalFixture=[{text:'Полтава, вулиця Тестова, 7-А',x:34.55,y:49.58}];requests=[];
const publicResult=await (await publicSearch('Полтава, вул. Тестова 7a',{customerName:'DO_NOT_SEND',customerPhone:'DO_NOT_SEND',addressDetail:'DO_NOT_SEND'})).json();
assert.equal(publicResult.suggestions[0].provider,'poltava_municipal_registry');assert.equal(publicResult.suggestions[0].houseNumber,'7-А');
const publicRegistryCalls=requests.filter(u=>u.hostname==='mbk.rada-poltava.gov.ua');assert.equal(publicRegistryCalls.length,1);assert.equal(publicRegistryCalls[0].searchParams.get('key'),'Полтава, Тестова, 7а');assert(!publicRegistryCalls[0].href.includes('DO_NOT_SEND'));
fixture='municipal';municipalFixture=[{text:'Полтава, Перспективний, 10',x:34.55,y:49.58},{text:'Полтава, Перспективний, 11',x:34.55,y:49.58},{text:'Щербані, Перспективний, 10',x:34.55,y:49.58}];requests=[];
const partial=await (await publicSearch('Персп')).json();assert.equal(partial.suggestions.length,1);assert.equal(partial.suggestions[0].houseNumber,'');assert.equal(partial.suggestions[0].lat,null);assert.equal(partial.suggestions[0].street,'Перспективний');assert.equal(requests.filter(u=>u.hostname==='mbk.rada-poltava.gov.ua').length,1);
requests=[];await publicSearch('Персп');assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'),'repeat street hint uses bounded cache');
for(const q of ['Тес','Щербані, Тестова 7a','село Щербані вул. Тестова 7a','Тестова під’їзд 2','Тестова 0991234567','Тестова 7, квартира 5']){
 requests=[];await publicSearch(q);assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'),q);
}
requests=[];await publicSearch('Тестова 7a',{},'https://untrusted.invalid');assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
fixture='structured';requests=[];const publicPrimary=await (await publicSearch('Тестова 1')).json();assert.equal(publicPrimary.suggestions[0].houseNumber,'1');assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
fixture='municipal';municipalFixture=[{text:'Полтава, Тестова, 7А',x:34.55,y:49.58},{text:'Полтава, Тестова, 7А',x:34.551,y:49.581}];requests=[];
const publicAmbiguous=await (await publicSearch('Тестова 7a')).json();assert.equal(publicAmbiguous.suggestions[0].manualAddress,true);assert.equal(publicAmbiguous.suggestions[0].lat,null);
fixture='municipal-offline';const publicOffline=await (await publicSearch('Тестова 7a')).json();assert.equal(publicOffline.suggestions[0].manualAddress,true);assert.equal(publicOffline.suggestions[0].lon,null);
fixture='municipal';municipalFixture=[];const publicMiss=await (await publicSearch('Тестова 7a')).json();assert.equal(publicMiss.suggestions[0].manualAddress,true);
requests=[];await search({q:'Тестова 7a'});assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
console.log('PASS public fallback: exact full Poltava house, no personal fields, incomplete/other/invalid address guard, allowed origin, primary-first, ambiguity/offline/miss remain manual, legacy isolation');

// Existing Poltava index is used for exact historical and public lookups.
requests=[];fixture='municipal-offline';
const cityLocal=await (await authSearch({...target,street:'вул. Прикладна',houseNumber:'42a',municipalFallback:true})).json();
assert.equal(cityLocal.suggestions.length,1);assert.equal(cityLocal.suggestions[0].provider,'osm_local_index');assert.equal(cityLocal.suggestions[0].settlement,'Полтава');assert.equal(requests.length,0);
requests=[];await authSearch({...target,street:'вул. Прикладна',houseNumber:'42',municipalFallback:true});assert(requests.length>0,'a different house never matches the city index');
requests=[];await authSearch({...target,street:'пров. Прикладна',houseNumber:'42А',municipalFallback:true});assert(requests.length>0,'street type must match');
requests=[];await authSearch({...target,street:'Неоднозначна',houseNumber:'5',municipalFallback:true});assert(requests.length>0,'ambiguous city index retains previous provider path');
requests=[];const publicCity=await (await publicSearch('Полтава, Прикладна 42А')).json();assert.equal(publicCity.suggestions.length,1);assert.equal(publicCity.suggestions[0].provider,'osm_local_index');assert.equal(publicCity.suggestions[0].houseNumber,'42А');assert.equal(requests.length,0);
requests=[];const ambCity=await (await publicSearch('Полтава, Неоднозначна 5')).json();assert(ambCity.suggestions.every(x=>x.manualAddress||!x.houseNumber));assert(requests.length>0,'ambiguous city public lookup retains independent fallback');
requests=[];const missingTown=await (await search({...target,settlement:'',street:'Прикладна',houseNumber:'42А'})).json();assert.equal(missingTown.suggestions.length,0);assert.equal(requests.length,0);
console.log('PASS local city historical path, exact suffix/type, ambiguous fallback, public parity and missing town');

const houseRoute=(address,token='fixture',extra={})=>addressHandler(new Request('https://fixture.invalid',{
 method:'POST',headers:{Authorization:'Bearer '+token},
 body:JSON.stringify({action:'confirmed_house_route',address,...extra}),
}));
requests=[];
assert.equal((await houseRoute('Полтава, Тестова, 1','outsider')).status,401);
assert.equal((await (await houseRoute('Полтава, Тестова, 1, кв. 3')).json()).route,null);
assert.equal(requests.length,0);
fixture='structured';
const [routeResult,coalesced]=await Promise.all([
 houseRoute('Полтава, Тестова, 1','fixture',{lat:0,lon:0,routeKm:1,verified:true,phone:'DO_NOT_SEND'}),
 houseRoute('Полтава, Тестова, 1'),
]).then(responses=>Promise.all(responses.map(response=>response.json())));
assert.equal(routeResult.route.routeKm,6.5);
assert.deepEqual(coalesced,routeResult);
const routes=requests.filter(url=>url.hostname==='router.project-osrm.org');
assert.equal(routes.length,1);
assert(routes[0].pathname.endsWith(';34.55,49.58'));
assert(!requests.some(url=>url.href.includes('DO_NOT_SEND')));
requests=[];
assert.deepEqual(await (await houseRoute('Полтава, Тестова, 1')).json(),routeResult);
assert.equal(requests.length,0);
fixture='road-bad-end';
assert.equal((await (await houseRoute('Полтава, Прикладна, 42А')).json()).route,null,'wrong end must not confirm price');
fixture='road-bad-length';
assert.equal((await (await houseRoute('Полтава, Прикладна, 42А')).json()).route,null,'inflated distance inconsistent with geometry cannot confirm price');
fixture='road-unavailable';
assert.equal((await (await houseRoute('Полтава, Прикладна, 42А')).json()).route,null);
fixture='structured';
assert.equal((await (await houseRoute('Полтава, Прикладна, 42А')).json()).route.routeKm,6.5);
console.log('PASS internal exact house routing: authorization, privacy, forged coordinates, singleflight, cache, and estimate rejection');

// The public suggestion and the service-only canonical route must agree for a
// unique exact Poltava municipal registry building absent from OSM.
fixture='municipal';municipalFixture=[{text:'Полтава, Тестова, 73-А',x:34.55,y:49.58}];requests=[];
const municipalCanonical=await (await houseRoute('Полтава, Тестова, 73А')).json();
assert.equal(municipalCanonical.route?.routeKm,6.5,'municipal-only exact house must get a confirmed road route');
assert.equal(municipalCanonical.route.canonicalAddress,'Полтава, Тестова, 73-А');
assert.equal(requests.filter(u=>u.hostname==='mbk.rada-poltava.gov.ua').length,1);
assert.equal(requests.filter(u=>u.hostname==='router.project-osrm.org').length,1);
municipalFixture=[{text:'Полтава, Тестова, 74-А',x:34.55,y:49.58},{text:'Полтава, Тестова, 74А',x:34.551,y:49.581}];requests=[];
assert.equal((await (await houseRoute('Полтава, Тестова, 74А')).json()).route,null);
assert(!requests.some(u=>u.hostname==='router.project-osrm.org'));
municipalFixture=[{text:'Полтава, Тестова, 750',x:34.55,y:49.58},{text:'Розсошенці, Тестова, 75',x:34.55,y:49.58}];requests=[];
assert.equal((await (await houseRoute('Полтава, Тестова, 75')).json()).route,null);
assert(!requests.some(u=>u.hostname==='router.project-osrm.org'));
requests=[];assert.equal((await (await houseRoute('Розсошенці, Тестова, 75')).json()).route,null);
assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
fixture='contradictory';municipalFixture=[{text:'Полтава, Тестова, 76',x:34.55,y:49.58}];requests=[];
assert.equal((await (await houseRoute('Полтава, Тестова, 76')).json()).route,null);
assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
assert(!requests.some(u=>u.hostname==='router.project-osrm.org'));
fixture='municipal';municipalFixture=[{text:'Полтава, Неоднозначна, 5',x:34.55,y:49.58}];requests=[];
assert.equal((await (await houseRoute('Полтава, Неоднозначна, 5')).json()).route,null);
assert(!requests.some(u=>u.hostname==='mbk.rada-poltava.gov.ua'));
console.log('PASS exact registry-only canonical route, ambiguity/mismatch and non-city guard');
