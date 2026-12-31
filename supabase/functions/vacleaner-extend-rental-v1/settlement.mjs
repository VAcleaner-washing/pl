const cleanInt = (value, max = 100000) => Math.max(0, Math.min(max, Math.floor(Number(value) || 0)));

export function productUsesPuzzi(productCode, catalog, defaultCatalog = {}) {
  const product = catalog?.products?.[productCode] || defaultCatalog?.products?.[productCode];
  return Number(product?.resources?.puzzi || 0) > 0;
}

export function selectedExtrasAmount(extras) {
  if (Array.isArray(extras?.selected_items)) {
    return extras.selected_items.reduce((sum, item) => sum + Math.max(0, Number(item?.price || 0)), 0);
  }
  if (!Array.isArray(extras?.items)) return 0;
  return extras.items.reduce((sum, item) => {
    if (!item || ["carpet_chemistry_kit", "story_mention_bonus"].includes(String(item.code || ""))) return sum;
    const amount = item.amount != null
      ? Number(item.amount)
      : item.price != null
        ? Number(item.price)
        : Number(item.unitPrice || 0) * Number(item.quantity || 1);
    return sum + Math.max(0, amount || 0);
  }, 0);
}

export function settlementFromBooking(current, catalog, defaultCatalog = {}) {
  const currentExtras = current?.extras && typeof current.extras === "object" ? current.extras : {};
  const selectedAmount = selectedExtrasAmount(currentExtras);
  const chemistry = currentExtras.chemistry && typeof currentExtras.chemistry === "object" ? currentExtras.chemistry : {};
  const packetLimit = productUsesPuzzi(String(current?.product_code || ""), catalog, defaultCatalog) ? 100 : 0;
  const usedPackets = cleanInt(chemistry.used_packets, packetLimit);
  const storyMention = packetLimit > 0 && chemistry.story_mention === true;
  const freePackets = storyMention ? Math.min(2, usedPackets) : 0;
  const paidPackets = Math.max(0, usedPackets - freePackets);
  // The first recorded unit price is the booking's agreement. A later
  // catalog change must not reprice packets on an existing rental. Zero
  // is a valid agreed price, whereas missing/null/invalid is not.
  const packetPrice = [chemistry.price_per_packet, catalog?.puzziPacketPrice, defaultCatalog?.puzziPacketPrice, 50]
    .find(value => typeof value === "number" && Number.isFinite(value) && value >= 0);
  const chemistryAmount = paidPackets * packetPrice;
  const manualChargeAmount = cleanInt(currentExtras?.manual_charge?.amount, 100000);
  const totalExtras = selectedAmount + chemistryAmount + manualChargeAmount;
  const totalAmount = Math.max(0, Number(current?.base_amount || 0)) + Math.max(0, Number(current?.delivery_amount || 0)) + totalExtras;
  const prepaymentAmount = current?.prepayment_paid === true ? Math.max(0, Number(current?.prepayment_amount || 200)) : 0;
  const depositAmount = current?.deposit_paid === true ? Math.max(0, Number(current?.deposit_amount || 0)) : 0;
  const receivedAmount = prepaymentAmount + depositAmount;
  const balance = receivedAmount - totalAmount;
  return {
    usedPackets,
    storyMention,
    freePackets,
    paidPackets,
    packetPrice,
    chemistryAmount,
    manualChargeAmount,
    selectedExtrasAmount: selectedAmount,
    totalExtras,
    prepaymentAmount,
    securityDeposit: Math.max(0, Number(current?.deposit_amount || 0)),
    depositPaid: current?.deposit_paid === true,
    receivedAmount,
    totalAmount,
    refundAmount: Math.max(0, balance),
    dueAmount: Math.max(0, -balance),
  };
}

