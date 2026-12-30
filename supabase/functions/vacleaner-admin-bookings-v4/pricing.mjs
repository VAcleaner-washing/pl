const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj||{},key);
const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number(value)||0));

function storedManual(existingExtras={}){
  const saved=existingExtras?.manual_discount;
  if(saved&&typeof saved==='object'){
    const type=saved.type==='fixed'?'fixed':saved.type==='percent'?'percent':'none';
    const savedPercent=Number(saved.value);
    const value=type==='percent'?([5,10].includes(savedPercent)?savedPercent:0):type==='fixed'?Math.max(0,Math.round(Number(saved.value)||0)):0;
    return{type,value,reason:String(saved.reason||'').trim().slice(0,160)};
  }
  const applied=existingExtras?.discount;
  if(applied?.source==='manual'){
    const type=applied.type==='fixed'?'fixed':'percent';
    const appliedPercent=Number(applied.percent||10);
    const value=type==='fixed'?Math.max(0,Math.round(Number(applied.amount)||0)):([5,10].includes(appliedPercent)?appliedPercent:10);
    return{type,value,reason:String(applied.reason||'').trim().slice(0,160)};
  }
  return{type:'none',value:0,reason:''};
}

function manualRequest(body={},existingExtras={}){
  const explicit=own(body,'manualDiscountType')||own(body,'manualDiscountValue')||own(body,'manualDiscountReason')||own(body,'discount10');
  if(!explicit)return storedManual(existingExtras);
  if(own(body,'discount10')&&!own(body,'manualDiscountType')){
    return body.discount10===true?{type:'percent',value:10,reason:String(body.manualDiscountReason||'').trim().slice(0,160)}:{type:'none',value:0,reason:''};
  }
  const type=body.manualDiscountType==='fixed'?'fixed':body.manualDiscountType==='percent'?'percent':'none';
  const requestedPercent=Number(body.manualDiscountValue);
  const value=type==='percent'?([5,10].includes(requestedPercent)?requestedPercent:0):type==='fixed'?Math.max(0,Math.round(Number(body.manualDiscountValue)||0)):0;
  return{type:value>0?type:'none',value:value>0?value:0,reason:value>0?String(body.manualDiscountReason||'').trim().slice(0,160):''};
}

export function discountInfo(body={},rawBase=0,existingExtras={}){
  const base=Math.max(0,Number(rawBase)||0);
  const existingLoyalty=Number(existingExtras?.loyalty?.percent||0);
  const requestedLoyalty=Number(body?.loyaltyPercent);
  const loyaltyPercent=[0,5,10].includes(requestedLoyalty)?requestedLoyalty:([0,5,10].includes(existingLoyalty)?existingLoyalty:0);
  const loyaltyAmount=Math.min(base,Math.round(base*loyaltyPercent/100));

  const promo=existingExtras?.promo&&typeof existingExtras.promo==='object'?existingExtras.promo:null;
  const promoEligible=Boolean(promo&&(promo.applied===true||existingExtras?.discount?.source==='promo'));
  const promoType=promo?.discount_type==='fixed'?'fixed':'percent';
  const promoValue=Math.max(0,Number(promo?.discount_value||0));
  const promoAmount=promoEligible?Math.min(base,promoType==='fixed'?Math.round(promoValue):Math.round(base*Math.min(100,promoValue)/100)):0;

  const manual=manualRequest(body,existingExtras);
  const manualAmount=manual.type==='fixed'?Math.min(base,Math.round(manual.value)):manual.type==='percent'?Math.min(base,Math.round(base*Math.min(100,manual.value)/100)):0;

  const storedReward=Math.max(0,Math.round(Number(existingExtras?.referral_reward?.amount||0)));
  const requestedReward=own(body,'referralRewardAmount')?Math.max(0,Math.round(Number(body.referralRewardAmount)||0)):storedReward;
  const loyaltyReferralAmount=Math.min(150,requestedReward,Math.max(0,base-loyaltyAmount));
  const loyaltyBundleAmount=loyaltyAmount+loyaltyReferralAmount;

  // Compare complete benefits, not just the primary discount. A promo/manual discount
  // must beat loyalty + the earned referral reward before it can displace that reward.
  // On an exact tie we preserve the referral reward for a future rental.
  let source=loyaltyAmount>0?'loyalty':'none',type=loyaltyAmount>0?'percent':'none',percent=loyaltyPercent,primaryAmount=loyaltyAmount,referralRewardAmount=loyaltyReferralAmount,amount=loyaltyBundleAmount;
  if(promoAmount>0&&(promoAmount>amount||(referralRewardAmount>0&&promoAmount===amount))){source='promo';type=promoType;percent=promoType==='percent'?promoValue:0;primaryAmount=promoAmount;referralRewardAmount=0;amount=promoAmount}
  if(manualAmount>0&&(manualAmount>amount||(referralRewardAmount>0&&manualAmount===amount))){source='manual';type=manual.type;percent=manual.type==='percent'?manual.value:0;primaryAmount=manualAmount;referralRewardAmount=0;amount=manualAmount}
  const finalSource=referralRewardAmount?(loyaltyAmount>0?'loyalty_referral':'referral_reward'):source;

  return{
    type,
    percent,
    amount,
    primaryAmount,
    baseAmount:Math.max(0,base-amount),
    source:finalSource,
    primarySource:source,
    loyaltyPercent,
    manualType:manual.type,
    manualValue:manual.value,
    manualAmount,
    manualReason:manual.reason,
    manualApplied:source==='manual',
    promoAmount,
    loyaltyAmount,
    referralRewardAmount,
  };
}

