import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {stripTypeScriptTypes} from 'node:module';
import {database,handler,input,variants,requestId} from './helpers/backend-admin-harness.mjs';
import * as edgeConfig from '../supabase/functions/vacleaner-admin-bookings-v4/config.ts';

let passes=0;
const check=(label,fn)=>{fn();console.log('PASS '+label);passes++};
const read=p=>fs.readFileSync(p,'utf8');
const code='puzzi_sc2_abir';
const coreFile=read('assets/vacleaner-core.js'), kitLayer=read('assets/admin-v4319-triple-kit.js');
const context=vm.createContext({window:{},structuredClone});
vm.runInContext(coreFile,context);
const core=context.window.VACLEANER_CORE;
const before=structuredClone(core.catalog);
check('shared/public catalog includes Premium Clean and excludes legacy private SKU',()=>{assert.equal(core.products[code]?.adminOnly,false);assert.equal(core.products.puzzi_jimmy_abir,undefined)});
vm.runInContext(kitLayer,context);
const item=structuredClone(core.products[code]), catalog=structuredClone(core.catalog);
check('exact bundle definition and existing deposit tier',()=>{
  assert.equal(item.label,'Premium Clean');
  assert.equal(item.weekday,1700); assert.equal(item.weekend,1800);
  assert.deepEqual(item.resources,{puzzi:1,sc2:1,abir:1});
  assert.equal(item.depositGroup,'general');assert.equal(item.adminOnly,false);
  assert.deepEqual(item.imageKeys,['puzzi','sc2','abir']);
  assert.equal(item.saturdaySunday,2900);
  assert.deepEqual(structuredClone(core.depositRules.general),{day:2000,weekend:3000});
  assert.equal(core.depositGroup(code),'general');
  assert.ok(catalog.extras.premium_nozzles.requires.includes(code));
});
check('all existing product and extra data retained; only new kits/compatibility added',()=>{
  const copy=structuredClone(catalog);
  delete copy.products.puzzi_jimmy_abir;
  assert.deepEqual(copy,before);
});
check('browser + backend price parity across tariff boundaries',()=>{
  for(const [d0,d1,pick,ret,expected] of [
    ['2026-12-22','2026-12-23','morning','morning',1700],
    ['2026-12-25','2026-12-26','morning','morning',1700],
    ['2026-12-25','2026-12-26','evening','evening',1800],
    ['2026-12-26','2026-12-27','morning','morning',1800],
    ['2026-12-27','2026-12-28','morning','morning',1800],
    ['2026-12-27','2026-12-28','evening','evening',1700],
    ['2026-12-26','2026-12-27','morning','evening',2900],
    ['2026-12-25','2026-12-27','morning','evening',5300],
    ['2026-12-27','2026-12-28','morning','evening',3500],
    ['2026-12-26','2027-01-03','morning','evening',15700],
  ]){
    assert.equal(core.rentalBase(item,d0,d1,pick,ret),expected);
    assert.equal(edgeConfig.rentalBase(item,d0,d1,pick,ret),expected);
  }
});
const migration=read('supabase/migrations/20261222101550_vacleaner_admin_puzzi_sc2_abir_bundle.sql');
check('SQL proposal matches frontend product and preserves existing SQL guard',()=>{
  for(const value of Object.values({label:item.label,code,group:item.depositGroup})) assert.ok(migration.includes("'"+value+"'"));
  for(const token of ['"weekday":1700','"weekend":1800','"saturdaySunday":2900',"jsonb_build_object('puzzi', 1, 'sc2', 1, 'abir', 1)","'adminOnly', true","new.source = 'vacleaner_website'","restored is distinct from prior","for update","begin;","commit;"]) assert.ok(migration.includes(token),token);
  assert.ok(!migration.includes('drop trigger'));
});
check('public surfaces do not expose legacy private bundle',()=>{for(const p of ['bronuvannia/index.html','komplekty/index.html','pidbir/index.html','assets/public-quiz.js','assets/public-catalog.js','config/vacleaner.json'])assert.ok(!read(p).includes('puzzi_jimmy_abir'),p)});
function testDb(missing){
  const db=database();
  db.tables.vacleaner_settings.push({key:'catalog',value:structuredClone(catalog)});
  db.tables.vacleaner_inventory=[...Object.keys(item.resources),'jimmy'].map(resource_code=>({resource_code,capacity:resource_code===missing?0:2,active:true}));
  return db;
}
const customer={...input,productCode:code,action:'create',source:'instagram',startDate:'2026-12-22',returnDate:'2026-12-23',pickupTime:'09:00',returnTime:'09:00',fulfillment:'pickup',deliveryOutboundMethod:'pickup',deliveryReturnMethod:'return_to_location',clientRequestId:requestId};
for(const variant of variants){
  const label=variant.split('/').at(-1);
  {
    const db=testDb(),call=handler(variant,db);
    db.tables.vacleaner_bookings.push({id:'exact-fixture',status:'confirmed',start_date:'2026-12-28',return_date:'2026-12-29',start_at:'2026-12-28T16:00:00Z',end_at:'2026-12-29T16:00:00Z',pickup_window:'morning',return_window:'morning',vacleaner_booking_resources:[{resource_code:'puzzi',quantity:1}]});
    const cal=await call({action:'calendar',from:'2026-12-29',days:7});
    check(label+' exact admin morning one remaining, evening two remaining',()=>{assert.equal(cal.status,200);assert.equal(cal.body.days[0].resources.puzzi.morning,1);assert.equal(cal.body.days[0].resources.puzzi.evening,2);});
  }

  for(const [startDate,returnDate,returnTime,base,deposit,nozzles] of [
    ['2026-12-22','2026-12-23','09:00',1700,2000,true],
    ['2026-12-26','2026-12-27','09:00',1800,2000,false],
    ['2026-12-26','2026-12-27','18:00',2900,3000,false],
  ]){
    const db=testDb(), call=handler(variant,db);
    const req={...customer,startDate,returnDate,returnTime,selectedExtras:nozzles?['premium_sc2']:[]};
    const response=await call(req);
    check(label+' real handler create '+startDate+' '+returnTime,()=>{
      assert.equal(response.status,201,JSON.stringify(response.body));
      const b=response.body.booking;
      assert.equal(b.base_amount,base);assert.equal(b.deposit_amount,deposit);
      assert.equal(b.prepayment_amount,200);assert.equal(b.delivery_amount,0);assert.equal(b.extras_amount,nozzles?200:0);
      assert.equal(b.total_amount,base+(nozzles?200:0));
      assert.deepEqual(Object.fromEntries(db.reservations[0].p_resources.map(({resource_code,quantity})=>[resource_code,quantity])),item.resources);
      assert.equal(b.product_label,item.label);
      assert.equal(b.extras?.gifts?.home_reset??null,null);
    });
    const reread=await call({action:'list'});
    const repeat=await call(req);
    check(label+' readback and idempotent retry',()=>{
      assert.equal(reread.body.bookings[0].base_amount,base);assert.equal(repeat.body.idempotent,true);assert.equal(db.tables.vacleaner_bookings.length,1);assert.equal(db.reservations.length,1);
    });
  }
  // Exact edit/calendar/return lifecycle with one saved booking; completion allocation is immutable.
  {
    const db=testDb(),call=handler(variant,db);
    const created=await call({...customer,prepaymentPaid:true});
    assert.equal(created.status,201,JSON.stringify(created.body));
    const bid=created.body.booking.id;
    const edited=await call({...customer,action:'edit',bookingId:bid,startDate:'2026-12-26',returnDate:'2026-12-27',prepaymentPaid:true});
    check(label+' edit retains all resources, recalculates weekend price, no duplicate',()=>{
      assert.equal(edited.status,200,JSON.stringify(edited.body));
      assert.equal(edited.body.booking.base_amount,1800);assert.equal(edited.body.booking.deposit_amount,2000);
      assert.equal(db.tables.vacleaner_bookings.length,1);
      assert.deepEqual(Object.fromEntries(db.reservations.at(-1).p_resources.map(({resource_code,quantity})=>[resource_code,quantity])),item.resources);
    });
    const cal=await call({action:'calendar',from:'2026-12-26',days:7});
    check(label+' calendar subtracts exactly three occupied units, not Jimmy',()=>{
      assert.equal(cal.status,200);
      const r=cal.body.days[0].resources;
      for(const x of ['puzzi','sc2','abir'])assert.equal(r[x].morning,1,x);
      assert.equal(r.jimmy.morning,2);assert.equal(cal.body.days[1].resources.abir.morning,1);
    });
    const admin=read('assets/admin-v250.js');
    const recalc=admin.slice(admin.indexOf('function recalcCalendarSlots('),admin.indexOf('\n',admin.indexOf('function recalcCalendarSlots(')));
    const browserCal=vm.runInNewContext(recalc+'; recalcCalendarSlots',{CORE:core,getSlots:()=>core.slots})(
      [{date:'2026-12-26',resources:Object.fromEntries(['puzzi','sc2','abir','jimmy'].map(x=>[x,{capacity:2}]))}],db.tables.vacleaner_bookings
    )[0].resources;
    check(label+' client calendar readback subtracts the same three units',()=>{
      for(const x of ['puzzi','sc2','abir'])assert.equal(browserCal[x].morning,1,x);
      assert.equal(browserCal.jimmy.morning,2);
    });
    // Return/finish uses the identical stored booking. The real handler calculates settlement.
    const saved=db.tables.vacleaner_bookings[0];
    saved.status='issued';saved.deposit_paid=true;saved.prepayment_paid=true;
    const finance=await call({action:'save_finance',bookingId:bid,usedPackets:3,storyMention:false});
    check(label+' finance keeps rental separate from chemistry and deposit',()=>{
      assert.equal(finance.status,200,JSON.stringify(finance.body));assert.equal(finance.body.booking.base_amount,1800);
      assert.equal(finance.body.finance.chemistryAmount,150);assert.equal(finance.body.finance.totalAmount,1950);
      assert.equal(finance.body.finance.securityDeposit,2000);assert.equal(finance.body.finance.prepaymentAmount,200);
    });
    const done=await call({action:'save_deposit_return',bookingId:bid,returned:true,settlementConfirmed:true,refundPaid:true,duePaid:true});
    check(label+' completion freezes exactly three equipment revenue allocations',()=>{
      assert.equal(done.status,200,JSON.stringify(done.body));
      const b=done.body.booking,a=b.extras.equipment_revenue_allocation;
      assert.equal(b.status,'completed');assert.equal(a.rental_amount,1800);
      assert.deepEqual(Object.keys(a.amounts).sort(),['abir','puzzi','sc2']);
      assert.equal(Object.values(a.amounts).reduce((x,y)=>x+y,0),1800);
      assert.equal(b.total_amount,1950);
    });
    const before=structuredClone(db.tables.vacleaner_bookings[0]);
    // Changing catalogue rates does not rewrite completed booking history or allocation.
    Object.assign(db.tables.vacleaner_settings[0].value.products[code],{weekday:1750,weekend:1850,saturdaySunday:2950});
    const history=await call({action:'list'});
    check(label+' completed readback retains saved amount/resource/label',()=>{
      assert.deepEqual(history.body.bookings[0],before);assert.deepEqual(db.tables.vacleaner_bookings[0],before);
    });
    const fresh=await call({...customer,clientRequestId:crypto.randomUUID(),startDate:'2027-01-02',returnDate:'2027-01-03',returnTime:'18:00'});
    check(label+' changed tariffs apply to new booking only',()=>{
      assert.equal(fresh.status,201,JSON.stringify(fresh.body));assert.equal(fresh.body.booking.base_amount,2950);assert.deepEqual(db.tables.vacleaner_bookings[0],before);
    });
  }
  // Existing Stories policy applies to Premium Clean through generic Puzzi resource and raw price.
  {
    const db=testDb(),call=handler(variant,db);
    const created=await call({...customer,prepaymentPaid:true});
    assert.equal(created.status,201);
    const bid=created.body.booking.id;
    db.tables.vacleaner_bookings[0].status='issued';
    const run=async(choice,expectedFree,expectedChemistry)=>{
      const r=await call({action:'save_finance',bookingId:bid,usedPackets:3,storyMention:true,storyGiftChoice:choice});
      assert.equal(r.status,200,JSON.stringify(r.body));
      const b=r.body.booking;
      assert.equal(b.extras.gifts.story.choice,choice);
      assert.equal(b.extras.gifts.story.mention,true);
      assert.equal(b.extras.gifts.home_reset??null,null);
      assert.equal(b.extras.chemistry.free_packets,expectedFree);
      assert.equal(r.body.finance.freePackets,expectedFree);
      assert.equal(r.body.finance.chemistryAmount,expectedChemistry);
      assert.equal(r.body.finance.totalAmount,1700+expectedChemistry);
      assert.equal(db.tables.vacleaner_bookings.length,1);
    };
    await run('chemistry2',2,50); await run('chemistry2',2,50);
    await run('diffuser50',0,150);await run('diffuser50',0,150);
    check(label+' Stories exclusive gift: two free portions OR diffuser, repeat idempotent',()=>assert.equal(db.tables.vacleaner_bookings[0].extras.gifts.story.choice,'diffuser50'));
    const saved=await call({action:'list'});assert.equal(saved.body.bookings[0].extras.gifts.story.choice,'diffuser50');
    // Catalog edits don't change eligibility of a historical booking, which uses snapshot base.
    Object.assign(db.tables.vacleaner_settings[0].value.products[code],{weekday:900,weekend:900,saturdaySunday:1000});
    await run('chemistry2',2,50);
    check(label+' Stories saved base retains gift eligibility after tariff edit',()=>assert.equal(db.tables.vacleaner_bookings[0].extras.base_before_discount,1700));
  }
  for(const resource of Object.keys(item.resources)){
    const db=testDb(resource),call=handler(variant,db),result=await call(customer);
    check(label+' rejects unavailable '+resource,()=>{assert.equal(result.status,409);assert.equal(result.body.error,'inventory_conflict');assert.equal(db.tables.vacleaner_bookings.length,0)});
  }
  const db=testDb(),call=handler(variant,db);
  const forbidden=await call(customer,'bad-token');
  check(label+' blocks unauthorized create',()=>{assert.equal(forbidden.status,401);assert.equal(db.tables.vacleaner_bookings.length,0)});
}
// Execute direct public route on real handler; mock only rate-limit and catalog reads.
for(const path of ['supabase/functions/vacleaner-booking-v5/index.ts','supabase/functions/vacleaner-booking-v5/index.deploy.js']){
  let serve;let source=read(path);
  if(path.endsWith('.ts'))source=stripTypeScriptTypes(source,{mode:'transform'});
  source=source.replace(/^import [\s\S]*?;\r?\n/gm,'');
  const inactive=structuredClone(catalog);inactive.products[code].adminOnly=true;
  const reads=[], db={
    rpc:async(name)=>{assert.equal(name,'consume_public_endpoint_rate_limit');return{data:true,error:null}},
    from(name){reads.push(name);assert.equal(name,'vacleaner_settings');return{select(){return this},in(){return Promise.resolve({data:[{key:'catalog',value:structuredClone(inactive)}]})}}}
  };
  vm.runInNewContext(source,{...edgeConfig,structuredClone,crypto,TextEncoder,Request,Response,URL,createClient:()=>db,
    Deno:{env:{get:key=>key==='SUPABASE_URL'?'https://example.invalid':'fixture-only'},serve:fn=>serve=fn},
    fetch:()=>{throw Error('network forbidden')},console});
  for(const action of ['availability','promo_lookup','create']){
    const res=await serve(new Request('https://example.invalid/functions/v1/vacleaner-booking-v5',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,productCode:code,startDate:'2026-12-22',returnDate:'2026-12-23'})}));
    const body=await res.json();
    check(path.split('/').at(-1)+' denies direct public '+action,()=>{assert.equal(res.status,400,JSON.stringify(body));assert.equal(body.error,'invalid_product')});
  }
  assert.ok(reads.every(name=>name==='vacleaner_settings'));
}
console.log('PASS '+passes+' admin bundle checks; SQL structure check; independent PostgreSQL scenario suite runs separately.');

