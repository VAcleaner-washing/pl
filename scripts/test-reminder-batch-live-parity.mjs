import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';import {stripTypeScriptTypes} from 'node:module';
const candidate=new URL('../supabase/functions/vacleaner-reminders-v1/index.ts',import.meta.url);
const now={isValid:true,setZone(){return this},toISODate(){return '2026-12-31'},toISO(){return '2026-12-31T16:00:00+02:00'},diff(){return {minutes:15}},hour:16};
const fixture={id:'synthetic',status:'pending',product_code:'puzzi',product_label:'Kärcher Puzzi',customer_name:'QA',start_date:'2027-01-04',return_date:'2027-01-05',pickup_window:'morning',return_window:'evening',created_at:'2026-12-31T13:45:00Z',total_amount:700,fulfillment:'delivery'};
async function run(url,extras,authorized=true){const raw=fs.readFileSync(url,'utf8').replace(/^import.*;\s*$/gm,'');const source=stripTypeScriptTypes(raw);const sent=[],writes=[];let handler;
 const db={from(table){assert.equal(table,'vacleaner_settings');return{select(){return this},eq(k,v){assert.equal(k,'key');assert.equal(v,'push_reminder_cron_secret');return this},async maybeSingle(){return{data:{value:{token:'synthetic-cron'}}}},async upsert(row){writes.push(row);return{error:null}}}},async rpc(name){assert.equal(name,'vacleaner_reminder_reads');return{data:{settingsRows:[],bookings:[{...fixture,extras}],stateRow:null},error:null}}};
 const ctx={Deno:{env:{get:()=> 'fixture'},serve:x=>handler=x},createClient:()=>db,DateTime:{now:()=>now,fromISO:()=>now},Intl,structuredClone,Response,console};
 vm.createContext(ctx); vm.runInContext(source+'\n;sendClaimedToManagers=(db,eventKey,bookingId,eventType,payload,ttl)=>globalThis.capture(eventKey,bookingId,eventType,payload,ttl);',ctx);ctx.capture=(...args)=>{sent.push(args);return {delivered:1,attempted:1}};
 const res=await handler({method:'POST',headers:{get:()=>authorized?'synthetic-cron':'wrong'},json:async()=>({action:'process'})});return {status:res.status,sent,writes,response:await res.json()};
}
const cases=[[{delivery:{tariff_version:2,quote_required:true}},true],[{delivery:{tariff_version:2,quote_required:false}},false],[{delivery:{quote_required:true}},false],[{},false],[null,false]];
for(const [extras,pending] of cases){const b=await run(candidate,extras);
 assert.equal(b.status,200);assert.equal(b.sent.length,1);assert.equal(b.sent[0][0],'public:new:synthetic');
 assert.equal(b.sent[0][3].title,'Нове бронювання · Puzzi');
 assert.equal(b.sent[0][3].body.includes('Оренда без доставки: 700 грн · доставка за погодженням'),pending);
 assert.equal(b.sent[0][3].body.includes('700 грн'),true);
 assert.equal(b.response.ok,true);assert.equal(b.response.sent.length,1);assert.equal(b.writes.length,1);assert.equal(b.writes[0].key,'push_reminder_state');
 console.log('PASS actual pending handler: '+JSON.stringify(extras));}
const unauth=await run(candidate,{},false);assert.equal(unauth.status,401);assert.equal(unauth.sent.length,0);assert.equal(unauth.writes.length,0);console.log('PASS auth rejected, no side effects');console.log('6/6 isolated real handler, no network');
