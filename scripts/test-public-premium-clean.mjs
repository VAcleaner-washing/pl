import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {stripTypeScriptTypes} from 'node:module';
import * as config from '../supabase/functions/vacleaner-booking-v5/config.ts';
import * as referral from '../supabase/functions/vacleaner-booking-v5/referral.ts';
const sku='puzzi_sc2_abir',privateSku='puzzi_jimmy_abir';
const fixture=(adminOnly=false)=>{
 const catalog=structuredClone(config.DEFAULT_CATALOG);
 catalog.products[sku].adminOnly=adminOnly;
 // Real DB contains the old admin-only bundle. Even forged public flag cannot expose it.
 catalog.products[privateSku]={...catalog.products[sku],adminOnly:false,resources:{puzzi:1,jimmy:1,abir:1}};
 return catalog;
};
function database(catalog){
 const tables={vacleaner_settings:[{key:'catalog',value:catalog}],vacleaner_inventory:['puzzi','sc2','abir','jimmy'].map(resource_code=>({resource_code,capacity:1,active:true})),vacleaner_bookings:[],vacleaner_booking_resources:[],vacleaner_customers:[],vacleaner_referral_rewards:[],vacleaner_referral_codes:[],vacleaner_referral_uses:[],vacleaner_promo_codes:[],vacleaner_campaigns:[],vacleaner_promo_redemptions:[],vacleaner_push_config:[],vacleaner_push_subscriptions:[],admin_users:[{user_id:'owner'}]};
 const db={tables,rpc:async(name,args)=>{
  if(name==='consume_public_endpoint_rate_limit')return{data:true,error:null};
  assert.equal(name,'vacleaner_public_create_atomic');
  const {p_booking:input,p_resources:resources,p_benefit:benefit}=args;
  if(db.beforePublicCommit)await db.beforePublicCommit();
  const prior=input.client_request_id&&tables.vacleaner_bookings.find(row=>row.client_request_id===input.client_request_id);
  if(prior)return prior.customer_phone!==input.customer_phone?{error:{message:'idempotency_conflict'}}:prior.public_create_committed?{data:{booking:structuredClone(prior),idempotent:true},error:null}:{error:{message:'booking_request_unverified'}};
  if(db.failPublicCommit)return{error:{message:'fixture_resource_write_failed'}};
  const booking={id:crypto.randomUUID(),...structuredClone(input),public_create_committed:true};
  if(benefit?.kind==='promo'){
   const promo=await db.rpc('vacleaner_redeem_promo',{p_promo_code_id:benefit.promoCodeId,p_campaign_id:benefit.campaignId,p_customer_phone:booking.customer_phone,p_discount_amount:benefit.discountAmount,p_base_before_discount:benefit.baseBeforeDiscount});
   if(promo.error)return{error:{message:'promo_unavailable'}};
  }
  tables.vacleaner_bookings.push(booking);tables.vacleaner_booking_resources.push(...resources.map(row=>({booking_id:booking.id,...row})));
  const cust=tables.vacleaner_customers.find(row=>row.phone===booking.customer_phone);
  if(!cust)tables.vacleaner_customers.push({phone:booking.customer_phone,name:booking.customer_name});
  return{data:{booking:structuredClone(booking),idempotent:false},error:null};
 },auth:{getUser:async token=>({data:{user:token==='owner'?{id:'owner'}:token==='other'?{id:'other'}:null},error:token==='bad'?{}:null})}};
 db.from=name=>{
  assert.ok(Object.hasOwn(tables,name),name);
  let filters=[],op='select',payload,one=false,executed;
  const q={select(){return q},ilike(k,v){filters.push(r=>String(r[k]||'').toLowerCase()===String(v).toLowerCase());return q},eq(k,v){filters.push(r=>k==="value"&&typeof r[k]==="object"?JSON.stringify(r[k])===v:r[k]===v);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},is(k,v){filters.push(r=>(r[k]??null)===v);return q},gte(){return q},lte(k,v){if(k==="expires_at")filters.push(r=>r[k]<=v);return q},gt(k,v){if(k==="expires_at")filters.push(r=>r[k]>v);return q},order(){return q},limit(){return q},insert(v){payload=v;op='insert';return q},update(v){payload=v;op='update';return q},upsert(v){payload=v;op='upsert';return q},delete(){op='delete';return q},single(){one=true;return q},maybeSingle(){one=true;return q},
   then(resolve,reject){if(!executed)executed=Promise.resolve().then(()=>{
    let rows=tables[name].filter(r=>filters.every(f=>f(r)));
    if(op==='insert'){rows=(Array.isArray(payload)?payload:[payload]).map(v=>({id:crypto.randomUUID(),...structuredClone(v)}));tables[name].push(...rows)}
    if(op==='update')for(const r of rows)Object.assign(r,structuredClone(payload));
    if(op==='upsert'){for(const item of payload){const row=tables[name].find(r=>r.key===item.key);if(row)Object.assign(row,structuredClone(item));else tables[name].push(structuredClone(item))}rows=payload}
    if(op==='delete')tables[name]=tables[name].filter(r=>!rows.includes(r));
    return {data:structuredClone(one?rows[0]??null:rows),count:rows.length,error:null};
   });return executed.then(resolve,reject)}
  };return q;
 };return db;
}
function handler(file,db,{deliveryTestMode=false,resolveRoute}={}){
 let serve,source=fs.readFileSync(file,'utf8');
 if(file.endsWith('.ts'))source=stripTypeScriptTypes(source,{mode:'transform'});
 source=source.replace(/^import [\s\S]*?;\r?\n/gm,'');
 vm.runInNewContext(source,{...config,...referral,...(resolveRoute?{resolveConfirmedDeliveryRoute:resolveRoute}:{}),structuredClone,crypto,TextEncoder,Request,Response,URL,createClient:()=>db,
 Deno:{env:{get:key=>key==='VACLEANER_DELIVERY_ZONES'?(deliveryTestMode?'test':undefined):['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'].includes(key)?'fixture-only':undefined},serve:fn=>serve=fn},fetch:()=>{throw Error('network forbidden')},console});
 return async(body,{method='POST',token='',scope=''}={})=>{const r=await serve(new Request('https://fixture.invalid/'+scope,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})}));return{status:r.status,body:await r.json()}};
}
const base={action:'availability',productCode:sku,startDate:'2026-12-22',returnDate:'2026-12-23',pickupWindow:'morning',returnWindow:'morning'};
for(const ext of ['ts','deploy.js']){
 const file='supabase/functions/vacleaner-booking-v5/index.'+ext;
 const db=database(fixture()),run=handler(file,db);
 const exactDb=database(fixture()),exactRun=handler(file,exactDb);
 exactDb.tables.vacleaner_bookings.push({id:'exact-fixture',status:'waiting_payment',hold_expires_at:'2099-01-01T00:00:00Z',start_date:'2026-12-28',return_date:'2026-12-29',start_at:'2026-12-28T16:00:00Z',end_at:'2026-12-29T16:00:00Z',pickup_window:'morning',return_window:'morning',vacleaner_booking_resources:[{resource_code:'puzzi',quantity:1}]});
 const nextMorning={...base,productCode:'puzzi',startDate:'2026-12-29',returnDate:'2026-12-30'};
 let exactResult=await exactRun(nextMorning);
 assert.equal(exactResult.status,200);assert.equal(exactResult.body.available,false);assert.equal(exactResult.body.remaining.puzzi,0);
 assert.equal((await exactRun({...nextMorning,action:'create'})).status,409);
 exactResult=await exactRun({...nextMorning,pickupWindow:'evening',returnWindow:'evening'});
 assert.equal(exactResult.status,200);assert.equal(exactResult.body.available,true);
 exactDb.tables.vacleaner_bookings[0].hold_expires_at='2000-01-01T00:00:00Z';
 assert.equal((await exactRun(nextMorning)).body.available,true);
 console.log('PASS '+ext+' public exact morning blocked, evening available, expired hold released');
 // Same real route as the public booking page: an unreturned issued rental
 // cannot advertise another free reservation or nearest date after its deadline.
 const overdue=exactDb.tables.vacleaner_bookings[0];
 overdue.status='issued';
 overdue.start_at='2000-01-01T08:00:00Z';overdue.end_at='2000-01-02T08:00:00Z';
 overdue.start_date='2000-01-01';overdue.return_date='2000-01-02';
 delete overdue.hold_expires_at;
 const tomorrow=new Date(config.exactBusinessNow()+86400000).toISOString().slice(0,10);
 const following=new Date(config.exactBusinessNow()+2*86400000).toISOString().slice(0,10);
 const futureRequest={...nextMorning,startDate:tomorrow,returnDate:following};
 let overdueAnswer=await exactRun(futureRequest);
 assert.equal(overdueAnswer.status,200);assert.equal(overdueAnswer.body.available,false);
 assert.equal(overdueAnswer.body.remaining.puzzi,0);assert.equal(overdueAnswer.body.nextAvailable,null);
 const blockedCreate=await exactRun({...futureRequest,action:'create'});
 assert.equal(blockedCreate.status,409);assert.equal(blockedCreate.body.error,'not_available');
 assert.equal(exactDb.tables.vacleaner_bookings.length,1);
 overdue.status='completed';
 overdueAnswer=await exactRun(futureRequest);
 assert.equal(overdueAnswer.status,200);assert.equal(overdueAnswer.body.available,true);assert.equal(overdueAnswer.body.remaining.puzzi,1);
 console.log('PASS '+ext+' public availability/create/nearest date respect overdue issued occupancy; completion releases');


 for(const [startDate,returnDate,returnWindow,price,deposit] of [['2026-12-22','2026-12-23','morning',1700,2000],['2026-12-26','2026-12-27','morning',1800,2000],['2026-12-26','2026-12-27','evening',2900,3000]]){
  const r=await run({...base,startDate,returnDate,returnWindow});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.available,true);assert.equal(r.body.estimate.baseAmount,price);assert.equal(r.body.estimate.depositAmount,deposit);assert.equal(r.body.estimate.prepaymentAmount,200);assert.deepEqual(r.body.remaining,{puzzi:1,sc2:1,abir:1});
 }
 for(const key of ['puzzi','sc2','abir']){
  const item=db.tables.vacleaner_inventory.find(it=>it.resource_code===key);item.capacity=0;
  const r=await run(base);assert.equal(r.body.available,false);assert.equal(r.body.remaining[key],0);
  const createBlocked=await run({...base,action:'create'});assert.equal(createBlocked.status,409);
  item.capacity=1;
 }
 console.log('PASS '+ext+' actual public quotes weekday1700/weekend1800/weekend package2900, deposit and three-device indivisible availability');
 for(const action of ['availability','promo_lookup','create']){
  let r=await run({...base,action,productCode:privateSku});assert.equal(r.status,400);assert.equal(r.body.error,'invalid_product');
  db.tables.vacleaner_settings[0].value.products[sku].adminOnly=true;
  r=await run({...base,action});assert.equal(r.status,400);assert.equal(r.body.error,'invalid_product');
  db.tables.vacleaner_settings[0].value.products[sku].adminOnly=false;
 }
 const create={...base,action:'create',customerName:'Fixture Name',customerPhone:'0501234567',fulfillment:'pickup',privacyAccepted:true,storyMention:true,extras:[{code:'premium_nozzles',quantity:1}]};
 assert.equal((await run(create)).body.error,'gift_choice_required');
 for(const choice of ['chemistry2','diffuser50']){
  const id=crypto.randomUUID();
  const r=await run({...create,clientRequestId:id,storyGiftChoice:choice,storyDiffuserScent:'signature_relax'});
  assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(r.body.estimate.baseAmount,1700);assert.equal(r.body.estimate.extrasAmount,200);assert.equal(r.body.estimate.totalAmount,1900);assert.equal(r.body.estimate.storyChemistryFreePortions,choice==='chemistry2'?2:0);
  const saved=db.tables.vacleaner_bookings.at(-1);assert.equal(saved.total_amount,1900);assert.equal(saved.source,'vacleaner_website');assert.equal(saved.extras.gifts.story.choice,choice);assert.equal(saved.extras.gifts.home_reset,null);
  const resources=db.tables.vacleaner_booking_resources.filter(x=>x.booking_id===saved.id);assert.deepEqual(resources.map(x=>[x.resource_code,x.quantity]),[['puzzi',1],['sc2',1],['abir',1]]);
  const retry=await run({...create,clientRequestId:id,storyGiftChoice:choice});assert.equal(retry.status,200);assert.equal(retry.body.idempotent,true);
 }
 const saved=db.tables.vacleaner_settings[0].value.products[sku];saved.weekday=1750;saved.resources={jimmy:99};saved.depositGroup='oneUnit';
 const r=await run(base);assert.equal(r.body.estimate.baseAmount,1750);assert.equal(r.body.estimate.depositAmount,2000);assert.deepEqual(r.body.remaining,{puzzi:1,sc2:1,abir:1});
 assert.deepEqual(db.tables.vacleaner_bookings.map(x=>x.base_amount),[1700,1700]);
 console.log('PASS '+ext+' activation gate/private guard, actual pending booking resources/idempotency, exclusive Stories gifts, owner edit affects new quotes only');
 const quantityDb=database(fixture()),quantityRun=handler(file,quantityDb);
 const multi=await quantityRun({...create,clientRequestId:crypto.randomUUID(),storyGiftChoice:'chemistry2',extras:[{code:'premium_nozzles',quantity:2},{code:'carp_deta',quantity:3},{code:'__proto__',quantity:1}]});
 assert.equal(multi.status,201,JSON.stringify(multi.body));assert.equal(multi.body.estimate.extrasAmount,400);assert.equal(multi.body.estimate.totalAmount,2100);
 const selected=quantityDb.tables.vacleaner_bookings.at(-1).extras.selected_items;
 assert.equal(selected.length,1);assert.equal(selected[0].code,'premium_nozzles');assert.equal(selected[0].quantity,2);assert.equal(selected[0].unitPrice,200);assert.equal(selected[0].price,400);
 console.log('PASS '+ext+' public multi-unit selected price snapshot retains quantity and denies inactive/unknown add-ons');
 const oldDb=database(fixture()),oldRun=handler(file,oldDb);
 const old=await oldRun({...create,productCode:'puzzi',clientRequestId:crypto.randomUUID(),storyGiftChoice:'chemistry2',extras:[{code:'odour_zero',quantity:2},{code:'carp_deta',quantity:1}]});
 assert.equal(old.status,201);assert.equal(old.body.estimate.baseAmount,700);assert.equal(old.body.estimate.extrasAmount,500);assert.equal(old.body.estimate.totalAmount,1200);
 assert.deepEqual(oldDb.tables.vacleaner_bookings[0].extras.selected_items.map(x=>[x.code,x.quantity,x.price]),[['odour_zero',2,500]]);
 console.log('PASS '+ext+' existing public SKU active extras and pricing unchanged, additive quantity metadata');
 const quizDb=database(fixture()),quizRun=handler(file,quizDb);
 quizDb.tables.vacleaner_campaigns.push({id:'quiz-campaign',name:'Підбір рішення · −5%',campaign_type:'quiz',status:'active',discount_type:'percent',discount_value:5,allowed_product_codes:[],allowed_weekdays:[],usage_limit_per_customer:1,usage_limit_total:10000});
 quizDb.tables.vacleaner_promo_codes.push({id:'quiz-code',campaign_id:'quiz-campaign',active:true,code:'PIDBIR5',usage_limit:10000,customer_phone:null});
 const priorRpc=quizDb.rpc;quizDb.rpc=async(name,args)=>{if(name==='vacleaner_redeem_promo'){assert.equal(args.p_discount_amount,145);assert.equal(args.p_base_before_discount,2900);quizDb.tables.vacleaner_promo_redemptions.push({promo_code_id:args.p_promo_code_id,campaign_id:args.p_campaign_id,customer_phone:args.p_customer_phone});return{data:true,error:null}}return priorRpc(name,args)};
 const quizReq={...create,startDate:'2026-12-26',returnDate:'2026-12-27',returnWindow:'evening',promoCode:'PIDBIR5',storyGiftChoice:'chemistry2',extras:[]};
 const quote=await quizRun({...quizReq,action:'promo_lookup'});assert.equal(quote.status,200);assert.equal(quote.body.estimate.baseBeforeDiscount,2900);assert.equal(quote.body.estimate.baseAmount,2755);assert.equal(quote.body.estimate.promoDiscountAmount,145);assert.equal(quote.body.estimate.depositAmount,3000);
 const quizCreate=await quizRun({...quizReq,clientRequestId:crypto.randomUUID()});assert.equal(quizCreate.status,201,JSON.stringify(quizCreate.body));assert.equal(quizCreate.body.estimate.totalAmount,2755);assert.equal(quizDb.tables.vacleaner_promo_redemptions.length,1);
 console.log('PASS '+ext+' quiz PIDBIR5 full-weekend gross2900, discount145, net2755, deposit3000 and redemption');



 const sd=database(fixture(true)),settings=handler('supabase/functions/vacleaner-settings/index.'+ext,sd);
 let q=await settings(null,{method:'GET'});assert.equal(q.body.catalog.products[sku],undefined);
 q=await settings(null,{method:'GET',token:'owner',scope:'?scope=admin'});assert.equal(q.status,200);assert.equal(q.body.settingsScope,'admin');assert.equal(q.body.catalog.products[sku].adminOnly,true);
 sd.tables.vacleaner_settings[0].value.products[sku].adminOnly=false;
 for(const token of ['', 'bad','other','owner']){
  q=await settings(null,{method:'GET',token});assert.equal(q.status,200);assert.equal(q.body.catalog.products[sku].weekday,1700);assert.equal(q.body.catalog.products[sku].adminOnly,false);assert.equal(q.body.catalog.products[privateSku],undefined);
 }
 for(const [token,status] of [['',401],['bad',401],['other',403]]){
  q=await settings(null,{method:'GET',token,scope:'?scope=admin'});assert.equal(q.status,status);
 }
 const changed=fixture();Object.assign(changed.products[sku],{weekday:1750,weekend:1850,saturdaySunday:2950,resources:{jimmy:5},adminOnly:true});
 q=await settings({catalog:changed},{token:'owner'});assert.equal(q.status,200);assert.equal(q.body.catalog.products[sku].adminOnly,false);assert.deepEqual(q.body.catalog.products[sku].resources,{puzzi:1,sc2:1,abir:1});assert.equal(q.body.catalog.products[sku].saturdaySunday,2950);
 changed.products[sku].weekday=1.5;assert.equal((await settings({catalog:changed},{token:'owner'})).status,400);
 console.log('PASS '+ext+' public/owner settings activation, strict admin authentication, editable tariff validation, immutable composition');
}