// Finance is not a new quote. Preserve the agreed rental base and the actual
// cumulative discount (including rounding, caps and one-time awards) unless
// the manager changes the manual discount type/value. Editing its reason
// alone is metadata only. An explicit manual change uses the existing
// best-benefit policy on the full saved gross, never current catalog rates.
export function financeDiscountDecision(body={},booking={}){
  const extras=booking.extras||{},saved=extras.discount;
  const priorManual=storedManual(extras);
  const manualFields=own(body,'discount10')&&!own(body,'manualDiscountType')?body:{
    manualDiscountType:body.manualDiscountType??priorManual.type,
    manualDiscountValue:body.manualDiscountValue??priorManual.value,
    manualDiscountReason:body.manualDiscountReason??priorManual.reason,
  };
  const manual=manualRequest(manualFields,extras);
  const unchanged=manual.type===priorManual.type&&manual.value===priorManual.value;
  const baseAmount=Number(booking.base_amount);
  const rawBase=Number(extras.base_before_discount??(baseAmount+Number(saved?.amount||0)));
  if(!Number.isFinite(baseAmount)||baseAmount<0||!Number.isFinite(rawBase)||rawBase<baseAmount)return null;
  const pricingBody={manualDiscountType:manual.type,manualDiscountValue:manual.value,manualDiscountReason:manual.reason};
  // An existing manual setting is authoritative even if the operator supplies
  // no fields. The finance action must not grant loyalty/reward entitlements.
  const decision=discountInfo(pricingBody,rawBase,extras);
  if(!unchanged){
    const discountSnapshot={type:decision.type,percent:decision.percent,amount:decision.amount,source:decision.source,primary_source:decision.primarySource,loyalty_amount:decision.loyaltyAmount,referral_reward_amount:decision.referralRewardAmount,reason:decision.primarySource==='manual'?decision.manualReason:''};
    const manualSnapshot=decision.manualType==='none'?null:{type:decision.manualType,value:decision.manualValue,amount:decision.manualAmount,reason:decision.manualReason};
    return {...decision,discountSnapshot,manualSnapshot,preserved:false};
  }
  const amount=rawBase-baseAmount;
  if(saved?.amount!=null&&Number(saved.amount)!==amount)return null;
  const source=saved?.source||'none',primarySource=saved?.primary_source||(source==='loyalty_referral'?'loyalty':source==='referral_reward'?'none':source);
  const referralRewardAmount=Number(saved?.referral_reward_amount??(source==='loyalty_referral'?extras.referral_reward?.amount??0:source==='referral_reward'?amount:0));
  const loyaltyAmount=Number(saved?.loyalty_amount??(['loyalty','loyalty_referral'].includes(source)?amount-referralRewardAmount:0));
  const manualReason=manual.type==='none'?'':manual.reason;
  const reasonChanged=manualReason!==priorManual.reason;
  const discountSnapshot=saved&&typeof saved==='object'?{...saved,...(reasonChanged&&primarySource==='manual'?{reason:manualReason}:{})}:saved??null;
  const manualSnapshot=extras.manual_discount&&typeof extras.manual_discount==='object'?{...extras.manual_discount,...(reasonChanged?{reason:manualReason}:{})}:reasonChanged&&manual.type!=='none'?{type:manual.type,value:manual.value,amount:source==='manual'?amount:0,reason:manualReason}:extras.manual_discount??null;
  // Public v5 snapshots historically omitted type. Derive display semantics
  // from the saved facts only; never change the saved award or its history.
  const percent=Number(saved?.percent||0);
  const type=['fixed','percent'].includes(saved?.type)?saved.type:
    amount>0?(source==='promo'&&extras.promo?.discount_type==='fixed'?'fixed':percent>0?'percent':'fixed'):'none';
  return {...decision,type,percent,amount,baseAmount,source,primarySource,loyaltyAmount,referralRewardAmount,manualType:manual.type,manualValue:manual.value,manualReason,manualAmount:Number(manualSnapshot?.amount??(source==='manual'?amount:0)),discountSnapshot,manualSnapshot,preserved:true};
}
