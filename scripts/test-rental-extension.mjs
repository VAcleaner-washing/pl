import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {rentalExtensionQuote as edgeQuote} from '../supabase/functions/vacleaner-extend-rental-v1/config.ts';
const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
const js=read('assets/admin-v250.js'),fn=read('supabase/functions/vacleaner-extend-rental-v1/index.ts');
const sql=read('supabase/migrations/20261230235500_vacleaner_atomic_rental_extension.sql');
assert(js.includes('data-action="extend"'));
assert(js.includes("if(a==='extend')return openExtendRental(b)"));
assert(js.includes('Фактично отриманий залоговий платіж не змінюється'));
assert(js.includes('invokeAt(EXTEND_API'));
assert(js.includes('CORE.rentalExtensionQuote(b,product,returnDate,returnWindow)'));
assert(fn.includes('String(current.status||"")!=="issued"'));
assert(fn.includes('deposit_amount_preserved'));
assert(!fn.includes('.update({extras:nextExtras'));
assert(fn.includes('vacleaner_extend_rental_atomic'));
assert(fn.includes('extension_quote_refresh_required'));
assert(js.includes('expectedNewBaseAmount:quote.newBase'));
assert(sql.includes('public.vacleaner_apply_reservation('));
assert(sql.includes("v_resources,'issued',null"));
assert(!sql.match(/update public\.vacleaner_bookings set[\s\S]*?deposit_amount\s*=/));
assert(sql.includes('to_jsonb(v_existing) is distinct from to_jsonb(v_expected)'));
const ctx={window:{},structuredClone};vm.runInNewContext(read('assets/vacleaner-core.js'),ctx);
const uiQuote=ctx.window.VACLEANER_CORE.rentalExtensionQuote;
const booking={start_date:'2026-12-21',return_date:'2026-12-23',pickup_window:'morning',return_window:'morning',rental_days:2,base_amount:1400,total_amount:1750,extras:{base_before_discount:1400}};
const product={weekday:250,weekend:300,saturdaySunday:100};
const same=(b,p,date,window='morning')=>{
 const server=edgeQuote(b,p,date,window),browser=uiQuote(b,p,date,window);
 assert.deepEqual(JSON.parse(JSON.stringify(browser)),server,'browser/server quote parity');
 return server;
};
for(const [rate,total] of [[250,1650],[900,2300]]){
 const q=same(booking,{...product,weekday:rate},'2026-12-24');assert.equal(q.added,rate);assert.equal(q.newBase,total);assert.equal(q.newTotal,1750+rate);
}
assert.equal(same(booking,product,'2026-12-23').added,0);
const discountCases=[
 [{source:'loyalty',percent:10,amount:100},undefined,undefined,25],
 [{source:'loyalty_referral',percent:10,amount:100},undefined,undefined,25],
 [{source:'promo',percent:10,amount:100,type:'percent'}, {discount_type:'percent'},undefined,25],
 [{source:'promo',percent:10,amount:100,type:'fixed'}, {discount_type:'fixed'},undefined,0],
 [{source:'manual',percent:10,amount:100,type:'percent'}, undefined,{type:'percent',value:10},25],
 [{source:'manual',percent:10,amount:100,type:'fixed'}, undefined,{type:'fixed',value:100},0],
 [{source:'referral_reward',percent:10,amount:100}, undefined,undefined,0],
];
for(const [discount,promo,manual,addedDiscount] of discountCases){
 const b={...booking,extras:{base_before_discount:1500,discount,promo,manual_discount:manual}};
 const q=same(b,product,'2026-12-24');assert.equal(q.addedDiscount,addedDiscount);assert.equal(q.newBase,1400+250-addedDiscount);
 assert.equal(q.discountAmount,100+addedDiscount);
}
// Saturday/Sunday package has already been agreed; adding a day at the
// current weekday rate must not re-bundle or replace the two saved days.
const weekend={...booking,start_date:'2026-12-26',return_date:'2026-12-28',base_amount:2900,total_amount:2900,extras:{base_before_discount:2900}};
assert.equal(same(weekend,product,'2026-12-29').newBase,3150);
const second=same({...booking,return_date:'2026-12-24',rental_days:3,base_amount:1650,total_amount:2000,extras:{base_before_discount:1650}}, {...product,weekday:800},'2026-12-25');
assert.equal(second.newBase,2450);assert.equal(second.newTotal,2800);
assert.equal(same({...booking,rental_days:1},product,'2026-12-24'),null);
assert.equal(same({...booking,extras:{base_before_discount:1600,discount:{amount:100}}},product,'2026-12-24'),null);
assert.equal(same({...booking,extras:{base_before_discount:1500,discount:{source:'manual',amount:100,percent:5,type:'fixed'}}},product,'2026-12-24').added,250);
assert.equal(same(booking,{...product,weekday:null},'2026-12-24'),null);
console.log('PASS rental extension contract and pricing parity: old price frozen, added-day rates, percent/fixed discounts, weekend, zero day, sequential extension, invalid snapshot');
