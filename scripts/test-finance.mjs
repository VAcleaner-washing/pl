import assert from 'node:assert/strict';
import fs from 'node:fs';
import {settlementConfirmation, settlementFromBooking, selectedExtrasAmount} from '../supabase/functions/vacleaner-admin-bookings-v3/settlement.mjs';
import {discountInfo} from '../supabase/functions/vacleaner-admin-bookings-v3/pricing.mjs';

const catalog={puzziPacketPrice:50,products:{
  puzzi:{resources:{puzzi:1}},
  combo:{resources:{puzzi:1,sc2:1}},
  sc2:{resources:{sc2:1}},
  elite:{resources:{puzzi:1,sc2:1,jimmy:1,abir:1}},
}};
const base=(overrides={})=>({
  product_code:'puzzi',base_amount:700,delivery_amount:250,
  prepayment_paid:true,prepayment_amount:200,
  deposit_paid:true,deposit_amount:1000,
  extras:{chemistry:{used_packets:1,story_mention:false}},
  ...overrides,
});

const example=settlementFromBooking(base(),catalog,catalog);
assert.deepEqual({total:example.totalAmount,refund:example.refundAmount,due:example.dueAmount,chem:example.chemistryAmount},{total:1000,refund:200,due:0,chem:50});

const story=settlementFromBooking(base({extras:{chemistry:{used_packets:3,story_mention:true}}}),catalog,catalog);
assert.equal(story.freePackets,2); assert.equal(story.paidPackets,1); assert.equal(story.chemistryAmount,50);

const noStory=settlementFromBooking(base({extras:{chemistry:{used_packets:3,story_mention:false}}}),catalog,catalog);
assert.equal(noStory.chemistryAmount,150);

const clamped=settlementFromBooking(base({extras:{chemistry:{used_packets:10,story_mention:true}}}),catalog,catalog);
assert.equal(clamped.usedPackets,8); assert.equal(clamped.chemistryAmount,300);

const nonPuzzi=settlementFromBooking(base({product_code:'sc2',base_amount:500,extras:{chemistry:{used_packets:8,story_mention:false}}}),catalog,catalog);
assert.equal(nonPuzzi.usedPackets,0); assert.equal(nonPuzzi.chemistryAmount,0);

const publicExtras={items:[
  {code:'neutralix',unitPrice:250,quantity:1,amount:250},
  {code:'carpet_chemistry_kit',quantity:8,amount:0},
  {code:'story_mention_bonus',quantity:1,amount:0},
],chemistry:{used_packets:3,story_mention:true}};
assert.equal(selectedExtrasAmount(publicExtras),250);
const publicBooking=settlementFromBooking(base({extras:publicExtras}),catalog,catalog);
assert.equal(publicBooking.totalExtras,300); assert.equal(publicBooking.totalAmount,1250); assert.equal(publicBooking.dueAmount,50);

const adminExtras={selected_items:[{code:'glass',price:150},{code:'neutralix',price:250}],chemistry:{used_packets:0,story_mention:false}};
assert.equal(selectedExtrasAmount(adminExtras),400);

const eliteDue=settlementFromBooking(base({product_code:'elite',base_amount:2300,delivery_amount:0,deposit_amount:3000,extras:{chemistry:{used_packets:0,story_mention:false}}}),catalog,catalog);
assert.equal(eliteDue.refundAmount,900); assert.equal(eliteDue.dueAmount,0);

const unpaidDeposit=settlementFromBooking(base({deposit_paid:false,deposit_amount:1000}),catalog,catalog);
assert.equal(unpaidDeposit.receivedAmount,200); assert.equal(unpaidDeposit.dueAmount,800);

const explicitConfirmation=settlementConfirmation({returned:true,settlementConfirmed:true,refundPaid:true,duePaid:false},example);
assert.equal(explicitConfirmation.ok,true); assert.equal(explicitConfirmation.legacy,false);

const missingExplicitPayment=settlementConfirmation({returned:true,settlementConfirmed:true,refundPaid:false,duePaid:false},example);
assert.equal(missingExplicitPayment.ok,false); assert.equal(missingExplicitPayment.error,'refund_not_confirmed');

const legacyMatch=settlementConfirmation({returned:true,refundAmount:200,dueAmount:0},example);
assert.equal(legacyMatch.ok,true); assert.equal(legacyMatch.legacy,true); assert.equal(legacyMatch.refundPaid,true);

const legacyMismatch=settlementConfirmation({returned:true,refundAmount:0,dueAmount:0},example);
assert.equal(legacyMismatch.ok,false); assert.equal(legacyMismatch.error,'settlement_mismatch');

