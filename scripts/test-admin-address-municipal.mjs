import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

// Exact frontend function and Edge handler, no network or customer records.
const root=process.argv[2]||process.cwd();
const js=fs.readFileSync(root+'/assets/address-autocomplete.js','utf8');
const ts=stripTypeScriptTypes(fs.readFileSync(root+'/supabase/functions/vacleaner-address-v1/index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
const take=(source,a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start);assert(start>=0&&end>start);return source.slice(start,end)};
let handler,registry=[],photon=[],offline=false,providerCalls=[],photonDelay=0;
vm.runInNewContext(ts,{localAddressIndex:{rows:[['Полтава','вулиця Прикладна','25',49.58,34.55,'fixture'],['Полтава','провулок Прикладна','27',49.58,34.55,'fixture2'],['Полтава','вулиця Гулака-Артемовського','9101',49.58,34.55,'fixture3'],['Полтава','провулок Гулака-Артемовського','9102',49.58,34.55,'fixture4'],['Розсошенці','вулиця Гулака-Контрольна','9103',49.55,34.51,'fixture5']],radiusKm:20},Deno:{env:{get:()=> 'fixture'},serve:fn=>{handler=fn}},createClient:()=>{throw Error('unexpected auth/db call')},Request,Response,URL,AbortController,setTimeout,clearTimeout,console,fetch:async url=>{
 const u=new URL(url);providerCalls.push(u);
 if(u.hostname==='mbk.rada-poltava.gov.ua')return offline?Response.json({}, {status:503}):Response.json({data:registry});
 if(u.hostname==='photon.komoot.io'){if(photonDelay)await new Promise(r=>setTimeout(r,photonDelay));return Response.json({features:photon})}
 throw Error('unexpected provider');
}});
const addr=(street='вулиця Прикладна',house='30',x=34.55,y=49.58)=>({text:`Полтава, ${street}, ${house}`,x,y});
const feature=(settlement='Полтава',street='вулиця Прикладна',house='30')=>({geometry:{coordinates:[34.55,49.58]},properties:{osm_key:'building',osm_value:'yes',street,housenumber:house,city:settlement}});
const registryCalls=()=>providerCalls.filter(u=>u.hostname==='mbk.rada-poltava.gov.ua');
const reset=()=>{registry=[];photon=[];offline=false;providerCalls=[];photonDelay=0};
async function run(q,mode='admin',overrideFetch){
 const input={value:q,isConnected:true};const ctx={mode,input,abort:null};let rendered=[],status=[],requests=[],timers=[];
 const sandbox={console,AbortController,document:{activeElement:input},ENDPOINT:'https://fixture.invalid',APIKEY:'fixture',
   setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length},clearTimeout:()=>{},
   setStatus:(_ctx,type,message)=>status.push({type,message}),closeList:()=>{rendered=[]},renderList:(_ctx,items)=>{rendered=items},validate:()=>true,
   splitStored:v=>({base:v.split(' · ')[0]}),hasHouseNumber:v=>Boolean(sandbox.parseDeliveryAddress(v).house),
   fetch:async(_url,options)=>{const body=JSON.parse(options.body);requests.push(body);if(overrideFetch)return overrideFetch(options,input,timers);return handler(new Request('https://fixture.invalid',{method:'POST',headers:{Origin:'https://vacleaner.pp.ua'},body:options.body}));}
 };
 vm.createContext(sandbox);vm.runInContext(take(js,'function parseDeliveryAddress(','window.__VAC_PARSE_DELIVERY_ADDRESS__=')+take(js,'function normalizeAddressStreet(','function validate(ctx,')+take(js,'function historicalRouteStreet(','function historicalRouteTarget('),sandbox);
 await sandbox.search(ctx);return{rendered:JSON.parse(JSON.stringify(rendered)),requests,status,timers,ctx};
}
let count=0,failed=0;
async function check(name,fn){reset();try{await fn();count++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.message)}}
const exact=row=>row&&!row.manualAddress&&row.houseNumber==='30'&&row.provider==='poltava_municipal_registry';
await check('admin exact house missing locally/Photon uses existing municipal fallback once',async()=>{
 registry=[addr(),addr('вулиця Прикладна','25'),addr('провулок Прикладна','30')];
 const a=await run('вул. Прикладна 30');
 assert.equal(a.requests.length,1);assert.equal(a.requests[0].publicLookup,true);assert.equal(registryCalls().length,1);
 assert(exact(a.rendered[0]));assert.equal(a.rendered[0].settlement,'Полтава');assert.equal(a.rendered.length,1);assert.equal(a.timers[0].ms,24000);
});
await check('explicit Полтава exact number uses registry while public behavior stays identical',async()=>{
 registry=[addr()];const a=await run('Полтава, вул. Прикладна 30');assert(exact(a.rendered[0]));assert.equal(a.requests.length,1);
 reset();registry=[addr()];const p=await run('Полтава, вул. Прикладна 30','public');assert(exact(p.rendered[0]));assert.equal(p.requests.length,1);
});
await check('known exact local city building is selectable in calculator, public booking and admin',async()=>{
 for(const mode of ['calculator','public','admin'])for(const q of ['Полтава, вул. Прикладна 25','Прикладна 25']){
  const a=await run(q,mode);assert.equal(a.rendered.length,1);assert.equal(a.rendered[0].provider,'osm_local_index');assert.equal(a.rendered[0].houseNumber,'25');assert.equal(a.rendered[0].settlement,'Полтава');assert.equal(a.rendered[0].manualAddress,undefined);
 }
 assert.equal(providerCalls.length,0);
});
await check('address-only query strips separate entrance detail and never forwards it',async()=>{
 registry=[addr()];const a=await run('вул. Прикладна 30 · під’їзд 2');assert(exact(a.rendered[0]));assert.equal(a.requests[0].q,'вул. Прикладна, 30');assert(providerCalls.every(u=>!u.href.includes(encodeURIComponent('під’їзд'))));
});
await check('primary exact building does not call registry',async()=>{
 photon=[feature()];const a=await run('вул. Прикладна 30');assert(a.rendered.some(x=>x.houseNumber==='30'&&!x.manualAddress));assert.equal(registryCalls().length,0);
});
await check('wrong house and wrong street type never verify',async()=>{
 registry=[addr('вулиця Прикладна','25'),addr('провулок Прикладна','30')];const a=await run('вул. Прикладна 30');assert.equal(a.rendered[0].manualAddress,true);assert.equal(a.rendered[0].lat,null);assert(a.rendered.every(x=>x.manualAddress||!x.houseNumber));
});
await check('ambiguous registry coordinates remain manual',async()=>{
 registry=[addr(),addr('вулиця Прикладна','30',34.551,49.581)];const a=await run('вул. Прикладна 30');assert.equal(a.rendered[0].manualAddress,true);assert.equal(a.rendered[0].lon,null);
});
await check('provider outage and miss remain manual without invented coordinates',async()=>{
 offline=true;const a=await run('вул. Прикладна 30');assert(a.rendered[0].manualAddress);assert.equal(a.rendered[0].lat,null);
 reset();const b=await run('вул. Прикладна 30');assert(b.rendered[0].manualAddress);assert.equal(b.rendered[0].lat,null);
});
await check('explicit suburb uses existing path and no municipal lookup',async()=>{
 photon=[feature('Розсошенці')];const a=await run('Розсошенці, вул. Прикладна 30');assert(a.rendered.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress));assert(a.requests.every(x=>!x.publicLookup));assert.equal(registryCalls().length,0);assert.equal(a.timers[0].ms,12000);
});
await check('bare exact suburban result preserves settlement, no city fallback',async()=>{
 photon=[feature('Розсошенці')];const a=await run('вул. Прикладна 30');assert(a.rendered.some(x=>x.settlement==='Розсошенці'&&!x.manualAddress));assert.equal(registryCalls().length,0);
});
await check('street-only admin returns local typed street choices, no coordinates or provider calls',async()=>{
 const a=await run('Прикладна');
 assert(a.requests.every(x=>!x.publicLookup));assert.equal(providerCalls.length,0);assert.equal(a.timers[0].ms,12000);
 assert.equal(a.rendered.length,2);assert(a.rendered.every(x=>!x.houseNumber&&x.lat===null&&x.lon===null&&x.distanceKm===null));
});
await check('partial street name offers city street and lane, no house or coordinates',async()=>{
 const a=await run('Гулака');
 assert.equal(providerCalls.length,0);
 assert.deepEqual(new Set(a.rendered.map(x=>x.street)),new Set(['вулиця Гулака-Артемовського','провулок Гулака-Артемовського','вулиця Гулака-Контрольна']));
 assert(a.rendered.every(x=>!x.houseNumber&&x.lat===null&&x.lon===null&&x.distanceKm===null));
 assert(a.rendered.every(x=>x.label.includes(x.settlement)));
 assert.equal(a.status.at(-1).message,'Оберіть вулицю зі списку, потім введіть номер будинку.');
});
await check('street prefix in specific settlement and type excludes other options',async()=>{
 const a=await run('Полтава, пров. Гулака');
 assert.equal(a.rendered.length,1);assert.equal(a.rendered[0].street,'провулок Гулака-Артемовського');assert.equal(a.rendered[0].settlement,'Полтава');
 assert.equal(providerCalls.length,0);
});
await check('unknown prefix falls through existing provider',async()=>{
 await run('НевідомаКонтрольна');assert(providerCalls.length>0);
});
await check('private embedded fields are never turned into street hints',async()=>{
 const a=await run('Гулака, під’їзд 2');assert.equal(a.rendered.filter(x=>!x.houseNumber).length,0);assert.equal(providerCalls.length,0);
});
await check('embedded private details do not trigger municipal lookup',async()=>{
 const a=await run('вул. Прикладна 30, під’їзд 2');assert(a.requests.every(x=>!x.publicLookup));assert.equal(providerCalls.length,0);
});
await check('stale reply after input change never renders old suggestion',async()=>{
 const a=await run('вул. Прикладна 30','admin',async(_opts,input)=>{input.value='Інша 1';return Response.json({suggestions:[{street:'вулиця Прикладна',houseNumber:'30',settlement:'Полтава',lat:49.58,lon:34.55,provider:'poltava_municipal_registry'}]})});
 assert.equal(a.rendered.length,0);
});
await check('deadline abort ignores late result and leaves manual status',async()=>{
 const a=await run('вул. Прикладна 30','admin',async(options,_input,timers)=>{timers[0].fn();assert(options.signal.aborted);return Response.json({suggestions:[{street:'вулиця Прикладна',houseNumber:'30',settlement:'Полтава',lat:49.58,lon:34.55,provider:'poltava_municipal_registry'}]})});
 assert.equal(a.timers[0].ms,24000);assert.equal(a.rendered.length,0);assert.equal(a.status.at(-1).type,'manual');assert.equal(a.ctx.abort,null);
});
// Run the actual selection and composed-booking-address path, not just search rendering.
function choose(q,detail,item,mode='admin'){
 const input={value:q,dataset:{},isConnected:true,dispatchEvent(){},focus(){},blur(){this.blurred=(this.blurred||0)+1},setSelectionRange(){}};
 const details={value:detail,focus(){this.focused=(this.focused||0)+1}};
 const ctx={mode,input,details,items:[item],abort:null,quoteAbort:null};
 const statuses=[],quotes=[],events=[];
 const sandbox={DETAILS_SEPARATOR:' · ',clearTimeout(){},Event:class{},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}},
   document:{dispatchEvent:e=>events.push(e)},setInputValue:(input,value)=>{input.value=value},closeList:c=>{c.items=[]},setStatus:(_ctx,type,message)=>statuses.push({type,message}),hydrateDistanceQuote:(_ctx,i)=>quotes.push(i),syncPublicAddressKeyboard(){} };
 vm.createContext(sandbox);vm.runInContext(take(js,'function splitStored(','// Parse only an explicit settlement.')+take(js,'function isDrvReference(','function drvStreetIdentity(')+take(js,'function selectItem(','function setActive('),sandbox);
 sandbox.selectItem(ctx,0);
 return {input,details,ctx,quotes,events,statuses,stored:sandbox.compose(ctx),parts:JSON.parse(JSON.stringify(sandbox.addressParts(ctx)))};
}
const verified={address:'Полтава, вулиця Прикладна, 30',street:'вулиця Прикладна',houseNumber:'30',settlement:'Полтава',lat:49.58,lon:34.55,provider:'poltava_municipal_registry',areaType:'city'};
await check('selecting verified building moves pasted entrance to separate field and keeps composed booking',async()=>{
 const a=choose('вул. Прикладна 30 · під’їзд 2','',verified);
 assert.equal(a.input.value,verified.address);assert.equal(a.details.value,'під’їзд 2');assert.equal(a.stored,verified.address+' · під’їзд 2');assert.equal(a.parts.detail,'під’їзд 2');assert.equal(a.input.dataset.vacAddressSelected,'1');assert.equal(a.quotes.length,1);
});
await check('separately typed and pasted details retained, identical detail not duplicated',async()=>{
 const a=choose('вул. Прикладна 30 · під’їзд 2','зі двору',verified);
 assert.equal(a.details.value,'зі двору; під’їзд 2');assert.equal(a.parts.detail,a.details.value);
 const b=choose('вул. Прикладна 30 · під’їзд 2','під’їзд 2',verified,'public');
 assert.equal(b.details.value,'під’їзд 2');assert.equal(b.stored,verified.address+' · під’їзд 2');assert.equal(b.input.blurred,1);assert.equal(b.details.focused,undefined);
});
await check('manual row retains pasted detail once and does not verify or quote',async()=>{
 const q='вул. Прикладна 30 · під’їзд 2';const a=choose(q,'',{...verified,address:q,manualAddress:true,lat:null,lon:null});
 assert.equal(a.input.value,'вул. Прикладна 30');assert.equal(a.stored,q);assert.equal(a.input.dataset.vacAddressSelected,undefined);assert.equal(a.quotes.length,0);
});
await check('overflow keeps original address and existing detail intact without starting quote',async()=>{
 const q='вул. Прикладна 30 · під’їзд 2',detail='а'.repeat(120);
 const a=choose(q,detail,verified);assert.equal(a.input.value,q);assert.equal(a.details.value,detail);assert.equal(a.quotes.length,0);assert.equal(a.statuses.at(-1).type,'manual');
});
// Synthetic house number: tests the documented street spelling, not a customer's address.
const aliasHouse='9100';
const aliasStreet='вулиця Гулака-Артемовського';
const typedAlias='Гулака Артемовского';
await check('Russian street-name alias: canonical municipal query and exact verified building',async()=>{
 registry=[addr(aliasStreet,aliasHouse)];
 const a=await run(typedAlias+' '+aliasHouse);
 assert.equal(a.requests.length,1);
 assert.equal(registryCalls().length,1);
 assert.equal(registryCalls()[0].searchParams.get('key'),'Полтава, Гулака-Артемовського, '+aliasHouse);
 assert.equal(a.rendered.length,1);
 assert.equal(a.rendered[0].houseNumber,aliasHouse);
 assert.equal(a.rendered[0].street,aliasStreet);
 assert.equal(a.rendered[0].manualAddress,undefined);
});
await check('Russian alias never verifies a different house, type or similarly named street',async()=>{
 registry=[addr(aliasStreet,'9101'),addr('провулок Гулака-Артемовського',aliasHouse),addr('вулиця Артемовського',aliasHouse)];
 const a=await run('ул. '+typedAlias+' '+aliasHouse);
 assert(a.rendered[0].manualAddress);
 assert.equal(a.rendered[0].lat,null);
});
await check('untyped Russian alias with distinct street/lane points remains manual',async()=>{
 registry=[addr(aliasStreet,aliasHouse),addr('провулок Гулака-Артемовського',aliasHouse,34.551,49.581)];
 const a=await run(typedAlias+' '+aliasHouse);
 assert(a.rendered[0].manualAddress);assert.equal(a.rendered[0].lat,null);
});
await check('Russian alias with primary exact building needs no registry',async()=>{
 photon=[feature('Полтава',aliasStreet,aliasHouse)];
 const a=await run('ул. '+typedAlias+' '+aliasHouse);
 assert(a.rendered.some(x=>x.houseNumber===aliasHouse&&!x.manualAddress));
 assert.equal(registryCalls().length,0);
});
await check('unrelated similar street does not become alias',async()=>{
 registry=[addr(aliasStreet,aliasHouse)];
 const a=await run('Артемовского '+aliasHouse);
 assert(a.rendered[0].manualAddress);assert.equal(a.rendered[0].lat,null);
});
await check('selecting street prefix clears prior verified metadata and never starts quote',async()=>{
 const result=choose('Гулака','',{address:'Полтава, вулиця Гулака-Артемовського ',street:aliasStreet,settlement:'Полтава',houseNumber:'',lat:null,lon:null,distanceKm:null,provider:'osm_local_street_index'});
 assert.equal(result.input.value,'Полтава, вулиця Гулака-Артемовського ');
 assert.equal(result.input.dataset.vacAddressSelected,undefined);
 assert.equal(result.quotes.length,0);assert.equal(result.ctx.selected,'');
});
await check('municipal street types stripped at the end and glued abbreviations',async()=>{
 for(const q of ['Прикладна вулиця 30','вул.Прикладна 30']){
  reset();registry=[addr('вулиця Прикладна','30')];const a=await run(q,'calculator');
  assert(exact(a.rendered[0]));assert.equal(registryCalls()[0].searchParams.get('key'),'Полтава, Прикладна, 30');
 }
});
await check('old city street names and abbreviations produce exact canonical choices only',async()=>{
 for(const [query,canonical] of [['Зигіна','Капітана Володимира Кісельова'],['Кондратенка','Вокзальна'],['В. Івасюка','Володимира Івасюка'],['Небесної стоні','Небесної Сотні'],['Бідного','Олександра Бідного']]){
  reset();registry=[addr(canonical,'9100'),addr(canonical,'9101')];const a=await run(query+' 9100','calculator');
  assert.equal(a.rendered.length,1,query);assert.equal(a.rendered[0].street,canonical);assert.equal(a.rendered[0].houseNumber,'9100');assert.equal(registryCalls()[0].searchParams.get('key'),'Полтава, '+canonical+', 9100');
 }
});
await check('city alias cannot match unrelated similarly named suburb and village prefix is parsed',async()=>{
 photon=[feature('Розсошенці','вулиця Капітана Володимира Кісельова','9100')];const a=await run('с.Розсошенці, Зигіна 9100','calculator');assert.equal(a.rendered.length,0);
 reset();photon=[feature('Розсошенці','вулиця Прикладна','9100')];const b=await run('с.Розсошенці, Прикладна 9100','calculator');assert.equal(b.rendered[0].settlement,'Розсошенці');assert.equal(b.rendered[0].houseNumber,'9100');
});
await check('type-free registry row cannot verify street versus lane when both exist',async()=>{
 registry=[addr('Гулака-Артемовського','9100')];const a=await run('пров. Гулака-Артемовського 9100','calculator');assert.equal(a.rendered.length,0);
});
await check('slow primary starts one official exact fallback concurrently, no duplicate request',async()=>{
 photonDelay=600;registry=[addr('вулиця Прикладна','30')];const a=await run('Полтава, Прикладна вулиця 30','calculator');assert(exact(a.rendered[0]));assert.equal(registryCalls().length,1);assert.equal(providerCalls[0].hostname,'photon.komoot.io');
});
console.log(count+'/'+(count+failed)+' passed');if(failed)process.exitCode=1;
