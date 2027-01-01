import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const coreConfig=JSON.parse(readFileSync('config/vacleaner.json','utf8'));
const exact={petrolPerL:80,lpgPerL:55,consumptionL100:7.5,tripMultiplier:4,cityCars:[{id:'vadym',label:'Passat CC',fuelType:'petrol',consumptionL100:12},{id:'anna',label:'Fiesta',fuelType:'lpg',consumptionL100:10}]};
const variants=[
 ['missing',undefined],['null',null],['partial',{...exact,lpgPerL:undefined}],['zero',{...exact,petrolPerL:0}],['wrong type',{...exact,consumptionL100:'7.5'}],['no car',{...exact,cityCars:exact.cityCars.slice(0,1)}],['duplicate',{...exact,cityCars:[exact.cityCars[0],exact.cityCars[0]]}],['multiplier',{...exact,tripMultiplier:2}],['negative',{...exact,cityCars:[{...exact.cityCars[0],consumptionL100:-1},exact.cityCars[1]]}]
];
for(const ext of ['ts','deploy.js']){
 const file='supabase/functions/vacleaner-settings/index.'+ext;
 let code=readFileSync(file,'utf8');if(ext==='ts')code=stripTypeScriptTypes(code,{mode:'transform'});
 code=code.replace(/^import [\s\S]*?;\r?\n/gm,'');
 let result,readError=null,fuel=exact;
 const configModule=await import('../supabase/functions/vacleaner-settings/config.ts');
 let writes=0,serve;
 const db={auth:{getUser:async token=>({data:{user:token==='owner'?{id:'owner'}:null}})},from(name){const q={select(){return q},in(){return q},eq(k,v){q.user=v;return q},maybeSingle(){return Promise.resolve({data:q.user==='owner'?{user_id:'owner'}:null})},upsert(){writes++;throw Error('write forbidden')},then(resolve){resolve({data:[{key:'catalog',value:coreConfig.catalog},{key:'delivery_fee',value:{...coreConfig.deliveryPricing,fuel}}],error:readError})}};return q}};
 vm.runInNewContext(code,{...configModule,structuredClone,Request,Response,URL,createClient:()=>db,Deno:{env:{get:()=>'dummy'},serve:x=>{serve=x}}});
 const call=async(scope,token='owner')=>{const r=await serve(new Request('https://example.invalid/settings'+scope,{headers:token?{Authorization:'Bearer '+token}:{}}));return {status:r.status,body:await r.json()}};
 result=await call('?scope=admin');assert.equal(result.status,200);assert.equal(result.body.deliveryFuelConfirmed,true);assert.deepEqual(result.body.deliveryPricing.fuel,exact);
 for(const [name,value] of variants){fuel=value;result=await call('?scope=admin');assert.equal(result.body.deliveryFuelConfirmed,false,name);}
 fuel=exact;for(const token of ['','owner','other'])assert.equal(Object.hasOwn((await call('',token)).body,'deliveryFuelConfirmed'),false);
 assert.equal((await call('?scope=admin','')).status,401);
 assert.equal((await call('?scope=admin','other')).status,401);
 readError={message:'fixture failure'};result=await call('?scope=admin');assert.equal(result.status,503);assert.equal(Object.hasOwn(result.body,'deliveryFuelConfirmed'),false);assert.equal(writes,0);
 console.log('PASS settings '+ext+' exact fuel proof, absence/partial/invalid/zero, public exclusion, failed read and auth, no writes');
}

