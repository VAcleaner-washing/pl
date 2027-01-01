import fs from 'node:fs';
const read=f=>fs.readFileSync(f,'utf8'),cfg=JSON.parse(read('config/vacleaner.json'));const checks=[];const ok=(c,l)=>{if(!c)throw new Error(l);checks.push(l)};
const p=cfg.deliveryPricing,z=p.zones||[],admin=read('assets/admin-v250.js'),slots=read('assets/public-booking-slots.js'),settings=read('supabase/functions/vacleaner-settings/index.ts'),booking=read('supabase/functions/vacleaner-booking-v5/index.ts'),adminEdge=read('supabase/functions/vacleaner-admin-bookings-v4/index.ts'),gateway=read('supabase/functions/vacleaner-admin-bookings-v4/index.ts');
ok(cfg.deliveryFee===250&&p.local===250,'local delivery remains 250');
ok(JSON.stringify(z)===JSON.stringify([{maxKm:15,amount:350},{maxKm:20,amount:500},{maxKm:30,amount:700},{maxKm:40,amount:900}]),'route zones are 350/500/700/900');
ok(p.maxRouteKm===40&&p.distanceBasis==='route_one_way','route basis and 40 km agreement threshold');
ok(p.fuel?.petrolPerL===83&&p.fuel?.lpgPerL===45&&p.fuel?.consumptionL100===7&&p.fuel?.tripMultiplier===4,'fuel economics defaults');
ok(['Полтава','Розсошенці','Щербані','Горбанівка'].every(x=>p.localSettlements.includes(x)),'local settlements preserved');
ok(admin.includes('deliveryZone15')&&admin.includes('deliveryZone40')&&admin.includes('fuelPetrol')&&admin.includes('fuelLpg')&&admin.includes('fuelConsumption'),'admin exposes tariff and fuel controls');
ok(!admin.includes('deliveryEconomicsMarkup')&&admin.includes('recentDeliverySample(30'),'single active delivery analytics uses the 30-delivery sample');
ok(slots.includes('const distance=meta.routeKm==null?NaN:Number(meta.routeKm)')&&slots.includes("zone:'route_zone'"),'public browser prices by one-way route distance');
ok(booking.includes('body.deliveryRouteKm ?? body.deliveryDistanceKm')&&booking.includes('pricing.zones'),'public backend uses route-zone pricing');
ok(booking.includes('finalRouteKm ?? finalDistanceKm'),'authoritative public quote prices by route distance');
ok(adminEdge.includes('body.deliveryRouteKm ?? body.deliveryDistanceKm')&&adminEdge.includes('pricing.zones'),'admin backend uses route-zone pricing');
ok(!gateway.includes('PER_KM')&&!gateway.includes('BASE_OUTSIDE'),'admin gateway no longer has a duplicate hard-coded tariff engine');
ok(settings.includes('source?.zones')&&settings.includes('petrolPerL')&&settings.includes('consumptionL100'),'settings API persists zones and fuel economics');
console.log(`Delivery settings checks passed: ${checks.length}`);

