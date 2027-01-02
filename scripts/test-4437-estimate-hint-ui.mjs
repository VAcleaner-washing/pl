import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
// Actual shared frontend helper and real policy normalization. No network.
const js=fs.readFileSync('assets/address-autocomplete.js','utf8');
const coreSrc=fs.readFileSync('assets/vacleaner-core.js','utf8');
const take=(source,a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start);assert(start>=0&&end>start);return source.slice(start,end)};
const defaults=JSON.parse(fs.readFileSync('config/vacleaner.json','utf8')).deliveryZonesV2;
let requests=[],response={estimate:{kind:'estimate_only',distanceMinKm:5.9,distanceMaxKm:8.1}},hold=false;
const sandbox={window:{},APIKEY:'fixture',ENDPOINT:'https://fixture.invalid',DETAILS_SEPARATOR:' · ',AbortController,setTimeout,clearTimeout,
fetch:async(_url,options)=>{requests.push(JSON.parse(options.body));if(hold)await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));return Response.json(response)}};
vm.createContext(sandbox);
vm.runInContext(take(coreSrc,'function normalizeDeliveryZones(','function quoteDeliveryZones(')+take(js,'function splitStored(','function compose(')+take(js,'function parseDeliveryAddress(','function hasHouseNumber(')+take(js,'function historicalRouteStreet(','function historicalRouteTarget('),sandbox);
sandbox.window.VACLEANER_CORE={config:{deliveryZonesV2:defaults},normalizeDeliveryZones:sandbox.normalizeDeliveryZones};
const hint=sandbox.window.__VAC_DELIVERY_ESTIMATE_HINT__,can=sandbox.window.__VAC_CAN_DELIVERY_ESTIMATE_HINT__;
const address='Полтава, вулиця Тестова, 20';
const run=(policy=defaults,raw=address,signal)=>hint({address:raw,policy,signal});
let n=0;
for(const invalid of ['Тестова 20','Полтава, Тестова 20','Щербані, вулиця Тестова, 20','Полтава, вулиця Тестова, 20А','Полтава, вулиця Тестова, 20, квартира 45','Полтава, вулиця Тестова 20 +3801234567']){
  assert(!can(invalid,defaults));assert.equal(await run(defaults,invalid),null);n++;
}
assert.equal(requests.length,0);assert(can(address,defaults));assert.equal(can(address,{policyVersion:1,zones:defaults.zones}),false);n++;
let result=await run(defaults,address+' · не передавати під’їзд');assert.equal(result.fullMinAmount,300);assert.equal(result.fullMaxAmount,400);assert.equal(result.oneMinAmount,150);assert.equal(result.oneMaxAmount,200);assert.equal(result.kind,'estimate_only');
assert.deepEqual(requests.at(-1),{action:'neighbor_estimate',q:address,publicLookup:true});assert(!('amount' in result||'routeKm' in result||'verified' in result||'quoteId' in result));n++;
for(const invalid of [null,{kind:'estimate_only',distanceMinKm:8,distanceMaxKm:16},{kind:'estimate_only',distanceMinKm:8,distanceMaxKm:7},{kind:'estimate_only',distanceMinKm:'4',distanceMaxKm:6},{kind:'estimate_only',distanceMinKm:4,distanceMaxKm:6,verified:true},{kind:'confirmed',distanceMinKm:4,distanceMaxKm:6}]){
  response={estimate:invalid};assert.equal(await run(),null);n++;
}
response={estimate:{kind:'estimate_only',distanceMinKm:6,distanceMaxKm:6}};result=await run();assert.equal(result.fullMinAmount,300);assert.equal(result.fullMaxAmount,300);n++;
response={estimate:{kind:'estimate_only',distanceMinKm:0,distanceMaxKm:0.5}};result=await run();assert.equal(result.fullMinAmount,250);n++;
response={estimate:{kind:'estimate_only',distanceMinKm:6.1,distanceMaxKm:8.2},deliveryQuote:{amount:400}};assert.equal(await run(),null);n++;
// A successful current ON search advertises the separate display-only lane.
vm.runInContext('streetEstimateAvailable=true;',sandbox);
assert(can('Розсошенці, вулиця Тестова, 20А',defaults));assert(can('Полтава, Тестова 20',defaults));
for(const raw of ['Тестова 20','Полтава, Тестова 99999','Полтава, Тестова 1000','Полтава, Тестова 0','Полтава, Тестова 20, квартира 2'])assert.equal(can(raw,defaults),false,raw);
response={estimate:{kind:'street_estimate_only',distanceMinKm:4.4,distanceMaxKm:6.5}};
result=await run();assert.equal(result.kind,'street_estimate_only');assert.equal(result.fullText,'300–350 грн');assert.equal(result.oneText,'150–175 грн');assert.match(result.note,/будинок не підтверджено/);assert(!('amount' in result||'routeKm' in result||'verified' in result||'quoteId' in result));n++;
response={estimate:{kind:'street_estimate_only',distanceMinKm:13.1,distanceMaxKm:15.1}};
result=await run();assert.equal(result.manualPrice,true);assert.equal(result.fullText,'За погодженням');assert.equal(result.oneText,'За погодженням');assert.equal(result.fullMinAmount,undefined);assert.match(result.note,/Межі тарифу перевищено/);n++;
response={estimate:{kind:'street_estimate_only',distanceMinKm:4.4,distanceMaxKm:6.5,verified:true}};assert.equal(await run(),null);n++;
vm.runInContext('streetEstimateAvailable=false;',sandbox);response={estimate:{kind:'street_estimate_only',distanceMinKm:4.4,distanceMaxKm:6.5}};assert.equal((await run()).kind,'street_estimate_only');assert.equal(can('Розсошенці, вулиця Тестова, 20А',defaults),false);n++;
vm.runInContext('ownStreetMode=true;streetEstimateAvailable=false;',sandbox);assert.equal(can(address,defaults),false);const count=requests.length;assert.equal(await run(),null);assert.equal(requests.length,count);n++;vm.runInContext('ownStreetMode=false;',sandbox);
const controller=new AbortController();hold=true;const request=run(defaults,address,controller.signal);controller.abort();assert.equal(await request,null);n++;
console.log('PASS '+n+' frontend neighbour estimate eligibility/range/abort/strict envelope groups (offline)');
