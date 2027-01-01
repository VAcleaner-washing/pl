import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {syntheticRoad} from './synthetic-road.mjs';
import {stripTypeScriptTypes} from 'node:module';
const source=stripTypeScriptTypes(fs.readFileSync('supabase/functions/vacleaner-address-v1/index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
// Synthetic locations, IDs, requests, auth and road geometry only. No network.
const town='Полтава',street='Тестовий провулок',q=town+', '+street+', 5';
const row=(n,id,lat=49.6070,lon=34.5356,s=street,t=town)=>[t,s,String(n),lat,lon,id];
const a=row(4,'w1001'),b=row(6,'w1002',49.6068,34.5357);
const feature=(n=5,s=street,t=town)=>({geometry:{coordinates:[34.5356,49.607]},properties:{osm_key:'building',housenumber:String(n),street:s,city:t}});
const record=(n=5,s=street,t=town)=>({text:[t,s,n].join(', '),x:34.5356,y:49.607});
function fixture({rows=[a,b],structured=[],free=[],registry=[],roads=[6770,6750],snap=false,badGeometry=false,roadCode="Ok",admin=true}={}){
 let handler;const calls=[];let roadI=0;
 const ctx=vm.createContext({localAddressIndex:{rows,radiusKm:42},Deno:{env:{get:k=>['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'].includes(k)?'synthetic-value':undefined},serve:h=>handler=h},createClient:()=>({auth:{getUser:async()=>({data:{user:{id:'fixture-admin'}}})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:admin?{user_id:'fixture-admin'}:null})})})})}),
 Request,Response,AbortController,URL,console,setTimeout,clearTimeout,
 fetch:async(url)=>{
  const u=new URL(url);calls.push(u);
  const reply=(v,k)=>v instanceof Response?v:Response.json({[k]:v});
  if(u.hostname==='photon.komoot.io')return reply(u.pathname==='/structured'?structured:free,'features');
  if(u.hostname==='mbk.rada-poltava.gov.ua')return reply(registry,'data');
  if(u.hostname==='router.project-osrm.org'){
   const v=roads[roadI++];if(v instanceof Response)return v;
   const end=u.pathname.split(';')[1].split(',').map(Number);
   if(snap)end[0]+=.01;
   return Response.json({code:roadCode,routes:[{distance:v,geometry:{coordinates:badGeometry?[]:syntheticRoad(end,v)}}]});
  }
  throw Error('unexpected synthetic provider');
 }});
 vm.runInContext(source,ctx);
 async function call(input=q,opts={}){
  const {origin='https://vacleaner.pp.ua',publicLookup=true,auth,method='POST',action='neighbor_estimate'}=opts;
  const headers={};if(origin)headers.Origin=origin;if(auth)headers.Authorization=auth;
  const res=await handler(new Request('https://fixture.invalid',{method,headers,...(method==='POST'?{body:JSON.stringify({action,q:input,publicLookup})}:{})}));
  return {status:res.status,body:await res.json()};
 }
 return {call,count:host=>calls.filter(u=>u.hostname===host).length,calls};
}
const ROAD='router.project-osrm.org',REG='mbk.rada-poltava.gov.ua';
let count=0;
async function check(name,fn){await fn();console.log('PASS '+name);count++}
async function denied(f,input=q,opts={},status=200){const x=await f.call(input,opts);assert.equal(x.status,status);assert.deepEqual(x.body,{estimate:null});assert.equal(f.count(ROAD),0);}
await check('clean independently missing building, two unique bracketing roads: display-only range',async()=>{
 const f=fixture(),x=await f.call();assert.equal(x.status,200);assert.deepEqual(x.body,{estimate:{kind:'estimate_only',distanceMinKm:6.2,distanceMaxKm:7.3}});assert.equal(f.calls.length,5);assert.equal(f.count(ROAD),2);assert.equal(f.count(REG),1);
});
await check('actual retained public OSM control Zayachyi 5 uses only existing 4 and 6, synthetic roads',async()=>{
 const publicIndex=JSON.parse(fs.readFileSync('supabase/functions/vacleaner-address-v1/osm-address-index.json','utf8'));
 const rows=publicIndex.rows.filter(r=>r[0]==='Полтава'&&r[1]==='Заячий провулок');
 assert(!rows.some(r=>r[2]==='5'));const anchors=rows.filter(r=>['4','6'].includes(r[2]));assert.equal(anchors.length,2);
 const f=fixture({rows,roads:[6770,6750]}),x=await f.call('Полтава, Заячий провулок, 5');
 assert.deepEqual(x.body,{estimate:{kind:'estimate_only',distanceMinKm:6.2,distanceMaxKm:7.3}});
 const destinations=f.calls.filter(url=>url.hostname===ROAD).map(url=>url.pathname.split(';')[1].split(',').map(Number));
 assert.deepEqual(destinations,anchors.map(r=>[r[4],r[3]]));assert.equal(f.count(ROAD),2);
});
await check('same address concurrent requests coalesce; no duplicate provider roads',async()=>{
 const f=fixture();const [x,y]=await Promise.all([f.call(),f.call()]);assert.deepEqual(x,y);assert.equal(f.calls.length,5);
});
await check('exact or ambiguous local target cannot be estimate',async()=>{
 for(const target of [[row(5,'w1005')],[row(5,'w1005'),row(5,'w1006',49.609)],[row(5,'w1005',49.607,34.5356,'Тестовий')]]){const f=fixture({rows:[a,b,...target]});await denied(f);assert.equal(f.calls.length,0)}
});
await check('unknown, wrong or nonunique type and unverified suburb denied without network',async()=>{
 for(const [rows,input] of [[[a,b],town+', Тестовий, 5'],[[a,b],town+', Тестова вулиця, 5'],[[a,b,row(9,'w1003',49.607,34.5356,'Тестовий вулиця')],q],[[a,b],'Щербані, '+street+', 5']]){const f=fixture({rows});await denied(f,input);assert.equal(f.calls.length,0)}
});
await check('suffix target, composite number, missing settlement and private details denied',async()=>{
 for(const input of [town+', '+street+', 5-А',town+', '+street+', 5/2',street+', 5',q+', квартира 12',q+'\nтелефон 000000']){const f=fixture();await denied(f,input);assert.equal(f.calls.length,0)}
});
await check('one-sided, no nearby bracket, conflicting nearest group, invalid source ID, same point and far anchors denied upfront',async()=>{
 for(const rows of [[a],[a,row(8,'w1008')],[a,b,row(4,'w1010',49.6071)],[a,row(6,'bad')],[a,row(6,'w1001')],[a,row(6,'w1002',a[3],a[4])],[a,row(6,'w1002',49.62)]]){const f=fixture({rows});await denied(f);assert.equal(f.calls.length,0)}
});
await check('suffix anchors and duplicated identical records allowed only for distinct sources',async()=>{
 const f=fixture({rows:[row('3-А','w1003'),b,b]});assert((await f.call()).body.estimate);assert.equal(f.count(ROAD),2);
});
await check('Photon exact, ambiguous, wrong or absent target identity and malformed result all deny',async()=>{
 for(const structured of [[feature()],[feature(),feature(5,'Тестовий вулиця')],[feature(5,'Тестовий')],[feature(5,street,'Щербані')],[{geometry:{coordinates:[34.5356,49.607]},properties:{housenumber:'5'}}],[{}],null,Array(16).fill(feature(6))]){const f=fixture({structured});await denied(f);assert.equal(f.count(REG),0)}
});
await check('free text contradictory provider result cannot be bypassed',async()=>{
 for(const free of [[feature()],[feature(5,'Тестовий')],null,new Response(null,{status:503})]){const f=fixture({free});await denied(f);assert.equal(f.count(REG),0)}
});
await check('registry exact, conflict, untyped, malformed, saturated and unavailable never estimate',async()=>{
 for(const registry of [[record()],[record(),record(5,'Тестовий вулиця')],[record(5,'Тестовий')],[{}],null,Array(20).fill(record(6)),new Response(null,{status:503})])await denied(fixture({registry}));
});
await check('other house evidence from providers does not defeat genuine miss',async()=>{
 const f=fixture({structured:[feature(4)],free:[feature(6)],registry:[record(4),record(6)]});assert((await f.call()).body.estimate);
});
await check('failed, invalid, too short, snapped or spread road evidence cannot estimate',async()=>{
 for(const opts of [{roads:[new Response(null,{status:503}),6750]},{roads:[NaN,6750]},{roads:[1,6750]},{snap:true},{badGeometry:true},{roadCode:"NoRoute"},{roadCode:null},{roads:[6770,7500]}]){const f=fixture(opts);const x=await f.call();assert.deepEqual(x.body,{estimate:null});assert.equal(f.count(ROAD),opts.roads?.[0]===6770?2:1)}
});
await check('incomplete or malformed Photon building on relevant/unknown identity is not a clean miss',async()=>{
 const properties={osm_key:'building',type:'house',street,city:town};
 for(const p of [properties,{...properties,housenumber:'?'},{...properties,housenumber:''},{...properties,housenumber:'5.0'},{...properties,housenumber:NaN},{...properties,housenumber:[]},{osm_key:'building',type:'house'},{type:'house',street},{osm_key:'building',housenumber:'?',city:town}]){
  const result={geometry:{coordinates:[34.5356,49.607]},properties:p};
  for(const stage of ['structured','free']){const f=fixture({[stage]:[result]});await denied(f);assert.equal(f.count(REG),0);}
 }
});
await check('genuine street-only result without a number does not defeat a clean miss',async()=>{
 const f=fixture({structured:[{geometry:{coordinates:[34.5356,49.607]},properties:{osm_key:'highway',osm_value:'residential',name:street,city:town}}]});
 assert((await f.call()).body.estimate);assert.equal(f.count(ROAD),2);
});
await check('inclusive geodesic 250m boundary: 249.999 and 250 pass, 250.001 fails before network',async()=>{
 for(const meters of [249.999,250,250.001]){
  const delta=(meters/1000)/6371*180/Math.PI;
  const f=fixture({rows:[a,row(6,'w1002',a[3]+delta,a[4])]});
  if(meters<=250){assert((await f.call()).body.estimate);assert.equal(f.count(ROAD),2)}
  else{await denied(f);assert.equal(f.calls.length,0)}
 }
});
await check('inclusive OSRM 500m native-unit spread: integer and fractional below/at pass, above denies',async()=>{
 for(const roadB of [8001,8002,8003]){
  const f=fixture({roads:[7502,roadB]});const result=await f.call();
  if(roadB<=8002)assert.deepEqual(result.body,{estimate:{kind:'estimate_only',distanceMinKm:7,distanceMaxKm:8.6}});
  else assert.deepEqual(result.body,{estimate:null});
  assert.equal(f.count(ROAD),2);
 }
 // Real OSRM distances can also have fractional meters. Exact decimal
 // differences can straddle a binary floating-point exponent (8192 m).
 for(const [roadB,allowed] of [[8200.199,true],[8200.2,true],[8200.201,false]]){
  const f=fixture({roads:[7700.2,roadB]});const result=await f.call();
  if(allowed)assert.deepEqual(result.body,{estimate:{kind:'estimate_only',distanceMinKm:7.2,distanceMaxKm:8.8}});
  else assert.deepEqual(result.body,{estimate:null});
  assert.equal(f.count(ROAD),2);
 }
});
await check('public origin or actual admin authorization required; no arbitrary network',async()=>{
 const f=fixture();const blocked=await f.call(q,{origin:'https://foreign.invalid'});assert.equal(blocked.status,403);assert.deepEqual(blocked.body,{error:'origin_not_allowed',suggestions:[]});assert.equal(f.calls.length,0);
 await denied(f,q,{origin:null},401);await denied(f,q,{publicLookup:false},401);assert.equal(f.calls.length,0);
 const notAdmin=fixture({admin:false});await denied(notAdmin,q,{publicLookup:false,auth:'Bearer fixture-admin'},403);assert.equal(notAdmin.calls.length,0);
 const member=fixture();assert((await member.call(q,{publicLookup:false,auth:'Bearer fixture-admin'})).body.estimate);
});
// R6: provider limit saturation with only unrelated Poltava buildings is
// non-contradictory evidence, not proof of absence. Extra independent gates remain.
const unrelated=Array.from({length:16},(_,i)=>feature(5,`вулиця Синтетична ${i+1}`));
await check('R6 full two unrelated Photon pages + clean municipal miss + local neighboring roads returns display-only',async()=>{
 const publicIndex=JSON.parse(fs.readFileSync('supabase/functions/vacleaner-address-v1/osm-address-index.json','utf8').replace(/^\uFEFF/,''));
 const rows=publicIndex.rows.filter(r=>r[0]==='Полтава'&&r[1]==='Заячий провулок');
 assert(!rows.some(r=>r[2]==='5'));const anchors=rows.filter(r=>['4','6'].includes(r[2]));assert.equal(anchors.length,2);
 const f=fixture({rows,structured:unrelated,free:unrelated,registry:[],roads:[6770,6750]});
 assert.deepEqual((await f.call('Полтава, Заячий провулок, 5')).body,{estimate:{kind:'estimate_only',distanceMinKm:6.2,distanceMaxKm:7.3}});
 assert.equal(f.calls.length,5);assert.equal(f.count(REG),1);assert.equal(f.count(ROAD),2);
 assert.deepEqual(f.calls.filter(url=>url.hostname===ROAD).map(url=>url.pathname.split(';')[1].split(',').map(Number)),anchors.map(r=>[r[4],r[3]]));
});
await check('R6 one full unrelated page and independently non-contradictory empty/short other page may estimate',async()=>{
 for(const [structured,free] of [[unrelated,[]],[[],unrelated],[unrelated,unrelated.slice(0,15)],[unrelated.slice(0,15),unrelated]]){
  const f=fixture({structured,free});assert((await f.call()).body.estimate);assert.equal(f.calls.length,5);
 }
});
await check('R6 any capped matching, partial, untyped/malformed/ambiguous or oversized row denies before registry and roads',async()=>{
 const p=unrelated[0].properties;
 const anomalies=[feature(),feature(6),feature(5,'Тестовий вулиця'),feature(5,'Тестовий'),feature(5,'Тестовий провулок Північний'),feature(5,'невідома'),feature(5,'Тестовий', 'Щербані'),
  {...unrelated[0],properties:{...p,city:'',street:'?'}},{...unrelated[0],properties:{...p,housenumber:'?'}},{...unrelated[0],properties:{...p,housenumber:[]}},
  {...unrelated[0],properties:{...p,city:[],street:'Інша'}},{...unrelated[0],properties:{...p,village:'Щербані'}},
  {...unrelated[0],properties:{...p,city:'Щербані'}},{...unrelated[0],properties:{...p,osm_key:'amenity',type:'house'}},{...unrelated[0],properties:{...p,countrycode:'PL'}},
  {...unrelated[0],geometry:{coordinates:['34.5356',49.607]}},{...unrelated[0],geometry:{coordinates:[394.5356,49.607]}},{...unrelated[0],geometry:{coordinates:[0,0]}},{}];
 for(const item of anomalies)for(const stage of ['structured','free']){
  const f=fixture({structured:unrelated,free:unrelated,[stage]:[...unrelated.slice(0,15),item]});
  await denied(f);assert.equal(f.count(REG),0);
 }
 for(const stage of ['structured','free']){const f=fixture({structured:unrelated,free:unrelated,[stage]:[...unrelated,unrelated[0]]});await denied(f);assert.equal(f.count(REG),0)}
 // A capped page cannot override a short contradictory or malformed page.
 for(const stage of ['structured','free'])for(const item of [feature(),feature(6),{...unrelated[0],properties:{...p,housenumber:'?'}}]){
  const f=fixture({structured:unrelated,free:unrelated,[stage]:[item]});await denied(f);assert.equal(f.count(REG),0);
 }
});
await check('R6 capped fallback retains independently complete municipal miss; exact, malformed, conflict, saturation, outage deny',async()=>{
 for(const registry of [[record()], [record(5,'Тестовий')], [record('?')], [record('')], [record(5,'?')], [record(4,street,'Щербані')], [{...record(4),x:0,y:0}], Array(20).fill(record(6)),[{}],null,new Response(null,{status:503})]){
  const f=fixture({structured:unrelated,free:unrelated,registry});await denied(f);assert.equal(f.count(REG),1);
 }
 const f=fixture({structured:unrelated,free:unrelated,registry:[record(4),record(6)]});assert((await f.call()).body.estimate);assert.equal(f.count(ROAD),2);
});
await check('R6 corrected: saturated registry placeholder streets and wrapped/invalid coordinates never trigger routing',async()=>{
 for(const registry of [[record(5,'невідома')],[record(5,'unknown')],[record(5,'без назви')],[record(5,'не визначено')],[record(0,'Інша вулиця')],[{...record(4),x:394.5356}],[{...record(4),y:409.607}],[{...record(4),x:-325.4644}],[{...record(4),y:-310.393}]]){
  const f=fixture({structured:unrelated,free:unrelated,registry});await denied(f);assert.equal(f.count(REG),1);assert.equal(f.count(ROAD),0);
 }
});
await check('R6 capped fallback cannot override local target, anchor conflict or failed route',async()=>{
 for(const rows of [[a,b,row(5,'w1005')],[a,b,row(5,'w1005'),row(5,'w1006',49.609)],[a,b,row(4,'w1009',49.6071)],[a]]){
  const f=fixture({rows,structured:unrelated,free:unrelated});await denied(f);assert.equal(f.calls.length,0);
 }
 for(const opts of [{roads:[6770,7500]},{snap:true},{roads:[new Response(null,{status:503}),6750]}]){
  const f=fixture({structured:unrelated,free:unrelated,...opts});assert.deepEqual((await f.call()).body,{estimate:null});assert.equal(f.count(ROAD),opts.roads?.[0]===6770?2:1);
 }
});
console.log(count+'/'+count+' R4–R6 synthetic neighbor estimate tests passed');
