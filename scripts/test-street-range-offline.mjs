import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';
const dir='supabase/functions/vacleaner-address-v1/';
const load=async(file)=>import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(fs.readFileSync(dir+file,'utf8'),{mode:'transform'})).toString('base64'));
const {initializeOwnRoadProvider,OWN_ROUTE_PIN}=await load('own-road-provider.ts');
const {initializeDrvLabelProvider,DRV_LABEL_TEST_MODE}=await load('drv-label-provider.ts');
const drvPublicLabels=JSON.parse(fs.readFileSync(dir+'drv-public-label-index.json'));
const {initializeStreetRangeProvider,STREET_RANGE_PIN}=await load('street-range-provider.ts');
const index=JSON.parse(fs.readFileSync(dir+'osm-address-index.json')),cache=JSON.parse(fs.readFileSync(dir+'osm-route-certificates.json')),artifact=JSON.parse(fs.readFileSync(dir+'osm-street-range.json'));
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
assert.equal(sha(dir+'osm-street-range.json'),STREET_RANGE_PIN.sha256);
assert.equal(sha('scripts/street-range-repro/build.py'),artifact.manifest.generatorSha256);
const source=stripTypeScriptTypes(fs.readFileSync(dir+'index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
const origin={lat:49.5590151,lon:34.5220309},now=Date.parse(cache.manifest.generatedAt)+1000,expiry=Date.parse(artifact.manifest.expiresAt),trust={mode:'own-cache-test',cacheSha256:OWN_ROUTE_PIN.cacheSha256,graphSha256:OWN_ROUTE_PIN.graphSha256};
let at=now,active=trust;
const base={artifact,origin,currentTrust:()=>active,clock:()=>at,expectedCacheSha256:OWN_ROUTE_PIN.cacheSha256};
const provider=await initializeStreetRangeProvider(base);assert(provider);
const t=provider.resolve('полтава','театральна','street');assert(t);
assert.deepEqual(t,{kind:'street_estimate_only',distanceMinKm:4.4,distanceMaxKm:6.5});
assert.deepEqual(provider.resolve('полтава','театральна',''),t);
assert.equal(provider.resolve('полтава','театральна','lane'),null);
assert.equal(provider.resolve('горбанівка','театральна','street'),null);
assert.equal(provider.resolve('полтава','синтетична невідома','street'),null);
assert.equal(Object.keys(provider.resolve('полтава','хрестовоздвиженська','street')).length,3);
assert(provider.resolve('полтава','хрестовоздвиженська','street').distanceMaxKm>15);
for(const row of artifact.rows){
 const x=provider.resolve(...row.slice(0,3));assert(x);
 assert(x.distanceMinKm<=row[3]/1e6);assert(x.distanceMaxKm>=row[4]/1e6);
 assert.deepEqual(Object.keys(x).sort(),['distanceMaxKm','distanceMinKm','kind']);
}
const tampered=structuredClone(artifact);tampered.rows[0][3]++;
assert.equal(await initializeStreetRangeProvider({...base,artifact:tampered}),null);
assert.equal(await initializeStreetRangeProvider({...base,origin:{...origin,lat:49}}),null);
at=expiry;assert.equal(provider.resolve('полтава','театральна','street'),null);at=now;assert.equal(provider.resolve('полтава','театральна','street'),null);
const p2=await initializeStreetRangeProvider(base);active={...trust,cacheSha256:'x'};assert.equal(p2.resolve('полтава','театральна','street'),null);active=trust;assert.equal(p2.resolve('полтава','театральна','street'),null);
console.log('PASS all 1389 artifact ranges, pin, expiry, corruption, identity and no quote fields');
function fixture({enabled=true,rawArtifact=artifact,clock=now}={}){
 let handler,network=0;
 const env={VACLEANER_ROUTE_PROVIDER:enabled?trust.mode:undefined,VACLEANER_OWN_ROUTE_CACHE_SHA256:trust.cacheSha256,VACLEANER_OWN_ROUTE_GRAPH_SHA256:trust.graphSha256,SUPABASE_SERVICE_ROLE_KEY:'fixture-service'};
 const sandbox={drvPublicLabels,initializeDrvLabelProvider,DRV_LABEL_TEST_MODE,localAddressIndex:index,ownRoadCertificates:cache,OWN_ROUTE_PIN,streetRangeArtifact:rawArtifact,initializeOwnRoadProvider:(opts)=>initializeOwnRoadProvider({...opts,clock:()=>clock}),initializeStreetRangeProvider:(opts)=>initializeStreetRangeProvider({...opts,clock:()=>clock}),Deno:{env:{get:k=>env[k]},serve:fn=>handler=fn},createClient:()=>{throw Error('forbidden DB')},Request,Response,URL,AbortController,setTimeout,clearTimeout,console:{log(){},warn(){},error(){}},fetch:async()=>{network++;throw Error('forbidden outbound')}};
 vm.runInNewContext(source,sandbox);
 return {send:async(body,opts={})=>{const method=opts.method||'POST';const res=await handler(new Request('https://fixture.invalid',{method,headers:{Origin:opts.origin||'https://vacleaner.pp.ua',Authorization:'Bearer fixture-service'},...(method==='POST'?{body:JSON.stringify(body)}:{})}));return {status:res.status,...await res.json()}},count:()=>network,setClock:v=>{clock=v},env};
}
const f=fixture(),call=(q,fixture=f)=>fixture.send({action:'neighbor_estimate',publicLookup:true,q});
const response=await call('Полтава, Театральна вулиця 1');assert.deepEqual(response,{status:200,estimate:t});
assert.deepEqual(await call('Полтава, Театральна 1'),response);
const suburb=artifact.rows.find(r=>r[0]==='розсошенці'&&r[2]==='street'&&r[1].length>3);
assert(suburb);assert((await call('Розсошенці, вулиця '+suburb[1]+', 998')).estimate);
for(const q of ['Театральна 1','Полтава, Театральна 0','Полтава, Театральна 99999','Полтава, Театральна 1000','Полтава, Театральна 2/000','Полтава, Театральна 5, квартира 2','Полтава, Театральна 5 · під’їзд','Полтава, провулок Театральна 5','Полтава, вулиця Синтетична Невідома 12','Невідоме, Театральна 5']){
 assert.equal((await call(q)).estimate,null,q);
}
const far=await call('Полтава, Хрестовоздвиженська 998');assert(far.estimate?.distanceMaxKm>15);
const search=await f.send({q:'Полтава, Театральна 1',publicLookup:true});assert.equal(search.streetEstimateAvailable,true);assert.equal(search.estimate,undefined);
const quote=await f.send({action:'confirmed_house_route',address:'Полтава, Театральна вулиця 1'});assert.equal(quote.route,null);
const valid=cache.rows.find(r=>r[3]===0&&r[4]===0&&r[5]<15e6),i=index.rows.find(r=>r[5]===valid[0]),exact=[i[0],i[1]+' '+i[2]].join(', ');
assert((await f.send({action:'confirmed_house_route',address:exact})).route?.verified);
assert.equal((await call(exact)).estimate,null);
assert.equal((await call('Полтава, Театральна 1',fixture({rawArtifact:tampered}))).estimate,null);
f.setClock(expiry);assert.equal((await call('Полтава, Театральна 1')).estimate,null);
const staleSearch=await f.send({q:'Полтава, Театральна 1',publicLookup:true});assert.equal(staleSearch.streetEstimateAvailable,false);
const badSearch=await fixture({rawArtifact:tampered}).send({q:'Полтава, Театральна 1',publicLookup:true});assert.equal(badSearch.streetEstimateAvailable,false);
assert.equal(f.count(),0);
console.log('PASS real handler: ON explicit display-only, unauthoritative, exact-route denial, suburb, far range, malformed cases, no external traffic');
// Optional externally retained *public address-label* validation datasets;
// not required for repository tests, no personal records or external calls.
const municipalPath=process.env.VA_PUBLIC_MUNICIPAL_TEST;
if(municipalPath){
 const sample=JSON.parse(fs.readFileSync(municipalPath)).results;
 const fresh=fixture();let missing=0,range=0,numeric=0;
 for(const row of sample.filter(r=>r.group==='municipal-random'&&r.status!=='tariff')){
  missing++;const v=(await call(row.query,fresh)).estimate;
  if(v){range++;if(v.distanceMaxKm<=15)numeric++}
 }
 assert.equal(fresh.count(),0);
 console.log(JSON.stringify({municipalMissing:missing,estimatedStreetOnly:range,within15km:numeric,noOutbound:fresh.count()}));
}
const drvPath=process.env.VA_PUBLIC_DRV_TEST;
if(drvPath){
 const sample=JSON.parse(fs.readFileSync(drvPath)).sample;
 const fresh=fixture(),stats={total:0,exact:0,exactOutside15:0,streetRange:0,streetRangeCrosses15:0,manual:0},towns={};
 for(const row of sample){
  stats.total++;
  const town=towns[row.settlement]??={total:0,exact:0,exactOutside15:0,streetRange:0,streetRangeCrosses15:0,manual:0};town.total++;
  const exact=(await fresh.send({action:'confirmed_house_route',address:row.query})).route;
  const v=exact?null:(await call(row.query,fresh)).estimate;
  const kind=exact?(exact.routeKm<=15?'exact':'exactOutside15'):v?(v.distanceMaxKm<=15?'streetRange':'streetRangeCrosses15'):'manual';
  stats[kind]++;town[kind]++;
 }
 assert.equal(fresh.count(),0);
 console.log(JSON.stringify({drv:stats,towns,noOutbound:fresh.count()}));
}
