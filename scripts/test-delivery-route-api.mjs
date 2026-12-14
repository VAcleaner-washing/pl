import assert from 'node:assert/strict';
import fs from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const compile=file=>stripTypeScriptTypes(fs.readFileSync(file,'utf8'),{mode:'transform'}).replace(/^import[^\n]+\n/gm,'');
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
console.log('PASS route save endpoint: authorization, road-only input, exact booking address, CAS race, financial snapshot and actual receipt');
let addressHandler,requests=[],fixture='structured';
const feature=(housenumber='1',properties={})=>({geometry:{coordinates:[34.55,49.58]},properties:{street:'Тестова',city:'Полтава',housenumber,...properties}});
const stubFetch=async(url,opts)=>{
 const u=new URL(url);requests.push(u);assert(opts.signal);
 if(u.pathname==='/structured')return Response.json({features:fixture==='structured'?[feature()]:fixture==='ambiguous'?[feature('2')]:[]});
 if(u.pathname==='/api/')return Response.json({features:[feature(),feature('1',{city:'',locality:'',town:'',village:'',district:'Полтавський'})]});
 throw new Error('unexpected provider');
};
vm.runInNewContext(compile('supabase/functions/vacleaner-address-v1/index.ts'),{Deno:{serve:fn=>{addressHandler=fn}},Request,Response,URL,AbortController,setTimeout,clearTimeout,fetch:stubFetch,console});
const search=async(body)=>addressHandler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(body)}));
const target={action:'route_search',street:'Тестова',settlement:'Полтава',houseNumber:'1'};
const found=await (await search(target)).json();assert.equal(found.suggestions.length,1);assert.equal(found.suggestions[0].houseNumber,'1');assert.equal(requests.length,1);
assert.equal(requests[0].searchParams.get('city'),'Полтава');assert.equal(requests[0].searchParams.get('housenumber'),'1');
fixture='empty';requests=[];const fallback=await (await search(target)).json();assert.equal(requests.length,2);assert.equal(fallback.suggestions.length,1,'missing settlement is not fabricated');
requests=[];assert.equal((await (await search({...target,houseNumber:'not-a-house'})).json()).suggestions.length,0);assert.equal(requests.length,0);
console.log('PASS dedicated address endpoint: structured exact lookup, bounded fallback, no fabricated settlement, invalid requests do not reach provider');