for (const ext of ['ts','deploy.js']) {
 const db=database(fixture());
 const policy=structuredClone(config.VACLEANER_CONFIG.deliveryZonesV2);
 const savedFee={...structuredClone(config.DEFAULT_DELIVERY_PRICING),deliveryZonesV2:policy};
 db.tables.vacleaner_settings.push({key:'delivery_fee',value:savedFee,updated_at:'2026-12-30T00:00:00Z'});
 const address='Полтава, Небесної Сотні, 81';
 const resolveRoute=async(url,key,building)=>building===address?{canonicalAddress:address,verified:true,routeKm:6.5,distanceSource:'road_city'}:null;
 const call=handler('supabase/functions/vacleaner-booking-v5/index.'+ext,db,{deliveryTestMode:true,resolveRoute});
 const settings=handler('supabase/functions/vacleaner-settings/index.'+ext,db,{deliveryTestMode:true});
 const read=await settings(null,{method:'GET'});
 assert.equal(read.body.deliveryPolicy.zones[2].amount,350);
 assert.equal(read.body.deliveryPricing.fuel,undefined);
 assert.equal(read.body.deliveryPricing.originLabel,undefined);
 const changed=structuredClone(policy);changed.zones[2].amount=360;
 assert.equal((await settings({deliveryZonesV2:changed})).status,401);
 assert.equal((await settings({deliveryZonesV2:changed},{token:'other'})).status,403);
 const invalid=structuredClone(changed);invalid.zones[2].maxKm=6;
 assert.equal((await settings({deliveryZonesV2:invalid},{token:'owner'})).status,400);
 const payload={...base,fulfillment:'delivery',deliveryAddress:address,deliveryRouteKm:1,deliveryAddressVerified:true,deliveryLat:0,deliveryLon:0};
 const quote=await call(payload);
 assert.equal(quote.body.estimate.deliveryAmount,350);
 const accepted={policyVersion:2,address,amount:350,revision:read.body.deliveryPolicy.revision};
 const create={...payload,action:'create',customerName:'Fixture Name',customerPhone:'0501234567',privacyAccepted:true,deliveryQuoteAcceptance:accepted};
 db.tables.vacleaner_settings[1].updated_at='2026-12-30T00:01:00Z';
 const samePrice=await call(create);
 assert.equal(samePrice.status,409);
 assert.equal(samePrice.body.estimate.deliveryAmount,350);
 assert.equal(samePrice.body.estimate.deliveryTariffRevision,'2026-12-30T00:01:00Z');
 assert.equal(db.tables.vacleaner_bookings.length,0);

 assert.equal((await settings({deliveryZonesV2:changed},{token:'owner'})).status,200);
 assert.deepEqual(db.tables.vacleaner_settings[1].value.fuel,savedFee.fuel);
 const updatedFuel={...savedFee.fuel,petrolPerL:80};
 const ops=await settings({deliveryZonesV2:changed,deliveryOperations:{fuel:updatedFuel,fuelConfirmed:true}},{token:'owner'});
 assert.equal(ops.status,200,JSON.stringify(ops.body));
 assert.equal(ops.body.deliveryPricing.fuel.petrolPerL,80);
 assert.deepEqual(db.tables.vacleaner_settings[1].value.deliveryZonesV2,changed);
 const offSettings=handler('supabase/functions/vacleaner-settings/index.'+ext,db);
 const offWrite=await offSettings({deliveryPricing:{...savedFee,deliveryZonesV2:undefined,fuel:{...updatedFuel,lpgPerL:55},fuelConfirmed:true}},{token:'owner'});
 assert.equal(offWrite.status,200,JSON.stringify(offWrite.body));
 assert.equal(offWrite.body.deliveryPricing.fuel.lpgPerL,55);
 assert.deepEqual(db.tables.vacleaner_settings[1].value.deliveryZonesV2,changed);
 assert.equal((await offSettings({deliveryPricing:{originLabel:'Unverified new origin'}},{token:'owner'})).body.error,'delivery_origin_requires_verified_coordinates');

 const reprice=await call(create);
 assert.equal(reprice.status,409);
 assert.equal(reprice.body.estimate.deliveryAmount,360);
 assert.equal(db.tables.vacleaner_bookings.length,0);
 const saved=await call({...create,deliveryQuoteAcceptance:{...accepted,amount:360,revision:reprice.body.estimate.deliveryTariffRevision}});
 assert.equal(saved.status,201,JSON.stringify(saved.body));
 assert.equal(db.tables.vacleaner_bookings[0].extras.delivery.quote_route.routeKm,6.5);
 assert.equal(db.tables.vacleaner_bookings[0].delivery_amount,360);
 const unresolved='Полтава, невідома вулиця, 99';
 const awaiting=await call({...create,deliveryAddress:unresolved,deliveryQuoteAcceptance:{policyVersion:2,address:unresolved,amount:null,revision:reprice.body.estimate.deliveryTariffRevision}});
 assert.equal(awaiting.status,201,JSON.stringify(awaiting.body));
 assert.equal(awaiting.body.estimate.deliveryAmount,null);
 assert.equal(awaiting.body.estimate.totalAmount,null);
 assert.equal(db.tables.vacleaner_bookings[1].extras.delivery.quote_required,true);
 assert.equal(db.tables.vacleaner_bookings[1].prepayment_paid,false);
 console.log('PASS '+ext+' public v2 authorization, active grid, forged route, re-quote and pending booking');
}

