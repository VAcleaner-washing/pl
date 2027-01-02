import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto,createHash} from 'node:crypto';
import {syntheticRoad} from './synthetic-road.mjs';
const dir='supabase/functions/vacleaner-address-v1/';
const load=async(file)=>import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(fs.readFileSync(file,'utf8'),{mode:'transform'})).toString('base64'));
const {initializeOwnRoadProvider,OWN_ROUTE_PIN}=await load(dir+'own-road-provider.ts');
const {initializeDrvLabelProvider,DRV_LABEL_TEST_MODE}=await load(dir+'drv-label-provider.ts');
const drvPublicLabels=JSON.parse(fs.readFileSync(dir+'drv-public-label-index.json'));
const {initializeStreetRangeProvider}=await load(dir+'street-range-provider.ts');
const streetRangeArtifact=JSON.parse(fs.readFileSync(dir+'osm-street-range.json'));
const {inspectVisicomFixture}=await load(dir+'visicom-mock-contract.ts');
const config=await load('supabase/functions/vacleaner-booking-v5/config.ts');
const adminConfig=await load('supabase/functions/vacleaner-admin-bookings-v4/config.ts');
const index=JSON.parse(fs.readFileSync(dir+'osm-address-index.json')),cache=JSON.parse(fs.readFileSync(dir+'osm-route-certificates.json'));
const source=stripTypeScriptTypes(fs.readFileSync(dir+'index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
const baseline=JSON.parse(fs.readFileSync(dir+'osm-route-certificates.json'));
const good=baseline.rows.find(r=>r[3]===0&&r[4]===0&&r[5]<15e6),ambiguous=baseline.rows.find(r=>r[3]===6),snap=baseline.rows.find(r=>r[3]===3);
const rowById=new Map(index.rows.map(r=>[r[5],r]));
const ident=r=>({source:'osm_local_index',status:'exact',id:r[0],lat:r[1]/1e7,lon:r[2]/1e7});
const q=r=>{const a=rowById.get(r[0]);return [a[0],a[1]+' '+a[2]].join(', ')};
const mode='own-cache-test',trust={mode,cacheSha256:OWN_ROUTE_PIN.cacheSha256,graphSha256:OWN_ROUTE_PIN.graphSha256};
const origin={lat:49.5590151,lon:34.5220309},center={lat:49.5883,lon:34.5514};const now=Date.parse(cache.manifest.generatedAt)+1000;
const create=(patch={})=>initializeOwnRoadProvider({cache,index,origin,center,currentTrust:()=>trust,clock:()=>now,...patch});
let groups=0;const check=async(name,fn)=>{await fn();console.log('PASS '+name);groups++};
const validProvider=await create();assert(validProvider,'exact independently pinned artifact loads');
await check('pinned cache and index, exact ID + coordinates only; no amounts',async()=>{
 const valid=validProvider.resolve(ident(good));assert(valid);assert.deepEqual(Object.keys(valid).sort(),['outsideKm','routeKm','source']);
 assert.equal(valid.routeKm,good[5]/1e6);assert.equal(valid.outsideKm,good[6]/1e6);
 for(const identValue of [ident(ambiguous),ident(snap),{...ident(good),id:'w999999999999'},{...ident(good),lat:(good[1]+1)/1e7},{...ident(good),source:'visicom'},{...ident(good),status:'approximate'}])assert.equal(validProvider.resolve(identValue),null)
});
await check('full source-wide certificate identity and reviewed provenance, including relation-only records',async()=>{
 const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 assert.equal(sha(dir+'index.ts'),OWN_ROUTE_PIN.addressResolverSha256);
 assert.equal(sha(dir+'osm-address-index.json'),OWN_ROUTE_PIN.addressIndexSha256);
 assert.equal(sha(dir+'osm-route-certificates.json'),OWN_ROUTE_PIN.cacheSha256);
 assert.equal(index.rows.length,9849);assert.equal(Object.keys(index.associatedStreetEvidence).length,2055);
 let verified=0,relationVerified=0;
 for(const row of cache.rows){
  const proof=validProvider.resolve(ident(row)),expected=row[3]===0&&row[4]===0;
  assert.equal(Boolean(proof),expected);
  if(proof){verified++;assert.equal(proof.routeKm,row[5]/1e6);if(Object.hasOwn(index.associatedStreetEvidence,row[0]))relationVerified++}
 }
 assert.equal(verified,8933);assert.equal(relationVerified,2008);
});
await check('tampered cache, index, origin and absent/untrusted active generation rejected' ,async()=>{
 const corrupt=structuredClone(cache);corrupt.rows[0][1]++;
 const badIndex=structuredClone(index);badIndex.rows[0][3]+=0.000001;
 assert.equal(await create({cache:corrupt}),null);assert.equal(await create({index:badIndex}),null);
 assert.equal(await create({origin:{...origin,lat:origin.lat+0.001}}),null);
 assert.equal(await create({center:{...center,lon:center.lon+0.001}}),null);
 assert.equal(await create({currentTrust:()=>({...trust,cacheSha256:''})}),null);
 assert.equal(await create({currentTrust:()=>({...trust,graphSha256:'stale'})}),null);
 assert.equal(await create({currentTrust:()=>{throw Error('provider unavailable')}}),null);
});
await check('expiry and active generation checked every use, retired cache cannot resurrect',async()=>{
 const expiry=Date.parse(cache.manifest.expiresAt);let time=expiry-1;
 const provider=await create({clock:()=>time});assert(provider.resolve(ident(good)));time=expiry;assert.equal(provider.resolve(ident(good)),null);time=now;assert.equal(provider.resolve(ident(good)),null);
 for(const field of ['mode','cacheSha256','graphSha256']){let active=trust;const p=await create({currentTrust:()=>active});assert(p.resolve(ident(good)));active={...trust,[field]:'changed'};assert.equal(p.resolve(ident(good)),null);active=trust;assert.equal(p.resolve(ident(good)),null);}
 assert.equal(await create({clock:()=>expiry}),null);
});
function fixture({enabled=true,rawCache=cache,rawIndex=index,trustDigest=OWN_ROUTE_PIN.cacheSha256,providerInit=initializeOwnRoadProvider,clock=now}={}){
 let handler,network=0,logs=0;
 const env={VACLEANER_ROUTE_PROVIDER:enabled?mode:undefined,VACLEANER_OWN_ROUTE_CACHE_SHA256:trustDigest,VACLEANER_OWN_ROUTE_GRAPH_SHA256:OWN_ROUTE_PIN.graphSha256,SUPABASE_SERVICE_ROLE_KEY:'synthetic-service-key'};
 const sandbox={OWN_ROUTE_PIN,streetRangeArtifact,initializeStreetRangeProvider,drvPublicLabels,initializeDrvLabelProvider,DRV_LABEL_TEST_MODE,localAddressIndex:rawIndex,ownRoadCertificates:rawCache,initializeOwnRoadProvider:(opts)=>providerInit({...opts,clock:()=>clock}),Deno:{env:{get:k=>env[k]},serve:fn=>handler=fn},createClient:()=>{throw Error('DB forbidden')},Request,Response,URL,AbortController,setTimeout,clearTimeout,console:{log(){logs++},warn(){logs++},error(){logs++}},fetch:async(url)=>{
   network++;if(env.VACLEANER_ROUTE_PROVIDER===mode)throw Error('forbidden network');
   // OFF expected existing provider path, synthetic only.
   const u=new URL(url);assert.equal(u.hostname,'router.project-osrm.org');
   const target=u.pathname.split(';')[1].split(',').map(Number);
   return Response.json({code:'Ok',routes:[{distance:6480,geometry:{coordinates:syntheticRoad(target,6480)}}]});
 }};
 vm.runInNewContext(source,sandbox);
 const send=async(body,token='synthetic-service-key',method='POST')=>{const r=await handler(new Request('https://fixture.invalid',{method,headers:{Origin:'https://vacleaner.pp.ua',Authorization:'Bearer '+token},...(method==='POST'?{body:JSON.stringify(body)}:{})}));return {status:r.status,...await r.json()}};
 return {env,send,counts:()=>({network,logs}),setClock:t=>{clock=t}};
}
let selected;
await check('ON real server handler resolves public OSM object and exact stable output, no client-authority or network',async()=>{
 const f=fixture();
 // Choose one valid public index entry actually accepted by the real parser.
 for(const r of baseline.rows.filter(r=>r[3]===0&&r[4]===0&&r[5]<15e6).slice(0,40)){
   const response=await f.send({action:'confirmed_house_route',address:q(r),lat:0,lon:0,amount:1,provider:'visicom',routeKm:0});
   if(response.route){selected=r;assert.equal(response.route.routeKm,Math.round(r[5]/1e5)/10);assert.equal(response.route.verified,true);assert.equal(response.route.amount,undefined);assert.equal(response.route.id,undefined);break}
 }
 assert(selected,'real exact canonical OSM public fixture');
 const deny=await f.send({action:'confirmed_house_route',address:q(selected)},'wrong');assert.equal(deny.status,401);
 const missing=await f.send({action:'confirmed_house_route',address:'Полтава, вулиця Синтетична Невідома 99999'});assert.equal(missing.route,null);
 assert.equal((await f.send({action:'confirmed_house_route',address:q(ambiguous)})).route,null);
 assert.equal((await f.send({action:'quote',lat:49.58,lon:34.55,address:q(selected)})).routeKm,null);
 assert.equal((await f.send({action:'neighbor_estimate',q:'Полтава, Тестова 99999',publicLookup:true})).estimate,null);
 const search=await f.send({q:'Полтава, вулиця Синтетична Невідома 99999',publicLookup:true});
 assert(search.suggestions.some(s=>s.manualAddress&&s.lat===null&&s.lon===null));
 assert.equal((await f.send({},'synthetic-service-key','GET')).status,405);
 assert.deepEqual(f.counts(),{network:0,logs:0});
});
await check('public relation-only exact identity and matching own route through same server handler',async()=>{
 const f=fixture(),rows=cache.rows.filter(r=>r[3]===0&&r[4]===0&&Object.hasOwn(index.associatedStreetEvidence,r[0]));
 let count=0;
 // Spread deterministic controls over the source instead of selecting any
 // historical customer address; the fixture needs no customer data.
 for(let i=0;i<rows.length&&count<30;i+=17){
  const row=rows[i],address=q(row),result=await f.send({action:'confirmed_house_route',address});
  if(!result.route)continue;
  assert.equal(result.route.verified,true);assert.equal(result.route.routeKm,Math.round(row[5]/1e5)/10);
  assert.equal(result.route.amount,undefined);count++;
 }
 assert.equal(count,30);assert.deepEqual(f.counts(),{network:0,logs:0});
});
await check('ON server failure, stale, bad active digest and warm expiry all manual; no fallback',async()=>{
 const address=q(selected),body={action:'confirmed_house_route',address};
 const failing=fixture({providerInit:async()=>{throw Error('synthetic own-router outage')}});
 assert.equal((await failing.send(body)).route,null);
 const tampered=fixture({trustDigest:'wrong'});assert.equal((await tampered.send(body)).route,null);
 const stale=fixture({clock:Date.parse(cache.manifest.expiresAt)});assert.equal((await stale.send(body)).route,null);
 const warm=fixture();assert((await warm.send(body)).route);
 const aliasQuery={q:'Полтава, Овочева 5',publicLookup:true};
 assert((await warm.send(aliasQuery)).suggestions.some(x=>x.matchedStreetAlias));
 warm.setClock(Date.parse(cache.manifest.expiresAt));assert.equal((await warm.send(body)).route,null);
 assert(!(await warm.send(aliasQuery)).suggestions.some(x=>x.matchedStreetAlias));
 for(const f of [failing,tampered,stale,warm])assert.deepEqual(f.counts(),{network:0,logs:0});
});
await check('OFF existing authoritative server route and coordinate quote still use legacy provider',async()=>{
 const f=fixture({enabled:false,providerInit:()=>{throw Error('OFF must not hydrate')}});
 const result=await f.send({action:'confirmed_house_route',address:q(selected)});
 assert(result.route?.verified);assert.equal(result.route.routeKm,6.5);
 const coord=await f.send({action:'quote',lat:49.58,lon:34.55});assert.equal(coord.routeKm,6.5);
 assert.equal(f.counts().network,2);assert.equal(f.counts().logs,0);
});
await check('privacy guard in real search handler: legacy OFF and own ON reject contacts, but Telephone lane remains searchable',async()=>{
 const questions=['Полтава, Тестова 1 номер квартиры 12','Полтава, Тестова 1 телефоны 123 456 789','Полтава, Тестова 1 телефонный номер 123 456 789','Полтава, Тестова 1 домофоны 12','Полтава, Телефонний 1 телефон 123 456 789','Полтава, Телефонний 123 456 789','Полтава, Тестова 1 тел. 123 456'];
 for(const enabled of [false,true]){
  const f=fixture({enabled});
  for(const raw of questions){
   const result=await f.send({q:raw,publicLookup:true});
   assert.equal(result.status,200,raw);
   assert(!(result.suggestions||[]).some(x=>Number.isFinite(x.lat)||Number.isFinite(x.lon)),raw);
   const quote=await f.send({action:'confirmed_house_route',address:raw});
   assert.equal(quote.route,null,raw);
  }
  const good=await f.send({q:'Полтава, Телефонний провулок 1',publicLookup:true});
  assert(good.suggestions.some(x=>x.provider==='osm_local_index'&&x.houseNumber==='1'));
  assert.equal(f.counts().network,0);
 }
});
await check('booking/admin share existing server price policy; no pricing in cache; Visicom mock never routing allowed',async()=>{
 const f=fixture(),route=(await f.send({action:'confirmed_house_route',address:q(selected)})).route;
 for(const legs of [1,2]){const a=config.quoteDeliveryZones(config.VACLEANER_CONFIG.deliveryZonesV2,route,legs,config.VACLEANER_CONFIG.deliveryZonesV2),b=adminConfig.quoteDeliveryZones(adminConfig.VACLEANER_CONFIG.deliveryZonesV2,route,legs,adminConfig.VACLEANER_CONFIG.deliveryZonesV2);assert.deepEqual(a,b);assert.equal(a.quoteRequired,false)}
 assert.equal(config.quoteDeliveryZones(config.VACLEANER_CONFIG.deliveryZonesV2,null,2,config.VACLEANER_CONFIG.deliveryZonesV2).quoteRequired,true);
 const candidate={street:'Synthetic',settlement:'Synthetic',houseNumber:'1',lat:1,lon:2,precision:'building'};
 for(const [payload,status] of [[{kind:'real',candidates:[candidate]},'licence_hold'],[{kind:'synthetic_fixture',candidates:[candidate]},'mock_unique'],[{kind:'synthetic_fixture',candidates:[candidate,candidate]},'manual'],[{kind:'synthetic_fixture',candidates:[{...candidate,precision:'approximate'}]},'manual']]){
  assert.deepEqual(inspectVisicomFixture(payload,()=>true),{status,routingAllowed:false});
 }
 assert.deepEqual(f.counts(),{network:0,logs:0});
});
await check('old_name public provenance, exact canonical search/quote, manual negatives and frontend filtering',async()=>{
 const evidence=index.oldStreetAliasEvidence;
 assert.equal(evidence.schema,1);assert.equal(evidence.pbfSha256,index.pbfSha256);
 assert.equal(evidence.generatorSha256,createHash('sha256').update(fs.readFileSync('scripts/generate-osm-street-aliases.py')).digest('hex'));
 assert.equal(evidence.rows.length,171);
 const validLocations=new Set(index.rows.map(r=>r[0]));
 for(const [town,old,current,ways,places,tags] of evidence.rows){
  assert(validLocations.has(town)&&old&&current&&old!==current&&ways.length&&places.length&&tags.length);
  assert(ways.every(id=>/^w[1-9]\d*$/.test(id))&&places.every(id=>/^[wr][1-9]\d*$/.test(id))&&tags.every(t=>['old_name','old_name:uk'].includes(t)));
 }
 // Public OSM object, exact historic street name from the PBF. The canonical
 // selected address and price remain the original independently verified route.
 const exact=index.rows.find(r=>r[0]==='Полтава'&&r[1]==='вулиця Штурмового Загону «Одін»'&&r[2]==='5');
 assert(exact);
 const f=fixture();
 const lookup=await f.send({q:'Овочева 5',publicLookup:true});
 const item=lookup.suggestions.find(s=>s.address==='Полтава, вулиця Штурмового Загону «Одін», 5');
 assert(item&&!item.manualAddress&&item.matchedStreetAlias==='Овочева вулиця'&&item.lat===exact[3]&&item.lon===exact[4]);
 const canonical=(await f.send({action:'confirmed_house_route',address:item.address})).route;
 assert(canonical?.verified);
 const alias=(await f.send({action:'confirmed_house_route',address:'Полтава, Овочева 5',lat:0,lon:0})).route;
 assert.deepEqual(alias,canonical);
 assert.equal((await f.send({action:'confirmed_house_route',address:'Овочева 5'})).route,null);
 assert((await f.send({q:'Полтава, Овочева',publicLookup:true})).suggestions.some(s=>s.street===item.street&&s.matchedStreetAlias));
 for(const address of ['Полтава, провулок Овочева 5','Полтава, Овочева 99999','Синтетична місцевість, Овочева 5','Полтава, Театральна вулиця 1']){
  assert.equal((await f.send({action:'confirmed_house_route',address})).route,null,address);
  assert((await f.send({q:address,publicLookup:true})).suggestions.every(s=>s.manualAddress),address);
 }
 const invalid=fixture({trustDigest:'wrong'});
 assert((await invalid.send({q:'Овочева 5',publicLookup:true})).suggestions.every(s=>s.manualAddress));
 assert.equal((await invalid.send({action:'confirmed_house_route',address:'Полтава, Овочева 5'})).route,null);
 const tampered=structuredClone(index);tampered.oldStreetAliasEvidence.rows.find(r=>r[1]==='Овочева вулиця')[2]='вулиця Соборності';
 const t=fixture({rawIndex:tampered});
 assert((await t.send({q:'Овочева 5',publicLookup:true})).suggestions.every(s=>s.manualAddress));
 assert.equal((await t.send({action:'confirmed_house_route',address:'Полтава, Овочева 5'})).route,null);
 for(const h of [f,invalid,t])assert.deepEqual(h.counts(),{network:0,logs:0});
 const front=fs.readFileSync('assets/address-autocomplete.js','utf8');
 const take=(a,b)=>front.slice(front.indexOf(a),front.indexOf(b));
 const browser=vm.createContext({});
 vm.runInContext(take('function parseDeliveryAddress(','window.__VAC_PARSE_DELIVERY_ADDRESS__=')+take('function normalizeAddressStreet(','async function search(ctx)')+take('function historicalRouteStreet(','function historicalRouteTarget('),browser);
 const relevant=(query,items)=>JSON.parse(JSON.stringify(browser.relevantSuggestions(query,items)));
 assert.equal(relevant('Овочева 5',[item]).length,1);
 assert.equal(relevant('Полтава, Овочева 5',[item]).length,1);
 assert.equal(relevant('Полтава, провулок Овочева 5',[item]).length,0);
 assert.equal(relevant('Полтава, Овочева 6',[item]).length,0);
 assert.equal(relevant('Гожули, Овочева 5',[item]).length,0);
 assert.equal(relevant('Овочева 5',[{...item,provider:'other'}]).length,0);
});
console.log(groups+'/'+groups+' own route groups PASS');
