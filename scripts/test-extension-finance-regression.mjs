// Real extension and admin HTTP handlers; isolated I/O double (atomic SQL
// tested separately), generated browser pricing and both deployment variants.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {database,handler,input,variants} from './helpers/backend-admin-harness.mjs';
import * as config from '../supabase/functions/vacleaner-extend-rental-v1/config.ts';
import * as settlement from '../supabase/functions/vacleaner-extend-rental-v1/settlement.mjs';
import {financeDiscountDecision} from '../supabase/functions/vacleaner-admin-bookings-v4/pricing.mjs';
const window={};vm.runInNewContext(fs.readFileSync('assets/vacleaner-core.js','utf8'),{window,structuredClone});
const plain=v=>JSON.parse(JSON.stringify(v));
const noManual={manualDiscountType:'none',manualDiscountValue:0,manualDiscountReason:''};
const pct={manualDiscountType:'percent',manualDiscountValue:10,manualDiscountReason:'Reason'};
const fixed={manualDiscountType:'fixed',manualDiscountValue:100,manualDiscountReason:'Agreed'};
// Test the actual UI label functions (not a separately implemented formatter).
const admin=fs.readFileSync('assets/admin-v250.js','utf8');
const labelSource=admin.split('\n').filter(line=>line.startsWith('function discountLabelFromDecision(')||line.startsWith('function discountBenefitText(')).join('\n');
const labels=vm.runInNewContext(labelSource+'\n({discountLabelFromDecision,discountBenefitText})',{money:value=>value+' грн'});
const cases=[
 {name:'actual public v5 fixed-promo snapshot (no type)',gross:700,base:600,extras:{discount:{source:'promo',percent:0,amount:100,loyalty_amount:0,referral_reward_amount:0,primary_amount:100},promo:{applied:true,discount_type:'fixed',discount_value:100},loyalty:{percent:10}},addedRate:700,expected:1300,manual:noManual,expectedLabel:'Промо · −100 грн'},
 {name:'legacy fixed-promo snapshot without type or promo metadata',gross:700,base:600,extras:{discount:{source:'promo',percent:0,amount:100}},addedRate:700,expected:1300,manual:noManual,expectedLabel:'Промо · −100 грн'},
 {name:'actual public v5 percentage-promo snapshot (no type)',gross:700,base:665,extras:{discount:{source:'promo',percent:5,amount:35,loyalty_amount:0,referral_reward_amount:0,primary_amount:35},promo:{applied:true,discount_type:'percent',discount_value:5}},addedRate:700,expected:1330,manual:noManual,expectedLabel:'Промо · −5%',expectedType:'percent',expectedBenefit:'−5%'},
 {name:'fixed promo beats prior loyalty',gross:700,base:600,extras:{discount:{source:'promo',type:'fixed',percent:0,amount:100},promo:{applied:true,discount_type:'fixed',discount_value:100},loyalty:{percent:10}},addedRate:700,expected:1300,manual:noManual},
 {name:'fixed manual beats prior loyalty',gross:700,base:600,extras:{discount:{source:'manual',type:'fixed',percent:0,amount:100,reason:'Agreed'},manual_discount:{type:'fixed',value:100,amount:100,reason:'Agreed'},loyalty:{percent:10}},addedRate:700,expected:1300,manual:fixed,changed:{...fixed,manualDiscountValue:200},changedExpected:1200},
 {name:'capped fixed coupon',gross:50,base:0,extras:{discount:{source:'promo',type:'fixed',percent:0,amount:50},promo:{applied:true,discount_type:'fixed',discount_value:100}},addedRate:700,expected:700,manual:noManual},
 {name:'percentage rounds each increment independently',gross:105,base:94,extras:{discount:{source:'manual',type:'percent',percent:10,amount:11,reason:'Reason'},manual_discount:{type:'percent',value:10,amount:11,reason:'Reason'}},addedRate:105,expected:188,manual:pct,reasonOnly:{...pct,manualDiscountReason:'Corrected note'}},
 {name:'fixed referral reward plus percent',gross:105,base:44,extras:{discount:{source:'loyalty_referral',primary_source:'loyalty',type:'percent',percent:10,amount:61,loyalty_amount:11,referral_reward_amount:50},loyalty:{percent:10},referral_reward:{amount:50}},addedRate:105,expected:138,manual:noManual},
];
for(const file of variants){
 const extensionFile=file.endsWith('.ts')?'supabase/functions/vacleaner-extend-rental-v1/index.ts':null;
 // Extension is deployed from TS; only the admin function has JS fallback.
 for(const c of cases){
  const db=database(),call=handler(file,db),created=await call({...input,action:'create',fulfillment:'pickup',deliveryOutboundMethod:'pickup',deliveryReturnMethod:'return_to_location'});
  assert.equal(created.status,201,JSON.stringify(created.body));const row=db.tables.vacleaner_bookings[0];
  Object.assign(row,{status:'issued',start_date:'2026-12-28',return_date:'2026-12-29',start_at:'2026-12-28T09:00:00.000Z',end_at:'2026-12-29T09:00:00.000Z',pickup_window:'morning',return_window:'morning',rental_days:1,base_amount:c.base,total_amount:c.base,extras_amount:0,delivery_amount:0,prepayment_paid:true,prepayment_amount:200,deposit_paid:true,deposit_amount:1000,deposit_returned:false,updated_at:'2026-12-29T10:00:00.000Z',extras:{...c.extras,base_before_discount:c.gross}});
  const catalog=structuredClone(config.DEFAULT_CATALOG);catalog.products.puzzi.weekday=c.addedRate;db.tables.vacleaner_settings.push({key:'catalog',value:catalog});
  let serve;const previousRpc=db.rpc;
  db.rpc=async(name,p)=>{
   if(name!=='vacleaner_extend_rental_atomic')return previousRpc(name,p);
   assert.deepEqual(plain(p.p_expected_booking),plain(row));
   Object.assign(row,{return_date:p.p_return_date,return_window:p.p_return_window,end_at:p.p_end_at,rental_days:p.p_rental_days,base_amount:p.p_new_base_amount,total_amount:p.p_new_total_amount,extras:plain(p.p_next_extras),updated_at:'2026-12-29T10:01:00.000Z'});
   return {data:structuredClone(row),error:null};
  };
  const extSource=stripTypeScriptTypes(fs.readFileSync(extensionFile||'supabase/functions/vacleaner-extend-rental-v1/index.ts','utf8'),{mode:'transform'}).replace(/^import[^\n]+\n/gm,'');
  vm.runInNewContext(extSource,{...config,...settlement,createClient:()=>db,Request,Response,structuredClone,Date,console:{error(){}},Deno:{env:{get:()=>'fixture-only'},serve:fn=>serve=fn}});
  const quote=config.rentalExtensionQuote(row,catalog.products.puzzi,'2026-12-30','morning');
  const extended=await serve(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer test-manager','Content-Type':'application/json'},body:JSON.stringify({bookingId:row.id,returnDate:'2026-12-30',returnWindow:'morning',returnTime:'09:00',expectedUpdatedAt:row.updated_at,expectedAddedRentalAmount:quote.added,expectedNewBaseAmount:quote.newBase,expectedTotalAmount:quote.newTotal})}));
  assert.equal(extended.status,200,await extended.text());assert.equal(row.base_amount,c.expected);
  const history=plain(row.extras.rental_extensions),saved=plain(row.extras.discount);
  function preview(body){
    const browser=plain(window.VACLEANER_CORE.financeDiscountDecision(body,row)),edge=plain(financeDiscountDecision(body,row));
    assert.deepEqual(browser,edge,'browser and Edge pricing exact parity');
    if(c.expectedLabel){assert.equal(browser.type,c.expectedType||'fixed');assert.equal(labels.discountLabelFromDecision(browser),c.expectedLabel);assert.equal(labels.discountBenefitText(row.extras.discount),c.expectedBenefit||'−100 грн');}
    return browser;
  }
  async function finance(body,expected){
    const agreed=preview(body);assert.equal(agreed.baseAmount,expected);
    const response=await call({action:'save_finance',bookingId:row.id,expectedBookingUpdatedAt:row.updated_at,usedPackets:0,storyMention:false,...body});
    assert.equal(response.status,200,JSON.stringify(response.body));assert.equal(response.body.booking.base_amount,expected);assert.equal(response.body.finance.totalAmount,expected);
    assert.deepEqual(plain(row.extras.rental_extensions),history,'historical extension receipt never changes');
    return response.body;
  }
  let result=await finance(c.manual,c.expected);assert.deepEqual(plain(row.extras.discount),saved);
  // Reopening and saving with no manual fields also preserves exact facts.
  result=await finance({},c.expected);assert.deepEqual(plain(row.extras.discount),saved);
  let expected=c.expected;
  if(c.reasonOnly){result=await finance(c.reasonOnly,expected);assert.equal(row.extras.discount.reason,c.reasonOnly.manualDiscountReason);assert.equal(row.extras.manual_discount.reason,c.reasonOnly.manualDiscountReason);}
  if(c.changed){expected=c.changedExpected;result=await finance(c.changed,expected);assert.equal(row.extras.discount.source,'manual');assert.equal(row.extras.manual_discount.amount,c.changed.manualDiscountValue);await finance(c.changed,expected);}
  const close=await call({action:'save_deposit_return',bookingId:row.id,returned:true,settlementConfirmed:true,expectedFinanceUpdatedAt:row.updated_at,expectedRefundAmount:result.finance.refundAmount,expectedDueAmount:result.finance.dueAmount,refundPaid:result.finance.refundAmount>0,duePaid:result.finance.dueAmount>0});
  assert.equal(close.status,200,JSON.stringify(close.body));assert.equal(row.status,'completed');assert.equal(row.base_amount,expected);assert.equal(row.total_amount,expected);assert.equal(row.extras.settlement.expenses_amount,expected);assert.deepEqual(plain(row.extras.rental_extensions),history);assert.equal(row.deposit_amount,1000);assert.equal(row.prepayment_amount,200);
  const readback=await call({action:'list'});assert.equal(readback.body.bookings[0].total_amount,expected);
  console.log('PASS',file,c.name,expected);
 }
}

// An extension changes the paid rental days, never the existing chemistry
// rate. Exercise the shared helper in both direct and extension consumption.
for(const storedRate of [0,50,undefined,null]){
  const booking={product_code:'puzzi',base_amount:700,delivery_amount:0,deposit_paid:true,deposit_amount:1000,prepayment_paid:true,prepayment_amount:200,
    extras:{chemistry:{used_packets:4,story_mention:false,price_per_packet:storedRate}}};
  const raised=structuredClone(config.DEFAULT_CATALOG);raised.puzziPacketPrice=70;
  const f=settlement.settlementFromBooking(booking,raised,config.DEFAULT_CATALOG);
  const agreed=typeof storedRate==='number'?storedRate:70;
  assert.equal(f.packetPrice,agreed);assert.equal(f.chemistryAmount,4*agreed);
  assert.equal(f.totalAmount,700+4*agreed);
}
for(const file of variants){
  const db=database(),call=handler(file,db);
  const created=await call({...input,action:'create',fulfillment:'pickup',deliveryOutboundMethod:'pickup',deliveryReturnMethod:'return_to_location'});
  assert.equal(created.status,201);const row=db.tables.vacleaner_bookings[0];
  Object.assign(row,{status:'issued',start_date:'2026-12-28',return_date:'2026-12-29',start_at:'2026-12-28T09:00:00.000Z',end_at:'2026-12-29T09:00:00.000Z',pickup_window:'morning',return_window:'morning',rental_days:1,base_amount:700,total_amount:900,extras_amount:200,delivery_amount:0,prepayment_paid:true,prepayment_amount:200,deposit_paid:true,deposit_amount:1000,deposit_returned:false,updated_at:'2026-12-29T10:00:00.000Z',extras:{base_before_discount:700,chemistry:{used_packets:4,story_mention:false,price_per_packet:50,paid_packets:4,amount:200}}});
  const catalog=structuredClone(config.DEFAULT_CATALOG);catalog.puzziPacketPrice=70;db.tables.vacleaner_settings.push({key:'catalog',value:catalog});
  let serve;const oldRpc=db.rpc;
  db.rpc=async(name,p)=>{
    if(name!=='vacleaner_extend_rental_atomic')return oldRpc(name,p);
    assert.deepEqual(plain(p.p_expected_booking),plain(row));
    Object.assign(row,{return_date:p.p_return_date,return_window:p.p_return_window,end_at:p.p_end_at,rental_days:p.p_rental_days,base_amount:p.p_new_base_amount,total_amount:p.p_new_total_amount,extras:plain(p.p_next_extras),updated_at:'2026-12-29T10:01:00.000Z'});
    return {data:structuredClone(row),error:null};
  };
  const extSource=stripTypeScriptTypes(fs.readFileSync('supabase/functions/vacleaner-extend-rental-v1/index.ts','utf8'),{mode:'transform'}).replace(/^import[^\n]+\n/gm,'');
  vm.runInNewContext(extSource,{...config,...settlement,createClient:()=>db,Request,Response,structuredClone,Date,console:{error(){}},Deno:{env:{get:()=>'fixture-only'},serve:fn=>serve=fn}});
  const quote=config.rentalExtensionQuote(row,catalog.products.puzzi,'2026-12-30','morning');
  const extended=await serve(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer test-manager','Content-Type':'application/json'},body:JSON.stringify({bookingId:row.id,returnDate:'2026-12-30',returnWindow:'morning',returnTime:'09:00',expectedUpdatedAt:row.updated_at,expectedAddedRentalAmount:quote.added,expectedNewBaseAmount:quote.newBase,expectedTotalAmount:quote.newTotal})}));
  assert.equal(extended.status,200,await extended.clone().text());const result=await extended.json();
  assert.equal(result.finance.packetPrice,50);assert.equal(result.finance.chemistryAmount,200);assert.equal(result.finance.totalAmount,quote.newTotal);
  const saved=await call({action:'save_finance',bookingId:row.id,expectedBookingUpdatedAt:row.updated_at,usedPackets:4,storyMention:false});
  assert.equal(saved.status,200,JSON.stringify(saved.body));assert.equal(saved.body.finance.packetPrice,50);assert.equal(saved.body.booking.total_amount,quote.newTotal);
  console.log('PASS',file,'recorded chemistry price through actual extension, finance and readback');
}