for(const ext of ['ts','deploy.js']){
 const db=database(fixture()),call=handler('supabase/functions/vacleaner-booking-v5/index.'+ext,db);
 const req={...base,action:'create',customerName:'Synthetic',customerPhone:'0500000001',fulfillment:'pickup',privacyAccepted:true,clientRequestId:crypto.randomUUID()};
 let enter,release;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
 let arrivals=0;db.beforePublicCommit=async()=>{arrivals++;if(arrivals===1){enter();await gate;}};
 const first=call(req);await entered;
 db.failPublicCommit=true;const second=await call(req);
 assert.equal(second.status,500);assert.equal(db.tables.vacleaner_bookings.length,0);
 release();assert.equal((await first).status,500);assert.equal(db.tables.vacleaner_booking_resources.length,0);
 db.beforePublicCommit=null;db.failPublicCommit=false;
 assert.equal((await call(req)).status,201);
 assert.equal((await call(req)).body.idempotent,true);assert.equal(db.tables.vacleaner_bookings.length,1);
 db.tables.vacleaner_bookings[0].public_create_committed=false;
 const historical=await call(req);assert.equal(historical.status,409);assert.equal(historical.body.error,'booking_request_unverified');
 const concurrent=database(fixture()),runConcurrent=handler('supabase/functions/vacleaner-booking-v5/index.'+ext,concurrent);
 let enteredSecond,releaseSecond;
 const waitSecond=new Promise(r=>enteredSecond=r),gateSecond=new Promise(r=>releaseSecond=r);
 let calls=0;concurrent.beforePublicCommit=async()=>{if(++calls===1){enteredSecond();await gateSecond;}};
 const blocked=runConcurrent(req);await waitSecond;
 const wins=await runConcurrent(req);assert.equal(wins.status,201);
 releaseSecond();const completes=await blocked;assert.equal(completes.status,200);assert.equal(completes.body.bookingCode,wins.body.bookingCode);
 assert.equal(concurrent.tables.vacleaner_bookings.length,1);
 assert.equal(concurrent.tables.vacleaner_booking_resources.length,3);
 console.log('PASS '+ext+' no successful response on unfinished/failed create; committed retry once; legacy unverified fail closed; concurrent success returns one booking');
}

