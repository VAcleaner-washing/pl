import assert from 'node:assert/strict';
import {database,handler,input,variants,requestId} from './helpers/backend-admin-harness.mjs';

for(const file of variants){
  let checks=0;
  for(const [outbound,back,legs,amount] of [
    ['pickup','return_to_location',0,0],['delivery','return_to_location',1,125],
    ['pickup','pickup',1,125],['delivery','pickup',2,250],
  ]){
    const db=database(),call=handler(file,db);
    const body={...input,action:'create',clientRequestId:requestId,deliveryOutboundMethod:outbound,deliveryReturnMethod:back};
    const created=await call(body);assert.equal(created.status,201,JSON.stringify(created.body));
    const booking=created.body.booking,d=booking.extras.delivery;
    assert.deepEqual([d.outbound_method,d.return_method,d.legs,d.factor,d.trip_multiplier,d.amount],[outbound,back,legs,legs/2,legs*2,amount]);
    assert.equal(booking.fulfillment,legs?'delivery':'pickup');
    assert.equal(booking.delivery_amount,amount);assert.equal(booking.base_amount,700);assert.equal(booking.total_amount,700+amount);
    const reloaded=await call({action:'list'});assert.deepEqual(reloaded.body.bookings[0].extras.delivery,d,'reload retains actual saved metadata');
    const retry=await call(body);assert.equal(retry.body.idempotent,true);assert.equal(db.tables.vacleaner_bookings.length,1,'retry must not duplicate');
    const edited=await call({...body,action:'edit',bookingId:booking.id});
    assert.equal(edited.status,200,JSON.stringify(edited.body));assert.deepEqual(edited.body.booking.extras.delivery,d,'edit/reopen keeps the same selection');
    assert.equal(db.reservations[0].p_resources[0].resource_code,'puzzi');
    checks++;
  }
  // Explicit override is a final amount, never halved for the second time.
  {
    const db=database(),call=handler(file,db);
    const result=await call({...input,action:'create',deliveryOutboundMethod:'delivery',deliveryReturnMethod:'return_to_location',deliveryAmountOverride:175});
    assert.equal(result.status,201);assert.equal(result.body.booking.delivery_amount,175);checks++;
  }
  {
    const db=database(),call=handler(file,db);
    const result=await call({...input,action:'create',deliveryAddress:'Супрунівка, Центральна, 1',deliveryAddressVerified:true,deliveryRouteKm:18,deliveryOutboundMethod:'pickup',deliveryReturnMethod:'pickup'});
    assert.equal(result.status,201);assert.equal(result.body.booking.delivery_amount,250,'one-way delivery uses half of the 500 UAH route-zone tariff');
    assert.equal(result.body.booking.extras.delivery.route_km,18);checks++;
  }
  // Existing bookings remain unchanged until explicitly edited; old clients keep
  // saved one-way metadata, actual prepayment, locked deposit and custom amount.
  {
    const db=database(),call=handler(file,db);
    const created=await call({...input,action:'create',prepaymentPaid:true,deliveryOutboundMethod:'delivery',deliveryReturnMethod:'return_to_location',deliveryAmountOverride:175});
    const saved=db.tables.vacleaner_bookings[0];saved.deposit_amount=1500;
    const baseline=structuredClone(saved);
    await call({action:'list'});assert.deepEqual(saved,baseline,'reading cannot rewrite historical bookings');
    const result=await call({...input,action:'edit',bookingId:created.body.booking.id});
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.booking.extras.delivery.return_method,'return_to_location');
    assert.equal(result.body.booking.extras.delivery.trip_multiplier,2);assert.equal(result.body.booking.delivery_amount,175);
    assert.equal(result.body.booking.prepayment_paid,true);assert.equal(result.body.booking.prepayment_amount,200);assert.equal(result.body.booking.deposit_amount,1500);checks++;
    const pickup=await call({...input,action:'edit',bookingId:saved.id,fulfillment:'pickup'});
    assert.equal(pickup.body.booking.extras.delivery.legs,0);assert.equal(pickup.body.booking.delivery_amount,0);checks++;
  }
  {
    const db=database(),call=handler(file,db);
    const created=await call({...input,action:'create',deliveryAddressVerified:true,deliveryRouteKm:6.5,deliveryDistanceSource:'road_city'});
    assert.equal(created.status,201);const saved=db.tables.vacleaner_bookings[0],bookingId=saved.id;
    saved.extras.delivery.route_backfilled_at='2026-12-14T08:00:00Z';
    for(const meta of [{},{deliveryRouteKm:null},{deliveryRouteKm:1.2,deliveryDistanceSource:'estimate_city'}]){
      const edited=await call({...input,...meta,action:'edit',bookingId});assert.equal(edited.status,200,JSON.stringify(edited.body));
      const d=edited.body.booking.extras.delivery;assert.equal(d.route_km,6.5);assert.equal(d.distance_source,'road_city');
      assert.equal(d.route_backfilled_at,'2026-12-14T08:00:00Z');assert.equal(edited.body.booking.delivery_amount,250);checks++;
    }
    const moved=await call({...input,action:'edit',bookingId,deliveryAddress:'Полтава, інша тестова вулиця, 2'});
    assert.equal(moved.status,200);assert.equal(moved.body.booking.extras.delivery.route_km,null);
    assert.equal(moved.body.booking.extras.delivery.distance_source,null);assert.equal(moved.body.booking.extras.delivery.route_backfilled_at,undefined);checks++;
  }
  // Simulate route save after the Edge read but before the atomic edit RPC.
  for(const source of ['road_city','manual_map']){
    const db=database(),call=handler(file,db);
    const created=await call({...input,action:'create'}),bookingId=created.body.booking.id;
    db.beforeEdit(row=>Object.assign(row.extras.delivery,{route_km:8.7,distance_source:source,pricing_distance_km:0,route_backfilled_at:'2026-12-14T08:01:00Z'}));
    const edited=await call({...input,action:'edit',bookingId,deliveryRouteKm:2,deliveryDistanceSource:'road_city'});
    assert.equal(edited.status,200,JSON.stringify(edited.body));
    assert.equal(edited.body.booking.extras.delivery.route_km,8.7);
    assert.equal(edited.body.booking.extras.delivery.distance_source,source);
    assert.equal(edited.body.booking.extras.delivery.route_backfilled_at,'2026-12-14T08:01:00Z');
    assert.equal(edited.body.booking.delivery_amount,250);checks++;
  }
  {
    const db=database(),call=handler(file,db),created=await call({...input,action:'create'}),bookingId=created.body.booking.id;
    db.beforeEdit(row=>Object.assign(row.extras.delivery,{route_km:8.7,distance_source:'road_city',pricing_distance_km:0}));
    const edited=await call({...input,action:'edit',bookingId,deliveryAddress:'Полтава, інша тестова вулиця, 2'});
    assert.equal(edited.status,200,JSON.stringify(edited.body));assert.equal(edited.body.booking.extras.delivery.route_km,null);checks++;
    db.beforeEdit(row=>{row.admin_note='concurrent'});
    const conflicted=await call({...input,action:'edit',bookingId});
    assert.equal(conflicted.status,409);assert.equal(conflicted.body.error,'booking_edit_conflict');checks++;
  }
  // Server recomputes the quote when explicit directions change.
  {
    const db=database(),call=handler(file,db);
    const created=await call({...input,action:'create',deliveryOutboundMethod:'delivery',deliveryReturnMethod:'pickup'});
    const result=await call({...input,action:'edit',bookingId:created.body.booking.id,deliveryOutboundMethod:'delivery',deliveryReturnMethod:'return_to_location'});
    assert.equal(result.body.booking.delivery_amount,125);assert.equal(result.body.booking.extras.delivery.trip_multiplier,2);checks++;
  }
  {
    const db=database(),call=handler(file,db);
    const denied=await call({...input,action:'create'},'not-a-manager');assert.equal(denied.status,401);assert.equal(db.tables.vacleaner_bookings.length,0);
    db.tables.admin_users=[];const forbidden=await call({...input,action:'create'});assert.equal(forbidden.status,403);checks++;
  }
  {
    const db=database(),call=handler(file,db);db.setConflict(true);
    const result=await call({...input,action:'create'});assert.notEqual(result.status,201);assert.equal(db.tables.vacleaner_bookings.length,0,'failed reservation rolls back new booking');checks++;
    db.tables.vacleaner_inventory[0].capacity=0;const unavailable=await call({...input,action:'create'});assert.equal(unavailable.status,409);assert.equal(unavailable.body.error,'inventory_conflict');checks++;
  }
  // Finance rules use the same HTTP handler and persisted state as logistics.
  {
    const db=database(),call=handler(file,db);
    const created=await call({...input,action:'create'});const saved=db.tables.vacleaner_bookings[0];
    saved.status='issued';saved.deposit_paid=true;saved.deposit_amount=1000;saved.prepayment_paid=true;saved.prepayment_amount=200;
    const result=await call({action:'save_finance',bookingId:created.body.booking.id,usedPackets:10,manualChargeAmount:150,manualChargeReason:'Додаткові години',storyMention:false});
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.booking.extras.chemistry.used_packets,10);assert.equal(result.body.booking.extras.manual_charge.amount,150);
    assert.equal(result.body.booking.total_amount,1600);assert.equal(result.body.booking.delivery_amount,250);checks++;
    const repeat=await call({action:'save_finance',bookingId:saved.id,usedPackets:10,storyMention:false});
    assert.equal(repeat.body.booking.extras.manual_charge.amount,150);assert.equal(repeat.body.booking.total_amount,1600,'issue/finance requests without charge fields preserve the saved fee');checks++;
    for(const status of ['issued','completed']){
      saved.status=status;const before=JSON.stringify(saved);
      const edit=await call({...input,action:'edit',bookingId:saved.id,deliveryOutboundMethod:'pickup',deliveryReturnMethod:'return_to_location'});
      assert.equal(edit.status,409);assert.equal(JSON.stringify(saved),before,`${status} rentals cannot be repriced by the booking editor`);checks++;
    }
  }
  console.log(`PASS ${file}: ${checks} HTTP/persistence scenarios`);
}

