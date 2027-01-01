import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {syntheticRoad} from './synthetic-road.mjs';
import {stripTypeScriptTypes} from 'node:module';

// All provider responses and coordinates are synthetic. Never contacts a real
// provider, reads customer data, or calls a deployed endpoint.
const source=stripTypeScriptTypes(fs.readFileSync('supabase/functions/vacleaner-address-v1/index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
const town='Полтава', name='Тестова Виняткова', house='9123';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const feature=(street='вулиця '+name,x=34.5501,y=49.5881,num=house,city=town)=>({geometry:{coordinates:[x,y]},properties:{osm_key:'building',osm_value:'yes',street,housenumber:num,city}});
const record=(street=name,x=34.5501,y=49.5881,num=house)=>({text:town+', '+street+', '+num,x,y});
const row=(type,number='9111',x=34.55,y=49.5881)=>[town,type+' '+name,number,y,x,'fixture'];
const address=(type='вулиця',number=house)=>[town,type+' '+name+' '+number].join(', ');
function fixture({rows=[],photon=[],registry=[],photonDelay=0,registryDelay=0,holdRegistry=false,photonHandler,registryHandler}={}){
 let handle,manualRelease;const calls=[],aborts=[];
 const hold=new Promise(resolve=>manualRelease=resolve);
 const abortable=(promise,signal,label)=>new Promise((resolve,reject)=>{
   const cancel=()=>{aborts.push(label);reject(new Error('synthetic abort'))};
   if(signal.aborted){cancel();return}
   signal.addEventListener('abort',cancel,{once:true});
   promise.then(value=>{signal.removeEventListener('abort',cancel);resolve(value)},error=>{signal.removeEventListener('abort',cancel);reject(error)});
 });
 const ctx=vm.createContext({localAddressIndex:{rows,radiusKm:42},Deno:{env:{get:k=>k==='SUPABASE_SERVICE_ROLE_KEY'?'synthetic-service-key':undefined},serve:fn=>handle=fn},
   AbortController,Request,Response,URL,console,setTimeout,clearTimeout,
   fetch:async(url,opts)=>{
     const u=new URL(url),host=u.hostname;calls.push(u);
     if(host==='photon.komoot.io'){
       const p=photonHandler?photonHandler(u):sleep(photonDelay).then(()=>photon);
       return Response.json({features:await abortable(Promise.resolve(p),opts.signal,'photon')});
     }
     if(host==='mbk.rada-poltava.gov.ua'){
       const p=registryHandler?registryHandler(u):((holdRegistry?hold:sleep(registryDelay)).then(()=>registry));
       return Response.json({data:await abortable(Promise.resolve(p),opts.signal,'registry')});
     }
     if(host==='router.project-osrm.org')return Response.json({code:"Ok",routes:[{distance:6300,geometry:{coordinates:syntheticRoad(u.pathname.split(";")[1].split(",").map(Number),6300)}}]});
     throw Error('unexpected synthetic provider '+host);
   }});
 vm.runInContext(source,ctx);
 const call=async body=>(await handle(new Request('https://fixture.invalid',{method:'POST',headers:{Origin:'https://vacleaner.pp.ua',Authorization:'Bearer synthetic-service-key'},body:JSON.stringify(body)}))).json();
 return {lookup:q=>call({q,publicLookup:true}),route:addr=>call({action:'confirmed_house_route',address:addr}),
   count:host=>calls.filter(u=>u.hostname===host).length,aborts:()=>aborts.filter(x=>x==='registry').length,
   pending:()=>vm.runInContext('publicMunicipalPending.size',ctx), release:manualRelease,
   parse:q=>JSON.parse(vm.runInContext('JSON.stringify(parseDeliveryAddress('+JSON.stringify(q)+'))',ctx))
 };
}
const REG='mbk.rada-poltava.gov.ua',ROAD='router.project-osrm.org';
const verified=x=>x.suggestions.filter(s=>s.houseNumber&&!s.manualAddress);
const manual=x=>{assert.equal(verified(x).length,0);assert(x.suggestions.some(s=>s.manualAddress&&s.lat===null&&s.lon===null&&!('routeKm' in s)));};
let count=0;
async function check(name,fn){await fn();console.log('PASS '+name);count++}
await check('untyped registry with zero independent types: explicit street and lane both manual, no route',async()=>{
 const f=fixture({registry:[record()]});
 for(const type of ['вулиця','провулок']){manual(await f.lookup(address(type)));assert.equal((await f.route(address(type))).route,null)}
 assert.equal(f.count(ROAD),0);
});
await check('untyped Photon or local building without independent type cannot verify explicit type',async()=>{
 const f=fixture({rows:[[town,name,house,49.5881,34.55,'untyped']],photon:[feature(name)]});
 manual(await f.lookup(address()));assert.equal((await f.route(address())).route,null);assert.equal(f.count(ROAD),0);
});
await check('unique catalogue type proves only matching explicit identity and survives canonical selection',async()=>{
 const f=fixture({rows:[row('вулиця')],registry:[record()]});
 const a=verified(await f.lookup(address()));assert.equal(a.length,1);assert.equal(a[0].street,'вулиця '+name);
 const b=await f.route(a[0].address);assert.equal(b.route?.verified,true);assert.equal(b.route.canonicalAddress,a[0].address);
 manual(await f.lookup(address('провулок')));assert.equal((await f.route(address('провулок'))).route,null);assert.equal(f.count(ROAD),1);
});
await check('two catalogue types cannot validate a generic registry building',async()=>{
 const f=fixture({rows:[row('вулиця'),row('провулок','9112')],registry:[record()]});
 for(const type of ['вулиця','провулок']){manual(await f.lookup(address(type)));assert.equal((await f.route(address(type))).route,null)}
 assert.equal(f.count(ROAD),0);
});
await check('typed provider itself can establish distinct street and lane in two-type catalogue',async()=>{
 const f=fixture({rows:[row('вулиця'),row('провулок','9112')],photon:[feature(),feature('провулок '+name,34.56,49.59)]});
 for(const type of ['вулиця','провулок']){const exact=verified(await f.lookup(address(type)));assert.equal(exact.length,1);assert.equal(exact[0].street,type+' '+name);assert.equal((await f.route(exact[0].address)).route?.verified,true)}
 assert.equal(f.count(ROAD),2);
});
await check('co-located typed street and lane remain ambiguous for untyped query, distinct typed choices stay exact',async()=>{
 for(const f of [
   fixture({photon:[feature(),feature('провулок '+name)]}),
   fixture({rows:[row('вулиця',house),row('провулок',house)]}),
   fixture({registry:[record('вулиця '+name),record('провулок '+name)]})
 ]){
   const q=town+', '+name+' '+house;
   manual(await f.lookup(q));assert.equal((await f.route(q)).route,null);assert.equal(f.count(ROAD),0);
   for(const type of ['вулиця','провулок']){const a=verified(await f.lookup(address(type)));assert.equal(a.length,1);assert.equal(a[0].street,type+' '+name);assert.equal((await f.route(a[0].address)).route?.verified,true)}
 }
});
await check('primary contradictory coordinates never replaced by a single registry result',async()=>{
 const f=fixture({photon:[feature(),feature('вулиця '+name,34.56,49.59)],registry:[record('вулиця '+name)]});
 manual(await f.lookup(address()));assert.equal((await f.route(address())).route,null);assert.equal(f.count(REG),0);assert.equal(f.count(ROAD),0);
});
await check('city index conflict remains manual if primary misses, even with registry result',async()=>{
 const f=fixture({rows:[row('вулиця',house,34.55),row('вулиця',house,34.56)],registry:[record('вулиця '+name)]});
 manual(await f.lookup(address()));assert.equal((await f.route(address())).route,null);assert.equal(f.count(REG),0);assert.equal(f.count(ROAD),0);
});
await check('fast primary exact does not start registry timer',async()=>{
 const f=fixture({photon:[feature()],holdRegistry:true});
 assert.equal(verified(await f.lookup(address())).length,1);assert.equal(f.count(REG),0);assert.equal(f.pending(),0);
});
await check('active slow registry aborted on primary win and slot released in public lookup',async()=>{
 const f=fixture({photon:[feature()],photonDelay:570,holdRegistry:true});
 assert.equal(verified(await f.lookup(address())).length,1);assert.equal(f.count(REG),1);assert.equal(f.aborts(),1);assert.equal(f.pending(),0);
});
await check('active registry aborted on canonical route primary win',async()=>{
 const f=fixture({photon:[feature()],photonDelay:570,holdRegistry:true});
 assert.equal((await f.route(address())).route?.verified,true);assert.equal(f.count(REG),1);assert.equal(f.aborts(),1);assert.equal(f.pending(),0);
});
await check('registry may finish first but later exact primary remains authoritative',async()=>{
 const f=fixture({photon:[feature()],photonDelay:650,registry:[record('вулиця '+name,34.56)],registryDelay:20});
 const a=verified(await f.lookup(address()));assert.equal(a.length,1);assert.equal(a[0].lon,34.5501);assert.equal(f.count(REG),1);assert.equal(f.aborts(),0);assert.equal(f.pending(),0);
});
await check('early registry result cannot override later contradictory primary',async()=>{
 const f=fixture({photon:[feature(),feature('вулиця '+name,34.56)],photonDelay:570,registry:[record('вулиця '+name)],registryDelay:10});
 manual(await f.lookup(address()));assert.equal(f.count(REG),1);assert.equal(f.aborts(),0);assert.equal(f.pending(),0);
});
await check('shared pending registry survives one matching waiter leaving; second consumes result',async()=>{
 let structured=0,deliver;const waitForRegistry=new Promise(r=>deliver=r);
 const f=fixture({
   photonHandler:async u=>{if(u.pathname!=='/structured')return [];const first=++structured===1;await sleep(first?570:660);return first?[feature()]:[];},
   registryHandler:()=>waitForRegistry.then(()=>[record('вулиця '+name)])
 });
 const primary=f.lookup(address()),other=f.lookup(address());
 assert.equal(verified(await primary).length,1);assert.equal(f.count(REG),1);assert.equal(f.aborts(),0);assert.equal(f.pending(),1);
 deliver();const second=verified(await other);assert.equal(second.length,1);assert.equal(second[0].provider,'poltava_municipal_registry');assert.equal(f.count(REG),1);assert.equal(f.aborts(),0);assert.equal(f.pending(),0);
});
await check('four losing registry requests abort and release all slots for later exact miss recovery',async()=>{
 const numbers=['9101','9102','9103','9104'];let reveal=false;
 const f=fixture({photonHandler:async u=>{const number=u.searchParams.get('housenumber');if(numbers.includes(number)){await sleep(570);return [feature('вулиця '+name,34.5501,49.5881,number)]}return [];},
 registryHandler:async()=>{if(reveal)return [record('вулиця '+name,34.5501,49.5881,'9105')];return new Promise(()=>{})}});
 await Promise.all(numbers.map(async n=>assert.equal(verified(await f.lookup(address('вулиця',n))).length,1)));
 assert.equal(f.count(REG),4);assert.equal(f.aborts(),4);assert.equal(f.pending(),0);
 reveal=true;const a=verified(await f.lookup(address('вулиця','9105')));assert.equal(a.length,1);assert.equal(a[0].provider,'poltava_municipal_registry');assert.equal(f.count(REG),5);assert.equal(f.pending(),0);
});
await check('glued city/village prefixes retain explicit settlement and exact street-house parser',async()=>{
 const f=fixture();for(const [q,settlement] of [['м.Полтава вул. Тестова 9123','Полтава'],['с.Розсошенці, вул. Тестова 9123','Розсошенці']]){
   const p=f.parse(q);assert.equal(p.settlement,settlement);assert.equal(p.street,'вул. Тестова');assert.equal(p.house,'9123');assert.equal(p.safe,true);
 }
});
await check('absent Zayachyi lane building remains manual with no route or price',async()=>{
 const f=fixture();const q='Полтава, Заячий провулок, 5';manual(await f.lookup(q));assert.equal((await f.route(q)).route,null);assert.equal(f.count(ROAD),0);
});
console.log(count+'/'+count+' R2 synthetic address evidence tests passed');
