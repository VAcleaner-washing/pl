import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
const messages=[];
const bookingSource=fs.readFileSync('supabase/functions/vacleaner-booking-v5/index.ts','utf8');
const publicFunctions=stripTypeScriptTypes(bookingSource.slice(bookingSource.indexOf('function publicBookingNotificationAmount('),bookingSource.indexOf('Deno.serve(')));
const db={from(name){return {select(){return this},eq(){return this},async maybeSingle(){return {data:{vapid_public_key:'fixture',vapid_private_key:'fixture'}}},then(resolve){return Promise.resolve({data:[{id:'fixture',endpoint:'https://fixture.invalid',p256dh:'fixture',auth_key:'fixture'}]}).then(resolve)},update(){return this}}},rpc:async()=>({data:true})};
const context={Deno:{env:{get:()=> 'fixture'}},fetch:async(_url,options)=>{messages.push(JSON.parse(options.body).text);return{ok:true}},adminProductLabel:(_code,x)=>x,webpush:{setVapidDetails(){},async sendNotification(_sub,payload){messages.push(JSON.parse(payload).body)}},console};
vm.createContext(context);vm.runInContext(publicFunctions+';globalThis.telegram=notifyTelegram;globalThis.push=notifyWebPush;',context);
const reminder=fs.readFileSync('supabase/functions/vacleaner-reminders-v1/index.ts','utf8');
const source=stripTypeScriptTypes(reminder.slice(reminder.indexOf('const money ='),reminder.indexOf('const exactTime =')));
const reminderContext={Intl};vm.createContext(reminderContext);vm.runInContext(source+';globalThis.amount=reminderBookingAmount',reminderContext);
const fixture={id:'fixture',booking_code:'QA',product_code:'puzzi',product_label:'Puzzi',start_date:'2026-12-30',return_date:'2026-12-31',customer_name:'QA',customer_phone:'+380500000001',total_amount:700};
for(const [delivery,pending] of [[{tariff_version:2,quote_required:true},true],[{tariff_version:2,quote_required:false},false],[{quote_required:true},false]]){
 const b={...fixture,extras:{delivery}};
 messages.length=0;await context.telegram(b);await context.push(db,b);messages.push(reminderContext.amount(b));
 assert.equal(messages.length,3);
 for(const message of messages){
   assert.ok(message.includes('700 грн'));
   assert.equal(message.includes('без доставки'),pending);
   assert.equal(message.includes('доставка за погодженням'),pending);
 }
}
assert.ok(reminder.includes('${reminderBookingAmount(booking)}'));
console.log('PASS actual Telegram/push payload and reminder formatter: pending v2, resolved v2, legacy unchanged');