const source=readFileSync('assets/admin-v250.js','utf8'),grab=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
let now=1000,expiry;
const context=vm.createContext({Date:{now:()=>now},document:{querySelectorAll:()=>[]},setTimeout:fn=>(expiry=fn,1),clearTimeout:()=>{},money:n=>n+' грн',h:s=>String(s)});
vm.runInContext(grab('const DELIVERY_FUEL_FRESH_MS=',"document.addEventListener('visibilitychange'"),context);
const valid={settingsScope:'admin',deliveryFuelConfirmed:true,deliveryPricing:{fuel:exact}},call=(obj,g=0)=>context.acceptDeliveryFuelEvidence(g,obj);
assert.equal(call(valid),true);assert.equal(JSON.stringify(context.freshDeliveryFuel()),JSON.stringify(exact));
now+=15*60*1000;assert.equal(context.freshDeliveryFuel(),null);expiry();assert.equal(context.freshDeliveryFuel(),null);
now=1000;assert.equal(call(valid),true);now=999;assert.equal(context.freshDeliveryFuel(),null);now=1000;
vm.runInContext('++deliveryFuelReadGeneration;clearDeliveryFuelEvidence()',context);
assert.equal(context.freshDeliveryFuel(),null);assert.equal(call(valid,0),false); // late in-flight response
for(const [name,fuel] of variants){assert.equal(call({...valid,deliveryPricing:{fuel}},1),false,name);assert.equal(context.freshDeliveryFuel(),null)}
for(const data of [null,{}, {...valid,deliveryFuelConfirmed:false},{...valid,deliveryFuelConfirmed:undefined},{...valid,settingsScope:'public'}])assert.equal(call(data,1),false);
const samples=[{routeKm:15,isLocal:true,tripMultiplier:4,routeNeedsRefresh:false,paid:500,priceKnown:true,booking:{delivery_amount:500,extras:{delivery:{tariff_version:2,zone:'red',legs:2,actual:{vehicle:'anna',mileage:{km:60,source:'manager_reported'},economics:{vehicle:'anna',estimated:true,fuelCost:330}}}}}}];
Object.assign(context,{getDeliveryPricing:()=>coreConfig.deliveryPricing,recentDeliverySample:()=>samples});
for(const [start,end] of [['const explicitDeliveryCount=','function depositGroup('],['function fuelPriceForCar(','function bookingEstimatedFuelProfiles('],['function recordedDeliveryEconomics(rows)','function ukCount(']])vm.runInContext(grab(start,end),context);
let model=context.deliveryProfitabilityRows({});
assert.equal(model.modelFuelReady,false);assert.equal(model.carRows.length,0);assert.equal(model.avgFuel,null);assert.equal(model.avgNet,null);assert.equal(model.recorded.totalMileage,60);assert.equal(model.recorded.byCar[0].fuel,330);
assert.equal(call(valid,1),true);model=context.deliveryProfitabilityRows({});
assert.equal(model.carRows[0].avgFuel,576);assert.equal(model.carRows[0].avgNet,-76);assert.equal(model.carRows[1].avgFuel,330);assert.equal(model.carRows[1].avgNet,170);assert.equal(model.recorded.byCar[0].fuel,330);
samples[0].isLocal=false;model=context.deliveryProfitabilityRows({});assert.equal(model.carRows[0].avgFuel,360);assert.equal(model.carRows[1].avgFuel,248);
expiry();model=context.deliveryProfitabilityRows({});assert.equal(model.avgFuel,null);assert.equal(model.recorded.byCar[0].fuel,330);
console.log('PASS in-memory proof, expiry/clock reversal/fail/late response, strict numeric settings, exact owner cost both urban and outside, recorded estimate survives.');