const incompleteLegacy=settlementConfirmation({returned:true,refundAmount:200},example);
assert.equal(incompleteLegacy.ok,false); assert.equal(incompleteLegacy.error,'settlement_not_confirmed');


const existingManual={manual_discount:{type:'percent',value:10,amount:60,reason:'Домовленість'},discount:{source:'manual',type:'percent',percent:10,amount:60,reason:'Домовленість'},loyalty:{percent:0}};
const preserved=discountInfo({},600,existingManual);
assert.equal(preserved.source,'manual'); assert.equal(preserved.amount,60); assert.equal(preserved.baseAmount,540); assert.equal(preserved.manualType,'percent'); assert.equal(preserved.manualValue,10);
const cleared=discountInfo({manualDiscountType:'none',manualDiscountValue:0,manualDiscountReason:''},600,existingManual);
assert.equal(cleared.source,'none'); assert.equal(cleared.amount,0); assert.equal(cleared.baseAmount,600); assert.equal(cleared.manualType,'none');
const regular=discountInfo({loyaltyPercent:5},600,{});
assert.equal(regular.source,'loyalty'); assert.equal(regular.amount,30); assert.equal(regular.baseAmount,570);
const manualFive=discountInfo({manualDiscountType:'percent',manualDiscountValue:5,manualDiscountReason:'Лояльність',loyaltyPercent:0},600,{});
assert.equal(manualFive.source,'manual'); assert.equal(manualFive.amount,30); assert.equal(manualFive.baseAmount,570); assert.equal(manualFive.manualReason,'Лояльність');
const manualFixed=discountInfo({manualDiscountType:'fixed',manualDiscountValue:100,manualDiscountReason:'Компенсація',loyaltyPercent:10},600,{});
assert.equal(manualFixed.source,'manual'); assert.equal(manualFixed.amount,100); assert.equal(manualFixed.baseAmount,500); assert.equal(manualFixed.manualType,'fixed');
const smallerManual=discountInfo({manualDiscountType:'fixed',manualDiscountValue:50,manualDiscountReason:'Компенсація',loyaltyPercent:10},600,{});
assert.equal(smallerManual.source,'loyalty'); assert.equal(smallerManual.amount,60); assert.equal(smallerManual.manualAmount,50);

const returnDiscount=discountInfo({manualDiscountType:'fixed',manualDiscountValue:100,manualDiscountReason:'Компенсація'},700,{});
const discountedReturn=settlementFromBooking(base({base_amount:returnDiscount.baseAmount,delivery_amount:250,extras:{selected_items:[{code:'spot_lifter',price:100,payment_mode:'upfront'}],chemistry:{used_packets:1,story_mention:false}}}),catalog,catalog);
assert.equal(discountedReturn.totalAmount,1000); assert.equal(discountedReturn.refundAmount,200); assert.equal(discountedReturn.dueAmount,0);
const legacyOnOpen=settlementFromBooking(base({base_amount:700,delivery_amount:0,extras:{selected_items:[{code:'spot_lifter',price:100,payment_mode:'on_open',opened:false}],chemistry:{used_packets:0,story_mention:false}}}),catalog,catalog);
assert.equal(legacyOnOpen.selectedExtrasAmount,100); assert.equal(legacyOnOpen.totalAmount,800);
const cappedFixed=discountInfo({manualDiscountType:'fixed',manualDiscountValue:5000,manualDiscountReason:'Компенсація'},700,{});
assert.equal(cappedFixed.amount,700); assert.equal(cappedFixed.baseAmount,0);

console.log('Finance tests passed: selected extras are charged immediately.');

// Browser quote functions must match the exact backend implementation.
{
  const source=fs.readFileSync('assets/admin-v250.js','utf8');
  const backend=fs.readFileSync('supabase/functions/vacleaner-admin-bookings-v4/settlement.mjs','utf8');
  const extract=s=>s.slice(s.indexOf('// Actual delivery at rental close.'), s.indexOf('function openFinance(')>-1?s.indexOf('function openFinance('):s.length).trim().replace(/^export /gm,'');
  assert.equal(extract(source),extract(backend));
}