// Independent-audit privacy regression: ordinary quote endpoints must not
// leak someone's exact history by changing the action away from the existing
// rate-limited loyalty lookup. Preserve the correct tier/discount for quotes.
for(const ext of ['ts','deploy.js']){
 const db=database(fixture()),call=handler('supabase/functions/vacleaner-booking-v5/index.'+ext,db);
 const phone='0500000002',normalized='+380500000002';
 for(let number=0;number<4;number++)db.tables.vacleaner_bookings.push({customer_phone:normalized,status:'completed',return_date:'2026-12-15'});
 const counts=new Map(),oldRpc=db.rpc;
 db.rpc=async(name,args)=>{
  if(name!=='consume_public_endpoint_rate_limit')return oldRpc(name,args);
  const key=args.p_scope+':'+args.p_ip_hash;
  const count=(counts.get(key)||0)+1;counts.set(key,count);
  return {data:count<=args.p_limit,error:null};
 };
 for(const action of ['availability','promo_lookup']){
  const r=await call({...base,action,customerPhone:phone});
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.deepEqual(r.body.estimate.loyalty,{level:'Regular',percent:5});
  assert.equal(r.body.estimate.loyaltyDiscountAmount,85);
  assert.equal(r.body.estimate.baseAmount,1615);
  assert.ok(!JSON.stringify(r.body).includes('completedOrders'));
 }
 for(let number=0;number<10;number++){
  const r=await call({action:'loyalty_lookup',customerPhone:phone});
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.deepEqual(r.body.loyalty,{level:'Regular',percent:5});
 }
 const throttled=await call({action:'loyalty_lookup',customerPhone:phone});
 assert.equal(throttled.status,429);
 // The bypass formerly returned exact counts even after rate limiting.
 for(const action of ['availability','promo_lookup']){
  const r=await call({...base,action,customerPhone:phone});
  assert.equal(r.status,200);assert.ok(!JSON.stringify(r.body).includes('completedOrders'));
 }
 console.log('PASS '+ext+' no unthrottled exact rental count via availability/promo; public tier and pricing preserved');
}

