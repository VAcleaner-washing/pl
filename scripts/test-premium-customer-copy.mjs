import fs from 'node:fs';import assert from 'node:assert/strict';import vm from 'node:vm';
const source=fs.readFileSync('assets/admin-v250.js','utf8');
const extract=name=>{const start=source.indexOf('function '+name+'('),end=source.indexOf('\nfunction ',start+1);assert.ok(start>=0&&end>start);return source.slice(start,end);};
let copied='';
const context={FormData:class{},calc:()=>({securityDeposit:3000}),date:x=>x,fullDate:x=>x,tval:(b,k)=>b[k],money:x=>String(x),depositFor:()=>3000,bookingGiftLines:()=>[],toast:()=>{},navigator:{clipboard:{writeText:s=>{copied=s;return Promise.resolve();}}}};
vm.createContext(context);
vm.runInContext([extract('customerBookingProductLabel'),extract('copyTelegram'),extract('confirmationMessage')].join('\n'),context);
for(const [code,label,expected] of [['puzzi_sc2_abir','Premium Clean','PREMIUM CLEAN'],['puzzi_sc2_abir','Puzzi + SC 2 + робот','PREMIUM CLEAN'],['elite','HOME RESET','HOME RESET'],['general','Генеральне прибирання','Генеральне прибирання']]){
 const b=Object.freeze({product_code:code,product_label:label,start_date:'2026-12-24',return_date:'2026-12-25',pickup_time:'09:00',return_time:'18:00',total_amount:1700,prepayment_amount:200,deposit_amount:3000,fulfillment:'pickup',customer_phone:'fixture-phone',customer_name:'fixture-name'});
 context.copyTelegram(b);
 assert.ok(copied.includes('Оренда🚀: '+expected+'\n'));
 const msg=context.confirmationMessage(b,{dataset:{documentsRequired:'0'}});
 assert.ok(msg.startsWith('Вітаю! Вашу заявку на '+expected+' отримано'));
 assert.equal(b.product_label,label);
}
console.log('4/4 customer message labels, stored label unchanged');