const { normalizeDeliveryZones, quoteDeliveryZones } = await import('../config/delivery-zones.mjs');
const policy = cfg.deliveryZonesV2;
const snapshot = structuredClone(policy);
const road = routeKm => ({ verified: true, distanceSource: 'road_city', routeKm });
for (const [km, amount] of [[4,250],[4.1,300],[6,300],[6.1,350],[8,350],[8.1,400],[10,400],[10.1,500],[15,500],[15.1,null],
  [3,250],[5.5,300],[6.5,350],[8.2,400],[14,500],[11.9,500],[9.2,400],[4.04,250],[4.05,300]]) {
  ok(quoteDeliveryZones(policy,road(km),2,policy).amount===amount,'v2 boundary or fixture at '+km);
}
for(const services of [0,1,2])ok(quoteDeliveryZones(policy,road(7),services,policy).amount===175*services,'direction count '+services);
for(const route of [null, {routeKm: 3}, {...road(3),verified:false}, {...road(3),distanceSource:'estimate_city'},road('3'),road(-1),road(Infinity)]) {
  const quote=quoteDeliveryZones(policy,route,2,policy);
  ok(quote.quoteRequired&&quote.amount===null,'unsupported route evidence requires agreement');
}
for(const change of [x=>x.zones.pop(),x=>x.zones[1].maxKm=4,x=>x.zones[0].maxKm=4.05,x=>x.zones[4].maxKm=20,x=>x.zones[0].amount='250',
  x=>x.zones[0].amount=249,x=>x.zones[0].amount=-1,x=>x.zones[0].amount=250.5,x=>x.zones[1].id='green',x=>x.policyVersion=1]) {
  const invalid=structuredClone(policy);
  change(invalid);
  ok(normalizeDeliveryZones(invalid,policy)===null&&quoteDeliveryZones(invalid,road(3),2,policy).amount===null,'invalid policy fails closed');
}
ok(JSON.stringify(policy)===JSON.stringify(snapshot),'input policy unchanged');
const { runInNewContext } = await import('node:vm');
const browserContext = {window:{}};
runInNewContext(read('assets/vacleaner-core.js'), browserContext);
const { quoteDeliveryZones: browserQuote } = browserContext.window.VACLEANER_CORE;
for (const dir of ['vacleaner-booking-v5','vacleaner-admin-bookings-v4']) {
  const { quoteDeliveryZones: edgeQuote } = await import('../supabase/functions/'+dir+'/config.deploy.js');
  for (let tenths=0;tenths<=155;tenths++) {
    const route=road(tenths/10);
    ok(JSON.stringify(browserQuote(policy,route,1,policy))===JSON.stringify(edgeQuote(policy,route,1,policy)), 'generated pricing parity');
  }
}
const { returnDeliveryQuote } = await import('../supabase/functions/vacleaner-admin-bookings-v4/settlement.mjs');
const bookingV2={fulfillment:'delivery',delivery_amount:301,extras:{delivery:{tariff_version:2,zone:'green',round_trip_amount:301}}};
const oneWay=returnDeliveryQuote(bookingV2,true,false);
ok(oneWay.ok&&oneWay.amount===151&&oneWay.fullAmount===301,'return rounds from agreed full-cycle amount');
const changedBooking={...bookingV2,delivery_amount:151,extras:{delivery:{...bookingV2.extras.delivery,actual:oneWay.actual}}};
ok(returnDeliveryQuote(changedBooking,true,true).amount===301,'second return update uses original full-cycle amount');
ok(returnDeliveryQuote(changedBooking,false,false).amount===0,'actual pickup has zero delivery fee');
const noRate={fulfillment:'delivery',delivery_amount:151,extras:{delivery:{tariff_version:2,outbound_method:'delivery',return_method:'return_to_location'}}};
ok(returnDeliveryQuote(noRate,true,true).error==='actual_delivery_tariff_required','incomplete v2 snapshot requires manual rate');
console.log('R1 delivery policy, generated parity and saved-rate checks passed');

const { estimateDeliveryFuel } = await import('../config/delivery-zones.mjs');
const fuel = { petrolPerL: 80, lpgPerL: 55, consumptionL100: 7.5, cityCars: [
  {id:'vadym',consumptionL100:12},{id:'anna',consumptionL100:10},
] };
for (const [vehicle, expected] of [['vadym',[154,230,307,384,576]],['anna',[88,132,176,220,330]]]) {
  const calculated = [4,6,8,10,15].map(routeKm=>estimateDeliveryFuel({routeKm,outsideKm:0},2,vehicle,fuel).fuelCost);
  ok(JSON.stringify(calculated)===JSON.stringify(expected),'owner fuel examples for '+vehicle);
}
ok(estimateDeliveryFuel({routeKm:14,outsideKm:5},1,'anna',fuel).fuelCost===140,'mixed city and road consumption');
ok(estimateDeliveryFuel(null,1,'anna',fuel)===null,'missing mileage remains unknown');

// Retain the already-reviewed exact-clock reservation correction in legacy v3
// while rejecting v2 mutations by older clients. Keep rental extension's
// settlement helpers byte-identical with the canonical v4 shared module.
const v3=read('supabase/functions/vacleaner-admin-bookings-v3/index.ts');
ok(v3.includes('peakReservedExact(active,')&&v3.includes('exactSlotBounds(date, window, slots)'),'legacy v3 preserves exact-clock availability');
ok((v3.match(/admin_client_upgrade_required/g)||[]).length >= 5,'legacy v3 rejects staged and saved v2 booking operations');
const legacy=await import('../supabase/functions/vacleaner-admin-bookings-v3/config.deploy.js');
const sameDay=(date,time)=>legacy.exactClock(date,time);
const busy=[{start_at:'2026-12-28T16:00:00Z',end_at:'2026-12-29T16:00:00Z',
  vacleaner_booking_resources:[{resource_code:'puzzi',quantity:1}]}];
ok(legacy.peakReservedExact(busy,'puzzi',sameDay('2026-12-29','08:00'),sameDay('2026-12-29','10:00'),cfg.slots)===1,
  'legacy v3 does not free the next morning prematurely');