// 4437 R2: actual public create handler keeps parser parity for glued locality
// prefixes, including the pending v2 quote and legacy tariff branches. Only
// synthetic addresses and in-memory DB/route fixtures; fetch is prohibited.
for(const ext of ['ts','deploy.js']){
 const file='supabase/functions/vacleaner-booking-v5/index.'+ext;
 const revision='2026-12-30T00:00:00Z';
 const local=Number(config.DEFAULT_DELIVERY_PRICING.local);
 for(const [address,settlement,legacyAmount] of [
  ['м.Полтава вул. Тестова 9123','Полтава',local],
  ['с.Розсошенці, вул. Тестова 9123','Розсошенці',local],
  ['с.Тестове, пров. Вигаданий 9123','Тестове',0],
  ['вул. Тестова 9123','',0],
 ]){
  const payload={...base,fulfillment:'delivery',deliveryAddress:address,deliveryAddressVerified:false};
  const create={...payload,action:'create',customerName:'Synthetic Fixture',customerPhone:'0500000010',privacyAccepted:true,clientRequestId:crypto.randomUUID()};
  const legacyDb=database(fixture()),legacy=handler(file,legacyDb);
  const legacyEstimate=await legacy(payload);
  assert.equal(legacyEstimate.status,200);assert.equal(legacyEstimate.body.estimate.deliveryAmount,legacyAmount,address);
  assert.equal(legacyEstimate.body.estimate.deliveryQuoteRequired,legacyAmount===0,address);
  const legacyCreated=await legacy(create);
  assert.equal(legacyCreated.status,201,JSON.stringify(legacyCreated.body));
  const legacySaved=legacyDb.tables.vacleaner_bookings[0];
  assert.equal(legacySaved.fulfillment_address,address);assert.equal(legacySaved.delivery_amount,legacyAmount);
  assert.equal(legacySaved.extras.delivery.settlement,settlement,address);
  assert.equal(legacySaved.extras.delivery.verified,false);assert.equal(legacySaved.extras.delivery.quote_required,legacyAmount===0);
  const v2Db=database(fixture());
  v2Db.tables.vacleaner_settings.push({key:'delivery_fee',value:{...structuredClone(config.DEFAULT_DELIVERY_PRICING),deliveryZonesV2:structuredClone(config.VACLEANER_CONFIG.deliveryZonesV2)},updated_at:revision});
  const resolved=[];
  const v2=handler(file,v2Db,{deliveryTestMode:true,resolveRoute:async(_url,_key,value)=>{resolved.push(value);return null}});
  const v2Estimate=await v2(payload);
  assert.equal(v2Estimate.status,200);assert.equal(v2Estimate.body.estimate.deliveryAmount,null,address);
  assert.equal(v2Estimate.body.estimate.deliveryQuoteRequired,true);assert.equal(v2Estimate.body.estimate.totalAmount,null);
  const v2Created=await v2({...create,deliveryQuoteAcceptance:{policyVersion:2,address,amount:null,revision}});
  assert.equal(v2Created.status,201,JSON.stringify(v2Created.body));
  const v2Saved=v2Db.tables.vacleaner_bookings[0];
  assert.deepEqual(resolved,[address,address]);assert.equal(v2Saved.fulfillment_address,address);
  assert.equal(v2Saved.extras.delivery.settlement,settlement,address);assert.equal(v2Saved.extras.delivery.tariff_version,2);
  assert.equal(v2Saved.extras.delivery.quote_required,true);assert.equal(v2Saved.extras.delivery.verified,false);
  assert.equal(v2Saved.extras.delivery.quote_route,null);assert.equal(v2Saved.extras.delivery.route_km,null);
  assert.equal(v2Saved.extras.delivery.canonical_address,null);assert.equal(v2Saved.prepayment_paid,false);
 }
 console.log('PASS '+ext+' 4437 R2 glued locality manual create; legacy tariff/settlement and v2 pending snapshot without invented route');
}

