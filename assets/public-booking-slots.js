(()=>{
'use strict';
const API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-settings';
const CORE_SLOTS=window.VACLEANER_CORE?.slots||{morningStart:'08:00',morningEnd:'10:00',eveningStart:'17:30',eveningEnd:'20:00'};
let slots={...CORE_SLOTS};
let depositRules={oneUnit:{day:1000,weekend:2000},twoUnits:{day:1500,weekend:3000},general:{day:2000,weekend:3000},elite:{day:3000,weekend:4000}};
const CORE_DELIVERY_PRICING=window.VACLEANER_CORE?.deliveryPricing||{};
const DEFAULT_DELIVERY_ZONES=[{maxKm:15,amount:350},{maxKm:20,amount:500},{maxKm:30,amount:700},{maxKm:40,amount:900}];
function normalizeDeliveryPricing(raw={}){
  const src=raw&&typeof raw==='object'?raw:{};
  const zones=(Array.isArray(src.zones)&&src.zones.length?src.zones:DEFAULT_DELIVERY_ZONES).map(row=>({maxKm:Math.max(1,Number(row?.maxKm)||0),amount:Math.max(0,Math.round(Number(row?.amount)||0))})).filter(row=>row.maxKm>0&&row.amount>0).sort((a,b)=>a.maxKm-b.maxKm);
  const validZones=zones.length?zones:DEFAULT_DELIVERY_ZONES.map(x=>({...x}));
  const fuelSrc=src.fuel&&typeof src.fuel==='object'?src.fuel:{};
  return{
    local:Math.max(0,Math.round(Number(src.local??window.VACLEANER_CORE?.deliveryFee)||250)),
    zones:validZones,
    maxRouteKm:Math.max(validZones[validZones.length-1].maxKm,Number(src.maxRouteKm)||validZones[validZones.length-1].maxKm),
    distanceBasis:'route_one_way',
    localSettlements:Array.isArray(src.localSettlements)?[...src.localSettlements]:['Полтава','Розсошенці','Щербані','Горбанівка'],
    outsideZone:String(src.outsideZone||'agreement'),
    fuel:{petrolPerL:Number(fuelSrc.petrolPerL)||83,lpgPerL:Number(fuelSrc.lpgPerL)||45,consumptionL100:Number(fuelSrc.consumptionL100)||7,tripMultiplier:Number(fuelSrc.tripMultiplier)||4}
  };
}
let deliveryPricing=normalizeDeliveryPricing(CORE_DELIVERY_PRICING);
let deliveryPolicy=null;
let deliverySettingsReady=false;
let deliverySettingsRead=0;
let serverDeliveryEstimate=null;
let serverDeliveryIdentity='',lastQuoteRefreshKey='',serverDeliveryDispute=null;
// Estimate-only display is deliberately independent of the server availability
// estimate above, which owns real booking totals and quote reconciliation.
let neighborHintState=null,neighborHintAbort=null;
const label=(kind)=>kind==='morning'?`Ранок · ${slots.morningStart}–${slots.morningEnd}`:`Вечір · ${slots.eveningStart}–${slots.eveningEnd}`;
function validSlots(value){
  const keys=['morningStart','morningEnd','eveningStart','eveningEnd'];
  if(!value||!keys.every(key=>/^\d{2}:\d{2}$/.test(String(value[key]||''))))return null;
  const next=Object.fromEntries(keys.map(key=>[key,String(value[key])]));
  return next.morningStart<next.morningEnd&&next.morningEnd<next.eveningStart&&next.eveningStart<next.eveningEnd?next:null;
}
function apply(){
  document.querySelectorAll('select').forEach(sel=>{
    const options=[...sel.options];
    const morning=options.find(o=>/Ранок/.test(o.textContent||''));
    const evening=options.find(o=>/Вечір/.test(o.textContent||''));
    if(!morning||!evening)return;
    const morningLabel=label('morning');
    const eveningLabel=label('evening');
    if(morning.textContent!==morningLabel) morning.textContent=morningLabel;
    if(evening.textContent!==eveningLabel) evening.textContent=eveningLabel;
    const isMorning=sel.value==='morning';
    const field=sel.closest('label')?.nextElementSibling?.querySelector?.('input[type="time"]');
    if(field){field.min=isMorning?slots.morningStart:slots.eveningStart;field.max=isMorning?slots.morningEnd:slots.eveningEnd}
  });
  document.documentElement.dataset.bookingSlots=`${slots.morningStart}-${slots.morningEnd}|${slots.eveningStart}-${slots.eveningEnd}`;
  window.dispatchEvent(new CustomEvent('vacleaner:slots-updated'));
}


const productCodes=[
  [/Premium Clean/i,'puzzi_sc2_abir'],
  [/HOME RESET|Весь дім/i,'elite'],[/Генеральне прибирання|Генеральне/i,'general'],[/Вікна та гладкі поверхні|Ідеальні вікна/i,'ideal_windows'],[/Дивани \+ кухня та ванна|Текстиль \+ кухня та ванна|Тариф «Комбо»|Комбо/i,'combo'],[/Глибоке очищення диванів і матраців|Глибоке очищення текстилю|Puzzi \+ Jimmy/i,'puzzi_jimmy'],[/Дивани \+ вікна|Текстиль \+ вікна|Puzzi \+ робот/i,'puzzi_abir'],[/Kärcher SC 2/i,'sc2'],[/Робот для вікон/i,'abir'],[/Kärcher Puzzi/i,'puzzi']
];
function selectedProductCode(){
  const selected=document.querySelector('.booking-products button.is-selected,.booking-products button[aria-pressed="true"],.booking-products button.selected');
  const stableCode=String(selected?.dataset?.productCode||'').trim();
  if(stableCode)return stableCode;
  const text=selected?.textContent||'';
  return productCodes.find(([re])=>re.test(text))?.[1]||'';
}
function fullWeekend(start,finish,pickupWindow='morning',returnWindow='evening'){
  return Boolean(window.VACLEANER_CORE?.isWeekendDeposit?.(start,finish,pickupWindow,returnWindow));
}
function depositAmount(){
  const code=selectedProductCode(),dates=[...document.querySelectorAll('.booking-date-grid input[type="date"]')],windows=[...document.querySelectorAll('.booking-date-grid select')];
  if(!code||!dates[0]?.value||!dates[1]?.value)return 0;
  const group=window.VACLEANER_CORE?.depositGroup?.(code)||'oneUnit',row=depositRules[group]||depositRules.oneUnit,pickupWindow=windows[0]?.value||'morning',returnWindow=windows[1]?.value||'evening';
  return Number(fullWeekend(dates[0].value,dates[1].value,pickupWindow,returnWindow)?row.weekend:row.day)||0;
}
function formatMoney(v){return new Intl.NumberFormat('uk-UA').format(Number(v)||0)+' грн'}
function setTextIfChanged(el,text){if(el&&el.textContent!==text)el.textContent=text}
function ensureSummaryFinanceRow(summary,total,className,title,subtitle){
  let row=summary.querySelector('.'+className);
  if(!row){row=document.createElement('div');row.className=`${className} vx-summary-finance-row${className==='vx-summary-deposit'?' vx-booking-deposit':''}`;row.innerHTML='<span><b></b><small></small></span><strong></strong>';total.insertAdjacentElement('beforebegin',row)}
  setTextIfChanged(row.querySelector('b'),title);setTextIfChanged(row.querySelector('small'),subtitle);return row;
}

function renderPickupLocationNote(){
  const row=document.querySelector('.booking-choice-row');
  if(!row)return;
  const pickup=[...row.querySelectorAll('button')].find(btn=>/Самовивіз/.test(btn.textContent||''));
  if(pickup){const span=pickup.querySelector('span');if(span&&span.textContent!=='Полтава · 0 грн')span.textContent='Полтава · 0 грн'}
  const selected=row.querySelector('button.is-selected');
  const isPickup=Boolean(selected&&/Самовивіз/.test(selected.textContent||''));
  let note=document.querySelector('.vx-pickup-location-note');
  if(isPickup){
    if(!note){note=document.createElement('p');note.className='vx-pickup-location-note';row.insertAdjacentElement('afterend',note)}
    note.textContent='Точне місце отримання менеджер повідомить під час опрацювання заявки.';
    note.hidden=false;
  }else if(note)note.hidden=true;
}
function normalizeSettlement(value) {
  const key=String(value||"").normalize("NFKC").trim().toLocaleLowerCase("uk-UA").replace(/^(?:місто|село|селище|смт\.?|[мс]\.)\s+/iu,"").replace(/[’ʼ`]/gu,"'").replace(/\s+/g," ").trim();
  const aliases={poltava:"полтава",rozsoshentsi:"розсошенці",shcherbani:"щербані",horbanivka:"горбанівка"};
  return Object.hasOwn(aliases,key)?aliases[key]:key;
}
function deliveryAddressInput(){return document.querySelector('.booking-delivery-address input:not([data-vac-address-detail])')}
function inferredDeliverySettlement(address,metaSettlement=''){
  // Provider metadata is reset on edits. With no provider result use explicit locality only.
  return metaSettlement||window.__VAC_PARSE_DELIVERY_ADDRESS__?.(address)?.settlement||'';
}
function currentDeliveryQuote(){
  const input=deliveryAddressInput(),address=String(input?.value||'').trim();
  if(deliveryPolicy){
    const meta=window.__VAC_DELIVERY_META__?.()||{};
    const core=window.VACLEANER_CORE;
    const quote=core.quoteDeliveryZones(deliveryPolicy,meta,2,core.config.deliveryZonesV2);
    return {...quote,pending:!address||meta.pending===true};
  }
  if(!address)return {amount:deliveryPricing.local,zone:'pending',pending:true,quoteRequired:false,distanceKm:null};
  const meta=window.__VAC_DELIVERY_META__?.()||{};
  const settlement=inferredDeliverySettlement(address,meta.settlement);
  const normalized=normalizeSettlement(settlement);
  const local=(deliveryPricing.localSettlements||[]).some(item=>normalizeSettlement(item)===normalized);
  if(local)return {amount:deliveryPricing.local,zone:'local',pending:false,quoteRequired:false,settlement,distanceKm:0};
  const distance=meta.routeKm==null?NaN:Number(meta.routeKm);
  if(meta.verified===true&&Number.isFinite(distance)&&distance>=0){
    const tier=(deliveryPricing.zones||[]).find(row=>distance<=Number(row.maxKm));
    if(!tier||distance>deliveryPricing.maxRouteKm)return {amount:0,zone:'agreement',pending:false,quoteRequired:true,settlement,distanceKm:distance};
    return {amount:Number(tier.amount)||0,zone:'route_zone',pending:false,quoteRequired:false,settlement,distanceKm:distance,maxKm:Number(tier.maxKm)||0};
  }
  return {amount:0,zone:'manual',pending:false,quoteRequired:true,settlement,distanceKm:Number.isFinite(distance)?distance:null};
}
window.__VAC_DELIVERY_ZONE_PREVIEW__=()=>deliveryPolicy&&deliverySettingsReady?{...currentDeliveryQuote(),revision:deliveryPolicy.revision??null}:null;
window.__VAC_DELIVERY_DISPLAY_MODE__=()=>!deliverySettingsReady?'unavailable':deliveryPolicy?'v2':'legacy';
function deliveryIdentity(){
  const meta=window.__VAC_DELIVERY_META__?.()||{};
  return JSON.stringify([deliveryAddressInput()?.value.trim()||'',meta.verified===true,meta.routeKm??null,meta.distanceSource||'',meta.lat??null,meta.lon??null]);
}
function clearServerDeliveryEstimate(){serverDeliveryEstimate=null;serverDeliveryIdentity=''}
function clearNeighborHint(){
  neighborHintAbort?.abort();neighborHintAbort=null;neighborHintState=null;
}
function neighborHintScope(){
  const input=deliveryAddressInput(),selected=document.querySelector('.booking-choice-row button.is-selected,.booking-choice-row button[aria-pressed="true"]');
  const address=input?.value.trim()||'',meta=window.__VAC_DELIVERY_META__?.()||{};
  const policy=deliveryPolicy;
  if(!input?.isConnected||!selected||!/Доставка/.test(selected.textContent||'')||
    !deliverySettingsReady||!policy||navigator.onLine===false||meta.verified===true||meta.pending===true||
    !window.__VAC_CAN_DELIVERY_ESTIMATE_HINT__?.(address,policy))return null;
  // Policy is captured in full, not just a revision which can be absent on
  // older settings. Never allow a stale estimate to survive a tariff change.
  return {input,address,policy,key:JSON.stringify([address,policy])};
}
function sameNeighborHintScope(a,b){return Boolean(a&&b&&a.input===b.input&&a.key===b.key)}
async function requestNeighborHint(){
  const scope=neighborHintScope(),helper=window.__VAC_DELIVERY_ESTIMATE_HINT__;
  if(!scope||typeof helper!=='function'||sameNeighborHintScope(neighborHintState,scope))return;
  // An explicit estimate tap ends editing this address only. Another field
  // focused while the network request runs is never blurred by the result.
  if(document.activeElement===scope.input)scope.input.blur();
  clearNeighborHint();
  const controller=new AbortController();neighborHintAbort=controller;
  neighborHintState={...scope,pending:true,result:null};queueSummaryUX();
  let result=null;
  try{result=await helper({address:scope.address,policy:scope.policy,signal:controller.signal})}catch(_){}
  if(neighborHintAbort!==controller||controller.signal.aborted||!sameNeighborHintScope(scope,neighborHintScope()))return;
  neighborHintAbort=null;neighborHintState={...scope,pending:false,result:['estimate_only','street_estimate_only'].includes(result?.kind)?result:null,reveal:true};
  queueSummaryUX();
}
// The action becomes a result in the same document. A hidden focused button
// can move the browser's scroll anchor under the sticky wizard header. Reveal
// only the completed, still-current result from that explicit action; never on
// generic renders, later resize, or an address/step change.
function revealNeighborHint(box,status,attempt){
  let keyboardWait=0;
  const reveal=(correct=false)=>{
    if(neighborHintState!==attempt||!sameNeighborHintScope(attempt,neighborHintScope())||
      !box.isConnected||status.hidden||box.closest('[aria-hidden="true"]'))return;
    const active=document.activeElement;
    if(active?.matches?.('input,textarea,select,[contenteditable="true"]'))return;
    if(document.documentElement.classList.contains('vac-public-address-keyboard')){
      if(keyboardWait++<16)setTimeout(reveal,80);
      return;
    }
    const viewport=window.visualViewport,offset=viewport?.offsetTop||0;
    let top=offset,bottom=offset+(viewport?.height||window.innerHeight);
    const header=document.querySelector('.site-header'),progress=box.closest('.booking-form')?.querySelector('.booking-progress');
    for(const panel of [header,progress]){
      if(!panel||!['sticky','fixed'].includes(getComputedStyle(panel).position))continue;
      const rect=panel.getBoundingClientRect();
      if(rect.height>0)top=Math.max(top,rect.bottom,rect.height+Math.max(0,parseFloat(getComputedStyle(panel).top)||0));
    }
    const footer=box.closest('.booking-form')?.querySelector('.booking-mobile-summary');
    if(footer&&['sticky','fixed'].includes(getComputedStyle(footer).position)){
      const rect=footer.getBoundingClientRect();
      if(rect.height>0&&rect.top<bottom)bottom=Math.min(bottom,rect.top);
    }
    top+=10;bottom-=10;
    const rect=box.getBoundingClientRect();
    if(rect.height<=0||bottom<=top)return;
    // Prefer the nearest safe position, keeping the complete result and price
    // explanation in view between both fixed panels without hiding the CTA.
    const delta=rect.top<top||rect.height>bottom-top?rect.top-top:rect.bottom>bottom?rect.bottom-bottom:0;
    if(Math.abs(delta)>1){
      window.scrollBy({top:delta,behavior:'instant'});
      if(!correct)requestAnimationFrame(()=>reveal(true));
    }
  };
  requestAnimationFrame(()=>requestAnimationFrame(()=>reveal()));
}
function renderNeighborHint(field,anchor){
  const scope=neighborHintScope();
  if(neighborHintState&&!sameNeighborHintScope(neighborHintState,scope))clearNeighborHint();
  let box=field.querySelector('.vx-neighbor-estimate');
  if(!scope){if(box)box.remove();return}
  if(!box){
    box=document.createElement('section');box.className='vx-neighbor-estimate';box.setAttribute('aria-label','Орієнтовна вартість доставки');
    const action=document.createElement('button');action.type='button';action.className='vx-neighbor-estimate-action';
    action.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();void requestNeighborHint()});
    const status=document.createElement('div');status.className='vx-neighbor-estimate-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    const title=document.createElement('b'),distance=document.createElement('small'),full=document.createElement('strong'),one=document.createElement('small'),note=document.createElement('small');
    title.dataset.part='title';distance.dataset.part='distance';full.dataset.part='full';one.dataset.part='one';note.dataset.part='note';
    status.append(title,distance,full,one,note);box.append(action,status);anchor.before(box);
  }
  const attempt=sameNeighborHintScope(neighborHintState,scope)?neighborHintState:null,result=attempt?.result;
  const action=box.querySelector('button'),status=box.querySelector('.vx-neighbor-estimate-status');
  action.hidden=Boolean(attempt&&!attempt.pending);action.disabled=Boolean(attempt?.pending);
  setTextIfChanged(action,attempt?.pending?(window.__VAC_STREET_ESTIMATE_AVAILABLE__?.()?'Уточнюємо орієнтир…':'Перевіряємо сусідні будинки…'):'Дізнатися орієнтовну вартість');
  status.hidden=!attempt||Boolean(attempt.pending);
  setTextIfChanged(status.querySelector('[data-part="title"]'),result?(result.kind==='street_estimate_only'?'ОРІЄНТИР ЗА ВУЛИЦЕЮ':'ОРІЄНТОВНО · не підтверджено'):'Орієнтовна вартість недоступна');
  setTextIfChanged(status.querySelector('[data-part="distance"]'),result?'Відстань в один бік: '+result.distanceText:'');
  setTextIfChanged(status.querySelector('[data-part="full"]'),result?'Привезти й забрати: '+result.fullText:'');
  setTextIfChanged(status.querySelector('[data-part="one"]'),result?'В один бік: '+result.oneText:'');
  const note=status.querySelector('[data-part="note"]'),noteText=result?result.note:'Точну суму погодить менеджер.',attribution=result?.kind==='street_estimate_only';
  if(note.dataset.noteText!==noteText||note.dataset.osmAttribution!==String(attribution)){
    note.textContent=noteText;note.dataset.noteText=noteText;note.dataset.osmAttribution=String(attribution);
    if(attribution){const source=document.createElement('a');source.href='https://www.openstreetmap.org/copyright';source.target='_blank';source.rel='noopener noreferrer';source.textContent=' © OpenStreetMap contributors';note.append(source)}
  }
  if(attempt?.reveal&&!status.hidden){attempt.reveal=false;revealNeighborHint(box,status,attempt)}
}

function deliveryDisplayState(){
  const quote=currentDeliveryQuote();
  const identity=deliveryIdentity();
  const estimate=serverDeliveryIdentity===identity?serverDeliveryEstimate:null;
  // A new pending availability clears its total, not evidence that this route
  // was already disputed. Keep the last dispute until the same route is resolved.
  const evidence=estimate||(serverDeliveryDispute?.identity===identity?serverDeliveryDispute.estimate:null);
  const localReady=!quote.pending&&!quote.quoteRequired&&Number.isFinite(quote.amount)&&quote.amount>0;
  // The route and amount are authoritative only when the current availability quote
  // agrees with the policy used for the on-screen route. Never combine a total from
  // a new tariff with a delivery line from an older tariff.
  const mismatch=Boolean(deliveryPolicy&&localReady&&evidence&&(
    (Number.isFinite(evidence.deliveryAmount)&&evidence.deliveryAmount!==quote.amount)||
    (evidence.deliveryTariffRevision!=null&&deliveryPolicy.revision!=null&&String(evidence.deliveryTariffRevision)!==String(deliveryPolicy.revision))));
  const serverPending=Boolean(deliveryPolicy&&localReady&&evidence&&(evidence.deliveryQuoteRequired||evidence.deliveryQuotePending||!Number.isFinite(evidence.deliveryAmount)||evidence.deliveryAmount<=0));
  const ready=deliverySettingsReady&&localReady&&!mismatch&&!serverPending;
  const total=ready&&estimate&&Number.isFinite(estimate.totalAmount)?estimate.totalAmount:null;
  return {quote,estimate,mismatch,serverPending,ready,total};
}
window.__VAC_DELIVERY_ANALYTICS_QUOTE__=()=>{
  if(!deliverySettingsReady||!deliveryPolicy)return null;
  const state=deliveryDisplayState(),e=state.estimate;
  if(!state.ready||!e||e.deliveryPolicyVersion!==2||e.deliveryQuotePending||e.deliveryQuoteRequired||
     !Number.isFinite(e.deliveryAmount)||e.deliveryAmount<=0||!Number.isFinite(e.deliveryDistanceKm)||e.deliveryDistanceKm<=0||
     !['green','lime','yellow','orange','red'].includes(e.deliveryZone))return {delivery_zone:'pending',delivery_quote_required:true};
  return {delivery_zone:e.deliveryZone,delivery_amount:e.deliveryAmount,delivery_distance_km:e.deliveryDistanceKm,delivery_quote_required:false};
};
window.__VAC_SET_DELIVERY_ESTIMATE__=(estimate,identity=deliveryIdentity())=>{
  if(identity!==deliveryIdentity())return;
  serverDeliveryEstimate=estimate;serverDeliveryIdentity=identity;
  const state=deliveryDisplayState();
  if(state.mismatch||state.serverPending)serverDeliveryDispute={identity,estimate};
  else if(serverDeliveryDispute?.identity===identity)serverDeliveryDispute=null;
  if(state.mismatch){
    const key=JSON.stringify([identity,deliveryPolicy?.revision,state.quote.amount,estimate.deliveryTariffRevision,estimate.deliveryAmount]);
    if(lastQuoteRefreshKey!==key){lastQuoteRefreshKey=key;void refreshDeliverySettings()}
  }
  renderDeliveryFee();
  document.dispatchEvent(new Event('vacleaner:delivery-estimate'));
};
document.addEventListener('input',event=>{
  if(event.target!==deliveryAddressInput())return;
  clearServerDeliveryEstimate();serverDeliveryDispute=null;clearNeighborHint();
  if(deliveryPolicy)requestAnimationFrame(renderDeliveryFee);
},true);
document.addEventListener('vacleaner:address-selected',event=>{
  if(deliveryPolicy&&event.detail?.mode==='public'){if(event.detail.verified)clearNeighborHint();renderDeliveryFee();}
});
function renderDeliveryFeeCore(){
  const row=document.querySelector('.booking-choice-row');if(!row)return;
  const delivery=[...row.querySelectorAll('button')].find(btn=>/Доставка/.test(btn.textContent||''));
  if(!deliverySettingsReady){
    setTextIfChanged(delivery?.querySelector('span'),'вартість після перевірки');
    if(row.querySelector('button.is-selected,button[aria-pressed="true"]')===delivery&&delivery){
      setTextIfChanged(document.querySelector('.booking-summary-total strong'),'—');
      setTextIfChanged(document.querySelector('.booking-mobile-summary > div > strong'),'—');
      const line=[...document.querySelectorAll('.booking-summary > div')].find(el=>/Доставка/.test(el.querySelector('span')?.textContent||''));
      setTextIfChanged(line?.querySelector('strong'),'—');
      setTextIfChanged(document.querySelector('.vx-mobile-delivery'),'Тариф тимчасово недоступний');
      setTextIfChanged(document.querySelector('.booking-delivery-address > small,.booking-delivery-address .booking-field-hint'),'Тариф тимчасово недоступний. Перевірте зʼєднання.');
    }
    return;
  }
  const quote=currentDeliveryQuote();
  if(deliveryPolicy){
    const zones=window.VACLEANER_CORE.normalizeDeliveryZones(deliveryPolicy,window.VACLEANER_CORE.config.deliveryZonesV2)?.zones;
    const minimum=zones?.length?Math.min(...zones.map(zone=>zone.amount)):null;
    const state=deliveryDisplayState();
    const status=state.mismatch?'уточнюємо тариф':state.serverPending?'за погодженням':state.ready?formatMoney(quote.amount):quote.pending&&minimum!==null?(deliveryAddressInput()?.value.trim()?'Розраховуємо…':'від '+formatMoney(minimum)):'за погодженням';
    setTextIfChanged(delivery?.querySelector('span'),'до вас і назад · '+status);
    setTextIfChanged(document.querySelector('.booking-delivery-address > small,.booking-delivery-address .booking-field-hint'),
      state.ready?'Доставка за цією адресою · '+quote.routeKm.toLocaleString('uk-UA')+' км · '+status:state.mismatch?'Тариф оновився. Уточнюємо вартість…':'Узгодимо суму до передоплати');
    const selected=row.querySelector('button.is-selected,button[aria-pressed="true"]');
    const summary=document.querySelector('.booking-summary');
    if(summary && selected===delivery){
      const total=summary.querySelector('.booking-summary-total');
      setTextIfChanged(total?.querySelector('span'),state.total!==null?'Вартість бронювання':state.mismatch||state.ready?'Уточнюємо вартість':'Сума після погодження');
      setTextIfChanged(total?.querySelector('strong'),state.total!==null?formatMoney(state.total):'—');
      const mobileAmount=document.querySelector('.booking-mobile-summary > div > strong');
      setTextIfChanged(mobileAmount,state.total!==null?formatMoney(state.total):'—');
      const deliveryLine=[...summary.querySelectorAll(':scope > div')].find(el=>/Доставка/.test(el.querySelector('span')?.textContent||''));
      setTextIfChanged(deliveryLine?.querySelector('strong'),status);
    }
    return;
  }
  const fallbackTariffs=`Полтава ${formatMoney(deliveryPricing.local)}`;const firstOutside=Number(deliveryPricing.zones?.[0]?.amount)||350;
  const manualQuote=quote.quoteRequired&&quote.zone==='manual';
  const label=manualQuote||quote.pending?fallbackTariffs:quote.quoteRequired?'тариф підтвердить менеджер':formatMoney(quote.amount);
  if(delivery){setTextIfChanged(delivery.querySelector('strong'),'Доставка');const span=delivery.querySelector('span');setTextIfChanged(span,`до вас і назад · ${label}`)}
  const address=document.querySelector('.booking-delivery-address > small,.booking-delivery-address .booking-field-hint');
  if(address){
    const text=manualQuote
      ?`Не вдалося точно визначити адресу. Полтава, Розсошенці, Щербані та Горбанівка — ${formatMoney(deliveryPricing.local)}. Інші адреси — від ${formatMoney(firstOutside)}. Менеджер підтвердить суму до передоплати.`
      :quote.quoteRequired
        ?'Адреса поза стандартною зоною доставки. Вартість менеджер погодить до передоплати.'
      :quote.pending
        ?`Полтава — ${formatMoney(deliveryPricing.local)}. Розсошенці, Щербані та Горбанівка — теж ${formatMoney(deliveryPricing.local)}. Інші адреси — від ${formatMoney(firstOutside)}; точну суму порахуємо за маршрутом.`
        :quote.zone==='route_zone'
          ?`Доставка за цією адресою — ${formatMoney(quote.amount)}. Сума вже врахована у бронюванні.`
          :`${formatMoney(quote.amount)} включає доставку техніки до вас і її повернення назад.`;
    setTextIfChanged(address,text);
  }
  const summary=document.querySelector('.booking-summary');
  if(summary){
    const deliveryRow=[...summary.querySelectorAll(':scope > div')].find(el=>/Доставка/.test(el.querySelector('span')?.textContent||''));
    if(deliveryRow){
      deliveryRow.classList.add('vx-summary-delivery-row');
      const label=deliveryRow.querySelector('span'),strong=deliveryRow.querySelector('strong');
      if(label)setTextIfChanged(label,'Доставка');
      if(strong)setTextIfChanged(strong,manualQuote?'після підтвердження':quote.quoteRequired?'за погодженням':quote.pending?formatMoney(deliveryPricing.local):formatMoney(quote.amount));
    }
    let note=summary.querySelector('.vx-summary-delivery-note');
    if(quote.quoteRequired){if(!note){note=document.createElement('p');note.className='vx-summary-delivery-note';summary.querySelector('.booking-summary-total')?.insertAdjacentElement('afterend',note)}setTextIfChanged(note,manualQuote?'Адресу не розпізнано автоматично. Менеджер підтвердить вартість доставки до передоплати.':'Вартість бронювання зараз показана без доставки. Тариф підтвердить менеджер до передоплати.');note.hidden=false}else if(note)note.hidden=true;
  }
  const mobile=document.querySelector('.booking-mobile-summary');
  if(mobile){
    let note=mobile.querySelector('.vx-mobile-delivery');
    if(!note){note=document.createElement('small');note.className='vx-mobile-delivery';mobile.querySelector('div')?.appendChild(note)}
    const selected=row.querySelector('button.is-selected');
    const isDelivery=Boolean(selected&&/Доставка/.test(selected.textContent||''));
    note.hidden=!isDelivery;
    if(isDelivery)setTextIfChanged(note,manualQuote?'Доставка — суму підтвердить менеджер':quote.quoteRequired?'Доставка — після підтвердження адреси':quote.pending?`Доставка по Полтаві: ${formatMoney(deliveryPricing.local)}`:`Доставка: ${formatMoney(quote.amount)}`);
  }
}

// Presentation only: the delivery estimate and desktop breakdown remain the
// existing authoritative UI values. This introduces no new price arithmetic.
const mobileDetailsMedia=window.matchMedia('(max-width:620px)');
let totalSheet=null,summaryFrame=0;
let promoPending=false,promoConfirmedCode='';
const normalizedPromo=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,32);
function updatePromoStatus(status=''){
  const field=document.querySelector('.booking-promo-field'),form=field?.closest('.booking-form');
  if(!field||!form)return;
  if(status)field.dataset.vxPromoStatus=status;else delete field.dataset.vxPromoStatus;
  if(promoPending)form.dataset.vxPromoPending='1';else delete form.dataset.vxPromoPending;
  field.__vxPromoSync?.();queueSummaryUX();
}
// During a promo change the currently rendered estimate may still belong to
// the previous code. Do not present its old discount or final amount as current.
document.addEventListener('input',event=>{
  const field=promoInput();if(event.target!==field)return;
  const code=normalizedPromo(field.value);if(!promoPending&&code===promoConfirmedCode)return;
  promoPending=true;updatePromoStatus('checking');
},true);
function settlePromoEstimate(code,estimate,ok){
  const field=promoInput();if(!field||normalizedPromo(field.value)!==code)return;
  if(!ok||!estimate){if(promoPending)updatePromoStatus('error');return}
  promoConfirmedCode=code;promoPending=false;
  updatePromoStatus(code&&!estimate.promo?'missing':'');
}
function deliveryPriceCallout(){
  const input=deliveryAddressInput(),field=input?.closest('.booking-delivery-address');
  if(!field)return;
  const status=field.querySelector('.vac-address-status');
  if(!status)return; // wait for the shared address enhancer
  let card=field.querySelector('.vx-address-price');
  if(!card){
    card=document.createElement('div');card.className='vx-address-price';
    card.setAttribute('role','status');card.setAttribute('aria-live','polite');
    const caption=document.createElement('span'),label=document.createElement('b');label.textContent='Доставка · привезти й забрати';caption.append(label,document.createElement('small'));card.append(caption,document.createElement('strong'));
    status.insertAdjacentElement('afterend',card);
  }
  const display=deliveryDisplayState(),quote=display.quote,address=input.value.trim();
  const ready=Boolean(address)&&display.ready;
  const note=!deliverySettingsReady?'Тариф тимчасово недоступний':display.mismatch?'Тариф оновився. Уточнюємо вартість…':ready
    ?(Number.isFinite(quote.routeKm)&&quote.routeKm>0?quote.routeKm.toLocaleString('uk-UA')+' км в один бік':'До вашої адреси й назад')
    :!address?'Введіть адресу для розрахунку':quote.pending?'Уточнюємо маршрут…':'Менеджер погодить тариф до оплати бронювання';
  const amount=ready?formatMoney(quote.amount):'—';
  const state=ready?'ready':'pending';
  if(card.dataset.state!==state)card.dataset.state=state;
  setTextIfChanged(card.querySelector('strong'),amount);
  setTextIfChanged(card.querySelector('small'),note);
  if(card.nextElementSibling!==field.querySelector('.vac-address-details')&&field.querySelector('.vac-address-details'))field.querySelector('.vac-address-details').before(card);
  renderNeighborHint(field,card);
}
function readSummaryRow(el){
  const label=el.querySelector(':scope > span'),value=el.querySelector(':scope > strong');
  if(!label||!value)return null;
  const sub=[...label.querySelectorAll('small')].map(n=>n.textContent.trim()).filter(Boolean).join(' · ');
  const title=[...label.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE||n.nodeName==='B').map(n=>n.textContent).join('').trim();
  return {title,sub,value:value.textContent.trim()};
}
function bookingSummarySnapshot(){
  const desktop=document.querySelector('.booking-summary'),mobile=document.querySelector('.booking-mobile-summary');
  if(!desktop||!mobile)return null;
  const row=document.querySelector('.booking-choice-row button.is-selected,.booking-choice-row button[aria-pressed="true"]');
  const isDelivery=Boolean(row&&/Доставка/.test(row.textContent||''));
  const display=isDelivery?deliveryDisplayState():null,quote=display?.quote;
  const pending=isDelivery&&!display.ready;
  const updating=promoPending||(isDelivery&&Boolean(display.mismatch||(deliveryPolicy&&display.ready&&display.total===null)));
  const rows=[],facts=[],finance=[];
  for(const el of desktop.querySelectorAll(':scope > div')){
    const r=readSummaryRow(el);if(!r||!r.title)continue;
    if(el.classList.contains('booking-summary-product'))continue;
    if(el.classList.contains('booking-summary-total'))continue;
    if(promoPending&&/знижк|промокод/i.test(r.title))continue;
    if(promoPending&&/^Оренда/.test(r.title))r.value='Уточнюємо…';
    if(el.classList.contains('vx-summary-prepayment')||el.classList.contains('vx-summary-deposit')||el.classList.contains('vx-booking-deposit')){
      if(el.classList.contains('vx-summary-prepayment')){r.title='Передплата за бронювання';r.sub='Після підтвердження. Закріплює дату й входить у вартість оренди.'}
      if(el.classList.contains('vx-summary-deposit'))r.sub='Окремо при отриманні. Повертаємо залишок після розрахунку.';
      finance.push(r);continue;
    }
    if(/Хімія Puzzi/.test(r.title)){facts.push(r);continue}
    if(el.classList.contains('booking-summary-gift')){if(r.value!=='—')facts.push(r);continue}
    if(/^(Додатково|Отримання)$/.test(r.title)&&r.value==='—'&&r.title!=='Отримання')continue;
    if(isDelivery&&/Доставка/.test(r.title)){r.title='Доставка · у два боки';r.value=display.mismatch?'Уточнюємо тариф':pending?'За погодженням':formatMoney(quote.amount);r.sub=display.mismatch?'Очікуємо актуальну вартість':pending?'До оплати бронювання':''}
    if(!isDelivery&&/^(Доставка|Отримання)$/.test(r.title)){r.title='Самовивіз';r.value='0 грн';r.sub=''}
    rows.push(r);
  }
  const total=isDelivery&&deliveryPolicy?display.total===null?'—':formatMoney(display.total):desktop.querySelector('.booking-summary-total strong')?.textContent.trim()||'—';
  const product=desktop.querySelector('.booking-summary-product strong')?.textContent.trim()||'';
  const deposit=desktop.querySelector('.vx-summary-deposit strong')?.textContent.trim()||'';
  return {rows,facts,finance,total:pending||updating?'—':total,pending,updating,product,deposit,
    title:mobile.querySelector(':scope > div > span')?.textContent.trim()||'Разом'};
}
function renderTotalSheet(snapshot){
  if(!totalSheet?.open||!snapshot)return;
  const key=JSON.stringify(snapshot);if(totalSheet.dataset.snapshot===key)return;
  totalSheet.dataset.snapshot=key;
  const product=totalSheet.querySelector('.vx-total-product');product.textContent=snapshot.product;
  const contents=totalSheet.querySelector('.vx-total-breakdown');
  const makeRow=r=>{
    const row=document.createElement('div');row.className='vx-total-row';
    const label=document.createElement('span');const title=document.createElement('b');title.textContent=r.title;label.append(title);
    if(r.sub){const sub=document.createElement('small');sub.textContent=r.sub;label.append(sub)}
    const price=document.createElement('strong');price.textContent=r.value;row.append(label,price);return row;
  };
  contents.replaceChildren(...snapshot.rows.map(makeRow));
  const total=totalSheet.querySelector('.vx-total-final');total.querySelector('span').textContent=snapshot.updating?'Уточнюємо вартість бронювання':snapshot.pending?'Сума після погодження доставки':'Разом за оренду й обрані послуги';
  total.querySelector('strong').textContent=snapshot.total;
  const facts=totalSheet.querySelector('.vx-total-facts');facts.hidden=!snapshot.facts.length;facts.replaceChildren(...snapshot.facts.map(makeRow));
  const finance=totalSheet.querySelector('.vx-total-finance');finance.hidden=!snapshot.finance.length;finance.replaceChildren(...snapshot.finance.map(makeRow));
}
function openTotalSheet(trigger){
  if(!mobileDetailsMedia.matches||!trigger.isConnected)return;
  const snapshot=bookingSummarySnapshot();if(!snapshot)return;
  if(!totalSheet){
    totalSheet=document.createElement('dialog');totalSheet.className='vx-total-sheet';totalSheet.id='vx-booking-total-sheet';
    totalSheet.setAttribute('aria-labelledby','vx-total-sheet-title');
    totalSheet.innerHTML='<div class="vx-total-sheet-head"><i aria-hidden="true"></i><div><h2 id="vx-total-sheet-title" tabindex="-1" autofocus>Вартість бронювання</h2><button type="button" class="vx-total-close" aria-label="Закрити">×</button></div><p class="vx-total-product"></p></div><div class="vx-total-sheet-scroll"><div class="vx-total-breakdown"></div><div class="vx-total-final"><span></span><strong></strong></div><div class="vx-total-facts"></div><div class="vx-total-finance"></div></div>';
    document.body.append(totalSheet);
    totalSheet.querySelector('.vx-total-close').addEventListener('click',()=>totalSheet.close());
    totalSheet.addEventListener('click',e=>{if(e.target===totalSheet)totalSheet.close()});
    totalSheet.addEventListener('close',()=>{document.documentElement.classList.remove('vx-total-sheet-open');const t=document.querySelector('.vx-total-trigger');if(t?.isConnected){t.setAttribute('aria-expanded','false');if(mobileDetailsMedia.matches)t.focus({preventScroll:true})}});
  }
  if(totalSheet.open)return;
  document.activeElement?.blur?.();
  totalSheet.showModal();document.documentElement.classList.add('vx-total-sheet-open');
  trigger.setAttribute('aria-expanded','true');renderTotalSheet(snapshot);
  totalSheet.querySelector('#vx-total-sheet-title').focus({preventScroll:true});
}
function syncMobileTotal(){
  const mobile=document.querySelector('.booking-mobile-summary');
  if(!mobile||!mobileDetailsMedia.matches){if(totalSheet?.open)totalSheet.close();return}
  const summary=bookingSummarySnapshot();if(!summary)return;
  let trigger=mobile.querySelector(':scope > .vx-total-trigger');
  if(!trigger){
    trigger=document.createElement('a');trigger.href='#vx-booking-total-sheet';trigger.setAttribute('role','button');trigger.className='vx-total-trigger';trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-controls','vx-booking-total-sheet');trigger.setAttribute('aria-expanded','false');
    trigger.innerHTML='<span></span><div class="vx-total-number"><strong></strong><i aria-hidden="true"></i></div>';
    trigger.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();openTotalSheet(trigger)});trigger.addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();trigger.click()}});
    mobile.append(trigger);mobile.classList.add('vx-total-ready');
  }
  setTextIfChanged(trigger.querySelector(':scope > span'),summary.updating?'Уточнюємо вартість':summary.pending?'Сума після погодження':summary.title);
  setTextIfChanged(trigger.querySelector('.vx-total-number strong'),summary.total);
  const aria='Деталі розрахунку · '+summary.total;if(trigger.getAttribute('aria-label')!==aria)trigger.setAttribute('aria-label',aria);
  renderTotalSheet(summary);
}
function syncSummaryUX(){if(neighborHintState&&!sameNeighborHintScope(neighborHintState,neighborHintScope()))clearNeighborHint();if(deliveryPolicy&&document.querySelector('.booking-choice-row button.is-selected,.booking-choice-row button[aria-pressed="true"]')?.textContent.includes('Доставка'))renderDeliveryFeeCore();deliveryPriceCallout();syncMobileTotal()}
function queueSummaryUX(){if(summaryFrame)return;summaryFrame=requestAnimationFrame(()=>{summaryFrame=0;syncSummaryUX()})}
function renderDeliveryFee(){renderDeliveryFeeCore();queueSummaryUX()}
function bindSummaryUX(){
  if(!document.querySelector('.booking-form'))return;
  const observer=new MutationObserver(queueSummaryUX);
  observer.observe(document.querySelector('.booking-form'),{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','value']});
  document.addEventListener('input',queueSummaryUX,true);document.addEventListener('vacleaner:address-selected',queueSummaryUX);
  mobileDetailsMedia.addEventListener?.('change',queueSummaryUX);queueSummaryUX();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bindSummaryUX,{once:true});else bindSummaryUX();

function renderMobileDeposit(value){
  const mobile=document.querySelector('.booking-mobile-summary');
  if(!mobile)return;
  let note=mobile.querySelector('.vx-mobile-deposit');
  if(!note){note=document.createElement('small');note.className='vx-mobile-deposit';mobile.querySelector('div')?.appendChild(note)}
  setTextIfChanged(note,value&&value!=='—'?'Залоговий платіж: '+value:'Залоговий платіж — після вибору дат');
}
function renderDeposit(){
  const amount=depositAmount(),summary=document.querySelector('.booking-summary');
  if(summary){
    const total=summary.querySelector('.booking-summary-total');
    if(total){
      const prepayment=ensureSummaryFinanceRow(summary,total,'vx-summary-prepayment','Передплата','Сплачуєте після підтвердження. Входить у вартість.');
      setTextIfChanged(prepayment.querySelector('strong'),'200 грн');
      const row=ensureSummaryFinanceRow(summary,total,'vx-summary-deposit','Залоговий платіж','Не входить у вартість. Сплачуєте при отриманні; залишок повертаємо після фінального розрахунку.');
      setTextIfChanged(row.querySelector('strong'),amount?formatMoney(amount):'—');
      const totalLabel=summary.querySelector('.booking-summary-total span');if(!deliveryPolicy||!document.querySelector('.booking-choice-row button.is-selected,.booking-choice-row button[aria-pressed="true"]')?.textContent.includes('Доставка'))setTextIfChanged(totalLabel,'Вартість бронювання');
      const note=summary.querySelector('.vx-summary-deposit-note')||summary.querySelector(':scope > p');
      if(note){if(note.className!=='vx-summary-deposit-note')note.className='vx-summary-deposit-note';setTextIfChanged(note,'Після повернення техніки з передоплати та залогового платежу віднімається вартість оренди, доставки, додаткових засобів і використаної хімії. Залишок повертається клієнту або клієнт доплачує різницю.');}
    }
  }
  renderMobileDeposit(amount?formatMoney(amount):'');
  const conditions=document.querySelector('.booking-conditions ul');
  if(conditions&&conditions.children[0])setTextIfChanged(conditions.children[0],'Передплата 200 грн сплачується тільки після підтвердження заявки, закріплює дату та входить у вартість оренди.');
  if(conditions&&conditions.children[1])setTextIfChanged(conditions.children[1],'Новий клієнт надсилає документ менеджеру приватно. Повторному клієнту, чиї дані вже є в базі, повторно надсилати документ не потрібно.');
  if(conditions&&conditions.children[2])setTextIfChanged(conditions.children[2],amount?`Залоговий платіж ${formatMoney(amount)} сплачується під час отримання техніки. Після повернення техніки з передоплати та залогового платежу віднімається вартість оренди, доставки, додаткових засобів і використаної хімії. Залишок повертається клієнту або клієнт доплачує різницю.`:'Залоговий платіж сплачується під час отримання техніки. Після повернення техніки з передоплати та залогового платежу віднімається вартість оренди, доставки, додаткових засобів і використаної хімії. Залишок повертається клієнту або клієнт доплачує різницю.');
}

function renderConsent(){
  const span=document.querySelector('.booking-consent:not(.vx-marketing-consent) > span');
  if(!span||span.dataset.vxConsentFixed==='1')return;
  const terms=document.createElement('a');
  terms.href='/umovy/';terms.target='_blank';terms.rel='noopener';terms.textContent='умови бронювання';
  const privacy=document.createElement('a');
  privacy.href='/polityka-konfidenciynosti/';privacy.target='_blank';privacy.rel='noopener';privacy.textContent='політику конфіденційності';
  span.replaceChildren(
    document.createTextNode('Погоджуюсь на обробку контактних даних для цієї заявки та приймаю '),
    terms,
    document.createTextNode(' і '),
    privacy,
    document.createTextNode('.')
  );
  span.dataset.vxConsentFixed='1';
}

const requestedProduct=new URLSearchParams(location.search).get('product')||'';
const validRequestedProduct=productCodes.some(([,code])=>code===requestedProduct);
function renderPrefilledProduct(){
  const section=document.querySelector('#booking-products'),list=section?.querySelector('.booking-products');
  if(!section||!list||!validRequestedProduct)return;
  const selected=list.querySelector('button.is-selected,button[aria-pressed="true"],button.selected');
  if(!selected)return;
  section.classList.add('vx-product-prefilled');
  let bar=section.querySelector('.vx-product-prefill-bar');
  if(!bar){
    bar=document.createElement('div');bar.className='vx-product-prefill-bar';
    bar.innerHTML='<span><small>Ваш вибір</small><strong></strong></span><button type="button" aria-expanded="false"><span>Змінити техніку</span><i aria-hidden="true">↔</i></button>';
    section.querySelector('.booking-step-heading')?.insertAdjacentElement('afterend',bar);
    bar.querySelector('button').onclick=()=>{
      const expanded=section.classList.toggle('vx-product-expanded');
      bar.querySelector('button').setAttribute('aria-expanded',String(expanded));
      bar.querySelector('button span').textContent=expanded?'Згорнути список':'Змінити техніку';
    };
    list.addEventListener('click',event=>{
      if(!event.target.closest('button')||!section.classList.contains('vx-product-expanded'))return;
      setTimeout(()=>{section.classList.remove('vx-product-expanded');const button=bar.querySelector('button');button.setAttribute('aria-expanded','false');button.querySelector('span').textContent='Змінити техніку';renderPrefilledProduct()},0);
    });
  }
  const title=selected.querySelector('strong')?.textContent?.trim()||'Обрана техніка';
  const barTitle=bar.querySelector('strong');if(barTitle&&barTitle.textContent!==title)barTitle.textContent=title;
}


const LOYALTY_API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5';
const PHONE_PROMO_API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-phone-promo-v1';
let loyaltyTimer=0;
let autoSmsPromoCode='';
function normalizePhone(value){
  const digits=String(value||'').replace(/\D/g,'');
  if(digits.length===10&&digits.startsWith('0'))return '+38'+digits;
  if(digits.length===12&&digits.startsWith('380'))return '+'+digits;
  return '';
}
function loyaltyBox(input){
  let box=input.closest('label')?.querySelector('.public-loyalty-status');
  if(!box){
    box=document.createElement('div');
    box.className='public-loyalty-status';
    input.closest('label')?.appendChild(box);
  }
  return box;
}
function promoInput(){return document.querySelector('.booking-promo-field input')}
function setNativeInputValue(input,value){
  if(!input)return;
  const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
  if(setter)setter.call(input,value);else input.value=value;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('change',{bubbles:true}));
}
function applySmsPromoCode(code,phone){
  const input=promoInput();if(!input)return false;
  const clean=String(code||'').toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,32);
  const current=String(input.value||'').toUpperCase();
  const previous=String(input.dataset.autoSmsPromo||autoSmsPromoCode||'').toUpperCase();
  if(!clean){
    if(previous&&current===previous){setNativeInputValue(input,'');delete input.dataset.autoSmsPromo;delete input.dataset.autoSmsPromoPhone;autoSmsPromoCode=''}
    return false;
  }
  // A code from the SMS link or one typed by the client always wins over phone discovery.
  if(current&&current!==previous)return false;
  if(current!==clean)setNativeInputValue(input,clean);
  input.dataset.autoSmsPromo=clean;input.dataset.autoSmsPromoPhone=phone;autoSmsPromoCode=clean;
  return true;
}
async function checkLoyalty(input){
  const phone=normalizePhone(input.value);
  const box=loyaltyBox(input);
  const promoField=promoInput();
  if(promoField?.dataset.autoSmsPromoPhone&&promoField.dataset.autoSmsPromoPhone!==phone)applySmsPromoCode('',phone);
  if(!phone){applySmsPromoCode('',phone);box.hidden=true;box.textContent='';return}
  box.hidden=false;box.className='public-loyalty-status checking';box.textContent='Перевіряємо бонуси за номером…';
  try{
    const [loyaltyResponse,promoResponse]=await Promise.all([
      fetch(LOYALTY_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'loyalty_lookup',customerPhone:phone})}),
      fetch(PHONE_PROMO_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'lookup',customerPhone:phone})})
    ]);
    const [data,promoData]=await Promise.all([loyaltyResponse.json(),promoResponse.json().catch(()=>({promo:null}))]);
    const loyalty=data?.loyalty;
    const smsPromo=promoResponse.ok?promoData?.promo||null:null;
    if(!loyaltyResponse.ok||!loyalty)throw new Error('lookup_failed');
    if(smsPromo&&smsPromo.code){
      const applied=applySmsPromoCode(smsPromo.code,phone);
      const benefit=smsPromo.discountType==='fixed'?`${Math.max(0,Number(smsPromo.discountValue)||0)} грн`:`−${Math.max(0,Number(smsPromo.discountValue)||0)}%`;
      box.className='public-loyalty-status active';
      box.innerHTML=`<small>Активований персональний бонус</small><strong>${smsPromo.campaignName||'Ваш бонус'} · ${benefit}</strong><span>${applied?'Бонус уже активований за вашим номером — знижку підставлено в бронювання.':'За номером є активний SMS-бонус. Ваш введений промокод залишили без змін.'}</span><em>${applied?'Нічого вводити вручну не потрібно':'Перевіримо найвигіднішу знижку при розрахунку'}</em>`;
    }else{
      applySmsPromoCode('',phone);
      if(loyalty.percent>0){
        const isVip=Number(loyalty.percent)>=10||String(loyalty.level||'').toLowerCase()==='vip';
        box.className='public-loyalty-status active';
        box.innerHTML=`<small>Ваш рівень лояльності</small><strong>${isVip?'VIP':'Regular'} · −${isVip?10:5}% на оренду техніки</strong><span>Знижка враховується автоматично.</span>${isVip?'<em>Максимальний рівень VAcleaner</em>':'<em>VIP · −10% після 6 завершених оренд</em>'}`;
      }else{
        box.className='public-loyalty-status neutral';
        box.innerHTML='<small>Ваш рівень лояльності</small><strong>Start</strong><span>Знижка −5% після 3 завершених оренд.</span><em>VIP · −10% після 6 завершених оренд</em>';
      }
    }
  }catch{
    box.className='public-loyalty-status neutral';
    box.textContent='Не вдалося перевірити лояльність. Заявку можна оформити без цього.';
  }
}

function renderContactChannels(){
  const grid=document.querySelector('#booking-contact .booking-contact-grid');
  if(!grid)return;
  const labels=[...grid.querySelectorAll(':scope > label')];
  const phoneLabel=labels.find(label=>/Телефон/i.test(String(label.textContent||'')));
  const legacyTelegramLabel=labels.find(label=>/^Telegram/i.test(String(label.textContent||'').trim()));
  const legacyTelegramInput=legacyTelegramLabel?.querySelector('input');
  if(legacyTelegramLabel){legacyTelegramLabel.classList.add('vx-contact-backing');legacyTelegramLabel.hidden=true}
  // Refreshing settings must not replace a focused messenger field or its value.
  if(grid.querySelector(':scope > .vx-contact-preference'))return;
  grid.querySelectorAll('.vx-instagram-contact,.vx-preferred-contact,.vx-contact-preference').forEach(node=>node.remove());

  const shell=document.createElement('details');
  shell.className='vx-contact-preference';
  shell.innerHTML=`<summary><span>Зручніше в месенджері?</span><small>необов’язково</small></summary><div class="vx-contact-preference-body"><p>Телефон уже достатній для бронювання. Якщо зручніше — можемо написати.</p><div class="vx-contact-segments" role="group" aria-label="Месенджер для зв’язку"><button type="button" data-vac-channel="telegram" aria-pressed="false">Telegram</button><button type="button" data-vac-channel="instagram" aria-pressed="false">Instagram</button></div><label class="vx-contact-detail" hidden><span data-vac-contact-detail-title>Контакт</span><input data-vac-contact-detail maxlength="80" type="text" autocomplete="off"></label></div>`;
  (phoneLabel||labels[1]||labels[0])?.insertAdjacentElement('afterend',shell);
  const detailWrap=shell.querySelector('.vx-contact-detail'),detailInput=shell.querySelector('[data-vac-contact-detail]'),detailTitle=shell.querySelector('[data-vac-contact-detail-title]');
  let channel='phone';
  const setChannel=(next,{keepValue=false}={})=>{
    channel=['phone','telegram','instagram'].includes(next)?next:'phone';
    shell.querySelectorAll('[data-vac-channel]').forEach(btn=>{const active=btn.dataset.vacChannel===channel;btn.classList.toggle('active',active);btn.setAttribute('aria-pressed',active?'true':'false')});
    detailWrap.hidden=channel==='phone';
    if(channel==='telegram'){detailTitle.textContent='Telegram';detailInput.placeholder='@username або номер';detailInput.inputMode='text';if(!keepValue)detailInput.value=String(legacyTelegramInput?.value||'').trim()}
    else if(channel==='instagram'){detailTitle.textContent='Instagram';detailInput.placeholder='@username';detailInput.inputMode='text';if(!keepValue)detailInput.value=''}
    else if(!keepValue)detailInput.value='';
    if(legacyTelegramInput)legacyTelegramInput.value=channel==='telegram'?String(detailInput.value||'').trim():'';
  };
  shell.querySelectorAll('[data-vac-channel]').forEach(btn=>btn.addEventListener('click',()=>{const previous=channel;const previousValue=String(detailInput.value||'').trim();setChannel(btn.dataset.vacChannel);if(previous===btn.dataset.vacChannel&&previous!=='phone')detailInput.value=previousValue;detailInput.dispatchEvent(new Event('input',{bubbles:true}));if(channel!=='phone')detailInput.focus()}));
  detailInput.addEventListener('input',()=>{if(legacyTelegramInput)legacyTelegramInput.value=channel==='telegram'?String(detailInput.value||'').trim():''});
  if(String(legacyTelegramInput?.value||'').trim()){setChannel('telegram');shell.open=true}else setChannel('phone');

  window.__VAC_BOOKING_CONTACT__=()=>{
    const value=String(detailInput.value||'').trim();
    const telegram=channel==='telegram'?value:'';
    const instagram=channel==='instagram'?value.replace(/^@/,''):'';
    let preferred=channel;
    if(preferred!=='phone'&&!value)preferred='phone';
    return{telegram,instagram,preferredContact:preferred};
  };
}

function renderLoyaltyHint(){
  const heading=document.querySelector('#booking-contact .booking-step-heading');
  if(!heading||heading.parentElement.querySelector('.vx-loyalty-hint'))return;
  const hint=document.createElement('p');
  hint.className='vx-loyalty-hint';
  hint.innerHTML='<b>Вже орендували у VAcleaner?</b> Введіть той самий номер — покажемо ваш рівень лояльності та врахуємо знижку автоматично.';
  heading.insertAdjacentElement('afterend',hint);
}
function bindLoyalty(){
  const promo=promoInput();
  if(promo&&!promo.dataset.smsManualBound){
    promo.dataset.smsManualBound='1';
    promo.addEventListener('input',event=>{if(event.isTrusted&&promo.dataset.autoSmsPromo&&String(promo.value||'').toUpperCase()!==String(promo.dataset.autoSmsPromo).toUpperCase()){delete promo.dataset.autoSmsPromo;delete promo.dataset.autoSmsPromoPhone;autoSmsPromoCode=''}});
  }
  document.querySelectorAll('input[type="tel"]').forEach(input=>{
    if(input.dataset.loyaltyBound)return;
    input.dataset.loyaltyBound='1';
    input.addEventListener('input',()=>{clearTimeout(loyaltyTimer);loyaltyTimer=setTimeout(()=>checkLoyalty(input),450)});
    if(input.value)checkLoyalty(input);
  });
}

let refreshAttempts=0;
function refreshBindings(){
  apply();
  renderLoyaltyHint();
  renderContactChannels();
  bindLoyalty();
  renderDeposit();
  renderPickupLocationNote();
  renderDeliveryFee();
  renderConsent();
  renderPrefilledProduct();
  if(refreshAttempts<12){
    refreshAttempts+=1;
    setTimeout(refreshBindings,500);
  }
}
function refreshDeliverySettings(){
  const read=++deliverySettingsRead;
  return fetch(API,{cache:'no-store'})
  .then(r=>r.ok?r.json():Promise.reject(new Error('settings_failed')))
  .then(d=>{if(read!==deliverySettingsRead)return;deliverySettingsReady=true;deliveryPolicy=d?.deliveryPolicy?.policyVersion===2?d.deliveryPolicy:null;const remoteSlots=validSlots(d?.slots);if(remoteSlots)slots=remoteSlots;if(d?.depositRules)depositRules={...depositRules,...d.depositRules};if(d?.deliveryPricing&&typeof d.deliveryPricing==='object')deliveryPricing=normalizeDeliveryPricing(d.deliveryPricing);else if(Number.isFinite(Number(d?.deliveryFee))&&Number(d.deliveryFee)>=0)deliveryPricing.local=Math.round(Number(d.deliveryFee));refreshBindings()})
  .catch(()=>{if(read!==deliverySettingsRead)return;deliverySettingsReady=false;serverDeliveryEstimate=null;clearNeighborHint();refreshBindings()});
}
refreshDeliverySettings();
window.addEventListener('offline',()=>{deliverySettingsRead++;deliverySettingsReady=false;serverDeliveryEstimate=null;clearNeighborHint();renderDeliveryFee()});
window.addEventListener('online',()=>{void refreshDeliverySettings()});
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  deliverySettingsReady=false;
  serverDeliveryEstimate=null;clearNeighborHint();
  renderDeliveryFee();
  void refreshDeliverySettings();
});
const depositObserver=new MutationObserver(()=>requestAnimationFrame(()=>{renderDeposit();renderDeliveryFee()}));
let lateDepositObserver=null;
function bindBookingSlots(){lateDepositObserver?.disconnect();refreshBindings();depositObserver.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','value']});document.addEventListener('change',()=>{renderDeposit();renderPickupLocationNote();renderDeliveryFee();renderPrefilledProduct()},true);document.addEventListener('input',event=>{if(event.target?.closest?.('.booking-delivery-address'))requestAnimationFrame(renderDeliveryFee)},true);document.addEventListener('vacleaner:address-selected',event=>{if(event.detail?.mode==='public')requestAnimationFrame(renderDeliveryFee)});document.addEventListener('click',()=>setTimeout(()=>{renderDeposit();renderPickupLocationNote();renderDeliveryFee();renderPrefilledProduct()},0),true)}
// Preserve the original early booking bindings. The hydration loader may instead
// activate this file after DOMContentLoaded, when those bindings must not be
// replayed (including address and delivery handlers). In that path mirror the
// deposit already rendered in the authoritative desktop summary; no new pricing
// computation or network request. If DOMContentLoaded is still pending, its
// original bind disconnects the temporary mirror.
document.addEventListener('DOMContentLoaded',bindBookingSlots,{once:true});
if(document.readyState!=='loading'){
  const syncDeposit=()=>{
    const value=document.querySelector('.booking-summary .vx-summary-deposit strong')?.textContent?.trim();
    renderMobileDeposit(value||'');
  };
  lateDepositObserver=new MutationObserver(syncDeposit);
  lateDepositObserver.observe(document.body,{childList:true,subtree:true,characterData:true});
  syncDeposit();
}

// Keep the booking payload enrichment in the same closure as the delivery
// tariff and settlement resolver. Otherwise manual addresses throw inside the
// fetch wrapper and silently lose request IDs and address metadata.
// v4.1.47.2 — attach verified distance metadata to booking estimates/creation.
  const BOOKING_API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5';
  const priorFetch=window.fetch.bind(window);
  // Persist only an opaque request UUID and a salted SHA-256 digest, never
  // customer/contact/address/booking fields or a copy of the payload.
  const pendingCreateStorageKey='vacleaner.public.booking.pending.v1';
  const inflightCreates=new Map();
  let createLockTail=Promise.resolve();
  let serverOffer=null;
  let latestEstimateRequest=0,latestEstimateBasket=null;
  // This is only an in-memory comparison of pricing inputs, not a new
  // calculator. Read the same controls as the compiled React availability
  // effect. Contact name/comment and entrance details never change a price.
  function estimateBasket(body){
    return {productCode:String(body.productCode||''),startDate:String(body.startDate||''),returnDate:String(body.returnDate||''),
      pickupWindow:String(body.pickupWindow||''),returnWindow:String(body.returnWindow||''),fulfillment:String(body.fulfillment||''),
      extras:Array.isArray(body.extras)&&body.extras.every(x=>typeof x?.code==='string'&&x.code&&x.quantity===1)?body.extras.map(x=>x.code):null,storyMention:body.storyMention===true,storyGiftChoice:String(body.storyGiftChoice||''),
      promoCode:normalizedPromo(body.promoCode),phone:normalizePhone(body.customerPhone)};
  }
  function estimateBasketMatches(basket){
    if(!basket)return true;
    if(!basket.extras)return false;
    const form=document.querySelector('.booking-form');if(!form)return false;
    const dates=form.querySelectorAll('#booking-dates input[type="date"]'),windows=form.querySelectorAll('#booking-dates select');
    const mode=form.querySelector('#booking-extras .booking-choice-row button.is-selected,#booking-extras .booking-choice-row button[aria-pressed="true"]')?.textContent||'';
    const fulfillment=/Доставка/.test(mode)?'delivery':/Самовивіз/.test(mode)?'pickup':'';
    const promo=form.querySelector('.booking-promo-field input'),phone=form.querySelector('input[type="tel"]');
    if(selectedProductCode()!==basket.productCode||dates[0]?.value!==basket.startDate||dates[1]?.value!==basket.returnDate||
      windows[0]?.value!==basket.pickupWindow||windows[1]?.value!==basket.returnWindow||fulfillment!==basket.fulfillment||
      normalizedPromo(promo?.value)!==basket.promoCode||normalizePhone(phone?.value)!==basket.phone)return false;
    // Recommended extras can be collapsed without changing the basket. Check
    // every currently rendered option against the request; hidden options
    // cannot have been changed without an earlier pricing event.
    for(const label of form.querySelectorAll('#booking-extras label[data-extra-code]')){
      const input=label.querySelector('input[type="checkbox"]');
      if(input&&input.checked!==basket.extras.includes(label.dataset.extraCode))return false;
    }
    const story=form.querySelector('.booking-story-toggle input[type="checkbox"]');
    const gift=form.querySelector('input[name="storyGift"]:checked');
    return (!story||story.checked===basket.storyMention)&&(!story?.checked||!gift||gift.value===basket.storyGiftChoice);
  }
  function invalidateChangedEstimateBasket(){
    if(!latestEstimateBasket||estimateBasketMatches(latestEstimateBasket))return;
    latestEstimateBasket=null;latestEstimateRequest++;serverOffer=null;clearServerDeliveryEstimate();
    if(deliveryPolicy)queueSummaryUX();
  }
  const basketInputs='#booking-dates input[type="date"],#booking-dates select,#booking-extras label[data-extra-code] input,.booking-story-toggle input,input[name="storyGift"],.booking-promo-field input,.booking-form input[type="tel"]';
  for(const type of ['input','change'])document.addEventListener(type,event=>{
    if(event.target?.matches(basketInputs))invalidateChangedEstimateBasket();
  },true);
  document.addEventListener('click',event=>{
    if(event.target?.closest('#booking-products .booking-products button,#booking-dates .vx-slot-options button,#booking-extras .booking-choice-row button'))
      queueMicrotask(invalidateChangedEstimateBasket);
  },true);
  window.addEventListener('offline',()=>{serverOffer=null;latestEstimateBasket=null;latestEstimateRequest++;});
  document.addEventListener('input',event=>{
    if(event.target?.matches('.booking-delivery-address input')){
      // The separate entrance/orientation field is not React's route address
      // and cannot change the rental/delivery price. Preserve its current
      // selected-house read, while invalidating any pending create offer.
      if(event.target===deliveryAddressInput())latestEstimateRequest++;
      serverOffer=null;
    }
  },true);
  const quoteMoney=amount=>new Intl.NumberFormat('uk-UA').format(amount)+' грн';
  const stableValue=value=>Array.isArray(value)?value.map(stableValue):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stableValue(value[key])])):value;
  const createFingerprint=body=>{
    const logical={...body};
    // These fields are refreshed route/quote evidence, not a new customer
    // intent. The server separately checks the accepted amount and revision.
    for(const key of ['action','clientRequestId','deliveryAddressVerified','deliveryDistanceKm','deliveryRouteKm','deliveryLat','deliveryLon','deliveryDistanceSource','deliveryQuoteAcceptance'])delete logical[key];
    const clean=(value,max)=>typeof value==='string'?value.trim().replace(/[<>]/g,'').slice(0,max):'';
    logical.customerPhone=normalizePhone(logical.customerPhone)||clean(logical.customerPhone,80);
    logical.customerName=clean(logical.customerName,80);
    logical.customerComment=clean(logical.customerComment,800);
    logical.customerTelegram=clean(logical.customerTelegram,80);
    logical.customerInstagram=clean(logical.customerInstagram,80).replace(/^@/,'');
    logical.promoCode=clean(logical.promoCode,32).toUpperCase().replace(/[^A-Z0-9_-]/g,'');
    logical.deliveryAddress=logical.fulfillment==='delivery'?clean(logical.deliveryAddress,180):'';
    logical.deliveryAddressDetail=logical.fulfillment==='delivery'?clean(logical.deliveryAddressDetail,180):'';
    return JSON.stringify(stableValue(logical));
  };
  const pendingDigest=async(id,key)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id+'\n'+key)))).map(n=>n.toString(16).padStart(2,'0')).join('');
  function readPendingCreate(){
    const raw=localStorage.getItem(pendingCreateStorageKey);
    if(raw===null)return null;
    const record=JSON.parse(raw);
    if(!record||typeof record.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.id)||typeof record.digest!=='string'||!/^[0-9a-f]{64}$/.test(record.digest))throw new Error('pending_create_record_invalid');
    return record;
  }
  function withCreateLock(task){
    // Serialize storage read/digest/write across tabs where supported, and
    // always within one tab. The database remains the final same-UUID guard.
    if(navigator.locks?.request)return navigator.locks.request(pendingCreateStorageKey,task);
    const work=createLockTail.then(task);
    createLockTail=work.then(()=>{},()=>{});
    return work;
  }
  async function acquirePendingCreate(key){
    return withCreateLock(async()=>{
      const prior=readPendingCreate();
      if(prior&&await pendingDigest(prior.id,key)===prior.digest)return prior;
      if(prior&&!window.confirm('Попередня заявка могла бути вже створена. Дані нової заявки відрізняються. Щоб не створити дублікат, поверніться до попередніх даних або перевірте заявку з менеджером. Надіслати саме нову заявку?'))return null;
      const id=crypto.randomUUID(),record={id,digest:await pendingDigest(id,key)};
      localStorage.setItem(pendingCreateStorageKey,JSON.stringify(record));
      const saved=readPendingCreate();
      if(saved?.id!==record.id||saved.digest!==record.digest)throw new Error('pending_create_record_unconfirmed');
      return record;
    });
  }
  const blockedCreate=(error,status=409)=>new Response(JSON.stringify({error}),{status,headers:{'Content-Type':'application/json'}});
  function sendPublicCreate(input,init,body,createKey){
    // Multiple clicks while the first fetch is in flight share one request.
    const prior=inflightCreates.get(createKey);
    if(prior)return prior.then(response=>response.clone());
    const request=(async()=>{
      let record;
      try{record=await acquirePendingCreate(createKey)}catch{
        window.alert('Не можемо безпечно зберегти номер заявки на цьому пристрої. Дозвольте зберігання даних сайту або зверніться до менеджера. Заявку не надіслано.');
        return blockedCreate('booking_request_storage_unavailable',503);
      }
      if(!record)return blockedCreate('booking_new_intent_cancelled');
      const requestId=record.id;
      body.clientRequestId=requestId;
      let response;
      try{response=await priorFetch(input,{...init,body:JSON.stringify(body)})}catch(error){
        // Do not let a lost response look like a safe fresh booking on mobile.
        // The durable key stays untouched, and the caller handles the error.
        window.alert('Підтвердження заявки не отримано. Заявка могла бути збережена. Повторіть із тими самими даними або перевірте її з менеджером.');
        throw error;
      }
      const result=await response.clone().json().catch(()=>null);
      if(response.ok&&result?.success===true&&typeof result.bookingCode==='string'&&result.bookingCode.trim()){
        // Only a confirmed committed response may clear this exact record.
        // A failed/malformed response or transport rejection must retain it.
        try{
          await withCreateLock(()=>{
            const saved=readPendingCreate();
            if(saved?.id===record.id&&saved.digest===record.digest)localStorage.removeItem(pendingCreateStorageKey);
          });
        }catch{} // A retained ID is safer than silently inventing a new one.
        serverOffer=null;
      }else if(response.status===409){
        if(result?.error==='booking_request_unverified'){
          window.alert('Не вдалося підтвердити попередню заявку. Зв’яжіться з нами, щоб перевірити бронювання. Не створюйте повторну заявку.');
          return response;
        }
        if(!window.__VAC_DELIVERY_ZONE_PREVIEW__?.())return response;
        if(result?.error==='delivery_quote_refresh_required'){
          serverOffer=null;
          serverDeliveryEstimate=null;
          void refreshDeliverySettings();
          window.alert('Тариф оновився. Перевірте нову суму перед надсиланням.');
        }
        if(result?.error==='delivery_quote_changed'&&result.estimate){
          serverOffer={key:createKey,amount:result.estimate.deliveryAmount,revision:result.estimate.deliveryTariffRevision};
          window.alert(serverOffer.amount===null?'Вартість доставки узгодимо до передоплати. Повторіть надсилання, щоб підтвердити заявку.':'Актуальна доставка · '+quoteMoney(serverOffer.amount)+'. Повторіть надсилання, щоб підтвердити суму.');
        }
      }
      return response;
    })();
    inflightCreates.set(createKey,request);
    const clear=()=>{if(inflightCreates.get(createKey)===request)inflightCreates.delete(createKey)};
    request.then(clear,clear);
    return request.then(response=>response.clone());
  }
  // React requests availability after its 320ms address debounce, which
  // may finish well before the selected or transferred house's authoritative route quote.
  // Hold that original read (never replay it) until its own route settles.
  // Otherwise its pre-route identity can never supply the final booking total.
  function waitForSelectedDeliveryRoute(field,selectedAddress,generation,basket,signal){
    return new Promise(resolve=>{
      let timer;
      const owns=()=>latestEstimateRequest===generation&&field?.isConnected&&
        field===deliveryAddressInput()&&field.value.trim()===selectedAddress&&estimateBasketMatches(basket)&&
        !signal?.aborted&&navigator.onLine!==false;
      const finish=ready=>{
        clearTimeout(timer);
        document.removeEventListener('vacleaner:address-selected',check);
        document.removeEventListener('input',check,true);
        window.removeEventListener('offline',check);
        signal?.removeEventListener('abort',check);
        resolve(ready);
      };
      const check=()=>{
        if(!owns())finish(false);
        else if(window.__VAC_DELIVERY_META__?.().pending!==true)finish(true);
      };
      document.addEventListener('vacleaner:address-selected',check);
      document.addEventListener('input',check,true);
      window.addEventListener('offline',check);
      signal?.addEventListener('abort',check,{once:true});
      // The underlying selected-route fetch aborts at 16s (handoff at 12s). Bound the read
      // independently in case its input was detached or an event was lost.
      timer=setTimeout(()=>finish(owns()&&window.__VAC_DELIVERY_META__?.().pending!==true),17000);
      check();
    });
  }
  const publicBookingFetch=(input,init)=>{
    let createKey='', estimateRequest=0,estimateIdentity='',promoRequest=0,promoRequestCode='',isCreate=false,requestBasket=null;
    try{
      const url=typeof input==='string'?input:input?.url||'';
      if(String(url).startsWith(BOOKING_API)&&typeof init?.body==='string'){
        const body=JSON.parse(init.body),action=String(body?.action||'');
        if(['availability','promo_lookup','create'].includes(action)){
          const estimating=action==='availability'||action==='promo_lookup';
          // Check the original React body BEFORE addressParts reads the current
          // DOM. An old read must not inherit newer route evidence, or cancel
          // the current generation merely by arriving late.
          const field=deliveryAddressInput(),selectedAddress=field?.value.trim();
          const originalAddress=String(body.deliveryAddress||'').split(' · ')[0].trim();
          const currentMeta=window.__VAC_DELIVERY_META__?.()||{};
          if(estimating&&body.fulfillment==='delivery'&&deliveryPolicy&&(currentMeta.verified===true||currentMeta.pending===true)&&selectedAddress&&originalAddress!==selectedAddress)
            return Promise.resolve(new Response(JSON.stringify({error:'delivery_estimate_superseded'}),{status:409}));
          if(estimating&&deliveryPolicy&&body.fulfillment==='delivery'){
            requestBasket=estimateBasket(body);
            if(!estimateBasketMatches(requestBasket))
              return Promise.resolve(new Response(JSON.stringify({error:'delivery_estimate_superseded'}),{status:409}));
          }
          if(estimating){latestEstimateBasket=requestBasket;latestEstimateRequest++;promoRequest=latestEstimateRequest;promoRequestCode=normalizedPromo(body.promoCode);clearServerDeliveryEstimate();if(deliveryPolicy)queueSummaryUX()}
          if(action==='create'){
            isCreate=true;
            const contact=window.__VAC_BOOKING_CONTACT__?.()||{};
            if(contact.telegram)body.customerTelegram=contact.telegram;
            if(contact.instagram)body.customerInstagram=contact.instagram;
            body.preferredContact=contact.preferredContact||'phone';
          }
          const mode=document.querySelector('#booking-extras .booking-choice-row button.is-selected,#booking-extras .booking-choice-row button[aria-pressed="true"]')?.textContent||'';
          if(/Доставка/.test(mode)||body.fulfillment==='delivery'){
            if(action==='create'&&(!deliverySettingsReady||navigator.onLine===false)) {
              void refreshDeliverySettings();
              return Promise.resolve(new Response(JSON.stringify({error:'delivery_settings_unavailable'}),{status:503}));
            }
            const meta=window.__VAC_DELIVERY_META__?.()||{};
            body.fulfillment='delivery';
            const addressParts=window.__VAC_DELIVERY_ADDRESS_PARTS__?.(body.deliveryAddress)||{address:body.deliveryAddress,detail:''};
            if(estimating&&body.fulfillment==='delivery'&&deliveryPolicy&&meta.pending===true&&selectedAddress&&originalAddress===selectedAddress){
              const generation=latestEstimateRequest;
              return waitForSelectedDeliveryRoute(field,selectedAddress,generation,requestBasket,init.signal).then(ready=>{
                // A later edit/request owns the price; never send its
                // predecessor with the newer house's route coordinates.
                if(!ready||generation!==latestEstimateRequest||field!==deliveryAddressInput()||field.value.trim()!==selectedAddress||!estimateBasketMatches(requestBasket)||
                  window.__VAC_DELIVERY_META__?.().pending===true||init.signal?.aborted||navigator.onLine===false)
                  return new Response(JSON.stringify({error:'delivery_estimate_superseded'}),{status:409});
                return publicBookingFetch(input,init);
              });
            }
            body.deliveryAddress=addressParts.address||body.deliveryAddress;
            body.deliveryAddressDetail=addressParts.detail||'';
            body.deliveryAddressVerified=meta.verified===true;
            // Preserve the typed locality; unknown locality stays a manual quote.
            if(meta.pricingDistanceKm!=null&&Number.isFinite(Number(meta.pricingDistanceKm)))body.deliveryDistanceKm=Number(meta.pricingDistanceKm);
            if(meta.routeKm!=null&&Number.isFinite(Number(meta.routeKm)))body.deliveryRouteKm=Number(meta.routeKm);
            if(meta.lat!=null&&Number.isFinite(Number(meta.lat)))body.deliveryLat=Number(meta.lat);
            if(meta.lon!=null&&Number.isFinite(Number(meta.lon)))body.deliveryLon=Number(meta.lon);
            if(meta.distanceSource)body.deliveryDistanceSource=String(meta.distanceSource);
            const preview=window.__VAC_DELIVERY_ZONE_PREVIEW__?.();
            if(preview&&estimating){estimateRequest=latestEstimateRequest;estimateIdentity=deliveryIdentity()}
            if(action==='create'&&preview){
              createKey=createFingerprint(body);
              const quote=serverOffer?.key===createKey?serverOffer:preview;
              const message=quote.amount===null?'Надіслати заявку з погодженням доставки до передоплати?':'Підтвердити доставку за '+quoteMoney(quote.amount)+'?';
              if(!window.confirm(message))return Promise.resolve(new Response(JSON.stringify({error:'delivery_confirmation_cancelled'}),{status:409}));
              body.deliveryQuoteAcceptance={policyVersion:2,address:body.deliveryAddress,amount:quote.amount,revision:quote.revision};
            }
          }
          if(isCreate)return sendPublicCreate(input,init,body,createKey||createFingerprint(body));
          init={...init,body:JSON.stringify(body)};
        }
      }
    }catch{
      if(isCreate){
        window.alert('Не вдалося підготувати заявку. Повторіть спробу. Заявку не надіслано.');
        return Promise.resolve(blockedCreate('booking_request_prepare_failed',503));
      }
    }
    const request=priorFetch(input,init);
    if(estimateRequest||promoRequest){
      const address=document.querySelector('.booking-delivery-address input')?.value;
      return Promise.resolve(request).then(response=>{
        if(requestBasket&&!estimateBasketMatches(requestBasket)){
          invalidateChangedEstimateBasket();
          return new Response(JSON.stringify({error:'delivery_estimate_superseded'}),{status:409});
        }
        if(response.ok)response.clone().json().then(result=>{
          if(promoRequest===latestEstimateRequest&&estimateBasketMatches(requestBasket))settlePromoEstimate(promoRequestCode,result.estimate,true);
          if(estimateRequest===latestEstimateRequest&&estimateBasketMatches(requestBasket)&&address===document.querySelector('.booking-delivery-address input')?.value&&result.estimate?.deliveryPolicyVersion===2)
            window.__VAC_SET_DELIVERY_ESTIMATE__?.(result.estimate,estimateIdentity);
        }).catch(()=>{if(promoRequest===latestEstimateRequest)settlePromoEstimate(promoRequestCode,null,false)});
        else if(promoRequest===latestEstimateRequest)settlePromoEstimate(promoRequestCode,null,false);
        return response;
      }).catch(error=>{if(promoRequest===latestEstimateRequest)settlePromoEstimate(promoRequestCode,null,false);throw error});
    }
    return request;
  };
  window.fetch=publicBookingFetch;
})();

// v3.0.23 — public nearest-availability UX.
// This layer observes booking API responses and enriches the existing availability card
// without changing the Next.js bundle.
(()=>{
  const BOOKING_API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5';
  const originalFetch=window.fetch.bind(window);
  const dateFmt=new Intl.DateTimeFormat('uk-UA',{day:'numeric',month:'long'});
  const windowLabel=value=>value==='evening'?'вечір':'ранок';
  const setNativeValue=(el,value)=>{
    if(!el)return;
    const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
    const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;
    if(setter)setter.call(el,value);else el.value=value;
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  };
  function applySuggestedPeriod(next){
    const grid=document.querySelector('.booking-date-grid');
    if(!grid)return;
    const dates=[...grid.querySelectorAll('input[type="date"]')],windows=[...grid.querySelectorAll('select')];
    setNativeValue(dates[0],next.startDate);
    setNativeValue(windows[0],next.pickupWindow);
    setNativeValue(dates[1],next.returnDate);
    setNativeValue(windows[1],next.returnWindow);
    grid.scrollIntoView({block:'center',behavior:'smooth'});
  }
  function nearestPanel(){
    return document.querySelector('.vx-nearest-availability-panel');
  }
  function clearNearest(){
    nearestPanel()?.remove();
  }
  function renderNearest(next){
    if(!next?.startDate){clearNearest();return}
    const card=document.querySelector('.availability-card');
    if(!card)return;
    const start=dateFmt.format(new Date(next.startDate+'T12:00:00'));
    const label=`${start}, ${windowLabel(next.pickupWindow)}`;
    let panel=nearestPanel();
    if(!panel){
      panel=document.createElement('aside');
      panel.className='vx-nearest-availability-panel';
      panel.setAttribute('aria-live','polite');
      const title=document.createElement('strong');
      title.className='vx-nearest-title';
      const copy=document.createElement('span');
      copy.className='vx-nearest-copy';
      const actions=document.createElement('div');
      actions.className='vx-nearest-actions';
      const button=document.createElement('button');
      button.type='button';
      button.className='vx-use-nearest';
      const hint=document.createElement('small');
      hint.textContent='Або виберіть іншу дату вручну.';
      actions.append(button,hint);
      panel.append(title,copy,actions);
      card.insertAdjacentElement('afterend',panel);
    }
    panel.querySelector('.vx-nearest-title').textContent='На цей час техніка зайнята';
    panel.querySelector('.vx-nearest-copy').textContent=`Найближче вільне вікно для цього комплекту й тієї самої тривалості — ${label}.`;
    const button=panel.querySelector('.vx-use-nearest');
    button.textContent=`Обрати ${start} · ${windowLabel(next.pickupWindow)}`;
    button.onclick=()=>applySuggestedPeriod(next);
    panel.dataset.startDate=next.startDate;
    panel.dataset.pickupWindow=next.pickupWindow||'morning';
  }
  window.fetch=async(input,init)=>{
    const response=await originalFetch(input,init);
    try{
      const url=typeof input==='string'?input:input?.url||'';
      if(String(url).startsWith(BOOKING_API)){
        let action='';
        if(typeof init?.body==='string')action=JSON.parse(init.body)?.action||'';
        if(action==='availability'||action==='create'){
          const data=await response.clone().json();
          if(data?.nextAvailable&&data?.available!==true)renderNearest(data.nextAvailable);
          else if(data?.available===true)clearNearest();
        }
      }
    }catch{}
    return response;
  };
})();