for (const ext of ['ts','deploy.js']) {
  const file='supabase/functions/vacleaner-settings/index.'+ext;
  const configModule=await import('../supabase/functions/vacleaner-settings/config.ts');
  let saved=structuredClone(catalog), writes=0, serve;
  saved.products.puzzi_sc2_abir.adminOnly=true;
  const db={auth:{getUser:async token=>({data:{user:token==='owner'?{id:'owner'}:token==='other'?{id:'other'}:null}})},from(name){
    const q={select(){return q},in(){return q},eq(k,v){q.user=v;return q},maybeSingle(){return Promise.resolve({data:q.user==='owner'?{user_id:'owner'}:null})},
      upsert(rows){writes++; saved=structuredClone(rows.find(r=>r.key==='catalog').value);return Promise.resolve({error:null})},
      then(resolve){resolve({data:[{key:'catalog',value:saved}]})}};
    return q;
  }};
  let code=read(file);
  if(ext==='ts')code=stripTypeScriptTypes(code,{mode:'transform'});
  code=code.replace(/^import [\s\S]*?;\r?\n/gm,'');
  vm.runInNewContext(code,{...configModule,structuredClone,Request,Response,URL,createClient:()=>db,Deno:{env:{get:()=>'dummy'},serve:x=>{serve=x}}});
  const call=async(method,token,body,scope='')=>{const r=await serve(new Request('https://example.invalid/settings'+scope,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));return {status:r.status,body:await r.json()}};
  for(const token of ['', 'other','untrusted']){
    const r=await call('GET',token);assert.equal(r.status,200);assert.equal(r.body.catalog.products.puzzi_sc2_abir,undefined);assert.ok(!r.body.catalog.extras.premium_nozzles.requires.includes('puzzi_sc2_abir'));
  }
  for(const [token,status] of [['',401],['untrusted',401],['other',403]]) {
    const r=await call('GET',token,undefined,'?scope=admin');assert.equal(r.status,status);assert.equal(r.body.catalog,undefined);
  }
  saved.products.puzzi_sc2_abir.adminOnly=false;
  const strictOwner=await call('GET','owner',undefined,'?scope=admin');assert.equal(strictOwner.body.settingsScope,'admin');
  assert.equal(strictOwner.body.catalog.products.puzzi_sc2_abir.saturdaySunday,2900);
  const ownerGet=await call('GET','owner');assert.equal(ownerGet.body.catalog.products.puzzi_sc2_abir.saturdaySunday,2900);
  const changed=structuredClone(ownerGet.body.catalog);
  Object.assign(changed.products.puzzi_sc2_abir,{weekday:1750,weekend:1850,saturdaySunday:2950,resources:{jimmy:1},adminOnly:true});
  assert.equal((await call('POST','other',{catalog:changed})).status,403);assert.equal(writes,0);
  const post=await call('POST','owner',{catalog:changed});assert.equal(post.status,200);assert.equal(writes,1);
  const reread=(await call('GET','owner')).body.catalog;
  const updated=reread.products.puzzi_sc2_abir;
  assert.deepEqual(updated.resources,{puzzi:1,sc2:1,abir:1}); assert.equal(updated.adminOnly,false);
  assert.deepEqual([updated.weekday,updated.weekend,updated.saturdaySunday],[1750,1850,2950]);
  const invalid=structuredClone(reread);invalid.products.puzzi_sc2_abir.saturdaySunday=-1;
  assert.equal((await call('POST','owner',{catalog:invalid})).status,400);assert.equal(writes,1);
  assert.equal((await call('GET','')).body.catalog.products.puzzi_sc2_abir.saturdaySunday,2950);
  assert.equal(edgeConfig.rentalBase(updated,'2026-12-26','2026-12-27','morning','evening'),2950);
  console.log('PASS settings '+ext+' admin auth, editable rates roundtrip, forged metadata removed, invalid prices denied, public catalog activated');
}