// Astra 01–02: real request handler, both source/deploy variants; private
// calculation metadata persists solely in the synthetic atomic transaction.
for(const ext of ['ts','deploy.js']){
 const db=database(fixture()),call=handler('supabase/functions/vacleaner-booking-v5/index.'+ext,db);
 const friendPhone='+380000000001',customerPhone='+380000000002',friendCode='VA-FIXTURE';
 db.tables.vacleaner_referral_codes.push({owner_phone:friendPhone,code:friendCode,active:true});
 const request={...base,action:'create',customerName:'Fixture',customerPhone,fulfillment:'pickup',privacyAccepted:true,promoCode:friendCode,clientRequestId:crypto.randomUUID()};
 let capturedBenefit,commitFailure='';
 const rpc=db.rpc;
 db.rpc=async(name,args)=>{if(name==='vacleaner_public_create_atomic'){capturedBenefit=structuredClone(args.p_benefit);if(commitFailure)return{error:{message:commitFailure}}}return rpc(name,args)};
 const assertPrivate=(result)=>{
  const serialized=JSON.stringify(result.body);
  for(const forbidden of [friendPhone,customerPhone,'referrerPhone','referrer_phone','owner_phone','completedOrders','completed_orders','promoCodeId','campaignId','private-reward-id','private-campaign-id','private-promo-id','lastCompleted','return_date','expiresAt'])assert.ok(!serialized.includes(forbidden),forbidden+' '+serialized);
 };
 for(const action of ['availability','promo_lookup']){
  const r=await call({...request,action});assert.equal(r.status,200);assertPrivate(r);
  assert.equal(r.body.estimate.promo.valid,true);assert.equal(r.body.estimate.promo.applied,true);
  assert.equal(r.body.estimate.discountAmount,100);assert.equal(r.body.estimate.baseAmount,1600);
 }
 const inactive=db.tables.vacleaner_referral_codes[0];inactive.active=false;
 let r=await call(request);assert.equal(r.status,400);assertPrivate(r);assert.equal(r.body.promo.reason,'referral_inactive');inactive.active=true;
 r=await call({...request,customerPhone:friendPhone});assert.equal(r.status,400);assertPrivate(r);assert.equal(r.body.promo.reason,'self_referral');
 for(const reason of ['referral_unavailable','referral_already_used','promo_unavailable']){
  commitFailure=reason;r=await call(request);assert.equal(r.status,409);assertPrivate(r);assert.equal(r.body.promo.valid,false);
 }
 commitFailure='';
 r=await call(request);assert.equal(r.status,201,JSON.stringify(r.body));assertPrivate(r);
 assert.deepEqual(capturedBenefit,{kind:'friend',code:friendCode,referrerPhone:friendPhone});
 assert.equal(db.tables.vacleaner_bookings.at(-1).extras.referral_friend.referrer_phone,friendPhone);
 const retry=await call(request);assert.equal(retry.status,200);assertPrivate(retry);assert.equal(retry.body.idempotent,true);
 const conflict=await call({...request,customerPhone:friendPhone});assert.equal(conflict.status,409);assertPrivate(conflict);assert.equal(conflict.body.error,'idempotency_conflict');
 // Owner has four completed rentals and an earned reward; retain stack and
 // transaction metadata while suppressing exact history and reward ID/date.
 const rewardDb=database(fixture()),rewardCall=handler('supabase/functions/vacleaner-booking-v5/index.'+ext,rewardDb);
 for(let i=0;i<4;i++)rewardDb.tables.vacleaner_bookings.push({customer_phone:friendPhone,status:'completed',return_date:'2026-12-15'});
 rewardDb.tables.vacleaner_referral_rewards.push({id:'private-reward-id',referrer_phone:friendPhone,amount:150,status:'active',expires_at:'2099-01-01T00:00:00Z'});
 const rewardRpc=rewardDb.rpc;
 rewardDb.rpc=async(name,args)=>{if(name==='vacleaner_public_create_atomic')capturedBenefit=structuredClone(args.p_benefit);return rewardRpc(name,args)};
 r=await rewardCall({action:'loyalty_lookup',customerPhone:friendPhone});assert.equal(r.status,200);assertPrivate(r);assert.deepEqual(r.body.loyalty,{level:'Regular',percent:5});
 r=await rewardCall({...request,promoCode:'',customerPhone:friendPhone,clientRequestId:crypto.randomUUID()});assert.equal(r.status,201,JSON.stringify(r.body));assertPrivate(r);
 assert.deepEqual(r.body.loyalty,{level:'Regular',percent:5});assert.deepEqual(r.body.estimate.referralReward,{amount:150,applied:true});
 assert.equal(r.body.estimate.discountAmount,235);assert.deepEqual(capturedBenefit,{kind:'reward',rewardId:'private-reward-id'});
 assert.equal(rewardDb.tables.vacleaner_bookings.at(-1).extras.loyalty.completed_orders,4);
 // Normal promos also keep internal UUIDs out of a public response.
 const promoDb=database(fixture()),promoCall=handler('supabase/functions/vacleaner-booking-v5/index.'+ext,promoDb);
 promoDb.tables.vacleaner_campaigns.push({id:'private-campaign-id',name:'Public campaign',campaign_type:'quiz',status:'active',discount_type:'percent',discount_value:5,allowed_product_codes:[],allowed_weekdays:[],usage_limit_per_customer:1,usage_limit_total:10000});
 promoDb.tables.vacleaner_promo_codes.push({id:'private-promo-id',campaign_id:'private-campaign-id',active:true,code:'PUBLIC5',usage_limit:10000});
 r=await promoCall({...request,action:'promo_lookup',promoCode:'PUBLIC5'});assert.equal(r.status,200);assertPrivate(r);assert.equal(r.body.estimate.promo.discountValue,5);
 console.log('PASS '+ext+' Astra privacy: valid/invalid referral, atomic error, create/replay/conflict, reward stacking, loyalty and campaign DTOs');
}
