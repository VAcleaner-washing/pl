(()=>{
'use strict';
const ENDPOINT='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-address-v1';
const APIKEY='sb_publishable_-UdAKDf5jzIP6N9rBp927g_VhyJKeog';
const DETAILS_SEPARATOR=' · ';
const attached=new WeakMap();
let activeAdmin=null,activePublic=null,activeCalculator=null,publicReady=false;
let pageFullViewport={width:0,height:0};
function publicKeyboardOpen(){
  const vv=window.visualViewport,layout=Math.max(innerHeight,document.documentElement.clientHeight),focused=document.activeElement?.matches?.('.booking-delivery-address input,#delivery-check-address');
  if(Math.abs(innerWidth-pageFullViewport.width)>2)pageFullViewport={width:innerWidth,height:layout};
  if(!focused&&(!vv||pageFullViewport.height-vv.height<100))pageFullViewport.height=layout;
  return Boolean(focused&&vv&&Math.max(layout,pageFullViewport.height)-vv.height>100);
}
let bookingEditing=false,bookingKeyboardPoll=0,bookingReleasedAt=0;
let bookingFullHeight=Math.max(innerHeight,document.documentElement.clientHeight,window.visualViewport?.height||0);
const phoneBooking=()=>window.matchMedia('(max-width:620px)').matches;
function bookingEditable(){
  const el=document.activeElement;
  return el?.closest?.('.booking-form')&&el.matches('textarea,select,input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="hidden"]):not([type="reset"]):not([type="range"]),[contenteditable="true"]')&&!el.disabled&&!el.readOnly?el:null;
}
function syncPublicAddressKeyboard(){
  const root=document.documentElement,form=document.querySelector('.booking-form'),focused=phoneBooking()&&form&&bookingEditable();
  const layout=Math.max(innerHeight,root.clientHeight),visual=window.visualViewport?.height||layout;
  if(!phoneBooking()||!form){bookingEditing=false;bookingReleasedAt=0;clearInterval(bookingKeyboardPoll);bookingKeyboardPoll=0;root.classList.remove('vac-public-address-keyboard');return}
  if(focused){
    // A WKWebView can resize both height values together or retain its native
    // accessory while reporting full height. Every editable field owns the
    // editing session; viewport geometry alone cannot dismiss it.
    bookingEditing=true;bookingReleasedAt=0;root.classList.add('vac-public-address-keyboard');
    if(!bookingKeyboardPoll)bookingKeyboardPoll=setInterval(syncPublicAddressKeyboard,120);
    return;
  }
  if(!bookingEditing){bookingFullHeight=Math.max(layout,visual);root.classList.remove('vac-public-address-keyboard');return}
  // Poll as well as listen: native Done can lose focus without a reliable
  // visualViewport event. Remount the fixed dock only after blur/settling.
  if(!bookingReleasedAt)bookingReleasedAt=Date.now();
  const elapsed=Date.now()-bookingReleasedAt,shrunk=bookingFullHeight-Math.min(layout,visual)>100;
  if(elapsed<280||(shrunk&&elapsed<1100))return;
  bookingEditing=false;bookingReleasedAt=0;clearInterval(bookingKeyboardPoll);bookingKeyboardPoll=0;
  root.classList.remove('vac-public-address-keyboard');bookingFullHeight=Math.max(layout,visual);
}
// Native Done/Enter on a single-line editor ends editing instead of causing a
// premature booking submit. Address option Enter is already handled on target;
// multi-line comments retain normal new-line behavior.
document.addEventListener('keydown',event=>{
  const el=bookingEditable();if(!phoneBooking()||!el||event.defaultPrevented||event.key!=='Enter'||!el.matches('input:not([type="date"]):not([type="time"])'))return;
  event.preventDefault();el.blur();syncPublicAddressKeyboard();
});
document.addEventListener('change',event=>{const el=bookingEditable();if(phoneBooking()&&el===event.target&&el.matches('select,input[type="date"],input[type="time"]')){el.blur();syncPublicAddressKeyboard()}});



const nativeValueSetter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
function setInputValue(input,value){
  if(!input)return;
  if(nativeValueSetter)nativeValueSetter.call(input,value);else input.value=value;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('change',{bubbles:true}));
}
function esc(value){return String(value||'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))}
function splitStored(value){
  const raw=String(value||'').trim();
  const i=raw.indexOf(DETAILS_SEPARATOR);
  return i>0?{base:raw.slice(0,i).trim(),details:raw.slice(i+DETAILS_SEPARATOR.length).trim()}:{base:raw,details:''};
}
function compose(ctx,fallback=''){
  if(!ctx)return String(fallback||'').trim();
  const base=String(ctx.input?.value||fallback||'').trim();
  const details=String(ctx.details?.value||'').trim().replace(/\s+/g,' ');
  return base+(details?`${DETAILS_SEPARATOR}${details}`:'');
}
function addressParts(ctx,fallback=''){
  if(!ctx){const parsed=splitStored(fallback);return{address:parsed.base,detail:parsed.details}}
  return{
    address:String(ctx.input?.value||fallback||'').trim(),
    detail:String(ctx.details?.value||'').trim().replace(/\s+/g,' '),
  };
}
function clearMeta(input){
  if(!input)return;
  delete input.dataset.vacAddressSelected;
  delete input.dataset.vacAddressSettlement;
  delete input.dataset.vacAddressDistanceKm;
  delete input.dataset.vacAddressPricingDistanceKm;
  delete input.dataset.vacAddressRouteKm;
  delete input.dataset.vacAddressRoutePending;
  delete input.dataset.vacAddressDistanceSource;
  delete input.dataset.vacAddressLat;
  delete input.dataset.vacAddressLon;
  delete input.dataset.vacAddressAreaType;
}
function addressMeta(ctx){
  if(!ctx?.input)return {verified:false,settlement:'',distanceKm:null,pricingDistanceKm:null,routeKm:null,distanceSource:'',lat:null,lon:null,areaType:'',address:''};
  const numberMeta=name=>{const raw=ctx.input.dataset[name];const value=raw===''||raw==null?null:Number(raw);return Number.isFinite(value)?value:null};
  const calculator=ctx.mode==='calculator';
  const display=String(ctx.input.value||'').trim();
  const verified=ctx.input.dataset.vacAddressSelected==='1'&&(!calculator||Boolean(ctx.selected&&ctx.selectedDisplay===display&&normalizeSettlement(parseDeliveryAddress(ctx.selected).settlement)===normalizeSettlement(ctx.input.dataset.vacAddressSettlement)));
  return {
    verified,
    settlement:String(ctx.input.dataset.vacAddressSettlement||''),
    distanceKm:numberMeta('vacAddressDistanceKm'),
    pricingDistanceKm:numberMeta('vacAddressPricingDistanceKm'),
    routeKm:numberMeta('vacAddressRouteKm'),
    pending:ctx.input.dataset.vacAddressRoutePending==='1',
    distanceSource:String(ctx.input.dataset.vacAddressDistanceSource||''),
    lat:numberMeta('vacAddressLat'),
    lon:numberMeta('vacAddressLon'),
    areaType:String(ctx.input.dataset.vacAddressAreaType||''),
    address:calculator?(verified?ctx.selected:''):display,
    ...(calculator?{displayAddress:display}:{}),
  };
}
// Parse only an explicit settlement. A street/house alone is not evidence of a city.
// Keep this pure parser in sync across the autocomplete and booking Edge contract.
function parseDeliveryAddress(value) {
  const raw=String(value||"").split(" · ")[0].trim().replace(/\s+/g," ");
  const localityPrefix=/^(?:(?:місто|село|селище|смт)\s+|(?:смт\.|[мс]\.)\s*)/iu;
  const streetPrefix=/^(?:вулиця|вул\.?|улица|ул\.?|провулок|пров\.?|переулок|пер\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа|майдан|набережна|узвіз|алея)\s+/iu;
  const housePattern=/^(.*?)[,\s]+(\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?)$/u;
  const houseOnly=/^\d{1,5}(?:[\p{L}]|-[\p{L}]|[/-]\d{1,5}[\p{L}]?)?$/u;
  const contactDetails=/(?:під[’'ʼ`]?їзд|подъезд|квартир|домофон|орієнтир|телефон|поверх|(?:^|[^\p{L}\p{N}])(?:тел|кв)\.?(?=\s*\d)|(?:^|[\s,;])кв\.(?:\s|\d)|\d{6,}|[+@;])/iu;
  const publicStreetShape=/^(?:(?:(?:місто\s+|м\.\s*)?Полтава)(?:,\s*|\s+))?(?:(?:провулок|пров\.?)\s+Телефонний|Телефонний(?:\s+провулок)?)(?:[,\s]+\d{1,5}(?:\p{L}|-\p{L}|[/-]\d{1,5}\p{L}?)?)?(?:(?:,\s*|\s+)(?:місто\s+|м\.\s*)?Полтава)?$/iu;
  const privateDetails={test(value){const v=String(value);return contactDetails.test(publicStreetShape.test(v)?v.replace(/Телефонний/iu,""):v)}};
  const known=["Старі Санжари","Rozsoshentsi","Верхні Млини","Нижні Млини","Терентіївка","Horbanivka","Shcherbani","Говтвянчик","Горбанівка","Микільське","Розсошенці","Сем'янівка","Супрунівка","Тахтаулове","Бричківка","Вакуленці","Калашники","Макухівка","Абазівка","Затурине","Кованчик","Кротенки","Poltava","Верхоли","Полтава","Терешки","Шостаки","Щербані","Гожули","Копили","Мачухи","Мильці","Стасі","Гора","Жуки"];
  const norm=v=>String(v||"").normalize("NFKC").toLocaleLowerCase("uk-UA").replace(/[’'ʼ`]/gu,"'");
  const cleanLocal=v=>v.replace(localityPrefix,"").trim();
  const locality=v=>Boolean(v&&!streetPrefix.test(v)&&!houseOnly.test(v)&&/^\p{L}[\p{L} .’'ʼ`-]{0,79}$/u.test(cleanLocal(v))&&!privateDetails.test(v));
  let street=raw,settlement="";
  const parts=raw.split(",").map(x=>x.trim()).filter(Boolean);
  if(!privateDetails.test(raw)){
    if(parts.length>=2&&housePattern.test(parts.slice(0,-1).join(", "))&&locality(parts.at(-1))){
      settlement=cleanLocal(parts.at(-1));street=parts.slice(0,-1).join(", ");
    }else if(parts.length>=2&&locality(parts[0])&&!housePattern.test(parts[0])&&!houseOnly.test(parts[1])&&(housePattern.test(parts.slice(1).join(", "))||parts.length===2&&(streetPrefix.test(parts[1])||localityPrefix.test(parts[0])||known.some(n=>norm(n)===norm(cleanLocal(parts[0])))))){
      settlement=cleanLocal(parts[0]);street=parts.slice(1).join(", ");
    }else{
      const bare=cleanLocal(raw),normalized=norm(bare);
      const begin=known.find(n=>normalized.startsWith(norm(n)+" "));
      const suffixStreet=(v)=>v.trim().replace(/\s+(?:місто|село|селище|смт\.?|[мс]\.)$/iu,"").trim();
      const end=known.find(n=>normalized.endsWith(" "+norm(n))&&housePattern.test(suffixStreet(bare.slice(0,-n.length))));
      const explicit=localityPrefix.test(raw)&&bare.match(/^(.+?)\s+((?:вулиця|вул\.?|провулок|пров\.?|проспект|просп\.?|бульвар|бул\.?|шосе|площа)\s+.+)$/iu);
      if(explicit&&locality(explicit[1])){settlement=explicit[1];street=explicit[2]}
      else if(begin&&!streetPrefix.test(bare)){settlement=begin;street=bare.slice(begin.length).trim()}
      else if(end){settlement=end;street=suffixStreet(bare.slice(0,-end.length))}
    }
  }
  const m=street.match(housePattern);
  const aliases={poltava:"Полтава",rozsoshentsi:"Розсошенці",shcherbani:"Щербані",horbanivka:"Горбанівка"};
  const key=norm(settlement);
  return {street:m?m[1].trim():street,house:m?m[2]:"",settlement:Object.hasOwn(aliases,key)?aliases[key]:settlement,safe:!privateDetails.test(raw)};
}

window.__VAC_PARSE_DELIVERY_ADDRESS__=parseDeliveryAddress;

// Advertised only by the successful current ON search response. OFF keeps
// the existing neighbour-estimate eligibility and response behavior.
let streetEstimateAvailable=false,ownStreetMode=false;
window.__VAC_STREET_ESTIMATE_AVAILABLE__=()=>streetEstimateAvailable;
// Display-only neighbour estimate. Never route through addressMeta, selection,
// verification datasets, a quote ID, or a booking/financial payload.
function displayEstimateHint(payload,policy,core){
  const estimate=payload?.estimate;
  if(!payload||Object.keys(payload).length!==1||!estimate||
    Object.keys(estimate).sort().join(',')!=='distanceMaxKm,distanceMinKm,kind'||
    !['estimate_only','street_estimate_only'].includes(estimate.kind))return null;
  const min=estimate.distanceMinKm,max=estimate.distanceMaxKm;
  const streetOnly=estimate.kind==='street_estimate_only';
  if(typeof min!=='number'||typeof max!=='number'||!Number.isFinite(min)||!Number.isFinite(max)||
    min<0||max<=0||max<min||max>(streetOnly?85:15))return null;
  const normalized=core?.normalizeDeliveryZones?.(policy,core.config?.deliveryZonesV2);
  if(!normalized)return null;
  // Use outward tenths so presentation never narrows a proven interval.
  const lo=Math.floor(min*10)/10,hi=Math.ceil(max*10)/10;
  // A street can cross the outer tariff boundary. Show only an explicitly
  // manual price in that case, never a fixed amount based on a partial range.
  if(hi>normalized.zones.at(-1).maxKm){
    if(!streetOnly)return null;
    return Object.freeze({kind:'street_estimate_only',distanceMinKm:lo,distanceMaxKm:hi,
      distanceText:lo.toLocaleString('uk-UA')+'–'+hi.toLocaleString('uk-UA')+' км',
      manualPrice:true,fullText:'За погодженням',oneText:'За погодженням',
      note:'Орієнтир за вулицею · будинок не підтверджено. Межі тарифу перевищено; суму погодить менеджер до передоплати.'});
  }
  const matches=normalized.zones.filter((z,i)=>lo<=z.maxKm&&(i===0||hi>normalized.zones[i-1].maxKm));
  if(!matches.length)return null;
  const amounts=matches.map(z=>z.amount),fullMinAmount=Math.min(...amounts),fullMaxAmount=Math.max(...amounts);
  const oneMinAmount=Math.round(fullMinAmount/2),oneMaxAmount=Math.round(fullMaxAmount/2);
  const fmt=n=>n.toLocaleString('uk-UA'),range=(a,b,unit)=>fmt(a)+(a===b?'':'–'+fmt(b))+' '+unit;
  return Object.freeze({kind:estimate.kind,distanceMinKm:lo,distanceMaxKm:hi,fullMinAmount,fullMaxAmount,oneMinAmount,oneMaxAmount,
    distanceText:range(lo,hi,'км'),fullText:range(fullMinAmount,fullMaxAmount,'грн'),oneText:range(oneMinAmount,oneMaxAmount,'грн'),
    note:streetOnly?'Орієнтир за вулицею · будинок не підтверджено. Остаточну суму менеджер підтвердить до передоплати.':'Остаточну суму менеджер підтвердить до передоплати.'});
}
function canDeliveryEstimateHint(address,policy,core=window.VACLEANER_CORE){
  const base=splitStored(address).base,parsed=parseDeliveryAddress(base);
  const street=historicalRouteStreet(parsed.street,parsed.settlement);
  const town=historicalRouteSettlement(parsed.settlement);
  if(ownStreetMode&&!streetEstimateAvailable)return false;
  const oldEligible=town==='полтава'&&street.type&&/^[1-9]\d{0,4}$/.test(parsed.house);
  const streetEligible=streetEstimateAvailable&&town&&street.name.length>=3&&
    /^[1-9]\d{0,2}(?:[\p{L}]|-[\p{L}]|[/-][1-9]\d{0,2}[\p{L}]?)?$/u.test(parsed.house);
  return Boolean(parsed.safe&&base.length>=5&&base.length<=140&&
    !/[<>\u0000-\u001f]/u.test(base)&&(streetEstimateAvailable?streetEligible:oldEligible)&&
    street.name&&
    parsed.street.length<=100&&/^[\p{L}\p{N} .’'ʼ`«»"()-]+$/u.test(parsed.street)&&
    core?.config?.deliveryZonesV2&&core.normalizeDeliveryZones?.(policy,core.config.deliveryZonesV2));
}
window.__VAC_CAN_DELIVERY_ESTIMATE_HINT__=canDeliveryEstimateHint;
async function fetchDeliveryEstimateHint({address,policy,signal}={}){
  const base=splitStored(address).base,core=window.VACLEANER_CORE;
  if(signal?.aborted||!canDeliveryEstimateHint(base,policy,core))return null;
  const controller=new AbortController(),abort=()=>controller.abort();
  signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,16000);
  try{
    if(signal?.aborted)return null;
    const response=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json',apikey:APIKEY},
      body:JSON.stringify({action:'neighbor_estimate',q:base,publicLookup:true}),signal:controller.signal});
    if(!response.ok||controller.signal.aborted||signal?.aborted)return null;
    const payload=await response.json();
    if(controller.signal.aborted||signal?.aborted)return null;
    return displayEstimateHint(payload,policy,core);
  }catch{return null}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
}
window.__VAC_DELIVERY_ESTIMATE_HINT__=fetchDeliveryEstimateHint;

function hasHouseNumber(value){return Boolean(parseDeliveryAddress(splitStored(value).base).house)}
function isDeliveryContext(ctx){
  if(ctx.mode==='calculator')return Boolean(ctx.input.closest('#delivery-check'));
  if(ctx.mode==='public')return Boolean(ctx.input.closest('.booking-delivery-address'));
  const form=ctx.input.closest('form');return form?.querySelector('[name="fulfillment"]')?.value==='delivery';
}
function setStatus(ctx,type,text,showAttribution=true){
  if(!ctx.status)return;
  const manager=ctx.mode==='admin'||ctx.adminCalculator;
  const verified=manager&&ctx.input.dataset.vacAddressSelected==='1'&&ctx.selected===String(ctx.input.value||'').trim();
  const unresolved=manager&&!verified&&(type==='manual'||(type==='hint'&&text.includes('Менеджер уточнить')));
  let copy=`<span>${esc(text)}</span>`;
  if(verified){
    const detail=ctx.adminCalculator?'':type==='loading'?'Розраховуємо маршрут…':type==='manual'?'Маршрут або вартість доставки не підтверджено. Погодьте вартість вручну.':text.replace(/^Адресу знайдено[.]?\s*/,'');
    copy=`<span class="manager-address-copy"><strong>Адресу підтверджено</strong>${detail?`<small class="${type==='manual'?'is-unresolved':''}">${esc(detail)}</small>`:''}</span>`;
  }else if(ctx.drvChoice&&ctx.selected===String(ctx.input.value||'').trim())copy='<span>Адреса є в реєстрі · тариф уточнимо до передоплати.</span>';
  else if(unresolved)copy='<span class="manager-address-copy"><strong>Адресу не підтверджено</strong><small>Перевірте адресу або погодьте вартість доставки вручну.</small></span>';
  const className=`vac-address-status ${type||''}${verified?' manager-address-confirmed':unresolved?' manager-address-unconfirmed':''}`.trim();
  const html=`${copy}${ctx.drvAttribution?'<a href="https://data.gov.ua/dataset/0c2e49b0-5420-4ae0-9c6a-b633108cdfab" target="_blank" rel="noopener noreferrer">ЦВК / ДРВ · CC Attribution</a> ':''}${showAttribution?(ctx.registryAttribution?'<a href="https://mbk.rada-poltava.gov.ua/" target="_blank" rel="noopener noreferrer">Адресний реєстр Полтави</a> ':'')+'<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>':''}`;
  if(ctx.status.className!==className)ctx.status.className=className;
  if(ctx.mode!=='public'||ctx.status.innerHTML!==html)ctx.status.innerHTML=html;
}
function restoreList(ctx){
  if(!ctx.list.classList.contains('vac-address-list-viewport'))return;
  ctx.list.classList.remove('vac-address-list-viewport','vac-address-list-modal','vac-address-list-page');ctx.list.removeAttribute('style');
  if(ctx.wrap.isConnected)ctx.wrap.appendChild(ctx.list);else ctx.list.remove();
}
function closeList(ctx){
  ctx.items=[];ctx.active=-1;ctx.viewportSuppressed=false;ctx.publicAnchorSide='';ctx.list.hidden=true;ctx.input.setAttribute('aria-expanded','false');ctx.list.innerHTML='';restoreList(ctx);
  ctx.list.classList.remove('vac-address-list-public-anchor','vac-address-list-public-below');ctx.wrap.classList.remove('vac-address-wrap-public-open');ctx.list.style.removeProperty('--vac-address-height');clearCalculatorAnchor(ctx);
}
function publicBookingViewport(inputRect){
  const vv=window.visualViewport,height=vv?.height||innerHeight;
  // WKWebView reports pageTop/offsetTop differently while native keyboard
  // animation pans the page. They only guide available space; never decide
  // whether a valid result is allowed to appear.
  const pageOrigin=Number.isFinite(vv?.pageTop)?vv.pageTop-window.scrollY:null;
  const origins=[pageOrigin,vv?.offsetTop,0].filter(Number.isFinite);
  const containing=origins.find(y=>inputRect.bottom>y+2&&inputRect.top<y+height-2);
  const origin=containing??0;let top=origin;
  // A sticky header/progress strip is not usable space for a popup. If one
  // is currently above the field in this coordinate range, keep clear of it.
  for(const el of [document.querySelector('.site-header'),document.querySelector('.booking-progress')]){const b=el?.getBoundingClientRect();if(b&&b.bottom>top&&b.top<origin+height&&b.bottom<=inputRect.top)top=b.bottom}
  // Keep below-list clear of the native input accessory when height is stale.
  return {top,bottom:origin+height-28};
}
function positionPublicBookingList(ctx){
  if(!ctx.items.length||document.activeElement!==ctx.input)return;
  // Local absolute positioning uses the same CSS containing block as the actual
  // field. A body portal must reconcile two uncertain viewport coordinate systems;
  // a local anchor naturally follows every browser pan and scroll without jumps.
  restoreList(ctx);if(ctx.list.parentElement!==ctx.wrap)ctx.wrap.appendChild(ctx.list);
  ctx.viewportSuppressed=false;ctx.list.hidden=false;ctx.input.setAttribute('aria-expanded','true');
  ctx.wrap.classList.add('vac-address-wrap-public-open');ctx.list.classList.add('vac-address-list-public-anchor');
  const r=ctx.input.getBoundingClientRect(),v=publicBookingViewport(r),gap=6;
  const above=Math.max(0,r.top-v.top-gap),below=Math.max(0,v.bottom-r.bottom-gap);
  const wanted=Math.max(60,Math.min(216,ctx.list.scrollHeight+2));
  // Prefer above. Keep the chosen side until it truly cannot fit one tappable
  // row; avoid flipping on every small viewport/keyboard accessory change.
  let side=ctx.publicAnchorSide;
  if(!side)side=above>=Math.min(wanted,70)||above>=below?'above':'below';
  else if(side==='above'&&above<54&&below>above+30)side='below';
  else if(side==='below'&&below<54&&above>below+30)side='above';
  ctx.publicAnchorSide=side;ctx.list.classList.toggle('vac-address-list-public-below',side==='below');
  const maxHeight=Math.round(Math.max(Math.min(wanted,side==='above'?above:below),Math.min(wanted,60)));
  const value=maxHeight+'px';if(ctx.list.style.getPropertyValue('--vac-address-height')!==value)ctx.list.style.setProperty('--vac-address-height',value);
}
// The public calculator in an embedded mobile WebView can report a stale
// offsetTop while its focused field remains visibly panned into the screen.
// Keep real offscreen fields suppressed; only use the local fallback when
// the canonical calculator field is still directly hit-testable in the DOM.
function isPublicMobileCalculator(ctx){
  return ctx.mode==='calculator'&&!ctx.adminCalculator&&phoneBooking()&&Boolean(ctx.input.closest('.delivery-quote-card'));
}
function clearCalculatorAnchor(ctx){
  ctx.list.classList.remove('vac-address-list-calculator-anchor');
  ctx.wrap.classList.remove('vac-address-wrap-calculator-open');
  ctx.list.style.removeProperty('--vac-calculator-address-height');
  ctx.list.style.removeProperty('--vac-calculator-address-gap');
}
function calculatorFieldHit(ctx,r){
  if(document.activeElement!==ctx.input||!r.width||!r.height||r.bottom<=0||r.top>=innerHeight||r.right<=0||r.left>=innerWidth)return false;
  const x=Math.max(1,Math.min(innerWidth-1,r.left+r.width/2));
  const y=Math.max(1,Math.min(innerHeight-1,r.top+r.height/2));
  return ctx.input.contains(document.elementFromPoint(x,y));
}
function positionCalculatorAnchor(ctx,r,top,bottom,left,right){
  // Coherent viewport bounds can be a little late during native keyboard
  // panning. A directly hit-testable field just below that edge may still
  // expose a full option ABOVE it, inside the reported visual viewport.
  // Never mistake a distant layout hit behind the keyboard for visibility,
  // invent space in a tiny viewport, or scroll/focus the user to recover.
  const margin=6,maxEdgeDrift=28;
  if(!calculatorFieldHit(ctx,r)||right<=left||r.right<=left+margin||r.left>=right-margin||r.bottom<=top||r.top>bottom+maxEdgeDrift)return false;
  const desiredBottom=Math.min(r.top-margin,bottom-margin),available=desiredBottom-top-margin;
  if(available<58)return false; // full 44px row + list padding/border
  restoreList(ctx);if(ctx.list.parentElement!==ctx.wrap)ctx.wrap.appendChild(ctx.list);
  ctx.viewportSuppressed=false;ctx.list.hidden=false;ctx.input.setAttribute('aria-expanded','true');
  ctx.wrap.classList.add('vac-address-wrap-calculator-open');ctx.list.classList.add('vac-address-list-calculator-anchor');
  const wanted=Math.max(60,Math.min(216,ctx.list.scrollHeight+2));
  ctx.list.style.setProperty('--vac-calculator-address-height',Math.min(wanted,available)+'px');
  ctx.list.style.setProperty('--vac-calculator-address-gap',(r.top-desiredBottom)+'px');
  const bounds=ctx.list.getBoundingClientRect(),option=ctx.list.querySelector('[role="option"]'),row=option?.getBoundingClientRect();
  if(!row||bounds.top<top-margin||bounds.bottom>bottom||bounds.left<left||bounds.right>right||row.height<44||row.width<44||row.top<top||row.bottom>bottom||row.left<left||row.right>right||row.bottom>bounds.bottom+1||
    !option.contains(document.elementFromPoint(row.left+row.width/2,row.top+22))){
    clearCalculatorAnchor(ctx);return false;
  }
  return true;
}
function positionList(ctx){
  if(!ctx?.list||ctx.list.hidden&&!ctx.viewportSuppressed)return;
  if(!ctx.input.isConnected){closeList(ctx);return}
  if(ctx.mode==='public'&&phoneBooking()){positionPublicBookingList(ctx);return}
  if(ctx.list.classList.contains('vac-address-list-public-anchor')){ctx.list.classList.remove('vac-address-list-public-anchor','vac-address-list-public-below');ctx.wrap.classList.remove('vac-address-wrap-public-open');ctx.list.style.removeProperty('--vac-address-height');ctx.publicAnchorSide=''}
  if(!window.matchMedia('(max-width:900px)').matches){clearCalculatorAnchor(ctx);if(ctx.viewportSuppressed){ctx.viewportSuppressed=false;ctx.list.hidden=false;ctx.input.setAttribute('aria-expanded','true')}restoreList(ctx);return}
  const vv=window.visualViewport,r=ctx.input.getBoundingClientRect(),margin=6;
  const publicCalculator=isPublicMobileCalculator(ctx),calculatorEditing=publicCalculator&&document.activeElement===ctx.input;
  const keyboard=(ctx.mode!=='admin'&&publicKeyboardOpen())||Boolean(vv&&Math.max(innerHeight,document.documentElement.clientHeight)-vv.height>100)||document.documentElement.classList.contains('keyboard-open')||calculatorEditing;
  // The installed iOS admin modal already follows the keyboard's viewport.
  // Keep the popup in its own positioned modal card, outside the scrolling
  // fields, rather than mixing a body-fixed popup with Safari's panned viewport.
  const card=(ctx.mode==='admin'||ctx.adminCalculator)&&keyboard?ctx.input.closest('.modal-card'):null;
  const visualHeight=vv?.height||innerHeight;
  let top=vv?.offsetTop||0,left=vv?.offsetLeft||0,bottom=top+visualHeight,right=left+(vv?.width||innerWidth);
  if(calculatorEditing&&vv){
    const pageOrigin=Number.isFinite(vv.pageTop)?vv.pageTop-window.scrollY:null;
    const contains=origin=>r.bottom>origin+margin&&r.top<origin+visualHeight-margin;
    if(!contains(top)&&Number.isFinite(pageOrigin)&&calculatorFieldHit(ctx,r)){
      // WKWebView can stale either coordinate, and sometimes report both at
      // the old pan even though the field rect is already visual-relative.
      // Accept only a candidate that actually contains the focused field.
      const nearReportedTop=r.bottom<=top+margin&&top-r.bottom<=28;
      const origin=[pageOrigin,...(nearReportedTop?[0]:[])].find(value=>value>=0&&contains(value));
      if(origin!==undefined){top=origin;bottom=top+visualHeight}
    }
  }
  if(card){
    const bounds=card.getBoundingClientRect();
    top=bounds.top;left=bounds.left;bottom=bounds.bottom;right=bounds.right;
    // The form's scroll region excludes its fixed header and footer. Its
    // measured rectangle shares the same coordinate space as the input.
    for(let node=ctx.input.parentElement;node&&node!==card;node=node.parentElement){
      if(!/^(auto|scroll|hidden|clip)$/.test(getComputedStyle(node).overflowY))continue;
      const box=node.getBoundingClientRect();top=Math.max(top,box.top);bottom=Math.min(bottom,box.bottom);
    }
  }
  const vw=right-left,vh=bottom-top;
  const above=Math.max(0,r.top-top-margin*2),below=Math.max(0,bottom-r.bottom-margin*2);
  // Suspend only a genuinely clipped/offscreen anchor, retain the suggestions
  // and restore on the next nested scroll/viewport update.
  if((keyboard||ctx.viewportSuppressed)&&(vh<=0||vw<=0||r.bottom<=top+margin||r.top>=bottom-margin||r.right<=left+margin||r.left>=right-margin)){
    if(calculatorEditing&&positionCalculatorAnchor(ctx,r,top,bottom,left,right))return;
    clearCalculatorAnchor(ctx);ctx.viewportSuppressed=true;ctx.list.hidden=true;ctx.input.setAttribute('aria-expanded','false');restoreList(ctx);return;
  }
  if(ctx.viewportSuppressed){
    if(document.activeElement!==ctx.input){closeList(ctx);return}
    ctx.viewportSuppressed=false;ctx.list.hidden=false;ctx.input.setAttribute('aria-expanded','true');
  }
  if(!keyboard){clearCalculatorAnchor(ctx);restoreList(ctx);return}
  clearCalculatorAnchor(ctx);
  const portal=card||document.body;
  const stablePublic=ctx.mode==='public'&&!ctx.adminCalculator;
  const changePx=(prop,value)=>{if(Math.abs((parseFloat(ctx.list.style[prop])||0)-value)>.5||!ctx.list.style[prop])ctx.list.style[prop]=value+'px'};
  ctx.list.classList.add('vac-address-list-viewport');
  ctx.list.classList.toggle('vac-address-list-modal',Boolean(card));
  // On a panned iOS page, body-fixed layers may be shifted by the browser
  // after getBoundingClientRect; document-absolute coordinates move with the
  // input. Keep outside clipped form ancestors, measure the actual origin.
  ctx.list.classList.toggle('vac-address-list-page',ctx.mode!=='admin'&&!ctx.adminCalculator);
  if(ctx.list.parentElement!==portal)portal.appendChild(ctx.list);
  const width=Math.min(r.width,vw-margin*2);
  // Measure actual CSS positioning origin, not an assumed viewport offset.
  // This also tolerates an inset, border or translated modal containing block.
  if(stablePublic){
    changePx('width',width);
    if(!ctx.list.style.left)ctx.list.style.left='0px';
    if(!ctx.list.style.top)ctx.list.style.top='0px';
    if(ctx.publicListNeedsMeasure){ctx.list.style.height='auto';ctx.list.style.maxHeight='none';ctx.publicListNeedsMeasure=false}
  }else Object.assign(ctx.list.style,{width:width+'px',left:'0px',height:'auto',maxHeight:'none',top:'0px'});
  const origin=ctx.list.getBoundingClientRect();
  const priorLeft=stablePublic?(parseFloat(ctx.list.style.left)||0):0,priorTop=stablePublic?(parseFloat(ctx.list.style.top)||0):0;
  const natural=stablePublic?Math.ceil(Math.max(origin.height,ctx.list.scrollHeight+origin.height-ctx.list.clientHeight)):Math.ceil(origin.height),wanted=Math.min(216,natural);
  const placeAbove=above>=wanted||above>=Math.min(50,wanted)&&below<wanted&&above>=below;
  const available=placeAbove?above:below;
  if(available<Math.min(44,wanted)){
    if(calculatorEditing&&positionCalculatorAnchor(ctx,r,top,bottom,left,right))return;
    ctx.viewportSuppressed=true;ctx.list.hidden=true;ctx.input.setAttribute('aria-expanded','false');restoreList(ctx);return;
  }
  const height=Math.min(wanted,available);
  if(stablePublic){changePx('height',height);changePx('maxHeight',height)}else{ctx.list.style.height=height+'px';ctx.list.style.maxHeight=height+'px'}
  const actual=ctx.list.getBoundingClientRect().height;
  const desired=placeAbove?r.top-margin-actual:r.bottom+margin;
  const alignedLeft=Math.max(left+margin,Math.min(r.left,right-width-margin));
  if(stablePublic){changePx('left',alignedLeft-origin.left+priorLeft);changePx('top',desired-origin.top+priorTop)}else{ctx.list.style.left=(alignedLeft-origin.left)+'px';ctx.list.style.top=(desired-origin.top)+'px'}
}
let positionFrame=0;
function repositionLists(event){if(event?.type==='scroll'&&event.target instanceof Node&&activePublic?.list?.contains?.(event.target))return;if(positionFrame)return;positionFrame=requestAnimationFrame(()=>{positionFrame=0;syncPublicAddressKeyboard();for(const ctx of [activeAdmin,activePublic,activeCalculator])if(ctx&&(!ctx.list.hidden||ctx.viewportSuppressed))positionList(ctx)})}
window.addEventListener('resize',repositionLists,{passive:true});
window.addEventListener('scroll',repositionLists,{capture:true,passive:true});
window.visualViewport?.addEventListener('resize',repositionLists,{passive:true});
window.visualViewport?.addEventListener('scroll',repositionLists,{passive:true});
document.addEventListener('focusin',()=>{syncPublicAddressKeyboard();repositionLists()});document.addEventListener('focusout',()=>{repositionLists()});
function renderList(ctx,items){
  ctx.items=items||[];ctx.active=-1;ctx.viewportSuppressed=false;
  if(!ctx.items.length){closeList(ctx);return}
  ctx.list.innerHTML=ctx.items.map((item,i)=>`<button type="button" role="option" data-vac-address-index="${i}" aria-selected="false"><strong>${esc(item.label)}</strong>${item.meta?`<small>${esc(item.meta)}</small>`:''}</button>`).join('');
  ctx.publicListNeedsMeasure=true;if(ctx.mode!=='public'||!phoneBooking())ctx.publicAnchorSide='';ctx.list.hidden=false;ctx.input.setAttribute('aria-expanded','true');positionList(ctx);
  ctx.list.querySelectorAll('[data-vac-address-index]').forEach(btn=>{
    const item=ctx.items[Number(btn.dataset.vacAddressIndex)];
    const select=()=>{if(btn.isConnected&&ctx.items[Number(btn.dataset.vacAddressIndex)]===item&&!ctx.list.hidden)selectItem(ctx,Number(btn.dataset.vacAddressIndex))};
    // Preserve focus while the suggestion is being pressed. A real touch
    // completion must not depend on a compatibility click (WebKit can omit
    // it); select only the same, still visible option after a stationary
    // single-finger gesture. Scrolling, cancellation and multitouch do not
    // commit. Cancel the touchend default before removing the option so the
    // browser cannot synthesize a second activation on an underlying label.
    let touch=null,lastTouchEnd=0;
    btn.addEventListener('pointerdown',e=>{if(e.isPrimary)e.preventDefault()});
    btn.addEventListener('mousedown',e=>e.preventDefault());
    btn.addEventListener('touchstart',e=>{
      const t=e.touches[0];
      touch=e.touches.length===1?{id:t.identifier,x:t.clientX,y:t.clientY,scrollTop:ctx.list.scrollTop,valid:true}:null;
    },{passive:true});
    btn.addEventListener('touchmove',e=>{
      if(!touch)return;
      const t=e.touches[0];
      if(e.touches.length!==1||t.identifier!==touch.id||Math.hypot(t.clientX-touch.x,t.clientY-touch.y)>10||Math.abs(ctx.list.scrollTop-touch.scrollTop)>1)touch.valid=false;
    },{passive:true});
    btn.addEventListener('touchcancel',()=>{touch=null;lastTouchEnd=Date.now()},{passive:true});
    btn.addEventListener('touchend',e=>{
      const start=touch;touch=null;lastTouchEnd=Date.now();
      if(e.cancelable)e.preventDefault();
      if(!start?.valid||e.touches.length||e.changedTouches.length!==1)return;
      const t=e.changedTouches[0];
      if(t.identifier!==start.id||Math.hypot(t.clientX-start.x,t.clientY-start.y)>10||Math.abs(ctx.list.scrollTop-start.scrollTop)>1)return;
      if(!btn.contains(document.elementFromPoint(t.clientX,t.clientY)))return;
      select();
    },{passive:false});
    btn.addEventListener('click',e=>{
      // Cancel the enclosing label's default forwarding of focus to the
      // address input (it would reopen editing after a completed selection).
      e.preventDefault();
      if(Date.now()-lastTouchEnd<500&&e.detail!==0)return;
      select();
    });
  });
}

function normalizeSettlement(value) {
  const key=String(value||"").normalize("NFKC").trim().toLocaleLowerCase("uk-UA").replace(/^(?:(?:місто|село|селище|смт)\s+|(?:смт\.|[мс]\.)\s*)/iu,"").replace(/[’ʼ`]/gu,"'").replace(/\s+/g," ").trim();
  const aliases={poltava:"полтава",rozsoshentsi:"розсошенці",shcherbani:"щербані",horbanivka:"горбанівка"};
  return Object.hasOwn(aliases,key)?aliases[key]:key;
}
function localDeliverySettlement(value){
  const pricing=window.VACLEANER_CORE?.deliveryPricing||{};
  const local=Array.isArray(pricing.localSettlements)?pricing.localSettlements:['Полтава','Розсошенці','Щербані','Горбанівка'];
  const normalized=normalizeSettlement(value);
  return local.some(item=>normalizeSettlement(item)===normalized);
}
async function hydrateDistanceQuote(ctx,item){
  if(!ctx?.input||!item?.houseNumber)return;
  ctx.quoteAbort?.abort();
  const controller=new AbortController();ctx.quoteAbort=controller;
  const selectedAddress=ctx.input.value;
  const owns=()=>ctx.quoteAbort===controller&&!controller.signal.aborted&&ctx.input.isConnected&&ctx.input.value===selectedAddress&&ctx.input.dataset.vacAddressSelected==='1';
  if(ctx.mode==='public'&&window.__VAC_DELIVERY_DISPLAY_MODE__?.()==='unavailable'){
    ctx.quoteAbort=null;
    setStatus(ctx,'manual','Адресу знайдено. Тариф тимчасово недоступний.',false);
    return;
  }
  const usesZones=ctx.mode==='public'?Boolean(window.__VAC_DELIVERY_ZONE_PREVIEW__?.()):Boolean(window.__VAC_ADMIN_DELIVERY_ZONES__?.());
  if(usesZones){
    ctx.input.dataset.vacAddressRoutePending='1';
    setStatus(ctx,'loading','Адресу знайдено. Розраховуємо…');
    const timeout=setTimeout(()=>controller.abort(),16000);
    try{
      const response=await fetch(ENDPOINT.replace('vacleaner-address-v1','vacleaner-booking-v5'),{
        method:'POST',headers:{'Content-Type':'application/json',apikey:APIKEY},
        body:JSON.stringify({action:'delivery_quote',deliveryAddress:item.address}),signal:controller.signal,
      });
      const data=response.ok?await response.json():null;
      if(!owns())return;
      const quote=data?.deliveryQuote;
      const ready=quote?.quoteRequired===false&&Number.isFinite(quote?.amount)&&quote.amount>0&&Number.isFinite(quote?.routeKm)&&quote.routeKm>0;
      if(ready){
        ctx.input.dataset.vacAddressRouteKm=String(quote.routeKm);
        ctx.input.dataset.vacAddressDistanceSource='road';
      }
      setStatus(ctx,ready?'ok':'manual',ready?'Адресу знайдено. Дорожній маршрут підтверджено.':'Узгодимо вартість доставки до передоплати.',false);
    }catch{
      if(ctx.quoteAbort===controller&&ctx.input.value===selectedAddress)
        setStatus(ctx,'manual','Узгодимо вартість доставки до передоплати.',false);
    }finally{
      clearTimeout(timeout);
      if(ctx.quoteAbort===controller&&ctx.input.isConnected&&ctx.input.value===selectedAddress){
        ctx.quoteAbort=null;
        delete ctx.input.dataset.vacAddressRoutePending;
        document.dispatchEvent(new CustomEvent('vacleaner:address-selected',{detail:{mode:ctx.mode,...addressMeta(ctx)}}));
      }
    }
    return;
  }
  const local=localDeliverySettlement(item.settlement);
  const timer=setTimeout(()=>{
    if(!owns())return;
    controller.abort();ctx.quoteAbort=null;
    delete ctx.input.dataset.vacAddressRouteKm;
    if(!local)delete ctx.input.dataset.vacAddressPricingDistanceKm;
    ctx.input.dataset.vacAddressDistanceSource=local?'local_route_unavailable':'unavailable';
    if(ctx.mode!=='public'||!local)setStatus(ctx,'manual',local?'Адресу знайдено. Локальний тариф · маршрут для аналітики поки не отримано.':'Адресу знайшли, але тариф за відстанню не розрахувався. Менеджер підтвердить його до передоплати.',local);
    document.dispatchEvent(new CustomEvent('vacleaner:address-selected',{detail:{mode:ctx.mode,...addressMeta(ctx)}}));
  },6000);
  if(local){
    ctx.input.dataset.vacAddressPricingDistanceKm='0';
    ctx.input.dataset.vacAddressDistanceSource='local';
    const localFee=Math.round(Number(window.VACLEANER_CORE?.deliveryPricing?.local)||250);
    const publicLocalCopy=`Адресу знайдено. Доставка — до під’їзду · ${localFee} грн. За потреби додайте під’їзд або орієнтир.`;
    setStatus(ctx,ctx.mode==='public'?'ok':'loading',ctx.mode==='public'?publicLocalCopy:'Адресу знайдено. Рахуємо маршрут від бази для аналітики доставки…');
    try{
      const res=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','apikey':APIKEY},body:JSON.stringify({action:'quote',lat:item.lat,lon:item.lon}),signal:controller.signal});
      if(!res.ok)throw new Error('distance_quote_failed');
      const data=await res.json(),routeKm=Number(data.routeKm);
      if(!owns())return;
      const road=String(data.distanceSource||'').startsWith('road');
      if(road&&Number.isFinite(routeKm)&&routeKm>0)ctx.input.dataset.vacAddressRouteKm=String(routeKm);else delete ctx.input.dataset.vacAddressRouteKm;
      ctx.input.dataset.vacAddressDistanceSource=String(data.distanceSource||'city');
      setStatus(ctx,'ok',ctx.mode==='public'?publicLocalCopy:(road&&Number.isFinite(routeKm)&&routeKm>0?`Адресу знайдено. Локальний тариф · маршрут від бази ${routeKm.toFixed(1).replace('.',',')} км для внутрішньої аналітики.`:'Адресу знайдено. Локальний тариф · маршрут для аналітики не отримано.'));
    }catch{
      if(ctx.quoteAbort!==controller||!ctx.input.isConnected||ctx.input.value!==selectedAddress)return;
      delete ctx.input.dataset.vacAddressRouteKm;
      ctx.input.dataset.vacAddressDistanceSource='local_route_unavailable';
      setStatus(ctx,'ok',ctx.mode==='public'?publicLocalCopy:'Адресу знайдено. Локальний тариф · маршрут для внутрішньої аналітики поки не отримано.');
    }finally{clearTimeout(timer)}
    if(ctx.quoteAbort!==controller||!ctx.input.isConnected||ctx.input.value!==selectedAddress)return;
    ctx.quoteAbort=null;
    document.dispatchEvent(new CustomEvent('vacleaner:address-selected',{detail:{mode:ctx.mode,...addressMeta(ctx)}}));
    return;
  }
  setStatus(ctx,'loading','Адресу знайдено. Рахуємо відстань для доставки…');
  try{
    const res=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','apikey':APIKEY},body:JSON.stringify({action:'quote',lat:item.lat,lon:item.lon}),signal:controller.signal});
    if(!res.ok)throw new Error('distance_quote_failed');
    const data=await res.json();
    if(!owns())return;
    const pricingDistance=Number(data.pricingDistanceKm),routeKm=Number(data.routeKm);
    if(data.pricingDistanceKm!=null&&Number.isFinite(pricingDistance))ctx.input.dataset.vacAddressPricingDistanceKm=String(pricingDistance);
    if(data.routeKm!=null&&Number.isFinite(routeKm)&&routeKm>0)ctx.input.dataset.vacAddressRouteKm=String(routeKm);
    ctx.input.dataset.vacAddressDistanceSource=String(data.distanceSource||'');
    setStatus(ctx,'ok',String(data.distanceSource||'').startsWith('road')?'Адресу знайдено. Відстань для доставки розраховано.':'Адресу знайдено. Вартість доставки попередня, менеджер уточнить її до передоплати.');
  }catch{
    if(ctx.quoteAbort!==controller||!ctx.input.isConnected||ctx.input.value!==selectedAddress)return;
    delete ctx.input.dataset.vacAddressPricingDistanceKm;
    delete ctx.input.dataset.vacAddressRouteKm;
    ctx.input.dataset.vacAddressDistanceSource='unavailable';
    setStatus(ctx,'manual','Адресу знайшли, але тариф за відстанню не розрахувався. Менеджер підтвердить його до передоплати.',false);
  }finally{clearTimeout(timer)}
  if(ctx.quoteAbort!==controller||!ctx.input.isConnected||ctx.input.value!==selectedAddress)return;
  ctx.quoteAbort=null;
  document.dispatchEvent(new CustomEvent('vacleaner:address-selected',{detail:{mode:ctx.mode,...addressMeta(ctx)}}));
}
function selectItem(ctx,index){
  const item=ctx.items[index];if(!item)return;
  const bookingScroll=((ctx.mode==='admin'&&ctx.input.closest?.('#bookingForm'))||ctx.adminCalculator)&&window.matchMedia('(max-width:900px)').matches?ctx.input.closest('.booking-form-scroll'):null;
  const bookingScrollTop=bookingScroll?.scrollTop;
  ctx.abort?.abort();ctx.quoteAbort?.abort();ctx.quoteAbort=null;clearTimeout(ctx.timer);
  ctx.registryAttribution=item.provider==='poltava_municipal_registry';
  ctx.drvAttribution=isDrvReference(item);ctx.drvChoice=item.provider==='drv_local_label_index';
  // A pasted address can contain the separate entrance/orientation suffix.
  // Move it before replacing the address, keeping any independently entered
  // detail. If the combined value will not fit, keep both fields untouched.
  const typedDetail=splitStored(ctx.input.value).details;
  let selectedAddress=item.address;
  if(ctx.details&&typedDetail){
    const detail=String(ctx.details.value||'').trim().replace(/\s+/g,' ');
    const inline=typedDetail.replace(/\s+/g,' ');
    const combined=[...new Set([detail,inline].filter(Boolean))].join('; ');
    if(combined.length>120){closeList(ctx);setStatus(ctx,'manual','Уточніть під’їзд або орієнтир в окремому полі — дані не змінено.',false);return}
    ctx.details.value=combined;
    selectedAddress=splitStored(item.address).base;
  }
  ctx.setting=true;
  const displayAddress=selectedAddress;
  setInputValue(ctx.input,displayAddress);
  ctx.setting=false;
  ctx.selected=item.houseNumber?selectedAddress:'';ctx.selectedDisplay=item.houseNumber?displayAddress:'';
  if(item.houseNumber){
    clearMeta(ctx.input);
    const manual=Boolean(item.manualAddress||item.approximateCoordinates);
    if(manual){
      if(item.settlement)ctx.input.dataset.vacAddressSettlement=String(item.settlement);
      if(item.areaType)ctx.input.dataset.vacAddressAreaType=String(item.areaType);
      closeList(ctx);
      setStatus(ctx,'manual',ctx.drvChoice?'Адреса є в реєстрі · тариф уточнимо до передоплати.':'Адресу прийнято вручну — бронювання можна завершити. Менеджер перевірить її до передоплати.',false);
      document.dispatchEvent(new CustomEvent('vacleaner:address-selected',{detail:{mode:ctx.mode,...addressMeta(ctx)}}));
    }else{
      ctx.input.dataset.vacAddressSelected='1';
      ctx.input.dataset.vacAddressSettlement=String(item.settlement||'');
      ctx.input.dataset.vacAddressDistanceKm=item.distanceKm==null?'':String(item.distanceKm);
      ctx.input.dataset.vacAddressLat=item.lat==null?'':String(item.lat);
      ctx.input.dataset.vacAddressLon=item.lon==null?'':String(item.lon);
      ctx.input.dataset.vacAddressAreaType=String(item.areaType||'');
      closeList(ctx);
      document.dispatchEvent(new CustomEvent('vacleaner:address-selected',{detail:{mode:ctx.mode,...addressMeta(ctx)}}));
      if(ctx.mode==='calculator')setStatus(ctx,'hint','Адресу вибрано.');else hydrateDistanceQuote(ctx,item);
    }
    ctx.setting=true;
    ctx.input.dispatchEvent(new Event('input',{bubbles:true}));
    ctx.input.dispatchEvent(new Event('change',{bubbles:true}));
    ctx.setting=false;
    if(bookingScroll){
      // A completed address does not move the operator to another field.
      // Dismiss the keyboard once; the PWA owns its settled viewport/anchor.
      ctx.input.blur();bookingScroll.scrollTop=bookingScrollTop;
      ctx.input.dispatchEvent(new CustomEvent('vacleaner:admin-address-commit',{bubbles:true,detail:{scrollTop:bookingScrollTop}}));
    }else if(ctx.mode==='public'){ctx.input.blur();syncPublicAddressKeyboard()}else ctx.details?.focus();
  }
  else{clearMeta(ctx.input);setStatus(ctx,'hint','Вулицю знайшли — допишіть номер будинку.');closeList(ctx);if(bookingScroll){if(document.activeElement!==ctx.input)ctx.input.focus({preventScroll:true});bookingScroll.scrollTop=bookingScrollTop}else ctx.input.focus();const len=ctx.input.value.length;ctx.input.setSelectionRange?.(len,len)}
}
function setActive(ctx,index){
  const buttons=[...ctx.list.querySelectorAll('[role="option"]')];if(!buttons.length)return;
  ctx.active=(index+buttons.length)%buttons.length;
  buttons.forEach((b,i)=>{b.classList.toggle('active',i===ctx.active);b.setAttribute('aria-selected',i===ctx.active?'true':'false')});
  buttons[ctx.active]?.scrollIntoView({block:'nearest'});
}
function normalizeAddressStreet(value,settlement){return historicalRouteStreet(value,settlement).name}
function parseTypedAddress(value){return parseDeliveryAddress(value)}
function addressStreetScore(queryStreet,itemStreet,settlement){
  const q=normalizeAddressStreet(queryStreet,settlement),item=normalizeAddressStreet(itemStreet,settlement);if(!q||!item)return 0;if(q===item)return 4;if(q.includes(item)||item.includes(q))return 3;
  const qt=q.split(' ').filter(v=>v.length>=2),it=new Set(item.split(' ').filter(v=>v.length>=2));if(!qt.length)return 0;return qt.filter(v=>it.has(v)).length/qt.length>=.67?2:0;
}
// The proxy may prove an OSM old_name within the displayed settlement.
// Match the original typed alias for discovery only. Canonical address/name
// stay unchanged for selection and authoritative server route calculation.
function provenSuggestionAlias(item){
  return item?.provider==='osm_local_index'||item?.provider==='osm_local_street_index'
    ?(typeof item.matchedStreetAlias==='string'&&item.matchedStreetAlias.length<=100?item.matchedStreetAlias:''):'';
}

// Government registry labels are not geocodes. Accept only a precise,
// typed, explicitly selectable label matching the queried street/house.
function isDrvReference(item){return item?.provider==='drv_local_label_index'||item?.provider==='drv_local_street_index'}
function drvStreetIdentity(value){
  const types={вулиця:'street',вул:'street',улица:'street',ул:'street',провулок:'lane',пров:'lane',переулок:'lane',пер:'lane',проспект:'avenue',просп:'avenue',бульвар:'boulevard',бульв:'boulevard',бул:'boulevard',площа:'square',пл:'square',майдан:'square',шосе:'highway',набережна:'embankment',узвіз:'descent',алея:'alley'};
  const tokens=String(value??'').normalize('NFKC').toLocaleLowerCase('uk-UA').replace(/[’'ʼ`]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(' ').filter(Boolean);
  const positions=tokens.map((v,i)=>Object.hasOwn(types,v)?i:-1).filter(i=>i>=0);
  if(positions.length>1||positions.length===1&&positions[0]!==0&&positions[0]!==tokens.length-1)return {name:'',type:''};
  const type=positions.length?types[tokens.splice(positions[0],1)[0]]:'';
  return {name:tokens.join(' '),type};
}
function drvReferenceSuggestion(item,parsed){
  if(!parsed.safe||!item.settlement||typeof item.street!=='string'||typeof item.drvMatchedStreet!=='string'||item.lat!==null||item.lon!==null||item.distanceKm!==null||item.verified||item.quote_id||item.quoteId||item.amount!=null||item.routeKm!=null)return null;
  if(parsed.settlement&&historicalRouteSettlement(parsed.settlement)!==historicalRouteSettlement(item.settlement))return null;
  const q=drvStreetIdentity(parsed.street),matched=drvStreetIdentity(item.drvMatchedStreet),current=drvStreetIdentity(item.street);
  if(!q.name||!matched.name||!matched.type||!current.name||current.type!==matched.type||q.type&&q.type!==matched.type)return null;
  const addressPrefix=item.settlement+', '+item.street;
  if(parsed.house){
    if(item.provider!=='drv_local_label_index'||item.manualAddress!==true||item.approximateCoordinates!==true||q.name!==matched.name||historicalRouteHouse(item.houseNumber)!==historicalRouteHouse(parsed.house)||item.address!==addressPrefix+', '+item.houseNumber)return null;
    return {...item,meta:'Адреса є в реєстрі · тариф уточнимо',_score:4};
  }
  if(item.provider!=='drv_local_street_index'||item.houseNumber!==''||item.address!==addressPrefix+' '||!(matched.name.startsWith(q.name)||!q.name.includes(' ')&&matched.name.split(' ').some(t=>t.startsWith(q.name))))return null;
  return {...item,meta:'Вулиця · адресний реєстр ДРВ',_score:q.name===matched.name?4:3};
}
function relevantSuggestions(raw,items){
  const parsed=parseTypedAddress(raw),rows=(Array.isArray(items)?items:[]).map(item=>{
    if(isDrvReference(item))return drvReferenceSuggestion(item,parsed);
    // Protect the typed address even during a staggered frontend/Edge rollout.
    if(item.manualAddress||item.approximateCoordinates){
      return {...item,label:[parsed.street,parsed.house].filter(Boolean).join(', '),address:String(raw).trim(),street:parsed.street,houseNumber:parsed.house,settlement:parsed.settlement,meta:'Введена адреса · менеджер перевірить',areaType:parsed.settlement?'outside':'unknown',lat:null,lon:null,distanceKm:null,manualAddress:true,_score:4};
    }
    return {...item,_score:Math.max(addressStreetScore(parsed.street,item.street||item.label,item.settlement),addressStreetScore(parsed.street,provenSuggestionAlias(item),item.settlement))};
  }).filter(item=>item&&(!parsed.street||item._score>0)&&(!parsed.settlement||historicalRouteSettlement(parsed.settlement)===historicalRouteSettlement(item.settlement)));
  if(!parsed.house)return rows.sort((a,b)=>b._score-a._score).map(({_score,...item})=>item);
  const house=historicalRouteHouse(parsed.house);
  const exact=rows.filter(item=>{if(item.provider==='drv_local_label_index')return true;const target=historicalRouteStreet(parsed.street,item.settlement),candidate=historicalRouteStreet(item.street||item.label,item.settlement);const alias=historicalRouteStreet(provenSuggestionAlias(item),item.settlement);return (candidate.name===target.name||Boolean(alias.name&&alias.name===target.name)&&(!alias.type||alias.type===candidate.type))&&(!target.type||target.type===candidate.type)&&historicalRouteHouse(item.houseNumber)===house});
  if(exact.length)return exact.sort((a,b)=>b._score-a._score).map(({_score,...item})=>item);
  // Never tempt the client to click a different nearby house number. If OSM knows
  // only the street, keep that helper; otherwise the typed street + house remains
  // a valid manual address and booking can continue.
  return rows.filter(item=>!item.houseNumber).sort((a,b)=>b._score-a._score).map(({_score,...item})=>item);
}
function addressVariants(raw){
  const q=String(raw||'').trim().replace(/\s+/g,' '),p=parseDeliveryAddress(q);
  const variants=[q,[p.settlement,p.street,p.house].filter(Boolean).join(', ')];
  return [...new Set(variants.filter(v=>v.length>=3))].slice(0,2);
}
async function search(ctx){
  const q=String(ctx.input.value||'').trim();
  if(q.length<3){closeList(ctx);setStatus(ctx,'hint','Введіть вулицю й номер будинку — знайдемо адресу та порахуємо доставку.');return}
  // The existing address-only lookup can also suggest an exact municipal
  // building to the admin. It is already available to this site's public form;
  // do not add privileges or send customer/entrance fields to the provider.
  const query=q;
  const parsed=parseDeliveryAddress(query);
  const adminMunicipal=ctx.mode==='admin'&&parsed.safe&&Boolean(parsed.house)&&(!parsed.settlement||historicalRouteSettlement(parsed.settlement)==='полтава');
  const addressOnlyLookup=ctx.mode==='public'||ctx.mode==='calculator'||adminMunicipal;
  const lookupQuery=adminMunicipal?[parsed.settlement,parsed.street,parsed.house].filter(Boolean).join(', '):query;
  ctx.abort?.abort();const controller=new AbortController();ctx.abort=controller;
  const owns=()=>ctx.abort===controller&&ctx.input.isConnected&&String(ctx.input.value||'').trim()===q;
  const timer=setTimeout(()=>{
    if(!owns())return;
    controller.abort();ctx.abort=null;closeList(ctx);
    setStatus(ctx,'manual','Пошук адрес тимчасово недоступний. Введіть адресу вручну — менеджер перевірить її до передоплати.',false);
  },addressOnlyLookup?24000:12000);
  ctx.registryAttribution=false;ctx.drvAttribution=false;
  setStatus(ctx,'loading',ctx.mode==='public'&&hasHouseNumber(q)?'Уточнюємо адресу. Можна продовжити з введеною адресою.':'Шукаємо адресу…',false);
  try{
    let data=null,items=[];
    // The proxy already performs bounded variants. Use one bounded request
    // on the address-only path in either form.
    for(const candidate of addressOnlyLookup?[lookupQuery]:addressVariants(q)){
      const res=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','apikey':APIKEY},body:JSON.stringify({q:candidate,...(addressOnlyLookup?{publicLookup:true}:{})}),signal:controller.signal});
      if(!res.ok)continue;
      data=await res.json();
      if(!owns()||controller.signal.aborted)return;
      ownStreetMode=data?.quoteProvider==='Own OSRM test';
      streetEstimateAvailable=data?.streetEstimateAvailable===true;
      items=relevantSuggestions(query,data.suggestions);
      if(ctx.mode==='calculator')items=items.filter(item=>(item.provider==='drv_local_label_index'||!item.manualAddress&&!item.approximateCoordinates)&&item.settlement&&(!parsed.settlement||historicalRouteSettlement(item.settlement)===historicalRouteSettlement(parsed.settlement)));
      if(items.length)break;
      if(data.providerUnavailable)break;
    }
    if(!owns()||controller.signal.aborted)return;
    if(data?.providerUnavailable&&!items.length){closeList(ctx);setStatus(ctx,'manual','Пошук адрес тимчасово недоступний. Введіть адресу вручну — менеджер перевірить її до передоплати.',false);return}
    if(!items.length){closeList(ctx);setStatus(ctx,'manual',ctx.mode==='calculator'?'Точного збігу немає.':'Точного збігу немає. Введіть адресу вручну — менеджер перевірить її до передоплати. Бронювання можна завершити без вибору зі списку.',false);return}
    if(document.activeElement!==ctx.input){closeList(ctx);validate(ctx,true);return}
    ctx.registryAttribution=items.some(item=>item.provider==='poltava_municipal_registry');ctx.drvAttribution=items.some(isDrvReference);
    renderList(ctx,items);
    setStatus(ctx,'hint',items.some(item=>item.houseNumber&&!item.manualAddress&&!item.approximateCoordinates)?'Оберіть адресу зі списку — так маршрут відкриється точно.':!parsed.house&&items.some(item=>!item.houseNumber)?'Оберіть вулицю зі списку, потім введіть номер будинку.':'Можна продовжити з введеною адресою. Менеджер уточнить її до передоплати.');
  }catch(err){
    if(!owns()||err?.name==='AbortError')return;
    closeList(ctx);setStatus(ctx,'manual','Введіть адресу вручну — менеджер перевірить її до передоплати.',false);
  }finally{clearTimeout(timer);if(ctx.abort===controller)ctx.abort=null}
}
function validate(ctx,show=true){
  if(!ctx||!isDeliveryContext(ctx))return true;
  const value=String(ctx.input.value||'').trim();
  if(value.length<5||!hasHouseNumber(value)){
    if(show)setStatus(ctx,'error','Вкажіть вулицю і номер будинку.');
    ctx.input.setCustomValidity('Вкажіть вулицю і номер будинку');
    return false;
  }
  ctx.input.setCustomValidity('');
  if(!ctx.input.dataset.vacAddressSelected&&show)setStatus(ctx,'manual',ctx.drvChoice&&ctx.selected===value?'Адреса є в реєстрі · тариф уточнимо до передоплати.':ctx.mode==='calculator'?'Точний будинок не підтверджено. Вартість узгодимо до передоплати.':'Адреса введена вручну — бронювання можна завершити. Менеджер перевірить її й підтвердить вартість доставки до передоплати.',false);
  return true;
}
function bindSubmit(ctx){
  const form=ctx.input.closest('form');if(!form||form.dataset.vacAddressSubmitBound)return;
  form.dataset.vacAddressSubmitBound='1';
  form.addEventListener('submit',e=>{
    const current=ctx.mode==='admin'?activeAdmin:activePublic;
    if(!current||!isDeliveryContext(current))return;
    if(!validate(current,true)){
      e.preventDefault();e.stopImmediatePropagation();current.input.focus();current.input.reportValidity?.();
    }
  },true);
}
function retryCalculatorSearch(ctx){
  if(!ctx||ctx.mode!=='calculator'||!ctx.input.isConnected||ctx.setting||
     ctx.input.dataset.vacAddressSelected==='1'||ctx.drvChoice&&ctx.selected===ctx.input.value.trim()||!hasHouseNumber(ctx.input.value))return;
  clearTimeout(ctx.timer);
  if(ctx.items.length){renderList(ctx,ctx.items);return}
  if(!ctx.abort)void search(ctx);
}
function attach(input,mode){
  if(!input||attached.has(input))return;
  const original=splitStored(input.value);
  if(original.details&&original.base!==input.value)setInputValue(input,original.base);
  input.autocomplete='street-address';input.spellcheck=false;
  input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');
  input.placeholder='Почніть вводити: Соборності 45';

  const wrap=document.createElement('div');wrap.className='vac-address-input-wrap';
  input.parentNode.insertBefore(wrap,input);wrap.appendChild(input);
  const adminCalculator=mode==='calculator'&&Boolean(input.closest('.admin-delivery-quick-form'));
  const list=document.createElement('div');list.className='vac-address-list'+(!adminCalculator&&(mode==='calculator'||mode==='public')?' vac-address-list-light':'');list.setAttribute('role','listbox');list.hidden=true;wrap.appendChild(list);
  const status=document.createElement('div');status.className='vac-address-status hint';wrap.insertAdjacentElement('afterend',status);
  let detailBox=null,details=null;
  if(mode==='public'||mode==='admin'){
    detailBox=document.createElement('div');detailBox.className='vac-address-details';
    detailBox.innerHTML='<span>Під’їзд / орієнтир <small>необов’язково</small></span><input type="text" data-vac-address-detail="1" maxlength="120" autocomplete="off" placeholder="Наприклад: 2 під’їзд, зі сторони двору" aria-label="Під’їзд або орієнтир для доставки"><small class="vac-address-delivery-note">Доставка техніки — до під’їзду.</small>';
    status.insertAdjacentElement('afterend',detailBox);
    details=detailBox.querySelector('input');details.value=original.details;
  }
  const ctx={input,mode,adminCalculator,wrap,list,status,detailBox,details,items:[],active:-1,selected:'',selectedDisplay:'',timer:0,abort:null,quoteAbort:null,registryAttribution:false,drvAttribution:false,drvChoice:false,setting:false};
  attached.set(input,ctx);if(mode==='admin')activeAdmin=ctx;else if(mode==='calculator')activeCalculator=ctx;else activePublic=ctx;
  setStatus(ctx,'hint','Введіть вулицю й номер будинку — знайдемо адресу та порахуємо доставку.');
  if(original.base&&hasHouseNumber(original.base))setStatus(ctx,'hint','Збережена адреса. За потреби оберіть її зі списку ще раз.');
  input.addEventListener('input',()=>{
    if(ctx.setting)return;
    ctx.selected='';ctx.selectedDisplay='';ctx.abort?.abort();ctx.abort=null;ctx.quoteAbort?.abort();ctx.quoteAbort=null;ctx.registryAttribution=false;ctx.drvAttribution=false;ctx.drvChoice=false;if(ctx.mode==='public'&&window.matchMedia('(max-width:900px)').matches&&document.activeElement===input&&(ctx.list.classList.contains('vac-address-list-viewport')||ctx.list.classList.contains('vac-address-list-public-anchor'))){ctx.items=[];ctx.active=-1;ctx.viewportSuppressed=false;ctx.list.hidden=true;ctx.list.replaceChildren();ctx.input.setAttribute('aria-expanded','false')}else closeList(ctx);clearMeta(input);input.setCustomValidity('');
    // Editing a manager address invalidates the green label synchronously, not after debounce.
    if(ctx.mode==='admin'||ctx.adminCalculator)setStatus(ctx,hasHouseNumber(input.value)?'manual':'hint','Введіть або оберіть точну адресу.',false);
    clearTimeout(ctx.timer);ctx.timer=setTimeout(()=>search(ctx),ctx.mode==='public'?(hasHouseNumber(input.value)?420:600):420);
  });
  input.addEventListener('focus',()=>{if(ctx.items.length)renderList(ctx,ctx.items);else if(ctx.mode==='public'&&!ctx.setting&&!ctx.abort&&input.dataset.vacAddressSelected!=='1'&&input.value.trim().length>=3){clearTimeout(ctx.timer);ctx.timer=setTimeout(()=>search(ctx),80)}else retryCalculatorSearch(ctx)});
  input.addEventListener('blur',()=>setTimeout(()=>{if(document.activeElement===input)return;clearTimeout(ctx.timer);ctx.abort?.abort();ctx.abort=null;closeList(ctx);if(input.value.trim()){validate(ctx,ctx.mode==='public'&&!ctx.selected);if((ctx.mode==='admin'||ctx.adminCalculator)&&hasHouseNumber(input.value)&&!ctx.input.dataset.vacAddressSelected)setStatus(ctx,'manual','',false)}},140));
  input.addEventListener('keydown',e=>{
    if(ctx.list.hidden)return;
    if(e.key==='ArrowDown'){e.preventDefault();setActive(ctx,ctx.active+1)}
    else if(e.key==='ArrowUp'){e.preventDefault();setActive(ctx,ctx.active-1)}
    else if(e.key==='Enter'&&ctx.active>=0){e.preventDefault();selectItem(ctx,ctx.active)}
    else if(e.key==='Escape'){e.preventDefault();closeList(ctx)}
  });
  if(mode!=='calculator')bindSubmit(ctx);
  if(mode==='public'&&!input.value.trim()){
    let carry=null;
    try{carry=JSON.parse(sessionStorage.getItem('vacleaner_delivery_handoff_v1')||'null');sessionStorage.removeItem('vacleaner_delivery_handoff_v1')}catch{}
    if(typeof carry?.address==='string'&&carry.address.length<=180&&carry.address.length>=5&&Date.now()-Number(carry.created)>=0&&Date.now()-Number(carry.created)<5*60*1000){
      // Transfer only typed text. The same server quote re-resolves the exact
      // building and route; no client-provided coordinates or amount survive.
      setInputValue(input,carry.address);
      clearTimeout(ctx.timer);
      const display=carry.address,controller=new AbortController();ctx.quoteAbort=controller;
      input.dataset.vacAddressRoutePending='1';
      setStatus(ctx,'loading','Адресу перенесено. Підтверджуємо актуальну вартість…');
      const timeout=setTimeout(()=>controller.abort(),12000);
      const owns=()=>ctx.quoteAbort===controller&&input.isConnected&&input.value===display;
      Promise.resolve().then(()=>fetch(ENDPOINT.replace('vacleaner-address-v1','vacleaner-booking-v5'),{
        method:'POST',headers:{'Content-Type':'application/json',apikey:APIKEY},
        body:JSON.stringify({action:'delivery_quote',deliveryAddress:display}),signal:controller.signal
      })).then(async res=>res.ok?(await res.json())?.deliveryQuote:null).then(quote=>{
        if(!owns()||controller.signal.aborted)return;
        if(quote?.quoteRequired===false&&Number.isFinite(quote.amount)&&quote.amount>0&&Number.isFinite(quote.routeKm)&&quote.routeKm>0){
          ctx.selected=display;ctx.selectedDisplay=display;input.dataset.vacAddressSelected='1';
          input.dataset.vacAddressSettlement=String(parseDeliveryAddress(display).settlement||'');
          input.dataset.vacAddressRouteKm=String(quote.routeKm);input.dataset.vacAddressDistanceSource='road';
          setStatus(ctx,'ok','Адресу знайдено. Дорожній маршрут підтверджено.',false);
        }else setStatus(ctx,'manual','Узгодимо вартість доставки до передоплати.',false);
      }).catch(()=>{if(owns())setStatus(ctx,'manual','Узгодимо вартість доставки до передоплати.',false)}).finally(()=>{
        clearTimeout(timeout);if(!owns())return;
        ctx.quoteAbort=null;delete input.dataset.vacAddressRoutePending;
        document.dispatchEvent(new CustomEvent('vacleaner:address-selected',{detail:{mode:'public',...addressMeta(ctx)}}));
        // React availability and totals need the server-verified route too.
        ctx.setting=true;input.dispatchEvent(new Event('change',{bubbles:true}));ctx.setting=false;
      });
    }
  }

}
function scan(){
  for(const ctx of [activeAdmin,activePublic,activeCalculator])if(ctx&&!ctx.input.isConnected&&!ctx.list.hidden)closeList(ctx);
  document.querySelectorAll('#delivery-check-address').forEach(input=>attach(input,'calculator'));
  if(publicReady)document.querySelectorAll('.booking-delivery-address input[type="text"]:not([data-vac-address-detail])').forEach(input=>attach(input,'public'));
  document.querySelectorAll('.delivery-address-field input[name="deliveryAddress"]').forEach(input=>attach(input,'admin'));
}
function normalizeHistoricalRouteAddress(value){
  let raw=splitStored(value).base.trim();
  if(!raw)return'';
  raw=raw
    .replace(/\([^)]*(?:під[’'`ʼ]?їзд|в['’ʼ]?їзд|двір|ворота|поверх|кв\.?|орієнтир)[^)]*\)/giu,' ')
    .replace(/[,;.]?\s*(?:під[’'`ʼ]?їзд|подъезд)\s*№?\s*\d+[\p{L}\p{N}\s-]*/giu,' ')
    .replace(/[,;.]?\s*\d+\s*(?:-?й\s*)?(?:під[’'`ʼ]?їзд|подъезд)[\p{L}\p{N}\s-]*/giu,' ')
    .replace(/\s+/g,' ').replace(/\s*[,;.]\s*$/,'').trim();
  return raw;
}
function historicalRouteStreet(value,settlement=""){
  const types={вулиця:'street',вул:'street',улица:'street',ул:'street',провулок:'lane',пров:'lane',переулок:'lane',пер:'lane',проспект:'avenue',просп:'avenue',бульвар:'boulevard',бул:'boulevard',площа:'square',майдан:'square',шосе:'highway',набережна:'embankment',узвіз:'descent',алея:'alley'};
  const tokens=String(value||'').toLocaleLowerCase('uk-UA').replace(/[’'ʼ`]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/\s+/);
  const index=tokens.findIndex(token=>Object.hasOwn(types,token)),type=index<0?'':types[tokens.splice(index,1)[0]];
  // Keep city-scoped aliases aligned with the address proxy.
  const name=tokens.join(' '),aliases={"гулака артемовского":"Гулака-Артемовського","гулака артемовського":"Гулака-Артемовського","богдана хмельницкого":"Богдана Хмельницького","свято макарівський":"Свято-Макаріївський","свято макаріївський":"Свято-Макаріївський","в івасюка":"Володимира Івасюка","г хоткевича":"Гната Хоткевича","небесної стоні":"Небесної Сотні","бідного":"Олександра Бідного","юрія тимошенка тарапуньки":"Юрія Тимошенка","зигіна":"Капітана Володимира Кісельова","кондратенка":"Вокзальна","степана кондратенка":"Вокзальна","вавілова":"Миколи Вавілова","вавілова миколи":"Миколи Вавілова"};
  const town=historicalRouteSettlement(settlement),canonical=(!town||town==='полтава')&&Object.hasOwn(aliases,name)?aliases[name]:undefined;
  return {name:canonical?canonical.normalize('NFKC').toLocaleLowerCase('uk-UA').replace(/[’'ʼ`]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim():name,type};
}
function historicalRouteHouse(value){
  const aliases={a:'а',c:'с',e:'е',i:'і',o:'о',p:'р',x:'х',b:'в',h:'н',k:'к',m:'м',t:'т'};
  return String(value||'').normalize('NFKC').toLocaleLowerCase('uk-UA').replace(/\s+/gu,'').replace(/([0-9])-(?=\p{L}$)/u,'$1').replace(/[aceiopxbhkmt]/g,ch=>aliases[ch]||ch);
}
function historicalRouteSettlement(value){
  const v=String(value||'').toLocaleLowerCase('uk-UA').replace(/^(?:(?:місто|село|селище|смт)\s+|(?:смт\.|[мс]\.)\s*)/u,'').replace(/[’'ʼ`]/gu,'').trim();
  return ({poltava:'полтава',rozsoshentsi:'розсошенці',shcherbani:'щербані',horbanivka:'горбанівка'})[v]||v;
}
function historicalRouteTarget(raw,p=parseDeliveryAddress(raw)){
  return p.safe&&p.settlement&&p.house&&historicalRouteStreet(p.street).name?{settlement:p.settlement,street:p.street,houseNumber:p.house}:null;
}
function historicalRouteAddressInfo(value){
  const raw=normalizeHistoricalRouteAddress(value),parsed=parseDeliveryAddress(raw);
  return {raw,target:historicalRouteTarget(raw,parsed),missingSettlement:Boolean(parsed.safe&&parsed.house&&!parsed.settlement)};
}
function historicalRouteExact(item,target){
  if(!item||item.manualAddress||item.approximateCoordinates||!item.houseNumber||!item.street||!item.settlement||item.lat==null||item.lon==null)return false;
  const a=historicalRouteStreet(item.street,item.settlement),b=historicalRouteStreet(target.street,target.settlement),lat=Number(item.lat),lon=Number(item.lon);
  return a.name===b.name&&Boolean(a.name)&&(!a.type||!b.type||a.type===b.type)&&historicalRouteHouse(item.houseNumber)===historicalRouteHouse(target.houseNumber)&&historicalRouteSettlement(item.settlement)===historicalRouteSettlement(target.settlement)&&Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=48.8&&lat<=50.4&&lon>=33.2&&lon<=36.0;
}
async function historicalRouteRequest(body,{signal,request=fetch}={}){
  const abortError=()=>{const error=new Error('Розрахунок маршруту зупинено.');error.name='AbortError';error.code='delivery_route_aborted';return error};
  if(signal?.aborted)throw abortError();
  const controller=new AbortController();let timer=0,rejectAbort;
  const aborted=new Promise((_,reject)=>{rejectAbort=reject}),abort=()=>{rejectAbort(abortError());controller.abort()};
  signal?.addEventListener('abort',abort,{once:true});
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{const error=new Error('Сервіс маршруту відповідає надто довго. Спробуйте пізніше.');error.code='delivery_route_timeout';reject(error);controller.abort()},body.municipalFallback?22000:12000)});
  try{return await Promise.race([Promise.resolve().then(()=>{if(controller.signal.aborted)throw abortError();return request(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','apikey':APIKEY},body:JSON.stringify(body),signal:controller.signal})}).then(async response=>({ok:response.ok,data:response.ok?await response.json():null})),timeout,aborted])}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
}
async function resolveRouteForAddress(value,{signal,reportErrors=false,adminRequest}={}){
  const {raw,target}=historicalRouteAddressInfo(value);
  if(!target)return null;
  const unavailable=()=>Object.assign(new Error('Сервіс дорожнього маршруту тимчасово недоступний.'),{code:'delivery_route_unavailable'});
  try{
    const useMunicipal=typeof adminRequest==='function'&&historicalRouteSettlement(target.settlement)==='полтава';
    const res=await historicalRouteRequest({action:'route_search',q:`${target.settlement}, ${target.street}, ${target.houseNumber}`,...target,...(useMunicipal?{municipalFallback:true}:{})},{signal,request:useMunicipal?adminRequest:undefined});
    if(!res.ok||res.data?.providerUnavailable)throw unavailable();
    const suggestions=Array.isArray(res.data?.suggestions)?res.data.suggestions:[];
    const exact=suggestions.filter(item=>historicalRouteExact(item,target));
    // Do not pick a neighbouring or ambiguous building. Identical coordinates
    // from multiple result variants are one candidate.
    const distinct=new Map(exact.map(item=>[Number(item.lat).toFixed(5)+','+Number(item.lon).toFixed(5),item]));
    if(distinct.size!==1)return null;
    const item=distinct.values().next().value;
    const quoteBody={action:'quote',lat:item.lat,lon:item.lon};
    let quoteRes=await historicalRouteRequest(quoteBody,{signal});
    // A successful estimate response is evidence that the road provider was
    // temporarily unavailable, not a confirmed road distance. Retry at most
    // once, within the existing outer lookup/batch cancellation budget.
    if(quoteRes.ok&&['estimate','estimate_city'].includes(String(quoteRes.data?.distanceSource||''))&&!signal?.aborted){
      quoteRes=await historicalRouteRequest(quoteBody,{signal});
    }
    if(!quoteRes.ok||!quoteRes.data)throw unavailable();
    const quote=quoteRes.data,routeKm=Number(quote.routeKm),pricingDistanceKm=quote.pricingDistanceKm==null?null:Number(quote.pricingDistanceKm),distanceSource=String(quote.distanceSource||'');
    if(!['road','road_city'].includes(distanceSource)||!Number.isFinite(routeKm)||routeKm<=0||routeKm>500)throw unavailable();
    return{routeKm,pricingDistanceKm:pricingDistanceKm!==null&&Number.isFinite(pricingDistanceKm)?pricingDistanceKm:null,distanceSource,address:String(item.address||raw)};
  }catch(error){if(reportErrors)throw error;return null}
}
function installGlobals(){
  window.__VAC_DELIVERY_ADDRESS__=(fallback='')=>compose(activePublic,fallback);
  window.__VAC_ADMIN_DELIVERY_ADDRESS__=(fallback='')=>compose(activeAdmin,fallback);
  window.__VAC_DELIVERY_ADDRESS_PARTS__=(fallback='')=>addressParts(activePublic,fallback);
  window.__VAC_ADMIN_DELIVERY_ADDRESS_PARTS__=(fallback='')=>addressParts(activeAdmin,fallback);
  window.__VAC_DELIVERY_META__=()=>addressMeta(activePublic);
  window.__VAC_DELIVERY_CALCULATOR_META__=()=>addressMeta(activeCalculator);
  window.__VAC_DELIVERY_CALCULATOR_RETRY__=()=>{
    const ctx=activeCalculator;
    if(!ctx||ctx.input.dataset.vacAddressSelected==='1'||!hasHouseNumber(ctx.input.value))return;
    ctx.input.focus();
    retryCalculatorSearch(ctx);
  };
  window.__VAC_ADMIN_DELIVERY_META__=()=>addressMeta(activeAdmin);
  window.__VAC_ROUTE_FOR_ADDRESS__=resolveRouteForAddress;
  window.__VAC_HISTORICAL_ROUTE_ADDRESS_INFO__=historicalRouteAddressInfo;
  window.__VAC_SET_ADMIN_DELIVERY_ADDRESS__=(value='',detail='')=>{
    if(!activeAdmin)return false;
    const parsed=splitStored(value);
    activeAdmin.setting=true;setInputValue(activeAdmin.input,parsed.base);activeAdmin.setting=false;
    if(activeAdmin.details)activeAdmin.details.value=String(detail||parsed.details||'').trim();activeAdmin.selected='';clearMeta(activeAdmin.input);
    setStatus(activeAdmin,'hint','Збережена адреса. За потреби оберіть її зі списку ще раз.');
    return true;
  };
}
installGlobals();scan();
new MutationObserver(scan).observe(document.documentElement,{childList:true,subtree:true});
const enablePublic=()=>setTimeout(()=>{publicReady=true;scan()},100);
if(document.readyState==='complete')enablePublic();else window.addEventListener('load',enablePublic,{once:true});
document.addEventListener('click',e=>{
  for(const ctx of [activePublic,activeAdmin,activeCalculator])if(ctx&&!ctx.wrap.contains(e.target)&&!ctx.list.contains(e.target))closeList(ctx);
});
})();
