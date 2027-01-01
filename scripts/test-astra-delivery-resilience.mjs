import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=p=>fs.readFileSync(p,'utf8');
const slots=read('assets/public-booking-slots.js');
const analytics=read('assets/booking-funnel-analytics.js');
const win={};let state;
const ctx=vm.createContext({window:win,deliverySettingsReady:true,deliveryPolicy:{revision:'r1'},deliveryDisplayState:()=>state,document:{},fulfillment:()=> 'delivery',clean:String});
vm.runInContext(slots.slice(slots.indexOf('window.__VAC_DELIVERY_ANALYTICS_QUOTE__='),slots.indexOf('window.__VAC_SET_DELIVERY_ESTIMATE__=')),ctx);
win.__VAC_DELIVERY_DISPLAY_MODE__=()=> 'v2';
vm.runInContext(analytics.slice(analytics.indexOf('function deliveryQuote()'),analytics.indexOf('function extras()')),ctx);
const e={deliveryPolicyVersion:2,deliveryAmount:350,deliveryDistanceKm:6.4,deliveryZone:'yellow',deliveryQuotePending:false,deliveryQuoteRequired:false};
state={ready:true,estimate:e};
assert.deepEqual(JSON.parse(JSON.stringify(ctx.deliveryQuote())),{delivery_zone:'yellow',delivery_amount:350,delivery_distance_km:6.4,delivery_quote_required:false});
for(const estimate of [null,{...e,deliveryQuotePending:true},{...e,deliveryQuoteRequired:true},{...e,deliveryDistanceKm:0},{...e,deliveryZone:'local'},{...e,deliveryPolicyVersion:1}]){
 state={ready:true,estimate};assert.deepEqual(JSON.parse(JSON.stringify(ctx.deliveryQuote())),{delivery_zone:'pending',delivery_quote_required:true});
}
state={ready:false,estimate:e};assert(!Object.hasOwn(ctx.deliveryQuote(),'delivery_amount'));
ctx.deliverySettingsReady=false;win.__VAC_DELIVERY_DISPLAY_MODE__=()=> 'unavailable';assert(!Object.hasOwn(ctx.deliveryQuote(),'delivery_amount'));
ctx.fulfillment=()=> 'pickup';assert.equal(ctx.deliveryQuote().delivery_amount,0);
console.log('PASS v2 analytics server quote, pending/disputed/invalid/stale state, unavailable settings and pickup');

// Minimal actual DOM contract: click/submit/input and local synthetic timers.
class El{
 constructor(){this.dataset={};this.hidden=false;this.children=[];this.events={};this.value='';this.textContent='';}
 addEventListener(name,cb){this.events[name]=cb}
 append(...items){this.children.push(...items)}
 replaceChildren(...items){this.children=items;this.textContent=''}
 after(){}
 closest(){return pricing}
 querySelector(){return guide}
 insertRow(){const row=new El();row.cells=[];row.insertCell=()=>{const c=new El();row.cells.push(c);return c};row.append=(c)=>row.cells.push(c);this.children.push(row);return row}
 requestSubmit(){return this.events.submit({preventDefault(){}})}
}
const form=new El(),address=new El(),status=new El(),pricing=new El(),guide=new El(),map=new El(),table=new El();table.tBodies=[new El()];form.elements={address};
const data=JSON.parse(read('config/vacleaner.json')).deliveryZonesV2;data.revision='r1';
let reply=null,routeReply=null,action,created=[],timers=new Map(),seq=0,stored={},nav='';
const doc={querySelector(sel){return {'#delivery-check':form,'#delivery-check-status':status,'#delivery-map':map,'#delivery-zone-grid':table}[sel]},createElement(tag){const el=new El();el.tag=tag;created.push(el);return el}};
const win2={__VAC_DELIVERY_CALCULATOR_META__:()=>({verified:true,settlement:'Полтава',address:address.value,displayAddress:address.value})};
const sandbox=vm.createContext({document:doc,window:win2,AbortController,setTimeout:(f,ms)=>{const id=++seq;timers.set(id,{f,ms});return id},clearTimeout:id=>timers.delete(id),
 fetch:async (url)=>url.endsWith('vacleaner-settings')?(typeof reply==='function'?reply():reply):(typeof routeReply==='function'?routeReply():routeReply),sessionStorage:{setItem(k,v){stored[k]=v}},location:{assign(v){nav=v}}});
const tick=async()=>{for(let n=0;n<20;n++)await new Promise(r=>setImmediate(r))};
const json=value=>({ok:true,json:async()=>value});
reply={ok:false};vm.runInContext(read('assets/delivery-page.js'),sandbox);await tick();
assert.equal(pricing.hidden,false);assert.equal(form.hidden,true);assert.match(status.textContent,/Не вдалося/);
const retry=created.find(e=>e.textContent==='Спробувати ще раз');assert.equal(retry.hidden,false);
reply=json({deliveryPolicy:data});retry.events.click();await tick();assert.equal(form.hidden,false);assert.equal(table.hidden,false);
address.value='Полтава, Тестова, 123';routeReply=json({deliveryQuote:{quoteRequired:false,amount:350,zone:'yellow',routeKm:6.4}});
await form.requestSubmit();assert.equal(status.dataset.state,'confirmed');assert(status.children.some(el=>el.textContent.includes('175')));
status.children.find(el=>el.className?.includes?.('delivery-book-address')).events.click();assert.equal(nav,'/bronuvannia/');assert.deepEqual(Object.keys(JSON.parse(stored.vacleaner_delivery_handoff_v1)).sort(),['address','created']);
let resolve;routeReply=()=>new Promise(r=>resolve=r);const held=form.requestSubmit();await tick();
for(const t of timers.values())if(t.ms===3000)t.f();assert.equal(created.find(e=>e.textContent==='Запитати менеджера').hidden,false);
for(const t of [...timers.values()])if(t.ms===12000)t.f();await held;assert.equal(status.dataset.state,'pending');
resolve(json({deliveryQuote:{quoteRequired:false,amount:350,zone:'yellow',routeKm:6.4}}));await tick();assert.equal(status.dataset.state,'pending');
routeReply=()=>new Promise(r=>resolve=r);const old=form.requestSubmit();await tick();address.value='Полтава, Інша, 1';address.events.input();await old;resolve(json({deliveryQuote:{quoteRequired:false,amount:350,zone:'yellow',routeKm:6.4}}));await tick();assert.equal(status.dataset.state,'idle');
console.log('PASS calculator settings failure, recovery, both prices, explicit one-tab handoff, timeout/manual, stale response (actual JS via synthetic DOM)');