// Actual admin loadGlobalSlots/saveGlobalDeliveryPricing/renderZoneSettings handlers:
const requests=[],toastLog=[];
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status});
let complete={...valid,catalog:coreConfig.catalog,slots:coreConfig.slots,depositRules:coreConfig.depositRules};
const persistedPricing={...coreConfig.deliveryPricing,fuel:exact};
complete={...complete,deliveryPricing:persistedPricing};
const core=await import('../config/delivery-zones.mjs');
const formStub=()=>{
  const nodes=new Map(),button={disabled:false},elements={deliveryOrigin:{closest:()=>null}};
  coreConfig.deliveryZonesV2.zones.forEach((z,i)=>{elements['zoneKm'+i]={valueAsNumber:z.maxKm};elements['zoneAmount'+i]={valueAsNumber:z.amount}});
  return {elements,querySelector(sel){if(sel==='[type="submit"]')return button;if(!nodes.has(sel))nodes.set(sel,{remove(){},before(){}});return nodes.get(sel)}};
};
Object.assign(context,{
 SETTINGS_API:'https://example.invalid/settings',KEY:'fixture',window:{VACLEANER_CORE:{config:coreConfig,normalizeDeliveryZones:core.normalizeDeliveryZones}},
 document:{querySelectorAll:()=>[],createElement:()=>({addEventListener(){}})},catalogReadReady:false,testDeliveryPolicy:coreConfig.deliveryZonesV2,
 isCompleteAdminCatalog:()=>true,setAdminDeliveryPolicy:()=>{},saveSlots:()=>{},saveCatalogLocal:()=>{},saveDepositRulesLocal:()=>{},saveEquipmentBaselinesLocal:()=>{},
 getSession:()=>({access_token:'fixture'}),normalizeDeliveryPricingLocal:v=>v,saveDeliveryPricingLocal:v=>v,settingsSaveErrorMessage:v=>v,announceFormSaved:()=>{},toast:x=>toastLog.push(x),
 FormData:class{get(k){return ({fuelPetrol:80,fuelLpg:55,fuelConsumption:7.5,fuelCityVadym:12,fuelCityAnna:10,confirmDeliveryFuel:"on"})[k]}},
 adminFetch:(url,opts)=>new Promise((resolve,reject)=>requests.push({method:opts.method||'GET',resolve,reject}))
});
vm.runInContext(grab('async function loadGlobalSlots()','async function saveGlobalSlots('),context);
vm.runInContext(grab('async function saveGlobalDeliveryPricing(','async function saveGlobalDeliveryFee('),context);
vm.runInContext(grab('function deliveryFuelCarFieldValue(','function normalizeDeliveryPricingLocal('),context);
const get=()=>{const promise=context.loadGlobalSlots();return{promise,req:requests.shift()}};
const post=(kind)=>{let promise;if(kind==='zone'){const f=formStub();context.renderZoneSettings(f);promise=f.onsubmit({preventDefault(){}})}else promise=context.saveGlobalDeliveryPricing({fuel:exact});return{promise,req:requests.shift(),kind}};
const known=(v)=>assert.equal(context.freshDeliveryFuel()!==null,v);
const finishRead=async r=>{assert.equal(r.req.method,'GET');r.req.resolve(reply(complete));assert.equal(await r.promise,true)};
const finishWrite=async(w,success)=>{assert.equal(w.req.method,'POST');if(success){w.req.resolve(reply({deliveryPolicy:coreConfig.deliveryZonesV2,deliveryPricing:persistedPricing}));await w.promise}else{w.req.reject(new Error('uncertain POST result'));if(w.kind==='zone'){await w.promise;assert.match(toastLog.at(-1),/uncertain/)}else await assert.rejects(w.promise,/uncertain/)}};
await finishRead(get());known(true);
for(const kind of ['legacy','zone'])for(const success of [false,true]){
  const before=get(); // GET begun before the POST
  const w=post(kind);known(false);
  await finishRead(before);known(false);
  await finishRead(get());known(false); // successful GET while POST pending
  const during=get();known(false); // GET pending over POST completion
  await finishWrite(w,success);known(false);
  await finishRead(during);known(false);
  await finishRead(get());known(true); // only fresh GET after completion certifies
}
const a=post('legacy'),b=post('zone');known(false);
await finishRead(get());known(false);
await finishWrite(a,true);known(false);
const overlap=get();await finishRead(get());known(false); // second POST still pending
await finishWrite(b,false);known(false);
await finishRead(overlap);known(false);
await finishRead(get());known(true);
const failed=get();failed.req.resolve(reply({error:'fixture failed'},503));assert.equal(await failed.promise,false);known(false);
assert.equal(context.deliveryProfitabilityRows({}).recorded.byCar[0].fuel,330);
console.log('PASS actual loadGlobalSlots + both settings POST handlers: GET before/during/late, successful/uncertain saves, overlapping POSTs, fresh post-write GET only; recorded snapshot remains.');