ok(legacy.peakReservedExact(busy,'puzzi',sameDay('2026-12-29','16:00'),sameDay('2026-12-29','20:00'),cfg.slots)===0,
  'legacy v3 permits handoff at exact return time');
ok(read('supabase/functions/vacleaner-extend-rental-v1/settlement.mjs')===read('supabase/functions/vacleaner-admin-bookings-v4/settlement.mjs'),
  'rental extension and v4 settlement modules remain in parity');
const extension=await import('../supabase/functions/vacleaner-extend-rental-v1/settlement.mjs');
ok(extension.returnDeliveryQuote(noRate,true,false).amount===151,'missing full rate still preserves agreed one-way amount');
ok(extension.returnDeliveryQuote(noRate,true,true).error==='actual_delivery_tariff_required','extension shared helpers cannot invent full rate');
console.log('R1 legacy v3 exact-clock and extension settlement compatibility passed');


// Exercise exact functions wired to the actual UI form and serialized payload.
const uiBody=admin.match(/function bookingDeliveryAmountOverride[^\n]+\nfunction bookingDeliveryAmountValid[^\n]+/)[0];
const ui=runInNewContext(uiBody+';({override:bookingDeliveryAmountOverride,valid:bookingDeliveryAmountValid})');
for(const [value,manual,zones,existing,mode,valid,expected] of [
 ['350',false,true,false,'delivery',true,undefined],
 ['',false,true,false,'delivery',true,undefined],
 ['420',true,true,false,'delivery',true,420],
 ['',true,true,false,'delivery',false,undefined],
 ['180',false,false,true,'delivery',true,undefined],
 ['250',false,false,false,'delivery',true,250],
 ['',false,false,false,'delivery',false,undefined],
 ['250',true,true,false,'pickup',true,undefined],
]){
 const input={value,dataset:manual?{manual:'1'}:{}};
 ok(ui.valid(input,zones,existing)===valid,'UI validation '+JSON.stringify([value,manual,zones,existing,mode]));
 ok(ui.override(input,zones,existing,mode)===expected,'UI override '+JSON.stringify([value,manual,zones,existing,mode]));
}

// The actual UI save gate must compare normalized jsonb values, not object-key order.
const savedPolicySource=admin.match(/function confirmedDeliveryZonePolicy\([\s\S]*?\n\}/)[0];
const confirmedPolicy=runInNewContext(savedPolicySource+';confirmedDeliveryZonePolicy');
const next=normalizeDeliveryZones({...policy,zones:policy.zones.map((row,index)=>index===0?{...row,amount:302}:row)},policy);
const readback={zones:next.zones.map(row=>({amount:row.amount,id:row.id,maxKm:row.maxKm})),policyVersion:2};
ok(JSON.stringify(readback)!==JSON.stringify(next),'reordered jsonb reproduces prior false negative');
ok(JSON.stringify(confirmedPolicy(browserContext.window.VACLEANER_CORE,{deliveryPolicy:readback},next,policy))===JSON.stringify(next),'actual UI accepts normalized jsonb readback');
for(const change of [x=>x.zones[0].amount++,x=>x.zones[0].maxKm=3.9,x=>x.zones[0].amount='302',x=>x.zones.pop(),x=>x.zones.reverse(),x=>delete x.policyVersion]) {
  const invalid=structuredClone(readback); change(invalid);
  ok(confirmedPolicy(browserContext.window.VACLEANER_CORE,{deliveryPolicy:invalid},next,policy)===null,'actual UI rejects different or invalid readback');
}
ok(confirmedPolicy(browserContext.window.VACLEANER_CORE,{},next,policy)===null,'missing policy fails closed');
ok(admin.includes('const confirmedPolicy=confirmedDeliveryZonePolicy(core,result,next,defaults);')&&admin.includes('setAdminDeliveryPolicy(confirmedPolicy);'),'normalized validation wired to submit and state');
const policySetter=admin.match(/function setAdminDeliveryPolicy\([\s\S]*?\n\}/)[0],eventLog=[];
const observed=runInNewContext('let testDeliveryPolicy=null;'+policySetter+';({set:setAdminDeliveryPolicy,get:()=>testDeliveryPolicy})',{document:{dispatchEvent:e=>eventLog.push(e.type)},Event});
observed.set(next);observed.set(structuredClone(next));observed.set({...next,zones:next.zones.map((z,i)=>i?z:{...z,amount:z.amount+1})});
ok(observed.get().zones[0].amount===next.zones[0].amount+1&&eventLog.length===2&&eventLog.every(x=>x==='vacleaner:admin-delivery-policy-changed'),'actual setter stores confirmed policy and invalidates hint only on change');

console.log('R3 jsonb readback: 11/11 checks passed');