// Execute the shipped finance draft/redraw and response guards with isolated
// control and calculation fixtures; the browser QA additionally clicks real UI.
{
  const {runInNewContext}=await import('node:vm');
  const source=fs.readFileSync('assets/admin-v250.js','utf8');
  const draftCode=source.slice(source.indexOf('let confirmedSignature=null,submittingFinance=false;'),source.indexOf('discountController=bindDiscountEditor(form,decisionFor,()=>redraw());'));
  const matchCode=source.slice(source.indexOf('const sameAmount=(value,expected)'),source.indexOf('const finalMessage=draft=>'));
  const quoteCode=source.slice(source.indexOf('// Actual delivery at rental close.'),source.indexOf('function openFinance('));
  const form={actualDeliveryOutbound:{checked:true},actualDeliveryReturn:{checked:true},settlementCompleted:{checked:false},querySelector:()=>null};
  const booking={id:'fixture',status:'issued',updated_at:'2026-12-25T21:00:00.000Z',fulfillment:'delivery',delivery_amount:250,base_amount:700,deposit_paid:true,deposit_returned:false,deposit_amount:1000,extras:{delivery:{outbound_method:'delivery',return_method:'pickup',round_trip_amount:250}}};
  const controls={charge:0},ctx={form,controls,b:booking,complete:true,showActualDelivery:true,box:{innerHTML:''},discountController:null,manualInitial:{type:'none',value:0,reason:''},decisionFor:()=>({baseAmount:700}),storyChemistryActive:()=>false,storyMentionValue:()=>false,storyChoiceValue:()=>'',depositValue:()=>1000,depositWasPaid:()=>true,packetValue:()=>0,chargeValue:()=>controls.charge,chargeReason:()=>controls.charge?'test':'',syncActualDelivery(){},syncStoryUi(){},money:x=>x+' грн',live:()=>'',calc:(b,o)=>{const expenses=700+o.deliveryAmount+o.manualCharge,received=1200;return {refund:Math.max(received-expenses,0),due:Math.max(expenses-received,0),received,expenses,depositPaid:true,securityDeposit:1000}},actualPayload:()=>({actualDeliveryOutbound:form.actualDeliveryOutbound.checked,actualDeliveryReturn:form.actualDeliveryReturn.checked})};
  runInNewContext(quoteCode+'\nconst actualQuote=()=>returnDeliveryQuote(b,form.actualDeliveryOutbound.checked,form.actualDeliveryReturn.checked);\n'+draftCode+'\n'+matchCode+'\nglobalThis.qa={draft:financeDraft,redraw,confirm:()=>{form.settlementCompleted.checked=true;confirmedSignature=financeDraft().signature;redraw()},bookingMatchesDraft,financeMatchesDraft}',ctx);
  const {qa}=ctx;
  qa.confirm();assert.equal(qa.draft().result.refund,250);assert.equal(form.settlementCompleted.checked,true);
  form.actualDeliveryReturn.checked=false;qa.redraw();assert.equal(qa.draft().result.refund,375);assert.equal(form.settlementCompleted.checked,false);
  qa.confirm();const frozen=qa.draft();
  form.actualDeliveryOutbound.checked=false;form.actualDeliveryReturn.checked=true;qa.redraw();assert.equal(qa.draft().result.refund,375);assert.equal(form.settlementCompleted.checked,false,'same amount but changed facts invalidates');
  assert.equal(frozen.payload.actualDeliveryOutbound,true);assert.equal(frozen.payload.actualDeliveryReturn,false);
  qa.confirm();form.actualDeliveryReturn.checked=false;qa.redraw();assert.equal(qa.draft().result.refund,500);assert.equal(form.settlementCompleted.checked,false);
  qa.confirm();controls.charge=600;qa.redraw();assert.equal(qa.draft().result.due,100);assert.equal(form.settlementCompleted.checked,false);
  controls.charge=0;form.actualDeliveryOutbound.checked=true;
  const expected=qa.draft();const saved={...booking,delivery_amount:125,total_amount:825,extras:{delivery:{actual:expected.quote.actual},settlement:{completed:false,refund_amount:375,due_amount:0}}};
  assert.equal(qa.bookingMatchesDraft(saved,expected,false),true);
  const completed={...saved,status:'completed',deposit_returned:true,extras:{...saved.extras,settlement:{completed:true,refund_amount:375,due_amount:0,refund_paid:true,due_paid:false}}};
  assert.equal(qa.bookingMatchesDraft(completed,expected,true),true);
  assert.equal(qa.bookingMatchesDraft({...completed,extras:{...completed.extras,delivery:{actual:{...expected.quote.actual,outbound:false,return:true}}}},expected,true),false);
  assert.equal(qa.bookingMatchesDraft({...completed,extras:{...completed.extras,settlement:{...completed.extras.settlement,refund_amount:250}}},expected,true),false);
  assert.equal(qa.financeMatchesDraft({refundAmount:375,dueAmount:0},expected),true);
  assert.equal(qa.financeMatchesDraft({refundAmount:375},expected),false);
  console.log('PASS exact frontend draft/confirmation invalidation, immutable request and readback match guards.');
}