// Real browser runtime functions, including adminFetch, injected transport only.
// Optional R1 runtime path supports the independent historical negative control.
{
  const runtime=read(process.env.VA_SETTINGS_RUNTIME||'assets/admin-v250.js');
  const fn=name=>{
    const line=runtime.split('\n').find(s=>s.startsWith('function '+name+'(')||s.startsWith('async function '+name+'('));
    return line||'';
  };
  const policySetter=runtime.match(/function setAdminDeliveryPolicy\([\s\S]*?\n\}/)?.[0]||'';
  const implementations=policySetter+'\n'+['mergeCatalog','getCatalog','saveCatalogLocal','saveGlobalCatalog','isCompleteAdminCatalog','loadGlobalSlots','openCatalogEditor'].map(fn).join('\n')+
    '\n'+runtime.slice(runtime.indexOf('function sessionExpiresSoon('),runtime.indexOf('async function invokeAt('));
  const custom=structuredClone(catalog);
  Object.assign(custom.products[code],{weekday:1950,weekend:2050,saturdaySunday:3450});
  const publicCatalog=structuredClone(before);
  const strict={settingsScope:'admin',catalog:custom,slots:core.slots,depositRules:core.depositRules,deliveryPricing:core.deliveryPricing};
  const store=new Map([['vacleaner_catalog',JSON.stringify(custom)]]);
  const snapshot=()=>store.get('vacleaner_catalog');
  let session,mode,events=[],saved=[],messages=[],fields={},modalCount=0,form;
  const localStorage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)};
  const response=(status,value)=>new Response(JSON.stringify(value),{status});
  const sandbox={CORE:core,DEFAULT_CATALOG:catalog,testDeliveryPolicy:null,Event,document:{dispatchEvent:()=>{}},deliveryFuelReadGeneration:0,clearDeliveryFuelEvidence(){},acceptDeliveryFuelEvidence(){},beginDeliveryFuelWrite:()=>()=>{},KEY:'fixture-only',SETTINGS_API:'https://example.invalid/settings',localStorage,structuredClone,
    getSession:()=>session,sessionEnded:()=>new Error('session ended'),refresh:async()=>{events.push('refresh');if(mode==='refresh-fail')throw Error('refresh failed');session={access_token:'fresh'};return session},
    saveSlots:()=>events.push('slots'),saveDepositRulesLocal:()=>events.push('deposit'),saveDeliveryPricingLocal:()=>events.push('delivery'),saveEquipmentBaselinesLocal:()=>events.push('baselines'),
    fetch:async(url,opt)=>{events.push([url,opt.headers?.Authorization]);if(opt.method==='POST'){saved.push(JSON.parse(opt.body));return response(200,{catalog:JSON.parse(opt.body).catalog})}
      if(mode==='network')throw Error('network unavailable');
      if(mode==='public')return response(200,{catalog:publicCatalog,slots:core.slots,depositRules:core.depositRules});
      if(mode==='partial')return response(200,{...strict,catalog:{...custom,products:{...custom.products,[code]:{...custom.products[code],weekend:undefined}}}});
      if(mode==='forbidden')return response(403,{error:'forbidden'});
      if(mode==='unauthorized'&&session.access_token!=='fresh')return response(401,{error:'unauthorized'});
      return response(200,strict)
    },
    settingsSaveErrorMessage:v=>v, h:x=>x,adminProductLabel:(k,v)=>v,
    priceField:(label,key,value)=>{fields[key]=value;return ''},
    modal:()=>{modalCount++},$:()=>form,FormData:class{get(key){return fields[key]}},toast:v=>messages.push(v),closeLayer(){},renderEquipment(){}};
  vm.runInNewContext('let catalogReadReady=false;'+implementations+';globalThis.api={loadGlobalSlots,saveGlobalCatalog,openCatalogEditor,getCatalog}',sandbox);
  for(const failure of ['public','partial','network','forbidden','refresh-fail']){
    mode=failure;session={access_token:'old',...(failure==='refresh-fail'?{expires_at:1}:{})};events=[];saved=[];modalCount=0;
    const previous=snapshot();
    const readResult=await sandbox.api.loadGlobalSlots();
    assert.equal(snapshot(),previous,'failed read keeps exact cache: '+failure);
    assert.equal(readResult,false,'unprotected/partial reads are rejected: '+failure);
    await assert.rejects(sandbox.api.saveGlobalCatalog(publicCatalog));assert.equal(saved.length,0);
    await sandbox.api.openCatalogEditor();assert.equal(modalCount,0);
    assert.equal(events.includes('slots'),false);
    console.log('PASS browser admin cache and price editor fail closed: '+failure);
  }
  mode='unauthorized';session={access_token:'expired'};events=[];saved=[];modalCount=0;fields={};form={querySelector:()=>({disabled:false})};
  assert.equal(await sandbox.api.loadGlobalSlots(),true);
  assert.equal(events.filter(e=>e==='refresh').length,1);
  assert.equal(events[0][0],'https://example.invalid/settings?scope=admin');
  assert.deepEqual(events.filter(Array.isArray).map(e=>e[1]),['Bearer expired','Bearer fresh']);
  await sandbox.api.openCatalogEditor();assert.equal(modalCount,1);
  assert.deepEqual([fields[code+'_weekday'],fields[code+'_weekend'],fields[code+'_ss']],[1950,2050,3450]);
  fields.puzzi_weekday=751;
  await form.onsubmit({preventDefault(){}});
  assert.equal(saved.length,1);
  assert.deepEqual([saved[0].catalog.products[code].weekday,saved[0].catalog.products[code].weekend,saved[0].catalog.products[code].saturdaySunday],[1950,2050,3450]);
  assert.equal(saved[0].catalog.products.puzzi.weekday,751);
  console.log('PASS browser 401 refresh then unrelated price edit preserves all three Premium Clean rates');
}