// A tariff-only write may not turn server normalization defaults into raw stored fuel.
for(const ext of ['ts','deploy.js'])for(const mode of ['test','off','legacy-off']){
 const file='supabase/functions/vacleaner-settings/index.'+ext;
 let code=readFileSync(file,'utf8');if(ext==='ts')code=stripTypeScriptTypes(code,{mode:'transform'});
 code=code.replace(/^import [\s\S]*?;\r?\n/gm,'');
 const cfg=await import('../supabase/functions/vacleaner-settings/config.ts');
 let persisted,revision='fixture',writes=0,serve;
 const db={auth:{getUser:async()=>({data:{user:{id:'owner'}}})},from(name){
   let updated=null;const q={select(){return q},in(){return q},eq(){return q},maybeSingle(){if(name==='admin_users')return Promise.resolve({data:{user_id:'owner'}});if(updated){persisted=structuredClone(updated.value);revision=updated.updated_at;writes++;}return Promise.resolve({data:{value:structuredClone(persisted),updated_at:revision}})},update(value){updated=value;return q},upsert(rows){persisted=structuredClone(rows.find(row=>row.key==='delivery_fee').value);writes++;return Promise.resolve({error:null})},then(resolve){resolve({data:[{key:'catalog',value:coreConfig.catalog},{key:'delivery_fee',value:structuredClone(persisted),updated_at:revision}]})}};return q
 }};
 vm.runInNewContext(code,{...cfg,structuredClone,Request,Response,URL,createClient:()=>db,Deno:{env:{get:key=>key==='VACLEANER_DELIVERY_ZONES'?(mode==='test'?'test':undefined):'dummy'},serve:x=>{serve=x}}});
 const call=async(body)=>{const r=await serve(new Request('https://example.invalid/settings?scope=admin',{method:body?'POST':'GET',headers:{Authorization:'Bearer owner',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));return {status:r.status,body:await r.json()}};
 const payload=(fuel,confirm=true)=>mode==='test'?{deliveryZonesV2:coreConfig.deliveryZonesV2,...(fuel===undefined?{}:{deliveryOperations:{fuel,...(confirm?{fuelConfirmed:true}:{})}})}:{deliveryPricing:{local:275,...(fuel===undefined?{}:{fuel,...(confirm?{fuelConfirmed:true}:{})})}};
 for(const raw of [undefined,null,{petrolPerL:80},exact]){
  persisted={...coreConfig.deliveryPricing,...(mode==='legacy-off'?{}:{deliveryZonesV2:coreConfig.deliveryZonesV2})};delete persisted.fuel;if(raw!==undefined)persisted.fuel=structuredClone(raw);
  const before=writes,original=JSON.stringify(persisted.fuel);
  let r=await call(payload());assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(writes,before+1);
  assert.equal(JSON.stringify(persisted.fuel),original);assert.equal(Object.hasOwn(persisted,'fuel'),raw!==undefined);
  r=await call();assert.equal(r.body.deliveryFuelConfirmed,raw===exact);
  const old=await call(payload(exact,false));assert.equal(old.status,raw===exact?200:409);assert.equal(JSON.stringify(persisted.fuel),original);
  const oldMismatch=await call(payload({...exact,petrolPerL:81},false));assert.equal(oldMismatch.status,409);assert.equal(oldMismatch.body.error,'delivery_fuel_confirmation_required');assert.equal(JSON.stringify(persisted.fuel),original);
  const invalid=await call(payload({...exact,lpgPerL:undefined}));assert.equal(invalid.status,400);assert.equal(writes,before+1+(raw===exact?1:0));assert.equal(JSON.stringify(persisted.fuel),original);
  r=await call(payload(exact));assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual(persisted.fuel,exact);
  assert.equal((await call()).body.deliveryFuelConfirmed,true);
 }
 console.log('PASS raw fuel persistence '+ext+' '+mode+': absent/null/partial/full unchanged on tariff-only, partial explicit rejected, complete explicit accepted');
}
// Client intent helpers, and legacy adapter serialization on tariff-only.
const fd=(values)=>({get:k=>values[k]});const baseFields={fuelPetrol:80,fuelLpg:55,fuelConsumption:7.5,fuelCityVadym:12,fuelCityAnna:10};
const fingerprint=context.deliveryFuelFieldFingerprint(fd(baseFields));
assert.equal(context.deliveryFuelFormIntent(fd(baseFields),fingerprint,exact).fuel,null);
assert.match(context.deliveryFuelFormIntent(fd({...baseFields,fuelPetrol:81}),fingerprint,{...exact,petrolPerL:81}).error,/підтвердьте/);
assert.equal(context.deliveryFuelFormIntent(fd({...baseFields,confirmDeliveryFuel:'on'}),fingerprint,exact).fuel,exact);
assert.match(context.deliveryFuelFormIntent(fd({...baseFields,confirmDeliveryFuel:'on'}),fingerprint,{...exact,lpgPerL:0}).error,/Перевірте/);
let sent;context.adminFetch=async(url,opts)=>{sent=JSON.parse(opts.body);return reply({deliveryPricing:persistedPricing})};
await context.saveGlobalDeliveryPricing({local:275});assert.equal(Object.hasOwn(sent.deliveryPricing,'fuel'),false);
await context.saveGlobalDeliveryPricing({fuel:exact});assert.deepEqual(sent.deliveryPricing.fuel,exact);assert.equal(sent.deliveryPricing.fuelConfirmed,true);
await assert.rejects(context.saveGlobalDeliveryPricing({fuel:{petrolPerL:80}}),/Перевірте/);
console.log('PASS explicit UI fuel intent and tariff-only legacy payload excludes normalized defaults');

const reversedFuel={...exact,cityCars:exact.cityCars.slice().reverse()};
assert.equal(context.deliveryFuelCarFieldValue(reversedFuel,'vadym','petrol'),12);
assert.equal(context.deliveryFuelCarFieldValue(reversedFuel,'anna','lpg'),10);
assert.equal(context.deliveryFuelCarFieldValue({cityCars:[exact.cityCars[0],exact.cityCars[0]]},'vadym','petrol'),'');
assert.equal(context.deliveryFuelCarFieldValue(reversedFuel,'vadym','lpg'),'');
for(const v of ['-12','0','abc12','1e2','0x10','12-','12.5.6','','Infinity','1001','1,2,3']) assert.ok(Number.isNaN(context.parseDeliveryFuelDecimal(v)),v);
for(const [v,n] of [['12',12],['7,5',7.5],[' 0.5 ',0.5],['1000',1000]])assert.equal(context.parseDeliveryFuelDecimal(v),n);
const rawInputs={...baseFields,fuelConsumption:'7,5'};
assert.equal(JSON.stringify(context.readDeliveryFuelForm(fd(rawInputs))),JSON.stringify(exact));
assert.match(context.deliveryFuelFormIntent(fd({...rawInputs,fuelPetrol:'-80',confirmDeliveryFuel:'on'}),fingerprint,context.readDeliveryFuelForm(fd({...rawInputs,fuelPetrol:'-80'}))).error,/Перевірте/);
console.log('PASS stable vehicle ID/type rendering (reversed and duplicate/mismatched), strict decimal fuel grammar, canonical form payload and negative input rejection');