export function settlementConfirmation(body, finance) {
  const explicit = body?.settlementConfirmed === true;
  const hasLegacyRefund = Object.prototype.hasOwnProperty.call(body || {}, "refundAmount");
  const hasLegacyDue = Object.prototype.hasOwnProperty.call(body || {}, "dueAmount");
  const legacy = body?.returned === true && !explicit && hasLegacyRefund && hasLegacyDue;
  if (body?.returned !== true || (!explicit && !legacy)) {
    return { ok: false, error: "settlement_not_confirmed", legacy: false, refundPaid: false, duePaid: false };
  }
  if (legacy) {
    const legacyRefund = cleanInt(body.refundAmount, 100000);
    const legacyDue = cleanInt(body.dueAmount, 100000);
    if (legacyRefund !== finance.refundAmount || legacyDue !== finance.dueAmount) {
      return { ok: false, error: "settlement_mismatch", legacy: true, refundPaid: false, duePaid: false };
    }
    return {
      ok: true,
      error: "",
      legacy: true,
      refundPaid: finance.refundAmount > 0,
      duePaid: finance.dueAmount > 0,
    };
  }
  const refundPaid = body?.refundPaid === true;
  const duePaid = body?.duePaid === true;
  if (finance.refundAmount > 0 && !refundPaid) {
    return { ok: false, error: "refund_not_confirmed", legacy: false, refundPaid, duePaid };
  }
  if (finance.dueAmount > 0 && !duePaid) {
    return { ok: false, error: "due_not_confirmed", legacy: false, refundPaid, duePaid };
  }
  return { ok: true, error: "", legacy: false, refundPaid, duePaid };
}

// Actual delivery at rental close. Keep the agreed historical price, not today's tariff.
export function returnDeliveryPlan(booking) {
  const d=booking?.extras?.delivery||{}, a=d.actual;
  const bool=(v)=>typeof v==="boolean";
  const whole=(v)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=100000;
  if(a&&a.planned&&bool(a.outbound)&&bool(a.return)&&bool(a.planned.outbound)&&bool(a.planned.return)&&whole(a.planned.amount)&&(a.full_amount===null||whole(a.full_amount))){
    return {outbound:a.outbound,return:a.return,planned:a.planned,fullAmount:a.full_amount};
  }
  const plannedOutbound=d.outbound_method==="delivery"?true:d.outbound_method==="pickup"?false:booking?.fulfillment==="delivery";
  const plannedReturn=d.return_method==="pickup"?true:d.return_method==="return_to_location"?false:booking?.fulfillment==="delivery";
  const legs=Number(plannedOutbound)+Number(plannedReturn);
  const amount=whole(Number(booking?.delivery_amount??0))?Number(booking?.delivery_amount??0):0;
  const roundTrip=Number(d.round_trip_amount);
  let fullAmount=null;
  if(legs&&d.quote_required!==true){
    if(legs===2)fullAmount=amount;
    else if(whole(roundTrip)&&Math.round(roundTrip/2)===amount)fullAmount=roundTrip;
  }
  return {outbound:plannedOutbound,return:plannedReturn,planned:{outbound:plannedOutbound,return:plannedReturn,amount,fulfillment:booking?.fulfillment==="delivery"?"delivery":"pickup",zone:typeof d.zone==="string"?d.zone:"snapshot"},fullAmount};
}
/** @returns {{ok:false,error:string}|{ok:true,amount:number,legs:number,fullAmount:number|null,actual:{outbound:boolean,return:boolean,amount:number,full_amount:number|null,planned:any}}} */
export function returnDeliveryQuote(booking,outbound,back,enteredFullAmount) {
  const plan=returnDeliveryPlan(booking);
  if(typeof outbound!=="boolean"||typeof back!=="boolean")return {ok:false,error:"invalid_actual_delivery"};
  const legs=Number(outbound)+Number(back);
  let full=plan.fullAmount;
  const plannedLegs=Number(plan.planned.outbound)+Number(plan.planned.return);
  // An agreed one-way amount still applies to one actual service. A new
  // number of services requires an explicit full-cycle rate.
  if(full===null&&legs===plannedLegs&&legs===1&&plan.planned.amount>0&&
      (enteredFullAmount===undefined||enteredFullAmount===null)){
    const amount=plan.planned.amount;
    return {ok:true,amount,legs,fullAmount:null,actual:{outbound,return:back,amount,full_amount:null,planned:plan.planned}};
  }
  if(full===null&&legs){
    if(typeof enteredFullAmount!=="number"||!Number.isSafeInteger(enteredFullAmount)||enteredFullAmount<=0||enteredFullAmount>100000)return {ok:false,error:"actual_delivery_tariff_required"};
    full=enteredFullAmount;
  }
  // Explicit input is only accepted when an agreed historical tariff is missing.
  if(plan.fullAmount!==null&&enteredFullAmount!==undefined&&enteredFullAmount!==null&&enteredFullAmount!==plan.fullAmount)return {ok:false,error:"actual_delivery_tariff_mismatch"};
  const amount=legs?Math.round(full*legs/2):0;
  return {ok:true,amount,legs,fullAmount:full,actual:{outbound,return:back,amount,full_amount:full,planned:plan.planned}};
}
