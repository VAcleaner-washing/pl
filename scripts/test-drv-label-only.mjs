import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {webcrypto} from 'node:crypto';
const root=new URL('../',import.meta.url).pathname,dir=root+'supabase/functions/vacleaner-address-v1/';
const load=async file=>import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(fs.readFileSync(file,'utf8'),{mode:'transform'})).toString('base64'));
const {initializeOwnRoadProvider,OWN_ROUTE_PIN}=await load(dir+'own-road-provider.ts');
const {initializeDrvLabelProvider,DRV_LABEL_TEST_MODE,drvStreetIdentity}=await load(dir+'drv-label-provider.ts');
const {initializeStreetRangeProvider}=await load(dir+'street-range-provider.ts');
const streetRangeArtifact=JSON.parse(fs.readFileSync(dir+'osm-street-range.json'));
const index=JSON.parse(fs.readFileSync(dir+'osm-address-index.json')),cache=JSON.parse(fs.readFileSync(dir+'osm-route-certificates.json')),drv=JSON.parse(fs.readFileSync(dir+'drv-public-label-index.json'));
const publicSamples=JSON.parse(fs.readFileSync(root+'scripts/fixtures/drv-address-public-samples.json'));
const source=stripTypeScriptTypes(fs.readFileSync(dir+'index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
const env={VACLEANER_ROUTE_PROVIDER:'own-cache-test',VACLEANER_OWN_ROUTE_CACHE_SHA256:OWN_ROUTE_PIN.cacheSha256,VACLEANER_OWN_ROUTE_GRAPH_SHA256:OWN_ROUTE_PIN.graphSha256,SUPABASE_SERVICE_ROLE_KEY:'synthetic-service-key'};
let handler,network=0;
const sandbox={localAddressIndex:index,ownRoadCertificates:cache,initializeOwnRoadProvider,OWN_ROUTE_PIN,streetRangeArtifact,initializeStreetRangeProvider,drvPublicLabels:drv,initializeDrvLabelProvider,DRV_LABEL_TEST_MODE,Deno:{env:{get:k=>env[k]},serve:fn=>handler=fn},createClient:()=>{throw Error('DB forbidden')},Request,Response,URL,AbortController,setTimeout,clearTimeout,console:{log(){},warn(){},error(){}},fetch:async()=>{network++;throw Error('network forbidden')}};
vm.runInNewContext(source+'\nglobalThis.testParse={parseHouseQuery};',sandbox);
const send=async body=>{const r=await handler(new Request('https://fixture.invalid',{method:'POST',headers:{Origin:'https://vacleaner.pp.ua',Authorization:'Bearer synthetic-service-key'},body:JSON.stringify(body)}));assert.equal(r.status,200);return r.json()};
const query=async q=>(await send({q,publicLookup:true})).suggestions||[];
const direct=(suggestions)=>suggestions.filter(x=>x.provider==='drv_local_label_index');
const validateItem=x=>{assert.equal(x.lat,null);assert.equal(x.lon,null);assert.equal(x.distanceKm,null);assert.equal(x.manualAddress,true);assert.equal(x.approximateCoordinates,true);for(const k of ['amount','price','verified','quote_id','quoteId','routeKm'])assert.ok(!(k in x));assert.match(x.meta,/тариф уточнимо/);};
const failed='Полтава, Театральна вулиця 1';
assert.equal(direct(await query(failed)).length,0,'OFF default absent');
assert.equal((await send({q:failed,publicLookup:true})).streetEstimateAvailable,true,'real street range provider must be installed in combined fixture');
env.VACLEANER_DRV_LABEL_PROVIDER=DRV_LABEL_TEST_MODE;
const theorem=direct(await query(failed));assert.equal(theorem.length,1);validateItem(theorem[0]);assert.equal(theorem[0].address,'Полтава, вулиця Театральна, 1');
assert.deepEqual(theorem,JSON.parse(fs.readFileSync(root+'scripts/fixtures/drv-label-ui-fixture.json')));
assert.equal((await send({action:'confirmed_house_route',address:theorem[0].address})).route,null);
const bare=direct(await query('Театральна 1'));assert.ok(bare.some(x=>x.settlement==='Полтава'));assert.ok(bare.every(x=>x.settlement&&x.label.includes(x.settlement)));
const provider=await initializeDrvLabelProvider({index:drv,currentMode:()=>DRV_LABEL_TEST_MODE});
assert.ok(provider,'valid pinned artifact');
const inputs=q=>sandbox.testParse.parseHouseQuery(q);
assert.equal(provider.lookup(inputs('Полтава, Театральна вулиця 99999')).length,0);
assert.equal(provider.lookup(inputs('Полтава, провулок Театральна 1')).length,0);
assert.equal(provider.lookup(inputs('Полтава, Театральна вулиця 1 кв. 8')).length,0);
assert.equal(provider.lookup(inputs('Полтава, Овочева 5')).length,0,'outdated registry may not invent a number');
assert.equal(provider.lookup(inputs('Гожули, Театральна вулиця 1')).length,0);
const corrupt=structuredClone(drv);corrupt.rows[0][4].push(['99999','']);assert.equal(await initializeDrvLabelProvider({index:corrupt,currentMode:()=>DRV_LABEL_TEST_MODE}),null);
assert.equal(await initializeDrvLabelProvider({index:drv,currentMode:()=>DRV_LABEL_TEST_MODE,clock:()=>Date.parse(drv.expiresAt)}),null);
let mode=DRV_LABEL_TEST_MODE,clock=Date.parse(drv.fetchedAt)+100;const gated=await initializeDrvLabelProvider({index:drv,currentMode:()=>mode,clock:()=>clock});assert.ok(gated.lookup(inputs(failed)).length);mode='off';assert.equal(gated.lookup(inputs(failed)).length,0);mode=DRV_LABEL_TEST_MODE;assert.equal(gated.lookup(inputs(failed)).length,0,'retired once trust lost');
const warm=await initializeDrvLabelProvider({index:drv,currentMode:()=>DRV_LABEL_TEST_MODE,clock:()=>clock});clock=Date.parse(drv.expiresAt);assert.equal(warm.lookup(inputs(failed)).length,0);
let duplicateControl=false;
for(const r of drv.rows){
 const others=drv.rows.filter(x=>x!==r&&x[0]===r[0]&&x[1]===r[1]);
 const h=r[4].find(a=>others.some(x=>x[4].some(b=>b[0]===a[0])));
 if(h){assert.equal(provider.lookup({safe:true,settlement:r[0],street:r[1],houseNumber:h[0]}).length,0);duplicateControl=true;break}
}
assert.ok(duplicateControl,'test actual duplicate house across official geonyms');
const corpus=drv.rows.find(r=>r[4].some(a=>a[1]&&/^\d+$/.test(a[0])));if(corpus){const h=corpus[4].find(a=>a[1]&&/^\d+$/.test(a[0]));assert.equal(provider.lookup({safe:true,settlement:corpus[0],street:corpus[1],houseNumber:h[0]}).length,0)}
const labels=publicSamples.municipal;
assert.equal(labels.length,64);
const outcomes=[];
for(const row of labels){
 const refs=provider.lookup(inputs(row.query));for(const x of refs)validateItem(x);
 const options=await query(row.query);const found=direct(options);for(const x of found)validateItem(x);
 const osm=options.filter(x=>x.provider==='osm_local_index');
 if(row.status==='tariff')assert.ok(osm.length,'preserve exact OSM priority '+row.query);
 let route=null;
 if(osm.length===1)route=(await send({action:'confirmed_house_route',address:osm[0].address})).route;
 if(row.status==='tariff')assert.equal(route?.routeKm,row.km,'preserve route '+row.query);
 outcomes.push({query:row.query,baseline:row.status,officialLabels:refs.length,visibleLabels:found.length,osm:osm.length,routeKm:route?.routeKm??null});
}
for(const row of publicSamples.negative)assert.equal(direct(await query(row.query)).length,0);
assert.equal(network,0);

const oldAliases=drv.rows.find(r=>r[3].length&&r[4].some(h=>h[1]===''));assert.ok(oldAliases);
// Independent stratified DRV reference sample, separate from OSM/municipal input.
const sample=publicSamples.drv;
assert.equal(sample.length,301);

const sampleOutcomes=[];
for(const row of sample){
 const refs=provider.lookup(inputs(row.query));for(const x of refs)validateItem(x);
 const options=await query(row.query),found=direct(options),osm=options.filter(x=>x.provider==='osm_local_index');
 for(const x of found)validateItem(x);
 // The exact route lookup can only observe OSM coordinates, never the new labels.
 const route=osm.length===1?(await send({action:'confirmed_house_route',address:osm[0].address})).route:null;
 sampleOutcomes.push({settlement:row.settlement,query:row.query,officialLabels:refs.length,visibleLabels:found.length,osm:osm.length,routeKm:route?.routeKm??null});
}
const sampleSummary={sample:sample.length,independentOfficial:sampleOutcomes.filter(r=>r.officialLabels===1).length,officialFallback:sampleOutcomes.filter(r=>r.visibleLabels===1).length,osmExact:sampleOutcomes.filter(r=>r.osm===1).length,manualWithoutRegistry:sampleOutcomes.filter(r=>r.visibleLabels===0&&r.osm===0).length,network};
if(process.env.DRV_LABEL_QA_OUTPUT)fs.writeFileSync(process.env.DRV_LABEL_QA_OUTPUT+'/drv-label-sample301.json',JSON.stringify({sampleSummary,sampleOutcomes},null,2)+'\n');console.log(sampleSummary);assert.equal(network,0);
env.VACLEANER_DRV_LABEL_PROVIDER='off';assert.equal(direct(await query(failed)).length,0);
const summary={municipal:64,independentOfficial:outcomes.filter(r=>r.officialLabels===1).length,officialFallback:outcomes.filter(r=>r.visibleLabels===1).length,osmExact:outcomes.filter(r=>r.osm===1).length,manualWithoutRegistry:outcomes.filter(r=>r.visibleLabels===0&&r.osm===0).length,network};
if(process.env.DRV_LABEL_QA_OUTPUT)fs.writeFileSync(process.env.DRV_LABEL_QA_OUTPUT+'/drv-label-audit.json',JSON.stringify({summary,outcomes},null,2)+'\n');console.log(summary);