// Catalog changes must never silently alter an existing booking on a non-price edit.
// Real create/edit handlers, exact TS + deploy JS; --source= also permits R3 negative control.
for(const variant of variants){
  const name=variant.split('/').at(-1);
  const db=testDb(),call=handler(variant,db);
  const request={...customer,prepaymentPaid:true,selectedExtras:['premium_sc2']};
  const created=await call(request);assert.equal(created.status,201,JSON.stringify(created.body));
  const bid=created.body.booking.id,beforeEdit=structuredClone(created.body.booking);
  assert.equal(beforeEdit.base_amount,1700);assert.equal(beforeEdit.total_amount,1900);
  const live=db.tables.vacleaner_settings[0].value;
  Object.assign(live.products[code],{weekday:1750,weekend:1850,saturdaySunday:2950});
  live.extras.premium_nozzles.price=250;
  const edit=async patch=>{const r=await call({...request,action:'edit',bookingId:bid,...patch});assert.equal(r.status,200,JSON.stringify(r.body));return r.body.booking};
  const note=await edit({adminNote:'Тільки внутрішня примітка'});
  check(name+' existing Premium Clean amount/discount/extra/deposit/prepayment frozen on note-only edit, despite live catalog and CRM loyalty updates',()=>{
    assert.equal(note.admin_note,'Тільки внутрішня примітка');assert.equal(note.base_amount,1700);assert.equal(note.total_amount,1900);
    for(const key of ['deposit_amount','prepayment_amount','prepayment_paid','status','extras_amount','delivery_amount'])assert.equal(note[key],beforeEdit[key],key);
    for(const key of ['base_before_discount','selected_items','discount','loyalty','manual_discount'])assert.deepEqual(note.extras[key],beforeEdit.extras[key],key);
  });
  const changedCRM=await edit({adminNote:'Примітка після пошуку клієнта',loyaltyPercent:10,loyaltyLevel:'VIP',completedOrders:99});
  assert.equal(changedCRM.base_amount,1700);assert.deepEqual(changedCRM.extras.loyalty,beforeEdit.extras.loyalty);
  const manual=await edit({manualDiscountType:'percent',manualDiscountValue:10,manualDiscountReason:'Домовленість'});
  check(name+' explicit manual discount applies to booked raw 1700, not new catalog 1750',()=>{
    assert.equal(manual.base_amount,1530);assert.equal(manual.total_amount,1730);assert.equal(manual.extras.base_before_discount,1700);
    assert.equal(manual.extras.manual_discount.value,10);
  });
  const extras=await edit({selectedExtras:['premium_sc2','odour_zero']});
  check(name+' explicit extra changes use current tariff for new item only, retaining paid nozzle and rental',()=>{
    assert.equal(extras.base_amount,1530);assert.equal(extras.extras_amount,450);assert.equal(extras.total_amount,1980);
  });
  // Existing financial extras are not part of the selected extras editor.
  const financeDb=testDb(),financeCall=handler(variant,financeDb);
  const financeCreated=await financeCall(request);assert.equal(financeCreated.status,201);
  const financeRow=financeDb.tables.vacleaner_bookings[0];
  Object.assign(financeRow,{extras_amount:350,total_amount:2050});
  financeRow.extras.manual_charge={amount:150,reason:'Fixture'};
  const editedFinance=await financeCall({...request,action:'edit',bookingId:financeRow.id,selectedExtras:['odour_zero']});
  check(name+' changing selected extras preserves separately saved manual finance charge',()=>{
    assert.equal(editedFinance.status,200);assert.equal(editedFinance.body.booking.extras_amount,400);assert.equal(editedFinance.body.booking.extras.selected_items_amount,250);
    assert.equal(editedFinance.body.booking.total_amount,2100);assert.equal(editedFinance.body.booking.extras.manual_charge.amount,150);
  });
  const date=await edit({startDate:'2026-12-26',returnDate:'2026-12-27',selectedExtras:[],manualDiscountType:'none'});
  check(name+' deliberate date change uses live weekend tariff, explicit removed extras/discount and existing reserved deposit',()=>{
    assert.equal(date.base_amount,1850);assert.equal(date.total_amount,1850);assert.equal(date.deposit_amount,beforeEdit.deposit_amount);
  });
  live.products.puzzi.weekday=750;
  const product=await edit({productCode:'puzzi',selectedExtras:[],manualDiscountType:'none'});
  check(name+' deliberate product change uses new product catalog, canonical capacity and no stale extra',()=>{
    assert.equal(product.base_amount,750);assert.equal(product.total_amount,750);assert.deepEqual(product.vacleaner_booking_resources,[{resource_code:'puzzi',quantity:1}]);
    assert.equal(db.tables.vacleaner_bookings.length,1);
  });
  // A direct attach/detach is an explicit discount decision, never a rental tariff reset.
  const promoDb=testDb(),promoCall=handler(variant,promoDb);
  const promoCreated=await promoCall({...request,selectedExtras:[]});assert.equal(promoCreated.status,201);
  const promoBooking=promoCreated.body.booking;
  promoDb.tables.vacleaner_settings[0].value.products[code].weekday=1750;
  promoDb.tables.vacleaner_campaigns=[{id:'fixture-campaign',name:'Synthetic 10%',campaign_type:'personal',status:'active',discount_type:'percent',discount_value:10,usage_limit_per_customer:1}];
  promoDb.tables.vacleaner_promo_codes.push({id:'fixture-code',campaign_id:'fixture-campaign',customer_phone:promoBooking.customer_phone,code:'TEST-10',active:true});
  promoDb.tables.vacleaner_promo_redemptions=[];
  const rpc=promoDb.rpc;promoDb.rpc=async(name,args)=>{
    if(['vacleaner_admin_attach_booking_promo','vacleaner_admin_detach_booking_promo'].includes(name)){
      const row=promoDb.tables.vacleaner_bookings.find(r=>r.id===args.p_booking_id);
      Object.assign(row,{base_amount:args.p_base_amount,total_amount:args.p_total_amount,extras:structuredClone(args.p_extras)});
      return{data:null,error:null};
    }
    return rpc(name,args);
  };
  const attached=await promoCall({action:'attach_promo',bookingId:promoBooking.id});
  check(name+' explicit promo attaches to booked 1700 price, never updated catalog',()=>{assert.equal(attached.status,200,JSON.stringify(attached.body));assert.equal(attached.body.booking.base_amount,1530);assert.equal(attached.body.booking.extras.base_before_discount,1700)});
  const detached=await promoCall({action:'detach_promo',bookingId:promoBooking.id});
  check(name+' explicit promo detach restores booked 1700 price',()=>{assert.equal(detached.status,200);assert.equal(detached.body.booking.base_amount,1700)});
  const fresh=await call({...request,clientRequestId:crypto.randomUUID()});
  assert.equal(fresh.status,201);assert.equal(fresh.body.booking.base_amount,1750);assert.equal(fresh.body.booking.total_amount,2000);
  // Legacy saved booking, where the original gross snapshot was absent.
  const classic=testDb(),legacyCall=handler(variant,classic),legacyReq={...request,productCode:'puzzi',selectedExtras:[],manualDiscountType:'fixed',manualDiscountValue:100,manualDiscountReason:'Домовленість'};
  const legacyCreated=await legacyCall(legacyReq);assert.equal(legacyCreated.status,201);
  const legacyRow=classic.tables.vacleaner_bookings[0],legacyNet=legacyRow.base_amount;
  delete legacyRow.extras.base_before_discount;
  classic.tables.vacleaner_settings[0].value.products.puzzi.weekday=850;
  const legacy=await legacyCall({...legacyReq,action:'edit',bookingId:legacyRow.id,adminNote:'Legacy note'});
  check(name+' old single-equipment booking uses saved base plus discount fallback, never live price',()=>{
    assert.equal(legacy.status,200);assert.equal(legacy.body.booking.base_amount,legacyNet);assert.equal(legacy.body.booking.total_amount,legacyNet);
    assert.equal(legacy.body.booking.extras.base_before_discount,legacyNet+100);assert.equal(legacy.body.booking.admin_note,'Legacy note');
  });
  const sameWindow=await legacyCall({...legacyReq,action:'edit',bookingId:legacyRow.id,pickupTime:'10:00',adminNote:'Змінено час у тому ж слоті'});
  check(name+' exact time inside same tariff slot keeps booked rate',()=>{assert.equal(sameWindow.status,200);assert.equal(sameWindow.body.booking.base_amount,legacyNet)});
  const slotDb=testDb(),slotCall=handler(variant,slotDb);
  const slotReq={...request,pickupTime:'17:00',returnTime:'18:00',selectedExtras:[]};
  const slotCreated=await slotCall(slotReq);assert.equal(slotCreated.status,201);
  const slotSaved=slotCreated.body.booking;assert.equal(slotSaved.pickup_window,'morning');
  slotDb.tables.vacleaner_settings.push({key:'booking_slots',value:{morningStart:'08:00',morningEnd:'10:00',eveningStart:'16:30',eveningEnd:'20:00'}});
  slotDb.tables.vacleaner_settings[0].value.products[code].weekday=1950;
  const slotEdit=await slotCall({...slotReq,action:'edit',bookingId:slotSaved.id,adminNote:'Слоти змінилися глобально'});
  check(name+' unchanged exact clocks survive a global slot boundary update without moving the reservation or rate',()=>{
    assert.equal(slotEdit.status,200);assert.equal(slotEdit.body.booking.pickup_window,slotSaved.pickup_window);
    assert.equal(slotEdit.body.booking.return_window,slotSaved.return_window);assert.equal(slotEdit.body.booking.base_amount,slotSaved.base_amount);
    assert.deepEqual(slotEdit.body.booking.extras.slot_config,slotSaved.extras.slot_config);
  });
}
{
  const runtime=read('assets/admin-v250.js');
  const functions=['rawRentalBase','bookingEditTariffWindows','bookingRentalTermsMatch','bookingEditDiscountDecision','storedManualDiscount','discountDecision'].map(name=>runtime.split('\n').find(s=>s.startsWith('function '+name+'(')));
  const live=structuredClone(catalog);Object.assign(live.products[code],{weekday:1750,weekend:1850});
  const vmContext=vm.createContext({CORE:core,getCatalog:()=>live,normalizePhone:x=>String(x||'')});
  vm.runInContext(functions.join('\n')+';globalThis.preview=bookingEditDiscountDecision',vmContext);
  const row={product_code:code,start_date:'2026-12-22',return_date:'2026-12-23',pickup_window:'morning',return_window:'morning',customer_phone:'+380500000000',base_amount:1700,extras:{base_before_discount:1700,loyalty:{percent:0}}};
  const preview=(manual,dates=[row.start_date,row.return_date])=>vmContext.preview(row,code,...dates,'morning','morning',row.customer_phone,10,null,manual,0);
  check('browser edit preview agrees with saved raw/net amount, explicit discount and changed dates',()=>{
    assert.equal(preview({type:'none',value:0}).baseAmount,1700);
    assert.equal(preview({type:'percent',value:10}).baseAmount,1530);
    assert.equal(preview({type:'none',value:0},['2026-12-26','2026-12-27']).baseAmount,1665);
  });
}