// 4424: actual delivery at closing must preserve the original quote and actual direction
// across retries without repricing rental, chemistry, deposit or other fees.
for(const file of variants){
  let checks=0;
  for(const [outbound,back,amount,refund] of [[true,true,250,250],[true,false,125,375],[false,true,125,375],[false,false,0,500]]){
    const db=database(),call=handler(file,db),created=await call({...input,action:'create'}),saved=db.tables.vacleaner_bookings[0];
    Object.assign(saved,{status:'issued',deposit_paid:true,deposit_amount:1000,prepayment_paid:true,prepayment_amount:200});
    const req={action:'save_finance',bookingId:created.body.booking.id,usedPackets:0,storyMention:false,actualDeliveryOutbound:outbound,actualDeliveryReturn:back};
    const result=await call(req);assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.booking.delivery_amount,amount);assert.equal(result.body.booking.total_amount,700+amount);
    assert.equal(result.body.finance.refundAmount,refund);assert.equal(result.body.booking.deposit_amount,1000);
    assert.equal(result.body.booking.extras.delivery.actual.planned.amount,250);
    assert.equal(result.body.booking.extras.delivery.actual.planned.outbound,true);
    assert.equal(result.body.booking.extras.delivery.actual.planned.return,true);
    assert.equal(result.body.booking.extras.delivery.trip_multiplier,(Number(outbound)+Number(back))*2);
    assert.equal(result.body.booking.fulfillment,amount?'delivery':'pickup');
    const repeat=await call(req);assert.equal(repeat.status,200,JSON.stringify(repeat.body));assert.equal(repeat.body.booking.delivery_amount,amount);
    const reload=await call({action:'list'});assert.equal(reload.body.bookings[0].delivery_amount,amount);
    const reset=await call({...req,actualDeliveryOutbound:true,actualDeliveryReturn:true});assert.equal(reset.body.booking.delivery_amount,250,'retry uses original quote');
    const bad=await call({...req,actualDeliveryOutbound:'false'});assert.equal(bad.status,400);
    const tampered=await call({...req,actualDeliveryRoundTripAmount:1});assert.equal(tampered.status,400);
    saved.status='completed';const prior=JSON.stringify(saved);const denied=await call(req);assert.equal(denied.status,409);assert.equal(JSON.stringify(saved),prior);
    checks++;
  }
  // Pickup defaults to no actual delivery, no fabricated price if corrected to delivery.
  {
    const db=database(),call=handler(file,db),created=await call({...input,action:'create',fulfillment:'pickup',deliveryOutboundMethod:'pickup',deliveryReturnMethod:'return_to_location'}),saved=db.tables.vacleaner_bookings[0];
    saved.status='issued';saved.deposit_paid=true;saved.deposit_amount=1000;saved.prepayment_paid=true;
    const req={action:'save_finance',bookingId:created.body.booking.id,usedPackets:0,storyMention:false,actualDeliveryOutbound:false,actualDeliveryReturn:false};
    let r=await call(req);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.booking.delivery_amount,0);
    r=await call({...req,actualDeliveryOutbound:true});assert.equal(r.status,400);assert.equal(r.body.error,'actual_delivery_tariff_required');
    r=await call({...req,actualDeliveryOutbound:true,actualDeliveryRoundTripAmount:350});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.booking.delivery_amount,175);
    checks++;
  }
  // Existing custom one-way charge is a final amount; no second halving.
  {
    const db=database(),call=handler(file,db),created=await call({...input,action:'create',deliveryOutboundMethod:'pickup',deliveryReturnMethod:'pickup',deliveryAmountOverride:175}),saved=db.tables.vacleaner_bookings[0];
    saved.status='issued';saved.deposit_paid=true;saved.deposit_amount=1000;saved.prepayment_paid=true;
    const req={action:'save_finance',bookingId:created.body.booking.id,usedPackets:0,storyMention:false,actualDeliveryOutbound:false,actualDeliveryReturn:true};
    const r=await call(req);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.booking.delivery_amount,175);
    checks++;
  }
  // A stale client confirmation cannot close a differently calculated settlement.
  {
    const db=database(),call=handler(file,db),created=await call({...input,action:'create'}),saved=db.tables.vacleaner_bookings[0];
    Object.assign(saved,{status:'issued',deposit_paid:true,deposit_amount:1000,prepayment_paid:true,prepayment_amount:200});
    const r=await call({action:'save_finance',bookingId:created.body.booking.id,usedPackets:0,storyMention:false,actualDeliveryOutbound:true,actualDeliveryReturn:false});
    assert.equal(r.status,200);assert.equal(r.body.finance.refundAmount,375);
    const before=JSON.stringify(saved);
    const stale=await call({action:'save_deposit_return',bookingId:saved.id,returned:true,settlementConfirmed:true,refundPaid:true,duePaid:false,expectedRefundAmount:250,expectedDueAmount:0});
    assert.equal(stale.status,409);assert.equal(stale.body.error,'settlement_mismatch');assert.equal(JSON.stringify(saved),before);
    const final=await call({action:'save_deposit_return',bookingId:saved.id,returned:true,settlementConfirmed:true,refundPaid:true,duePaid:false,expectedRefundAmount:375,expectedDueAmount:0});
    assert.equal(final.status,200,JSON.stringify(final.body));assert.equal(final.body.booking.status,'completed');assert.equal(final.body.booking.extras.settlement.refund_amount,375);assert.equal(final.body.booking.delivery_amount,125);checks++;
  }
  console.log(`PASS ${file}: ${checks} actual-delivery HTTP/persistence scenarios`);
}
