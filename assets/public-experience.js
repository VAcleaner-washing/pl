(()=>{
  'use strict';

  const CORE=window.VACLEANER_CORE||null;
  const VERSION=CORE?.version||'3.0.0';
  const INSTAGRAM='https://www.instagram.com/vacleaner_washing.pl/';
  const REVIEW_HIGHLIGHT_1='https://www.instagram.com/stories/highlights/18130438687549534/';
  const REVIEW_HIGHLIGHT_2='https://www.instagram.com/stories/highlights/18303073276178357/';
  const SETTINGS_API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-settings';
  const FALLBACK_DEPOSIT_RULES={oneUnit:{day:1000,weekend:2000},twoUnits:{day:1500,weekend:3000},general:{day:2000,weekend:3000},elite:{day:3000,weekend:4000}};
  const FALLBACK_ALIASES={'Kärcher Puzzi':'puzzi','Kärcher Puzzi 8/1':'puzzi','Puzzi + Jimmy':'puzzi_jimmy','Глибоке очищення':'puzzi_jimmy','Глибоке очищення текстилю':'puzzi_jimmy','Глибоке очищення диванів і матраців':'puzzi_jimmy','Puzzi + робот для вікон':'puzzi_abir','Puzzi + робот ABIR':'puzzi_abir','Текстиль + вікна':'puzzi_abir','Дивани + вікна':'puzzi_abir','Kärcher SC 2':'sc2','Kärcher SC 2 Deluxe':'sc2','Робот для вікон':'abir','Робот ABIR':'abir','Комбо':'combo','Тариф «Комбо»':'combo','Комбо · Puzzi + SC 2':'combo','Текстиль + кухня та ванна':'combo','Дивани + кухня та ванна':'combo','Генеральне':'general','Генеральне прибирання':'general','Ідеальні вікна':'ideal_windows','Вікна та гладкі поверхні':'ideal_windows','Premium Clean':'puzzi_sc2_abir','PREMIUM CLEAN':'puzzi_sc2_abir','HOME RESET':'elite','Весь дім за один вікенд':'elite','Весь дім · HOME RESET':'elite'};
  const PUBLIC_PRODUCT_LABELS={puzzi:'Kärcher Puzzi 8/1',puzzi_jimmy:'Глибоке очищення диванів і матраців',puzzi_abir:'Дивани + вікна',sc2:'Kärcher SC 2',abir:'Робот для вікон',combo:'Дивани + кухня та ванна',general:'Генеральне прибирання',ideal_windows:'Ідеальні вікна',puzzi_sc2_abir:'PREMIUM CLEAN',elite:'HOME RESET'};
  const clone=value=>CORE?.clone?CORE.clone(value):JSON.parse(JSON.stringify(value));
  const DEFAULT_DEPOSIT_RULES=clone(CORE?.depositRules||FALLBACK_DEPOSIT_RULES);
  const DEFAULT_DELIVERY_FEE=Number(CORE?.deliveryFee)||250;
  const DEFAULT_SLOTS=clone(CORE?.slots||{morningStart:'08:00',morningEnd:'10:00',eveningStart:'17:30',eveningEnd:'20:00'});
  const PRODUCT_ALIASES=CORE?.productAliases||FALLBACK_ALIASES;
  let depositRules=clone(DEFAULT_DEPOSIT_RULES);
  let deliveryFee=DEFAULT_DELIVERY_FEE;
  let liveCatalog=CORE?.catalog||null;
  let liveSlots=clone(DEFAULT_SLOTS);
  let calendarReturnFocus=null;
  let calendarScrollLock=null;
  const months=['січень','лютий','березень','квітень','травень','червень','липень','серпень','вересень','жовтень','листопад','грудень'];
  const weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Нд'];
  const LEGACY_CONTACT_EVENTS={contact_instagram:'instagram',contact_telegram:'telegram',contact_phone:'phone'};

  // v3.0.68 — normalize cached legacy click events before GTM receives them.
  // Public Next chunks are fingerprinted and may remain in a browser/CDN cache after a release,
  // so this cache-busted runtime keeps analytics semantics stable during the transition.
  function normalizeLegacyContactEvents(){
    const layer=window.dataLayer=window.dataLayer||[];
    if(layer.push?.__vacleanerContactNormalizer)return;
    const previousPush=layer.push.bind(layer);
    const normalizedPush=(...items)=>previousPush(...items.map(item=>{
      if(!item||typeof item!=='object'||Array.isArray(item))return item;
      const method=LEGACY_CONTACT_EVENTS[item.event];
      if(!method)return item;
      return {...item,event:'contact_click',contact_method:item.contact_method||method};
    }));
    Object.defineProperty(normalizedPush,'__vacleanerContactNormalizer',{value:true});
    layer.push=normalizedPush;
  }
  normalizeLegacyContactEvents();
  const dateState=new WeakMap();
  const slotState=new WeakMap();
  let activeDateInput=null;
  let viewDate=new Date();

  function setNativeValue(el,value){
    const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
    const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;
    if(setter) setter.call(el,value); else el.value=value;
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  }

  function parseDate(value){
    const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));
    if(!m)return null;
    return new Date(Number(m[1]),Number(m[2])-1,Number(m[3]),12,0,0,0);
  }
  function isoDate(date){
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  }
  function localCalendarToday(){
    const date=new Date();
    date.setHours(12,0,0,0);
    return date;
  }
  function normalizeBookingDateBounds(input){
    const today=localCalendarToday();
    if(!input)return {today,min:null,max:null};
    const sourceMin=parseDate(input.min),sourceMax=parseDate(input.max);
    if(!sourceMin||sourceMin<today){
      const rollingDays=sourceMin&&sourceMax&&sourceMax>=sourceMin?Math.max(1,Math.round((sourceMax-sourceMin)/86400000)):null;
      input.min=isoDate(today);
      if(rollingDays!==null){
        const nextMax=new Date(today);
        nextMax.setDate(nextMax.getDate()+rollingDays);
        input.max=isoDate(nextMax);
      }
    }
    return {today,min:parseDate(input.min),max:parseDate(input.max)};
  }
  function sameDay(a,b){return !!a&&!!b&&a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate()}
  function addCalendarDays(value,days){
    const date=parseDate(value);
    if(!date)return '';
    date.setDate(date.getDate()+Number(days||0));
    return isoDate(date);
  }
  function defaultReturnAfterStart(startInput){
    if(dateRole(startInput)!=='отримання'||!startInput.value)return;
    const grid=startInput.closest('.booking-date-grid');
    if(!grid)return;
    const returnInput=[...grid.querySelectorAll('input[type="date"]')].find(input=>input!==startInput&&dateRole(input)==='повернення');
    if(!returnInput)return;
    let next=addCalendarDays(startInput.value,1);
    if(!next)return;
    if(returnInput.max&&next>returnInput.max)next=returnInput.max;
    if(returnInput.min&&next<returnInput.min)next=returnInput.min;
    if(returnInput.value===next)return;
    setNativeValue(returnInput,next);
    updateDateTrigger(returnInput);
  }
  function scheduleDefaultReturnAfterStart(startInput){
    cancelAnimationFrame(Number(startInput.dataset.vxReturnDefaultRaf||0));
    const raf=requestAnimationFrame(()=>{delete startInput.dataset.vxReturnDefaultRaf;defaultReturnAfterStart(startInput)});
    startInput.dataset.vxReturnDefaultRaf=String(raf);
  }
  function formatDate(value){
    const d=parseDate(value);
    if(!d)return 'Оберіть дату';
    return new Intl.DateTimeFormat('uk-UA',{day:'2-digit',month:'long',year:'numeric'}).format(d);
  }
  function dateRole(input){
    const text=(input.closest('label')?.childNodes?.[0]?.textContent||input.closest('label')?.textContent||'').trim().toLowerCase();
    return text.includes('повернен')?'повернення':'отримання';
  }

  function iconCalendar(){return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="3"></rect><path d="M8 3v4M16 3v4M3.5 9.5h17"></path></svg>'}
  function iconSun(){return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.6"></circle><path d="M12 2.5v2M12 19.5v2M4.5 4.5l1.4 1.4M18.1 18.1l1.4 1.4M2.5 12h2M19.5 12h2M4.5 19.5l1.4-1.4M18.1 5.9l1.4-1.4"></path></svg>'}
  function iconMoon(){return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 15.1A8 8 0 0 1 8.9 4.5a8.1 8.1 0 1 0 10.6 10.6Z"></path></svg>'}

  function updateDateTrigger(input){
    const state=dateState.get(input);if(!state)return;
    const has=!!input.value,value=formatDate(input.value),hint=has?`Дата ${dateRole(input)} обрана`:'Відкриється календар українською',aria=`${dateRole(input)}: ${value}`;
    if(state.value.textContent!==value)state.value.textContent=value;
    if(state.hint.textContent!==hint)state.hint.textContent=hint;
    if(state.trigger.getAttribute('aria-label')!==aria)state.trigger.setAttribute('aria-label',aria);
  }

  function enhanceDate(input){
    if(!input.closest('.booking-date-grid'))return;
    normalizeBookingDateBounds(input);
    if(dateState.has(input)){updateDateTrigger(input);return;}
    input.classList.add('vx-native-control');
    input.tabIndex=-1;
    const trigger=document.createElement('button');
    trigger.type='button';trigger.className='vx-date-trigger';
    trigger.innerHTML=`<span class="vx-date-trigger__copy"><span class="vx-date-trigger__value"></span><span class="vx-date-trigger__hint"></span></span><span class="vx-date-trigger__icon">${iconCalendar()}</span>`;
    input.insertAdjacentElement('afterend',trigger);
    const state={trigger,value:trigger.querySelector('.vx-date-trigger__value'),hint:trigger.querySelector('.vx-date-trigger__hint')};
    dateState.set(input,state);
    trigger.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();openCalendar(input)});
    input.closest('label')?.addEventListener('click',e=>{if(e.target===input.closest('label')){e.preventDefault();trigger.click()}});
    input.addEventListener('invalid',e=>{e.preventDefault();openCalendar(input)});
    input.addEventListener('change',()=>{updateDateTrigger(input);if(dateRole(input)==='отримання')scheduleDefaultReturnAfterStart(input)});
    input.addEventListener('input',()=>updateDateTrigger(input));
    updateDateTrigger(input);
  }

  function ensureCalendar(){
    let layer=document.querySelector('.vx-calendar-layer');
    if(layer)return layer;
    layer=document.createElement('div');
    layer.className='vx-calendar-layer';
    layer.innerHTML=`<section class="vx-calendar-dialog" role="dialog" aria-modal="true" aria-labelledby="vx-calendar-title">
      <header class="vx-calendar-top"><div><span class="vx-calendar-kicker">VAcleaner · дата бронювання</span><h2 class="vx-calendar-title" id="vx-calendar-title">Оберіть дату</h2></div><button type="button" class="vx-calendar-close" aria-label="Закрити">×</button></header>
      <div class="vx-calendar-toolbar"><button type="button" class="vx-calendar-nav vx-calendar-prev" aria-label="Попередній місяць">‹</button><div class="vx-calendar-month" aria-live="polite"></div><button type="button" class="vx-calendar-nav vx-calendar-next" aria-label="Наступний місяць">›</button></div>
      <div class="vx-calendar-weekdays">${weekdays.map(x=>`<span>${x}</span>`).join('')}</div><div class="vx-calendar-grid"></div>
      <footer class="vx-calendar-footer"><span class="vx-calendar-meta">Доступні дати враховують обмеження форми</span><button type="button" class="vx-calendar-today">Сьогодні</button></footer>
    </section>`;
    document.body.appendChild(layer);
    layer.addEventListener('click',e=>{if(e.target===layer)closeCalendar()});
    layer.querySelector('.vx-calendar-close').addEventListener('click',closeCalendar);
    layer.querySelector('.vx-calendar-prev').addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()-1,1,12);renderCalendar()});
    layer.querySelector('.vx-calendar-next').addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()+1,1,12);renderCalendar()});
    layer.querySelector('.vx-calendar-today').addEventListener('click',()=>{
      if(!activeDateInput)return;
      const {today,min,max}=normalizeBookingDateBounds(activeDateInput);
      if((min&&today<min)||(max&&today>max))return;
      chooseDate(today);
    });
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&layer.classList.contains('is-open'))closeCalendar()});
    document.addEventListener('keydown',e=>{
      if(!layer.classList.contains('is-open')||e.key!=='Tab')return;
      const focusable=[...layer.querySelectorAll('button:not(:disabled),[href],input:not(:disabled),[tabindex]:not([tabindex="-1"])')];
      if(!focusable.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
    });
    return layer;
  }

  function lockCalendarScroll(){
    if(calendarScrollLock)return;
    const root=document.documentElement;
    const beforeWidth=root.clientWidth;
    const basePadding=parseFloat(getComputedStyle(root).paddingRight)||0;
    calendarScrollLock={overflow:root.style.overflow,paddingRight:root.style.paddingRight};
    root.style.overflow='hidden';
    const releasedGutter=Math.max(0,root.clientWidth-beforeWidth);
    if(releasedGutter>0)root.style.paddingRight=`${basePadding+releasedGutter}px`;
  }
  function unlockCalendarScroll(){
    if(!calendarScrollLock)return;
    const root=document.documentElement;
    root.style.overflow=calendarScrollLock.overflow;
    root.style.paddingRight=calendarScrollLock.paddingRight;
    calendarScrollLock=null;
  }
  function openCalendar(input){
    activeDateInput=input;
    calendarReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const {min,max}=normalizeBookingDateBounds(input);
    const selected=parseDate(input.value);
    const selectedInRange=selected&&(!min||selected>=min)&&(!max||selected<=max)?selected:null;
    viewDate=selectedInRange||min||localCalendarToday();
    viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth(),1,12);
    const layer=ensureCalendar();
    layer.querySelector('.vx-calendar-title').textContent=`Дата ${dateRole(input)}`;
    renderCalendar();
    lockCalendarScroll();
    layer.classList.add('is-open');
    setTimeout(()=>layer.querySelector('.vx-calendar-day.is-selected:not(:disabled),.vx-calendar-day.is-today:not(:disabled),.vx-calendar-day:not(:disabled),.vx-calendar-close')?.focus(),20);
  }
  function closeCalendar(){
    const layer=document.querySelector('.vx-calendar-layer');
    layer?.classList.remove('is-open');
    unlockCalendarScroll();
    activeDateInput=null;
    const back=calendarReturnFocus;calendarReturnFocus=null;
    if(back&&document.contains(back))requestAnimationFrame(()=>back.focus());
  }
  function chooseDate(date){
    if(!activeDateInput)return;
    setNativeValue(activeDateInput,isoDate(date));
    updateDateTrigger(activeDateInput);
    closeCalendar();
  }
  function renderCalendar(){
    const layer=ensureCalendar(),grid=layer.querySelector('.vx-calendar-grid');
    const year=viewDate.getFullYear(),month=viewDate.getMonth();
    layer.querySelector('.vx-calendar-month').textContent=`${months[month]} ${year}`;
    const first=new Date(year,month,1,12),last=new Date(year,month+1,0,12);
    const leading=(first.getDay()+6)%7;
    const bounds=normalizeBookingDateBounds(activeDateInput);
    const min=bounds.min,max=bounds.max,selected=parseDate(activeDateInput?.value),today=bounds.today;
    const minMonth=min?new Date(min.getFullYear(),min.getMonth(),1,12):null;
    const maxMonth=max?new Date(max.getFullYear(),max.getMonth(),1,12):null;
    layer.querySelector('.vx-calendar-prev').disabled=!!minMonth&&viewDate<=minMonth;
    layer.querySelector('.vx-calendar-next').disabled=!!maxMonth&&viewDate>=maxMonth;
    const cells=[];
    for(let i=0;i<42;i++){
      const day=i-leading+1;
      const d=new Date(year,month,day,12);
      const outside=d.getMonth()!==month;
      const disabled=outside||(min&&d<min)||(max&&d>max);
      cells.push(`<button type="button" class="vx-calendar-day${outside?' is-outside':''}${sameDay(d,today)?' is-today':''}${sameDay(d,selected)?' is-selected':''}" data-date="${isoDate(d)}" ${disabled?'disabled':''} aria-label="${new Intl.DateTimeFormat('uk-UA',{day:'numeric',month:'long',year:'numeric'}).format(d)}">${d.getDate()}</button>`);
    }
    grid.innerHTML=cells.join('');
    const enabled=[...grid.querySelectorAll('.vx-calendar-day:not(:disabled)')];
    enabled.forEach(btn=>{
      btn.addEventListener('click',()=>chooseDate(parseDate(btn.dataset.date)));
      btn.addEventListener('keydown',e=>{
        const current=enabled.indexOf(btn);let next=current;
        if(e.key==='ArrowLeft')next=current-1;
        else if(e.key==='ArrowRight')next=current+1;
        else if(e.key==='ArrowUp')next=current-7;
        else if(e.key==='ArrowDown')next=current+7;
        else if(e.key==='Home')next=Math.max(0,current-(current%7));
        else if(e.key==='End')next=Math.min(enabled.length-1,current+(6-current%7));
        else if(e.key==='PageUp'){e.preventDefault();viewDate=new Date(year,month-1,1,12);renderCalendar();requestAnimationFrame(()=>document.querySelector('.vx-calendar-day.is-selected:not(:disabled),.vx-calendar-day:not(:disabled)')?.focus());return}
        else if(e.key==='PageDown'){e.preventDefault();viewDate=new Date(year,month+1,1,12);renderCalendar();requestAnimationFrame(()=>document.querySelector('.vx-calendar-day.is-selected:not(:disabled),.vx-calendar-day:not(:disabled)')?.focus());return}
        else return;
        e.preventDefault();enabled[Math.max(0,Math.min(enabled.length-1,next))]?.focus();
      });
    });
  }

  function slotParts(text){
    const normalized=String(text||'').replace(/\s+/g,' ').trim();
    const parts=normalized.split('·').map(x=>x.trim());
    return {name:parts[0]||'Час',time:parts.slice(1).join(' · ')||''};
  }
  function updateSlots(select){
    const state=slotState.get(select);if(!state)return;
    const options=[...select.options].filter(o=>o.value),signature=JSON.stringify([select.value,...options.map(o=>[o.value,o.textContent])]);
    if(state.signature===signature)return;
    state.signature=signature;state.wrap.replaceChildren();
    options.forEach(option=>{
      const data=slotParts(option.textContent);
      const btn=document.createElement('button');
      btn.type='button';btn.className='vx-slot-option';btn.dataset.value=option.value;
      btn.setAttribute('aria-pressed',String(select.value===option.value));
      if(select.value===option.value)btn.classList.add('is-selected');
      btn.innerHTML=`<span class="vx-slot-option__icon">${/вечір/i.test(data.name)?iconMoon():iconSun()}</span><span class="vx-slot-option__copy"><small>${data.name}</small><strong>${data.time}</strong></span>`;
      btn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();setNativeValue(select,option.value);updateSlots(select)});
      state.wrap.appendChild(btn);
    });
  }
  function enhanceSelect(select){
    if(slotState.has(select)||!select.closest('.booking-date-grid'))return;
    select.classList.add('vx-native-control');select.tabIndex=-1;
    const label=select.closest('label');label?.classList.add('vx-slot-field');
    const wrap=document.createElement('div');wrap.className='vx-slot-options';select.insertAdjacentElement('afterend',wrap);
    slotState.set(select,{wrap,signature:''});
    select.addEventListener('change',()=>updateSlots(select));
    updateSlots(select);
  }


  function arrowIcon(){return '<svg class="vx-review-arrow" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M11 6l4 4-4 4"></path></svg>'}
  function enhanceReviewLinks(){
    document.querySelectorAll('.mobile-menu nav a[href="/vidhuky"]').forEach(a=>{
      a.classList.add('vx-mobile-review-link');
      if(!a.querySelector('.vx-review-arrow'))a.insertAdjacentHTML('beforeend',arrowIcon());
    });
  }
  function mergeDepositRules(value){
    if(!value||typeof value!=='object')return;
    for(const key of Object.keys(DEFAULT_DEPOSIT_RULES)){
      const src=value[key];if(!src||typeof src!=='object')continue;
      depositRules[key]={day:Number(src.day)||DEFAULT_DEPOSIT_RULES[key].day,weekend:Number(src.weekend)||DEFAULT_DEPOSIT_RULES[key].weekend};
    }
  }
  function setDeliveryFee(value){
    const fee=Number(value);
    if(Number.isFinite(fee)&&fee>=0&&fee<=100000)deliveryFee=Math.round(fee);
  }
  function deliveryContext(node){
    const origin=node?.parentElement;
    // Booking totals, deposits and delivery rows are rendered from the live estimate.
    // Never rewrite a bare money node there: a parent may also contain the word
    // “Доставка”, which previously turned the whole booking total into the fee.
    if(origin?.closest?.('.booking-summary,.booking-mobile-summary,.booking-choice-row'))return false;
    if(origin?.closest?.('.booking-delivery-address,.vx-total-sheet'))return false;
    let el=origin;
    for(let depth=0;el&&depth<2;depth+=1,el=el.parentElement){
      const text=String(el.textContent||'').toLowerCase();
      if(/самовивіз/.test(text)&&!/достав/.test(text))return false;
      if(/достав|до вас і назад|привезення/.test(text))return true;
    }
    return false;
  }
  function syncDeliveryFee(){
    const fee=new Intl.NumberFormat('uk-UA').format(deliveryFee);
    const replaceDeliveryAmount=text=>String(text).replace(/((?:достав(?:ка|ки|ку|ці|кою|ляємо|ити)?|до вас і назад|привезення)[^0-9]{0,100})\d[\d\s ]*\s*грн/gi,`$1${fee} грн`);
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
    nodes.forEach(node=>{
      if(!/\d[\d\s ]*\s*грн/i.test(node.nodeValue||'')||!deliveryContext(node))return;
      const raw=String(node.nodeValue),next=replaceDeliveryAmount(raw);
      node.nodeValue=next!==raw?next:/^\s*\d[\d\s ]*\s*грн\s*$/i.test(raw)?raw.replace(/\d[\d\s ]*\s*грн/i,`${fee} грн`):raw;
    });
    document.querySelectorAll('meta[content]').forEach(meta=>{
      const content=meta.getAttribute('content')||'';
      if(/достав/i.test(content))meta.setAttribute('content',replaceDeliveryAmount(content));
    });
    document.querySelectorAll('script[type="application/ld+json"]').forEach(script=>{
      try{
        const rewrite=value=>Array.isArray(value)?value.map(rewrite):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,rewrite(v)])):typeof value==='string'&&/достав/i.test(value)?replaceDeliveryAmount(value):value;
        const next=JSON.stringify(rewrite(JSON.parse(script.textContent||'{}')));
        if(script.textContent!==next)script.textContent=next;
      }catch{}
    });
    window.VACLEANER_DELIVERY_FEE=deliveryFee;
  }
  function fullWeekend(start,finish,pickupWindow='morning',returnWindow='evening'){
    return Boolean(CORE?.isWeekendDeposit?.(start,finish,pickupWindow,returnWindow));
  }
  function selectedProductCode(){
    const btn=document.querySelector('.booking-products button[aria-pressed="true"],.booking-products button.is-selected,.booking-products button.selected');
    const stableCode=String(btn?.dataset?.productCode||'').trim();
    if(stableCode)return stableCode;
    const title=btn?.querySelector('strong')?.textContent?.trim()||'';
    return PRODUCT_ALIASES[title]||FALLBACK_ALIASES[title]||'';
  }
  function currentBookingDates(){const dates=[...document.querySelectorAll('.booking-date-grid input[type="date"]')],windows=[...document.querySelectorAll('.booking-date-grid select')];return{start:dates[0]?.value||'',finish:dates[1]?.value||'',pickupWindow:windows[0]?.value||'morning',returnWindow:windows[1]?.value||'evening'}}
  function currentDeposit(){const code=selectedProductCode();if(!code)return 0;const dates=currentBookingDates();if(!dates.start||!dates.finish)return 0;const group=CORE?.depositGroup?.(code)||'oneUnit',rule=depositRules[group]||DEFAULT_DEPOSIT_RULES[group]||DEFAULT_DEPOSIT_RULES.oneUnit;return Number(fullWeekend(dates.start,dates.finish,dates.pickupWindow,dates.returnWindow)?rule.weekend:rule.day)||0}
  function formatMoney(value){return new Intl.NumberFormat('uk-UA').format(Number(value)||0)+' грн'}
  function setTextIfChanged(el,text){if(el&&el.textContent!==text)el.textContent=text}
  function ensureDepositSummaryRow(summary,total,className,title,subtitle){
    let row=summary.querySelector('.'+className);
    if(!row){row=document.createElement('div');row.className=`${className} vx-summary-finance-row`;row.innerHTML='<span><b></b><small></small></span><strong></strong>';total.insertAdjacentElement('beforebegin',row)}
    setTextIfChanged(row.querySelector('b'),title);setTextIfChanged(row.querySelector('small'),subtitle);return row;
  }
  function enhanceDepositSummary(){
    const summary=document.querySelector('.booking-summary');if(!summary)return;
    const value=currentDeposit(),total=summary.querySelector('.booking-summary-total');if(!total)return;
    const prepayment=ensureDepositSummaryRow(summary,total,'vx-summary-prepayment','Передплата','Сплачуєте після підтвердження. Входить у вартість.');
    setTextIfChanged(prepayment.querySelector('strong'),'200 грн');
    const deposit=ensureDepositSummaryRow(summary,total,'vx-summary-deposit','Залоговий платіж','Сплачуєте при отриманні. Після розрахунку повертаємо залишок.');
    setTextIfChanged(deposit.querySelector('strong'),value?formatMoney(value):'—');
    setTextIfChanged(summary.querySelector('.booking-summary-total span'),'Вартість оренди');
    let flow=summary.querySelector('.vx-payment-flow');
    if(!flow){flow=document.createElement('div');flow.className='vx-payment-flow';flow.innerHTML='<span><b>Заявка</b><small>200 грн</small></span><i>→</i><span><b>Отримання</b><small>залоговий платіж</small></span><i>→</i><span><b>Повернення</b><small>фінальний розрахунок</small></span>';total.insertAdjacentElement('afterend',flow);}
    const note=summary.querySelector('.vx-summary-deposit-note')||summary.querySelector(':scope > p');
    if(note){if(note.className!=='vx-summary-deposit-note')note.className='vx-summary-deposit-note';setTextIfChanged(note,'Після повернення техніки з передоплати та залогового платежу віднімається вартість оренди, доставки, додаткових засобів і використаної хімії. Залишок повертається клієнту або клієнт доплачує різницю.');}
  }

  function syncBookingCatalog(){
    if(!liveCatalog?.products)return;
    document.querySelectorAll('.booking-products button').forEach(button=>{
      const strong=button.querySelector('strong');if(!strong)return;
      const code=PRODUCT_ALIASES[strong.textContent.trim()]||CORE?.productAliases?.[strong.textContent.trim()]||Object.entries(PUBLIC_PRODUCT_LABELS).find(([,label])=>label===strong.textContent.trim())?.[0];
      const product=liveCatalog.products?.[code];if(!product)return;
      const publicLabel=PUBLIC_PRODUCT_LABELS[code]||product.shortLabel||product.label;
      if(publicLabel)setTextIfChanged(strong,publicLabel);
    });
    const buttons=[...document.querySelectorAll('.booking-products button')];
    if(buttons.length&&!buttons.some(button=>/Дивани \+ вікна/.test(button.textContent||''))){
      const robot=buttons.find(button=>/^Робот для вікон/.test(button.querySelector('strong')?.textContent.trim()||''));
      const product=liveCatalog.products.puzzi_abir;
      if(robot&&product){
        const button=robot.cloneNode(true);
        button.className='';button.setAttribute('aria-pressed','false');button.type='button';
        setTextIfChanged(button.querySelector('strong'),PUBLIC_PRODUCT_LABELS.puzzi_abir||product.shortLabel||product.label);
        setTextIfChanged(button.querySelector('span'),'Puzzi + робот для вікон · м’які меблі, матраци, вікна й дзеркала');
        const tariff=`Будні · ${new Intl.NumberFormat('uk-UA').format(product.weekday)} грн  |  1 вихідний · ${new Intl.NumberFormat('uk-UA').format(product.weekend)} грн`;
        setTextIfChanged(button.querySelector('small'),tariff);
        button.addEventListener('click',()=>{const url=new URL(location.href);url.searchParams.set('product','puzzi_abir');location.assign(url.toString())});
        robot.insertAdjacentElement('afterend',button);
      }
    }
  }

  function syncPremiumCleanPrices(){
    const item=liveCatalog?.products?.puzzi_sc2_abir;if(!item)return;
    const money=n=>new Intl.NumberFormat('uk-UA').format(Number(n))+' грн';
    const packageMoney=n=>money(n).replace(/[   ]+/g,' ');
    const homeMoney=n=>money(n).replaceAll(' ',' ');
    for(const link of document.querySelectorAll('a[href*="product=puzzi_sc2_abir"]')){
      const card=link.closest('article');if(!card)continue;
      if(card.closest('.v21-package-grid')){
        setTextIfChanged(card.querySelector(':scope > strong'),homeMoney(item.weekday));
        setTextIfChanged(card.querySelector(':scope > b'),`Будні — ${homeMoney(item.weekday)} · вихідний — ${homeMoney(item.weekend)} · субота + неділя — ${homeMoney(item.saturdaySunday)}`);
      }else if(card.closest('.package-page-grid')){
        setTextIfChanged(card.querySelector('.package-price strong'),money(item.weekday));
        setTextIfChanged(card.querySelector('.package-value'),`Будні — ${packageMoney(item.weekday)} · вихідний — ${packageMoney(item.weekend)} · субота + неділя — ${packageMoney(item.saturdaySunday)}`);
      }
    }
  }

  function syncPackageCatalog(){
    const path=location.pathname.replace(/\/+$/,'');
    if(path!=='/komplekty'||!liveCatalog?.products)return;
    const grid=document.querySelector('.package-page-grid');if(!grid)return;
    const combo=[...grid.querySelectorAll('.package-card')].find(card=>/Дивани \+ кухня та ванна|Текстиль \+ кухня та ванна|^Комбо$/m.test(card.querySelector('h2')?.textContent.trim()||''));
    if(combo)setTextIfChanged(combo.querySelector('h2'),PUBLIC_PRODUCT_LABELS.combo);
    if([...grid.querySelectorAll('.package-card h2')].some(h=>h.textContent.trim()==='Дивани + вікна'))return;
    const product=liveCatalog.products.puzzi_abir;if(!product)return;
    const article=document.createElement('article');article.className='package-card package-card-large';article.dataset.vxProduct='puzzi_abir';
    article.innerHTML=`<p class="package-eyebrow">Дивани + вікна</p><h2>${PUBLIC_PRODUCT_LABELS.puzzi_abir}</h2><p class="package-items">Puzzi + робот для вікон</p><p class="package-purpose">Puzzi глибоко промиває дивани й матраци, а робот працює зі склом і дзеркалами.</p><ul><li>Дивани, матраци й крісла</li><li>Вікна й дзеркала</li><li>Гладкі скляні поверхні</li></ul><div class="package-price"><strong>${new Intl.NumberFormat('uk-UA').format(product.weekday)} грн</strong><span>будні / доба</span></div><p class="package-value">Будні — ${new Intl.NumberFormat('uk-UA').format(product.weekday).replace(/[   ]+/g,' ')} грн · вихідний — ${new Intl.NumberFormat('uk-UA').format(product.weekend).replace(/[   ]+/g,' ')} грн</p><a class="package-link" href="/bronuvannia/?product=puzzi_abir">Перевірити вільну дату <svg aria-hidden="true" class="icon-arrow" focusable="false" viewBox="0 0 16 16"><path d="M4 12 12 4M6 4h6v6"></path></svg></a>`;
    if(combo)combo.insertAdjacentElement('beforebegin',article);else grid.append(article);
  }

  function validSlots(value){
    const keys=['morningStart','morningEnd','eveningStart','eveningEnd'];
    if(!value||!keys.every(key=>/^\d{2}:\d{2}$/.test(String(value[key]||''))))return null;
    const next=Object.fromEntries(keys.map(key=>[key,String(value[key])]));
    return next.morningStart<next.morningEnd&&next.morningEnd<next.eveningStart&&next.eveningStart<next.eveningEnd?next:null;
  }
  function syncPublicSettings(){
    if(location.pathname.replace(/\/+$/,'')!=='/tekhnika/karcher-puzzi-8-1')return;
    document.querySelectorAll('.puzzi-term-grid article').forEach(card=>{
      if(card.querySelector('small')?.textContent.trim()!=='Слоти')return;
      setTextIfChanged(card.querySelector('p'),`Ранок ${liveSlots.morningStart}–${liveSlots.morningEnd} · вечір ${liveSlots.eveningStart}–${liveSlots.eveningEnd}. Доступність техніки перевіряється онлайн перед бронюванням.`);
    });
  }
  async function loadDepositRules(){try{const r=await fetch(SETTINGS_API,{cache:'no-store'}),d=await r.json();if(r.ok){if(d.depositRules)mergeDepositRules(d.depositRules);if(d.deliveryFee!==undefined)setDeliveryFee(d.deliveryFee);if(d.catalog?.products)liveCatalog=d.catalog;const slots=validSlots(d.slots);if(slots)liveSlots=slots;syncBookingCatalog();syncPremiumCleanPrices();syncPublicSettings();enhanceDepositSummary();syncDeliveryFee();syncTermsDepositRules()}}catch{}}
  function depositRuleMarkup(group,label){
    const rule=depositRules[group]||DEFAULT_DEPOSIT_RULES[group]||DEFAULT_DEPOSIT_RULES.oneUnit;
    return `<span data-vx-deposit-rule="${group}"><b>${label}</b><em>${formatMoney(rule.day)}</em><small>2+ доби у вікенд · ${formatMoney(rule.weekend)}</small></span>`;
  }
  function syncTermsDepositRules(){
    const root=document.querySelector('[data-vx-rental-terms]');if(!root)return;
    const labels={oneUnit:'1 одиниця',twoUnits:'Два прилади: Puzzi + Jimmy, Puzzi + робот, Puzzi + SC 2, SC 2 + робот',general:'Генеральне / PREMIUM CLEAN',elite:'HOME RESET'};
    Object.entries(labels).forEach(([group,label])=>{
      const row=root.querySelector(`[data-vx-deposit-rule="${group}"]`),rule=depositRules[group]||DEFAULT_DEPOSIT_RULES[group]||DEFAULT_DEPOSIT_RULES.oneUnit;if(!row)return;
      setTextIfChanged(row.querySelector('b'),label);setTextIfChanged(row.querySelector('em'),formatMoney(rule.day));setTextIfChanged(row.querySelector('small'),`2+ доби у вікенд · ${formatMoney(rule.weekend)}`);
    });
  }
  function termsMarkup(){
    return `<section class="vx-rental-terms" data-vx-rental-terms="${VERSION}" aria-labelledby="vx-rental-terms-title"><div class="vx-rental-terms__inner"><div class="vx-rental-terms__head"><p>Умови оренди · без прихованих платежів</p><h2 id="vx-rental-terms-title">Що потрібно для оформлення</h2><span>Передплата входить у вартість оренди. Залоговий платіж сплачується окремо при отриманні та враховується під час остаточного розрахунку.</span></div><div class="vx-rental-steps"><article><b>01</b><div><h3>Передплата 200 грн</h3><p>Сплачуєте тільки після підтвердження заявки. Вона закріплює дату та входить у вартість оренди.</p><dl><div><dt>ФОП</dt><dd>Невідома Анна Сергіївна</dd></div><div><dt>IBAN</dt><dd>UA523220010000026006370119233</dd></div><div><dt>ІПН</dt><dd>3314215243</dd></div><div><dt>Призначення</dt><dd>сплата за оренду техніки</dd></div></dl></div></article><article><b>02</b><div><h3>Документ для договору</h3><p>Новий клієнт надсилає фото паспорта, ID-картки або водійського посвідчення менеджеру приватно. Якщо ви вже орендували техніку й дані є в базі — повторно надсилати документ не потрібно.</p></div></article><article><b>03</b><div><h3>Залоговий платіж</h3><p>Сплачуєте при отриманні техніки. Після повернення робимо остаточний розрахунок і повертаємо невикористаний залишок залогового платежу.</p><div class="vx-deposit-table">${depositRuleMarkup('oneUnit','1 одиниця')}${depositRuleMarkup('twoUnits','Два прилади: Puzzi + Jimmy, Puzzi + робот, Puzzi + SC 2, SC 2 + робот')}${depositRuleMarkup('general','Генеральне / PREMIUM CLEAN')}${depositRuleMarkup('elite','HOME RESET')}</div></div></article></div><section class="vx-loyalty-policy" aria-label="Програма лояльності"><div><p>Програма лояльності</p><h3>Чим більше оренд — тим вигідніше.</h3><span>Знижка застосовується автоматично за номером телефону та діє тільки на оренду техніки.</span></div><div class="vx-loyalty-levels"><article><small>Start</small><strong>0%</strong><span>0–2 завершені оренди</span></article><article><small>Regular</small><strong>−5%</strong><span>після 3 завершених оренд</span></article><article><small>VIP</small><strong>−10%</strong><span>після 6 завершених оренд</span></article></div><p class="vx-loyalty-rule">Promo та loyalty не сумуються — система автоматично застосовує вигіднішу знижку. Доставка, додаткові позиції та хімія оплачуються без знижки.</p></section><section class="vx-care-policy" aria-label="Дбайливе користування технікою"><div class="vx-care-policy__head"><p>Дбайливе користування</p><h3>Без страшилок і дрібного шрифту.</h3><span>Техніка видається перевіреною та справною. Якщо щось працює не так — зупиніть роботу й напишіть нам.</span></div><div class="vx-care-policy__grid"><article><small>01</small><strong>Несправність</strong><span>Природний знос або технічна несправність не з вини клієнта — не його відповідальність. Самостійно розбирати чи ремонтувати техніку не потрібно.</span></article><article><small>02</small><strong>Фізичні пошкодження</strong><span>Відповідальність виникає за очевидні пошкодження через неправильне користування: падіння, удари, тріщини, залиття або самостійне розбирання.</span></article><article><small>03</small><strong>Повернення</strong><span>Злийте брудну воду, приберіть велике сміття й волосся, сполосніть робочі ємності та насадки. Звичайні сліди використання — нормально.</span></article></div><p class="vx-care-policy__proof">300 оренд — і нам ще не доводилося штрафувати клієнтів за техніку.</p></section><p class="vx-rental-terms__privacy">Номери документів зберігаються у закритій базі VAcleaner лише для оформлення договорів і не показуються на публічному сайті.</p></div></section>`;
  }
  function injectTerms(){
    const path=location.pathname.replace(/\/+$/,'')||'/';
    if(path!=='/umovy'||document.querySelector('[data-vx-rental-terms]'))return;
    const box=document.createElement('div');box.innerHTML=termsMarkup();
    const section=box.firstElementChild,footer=document.querySelector('footer'),cta=document.querySelector('.final-cta');
    if(cta)cta.insertAdjacentElement('beforebegin',section);else footer?.insertAdjacentElement('beforebegin',section);
  }

  function enhanceProcessSmartGuide(){
    const path=location.pathname.replace(/\/+$/,'')||'/';
    if(path!=='/yak-tse-pratsiuie'||document.querySelector('[data-vx-process-smart-guide]'))return;
    const manifesto=document.querySelector('.process-page .process-manifesto');
    if(!manifesto)return;
    const box=document.createElement('aside');
    box.className='vx-process-smart-guide';
    box.dataset.vxProcessSmartGuide='1';
    box.setAttribute('aria-labelledby','vx-process-smart-guide-title');
    box.innerHTML='<small>Не знаєте, що саме обрати?</small><h3 id="vx-process-smart-guide-title">Підбір за 30 секунд</h3><p>Відповідаєте на кілька коротких запитань — сайт запропонує техніку, комплект і потрібні засоби під вашу задачу. Без реєстрації.</p><a class="button button-gold" href="/pidbir/">Підібрати рішення →</a>';
    manifesto.append(box);
  }

  function enhanceCarePolicy(){
    const path=location.pathname.replace(/\/+$/,'')||'/';
    if(path==='/faq'){
      const list=document.querySelector('.faq-list.faq-list-large');
      if(list&&!list.querySelector('[data-vx-care-faq]')){
        const items=[
          ['13','Що робити, якщо техніка перестала працювати?','Зупиніть роботу й напишіть нам — підкажемо, що перевірити. Природний знос або технічна несправність, яка виникла не через неправильне користування, не є відповідальністю клієнта. Самостійно розбирати чи ремонтувати техніку не потрібно.'],
          ['14','Хто відповідає за фізичні пошкодження техніки?','Клієнт відповідає за очевидні фізичні пошкодження, що виникли під час оренди через неправильне користування: падіння, удари, тріщини, залиття частин, які не мають контактувати з водою, або самостійне розбирання. Якщо таке трапилося, спокійно фіксуємо ситуацію й узгоджуємо фактичну вартість відновлення. За 300 оренд нам ще не доводилося штрафувати клієнтів за техніку.'],
          ['15','У якому стані потрібно повернути техніку?','Після роботи достатньо злити брудну воду, прибрати велике сміття та волосся, сполоснути робочі ємності й насадки за інструкцією. Ідеально відмивати техніку «як нову» не потрібно — сервісну підготовку між орендами робимо ми. Звичайні сліди використання — нормально.']
        ];
        items.forEach(([num,title,copy])=>{
          const details=document.createElement('details');
          details.dataset.vxCareFaq='1';
          const summary=document.createElement('summary');
          const number=document.createElement('span');number.textContent=num;
          const icon=document.createElement('b');icon.setAttribute('aria-hidden','true');icon.textContent='+';
          summary.append(number,document.createTextNode(title),icon);
          const paragraph=document.createElement('p');paragraph.textContent=copy;
          details.append(summary,paragraph);list.append(details);
        });
      }
    }
    if(path==='/umovy'){
      const grid=document.querySelector('.terms-grid');
      if(grid&&!grid.querySelector('[data-vx-care-term]')){
        const support=[...grid.querySelectorAll('article')].find(article=>/Підтримка/i.test(article.querySelector('h2')?.textContent||''));
        const entries=[
          ['09','Несправність під час роботи','Якщо техніка працює не так, як очікується, припиніть використання та зв’яжіться з нами. Природний знос або несправність не з вини клієнта не є його відповідальністю; самостійно розбирати чи ремонтувати техніку не потрібно.'],
          ['10','Фізичні пошкодження','Клієнт відповідає лише за фізичні пошкодження, спричинені неправильним користуванням під час оренди. У такій ситуації фіксуємо пошкодження та узгоджуємо фактичні витрати на відновлення. За 300 оренд нам ще не доводилося штрафувати клієнтів за техніку.'],
          ['11','Чистота після використання','Перед поверненням потрібно злити брудну воду, прибрати велике сміття й волосся, сполоснути робочі ємності та насадки відповідно до інструкції. Звичайні сліди використання — нормально; повну сервісну підготовку між орендами робить VAcleaner.']
        ];
        entries.forEach(([num,title,copy])=>{
          const article=document.createElement('article');article.dataset.vxCareTerm='1';
          const number=document.createElement('span');number.textContent=num;
          const heading=document.createElement('h2');heading.textContent=title;
          const paragraph=document.createElement('p');paragraph.textContent=copy;
          article.append(number,heading,paragraph);
          if(support)grid.insertBefore(article,support);else grid.append(article);
        });
        const supportNumber=support?.querySelector(':scope > span');if(supportNumber)supportNumber.textContent='12';
      }
    }
  }

  function replacePublicLabels(root=document){
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode(node){
      const p=node.parentElement;
      if(!p||['SCRIPT','STYLE','TEXTAREA','NOSCRIPT'].includes(p.tagName))return NodeFilter.FILTER_REJECT;
      const value=node.nodeValue||'';
      return /Робот ABIR|Puzzi \+ робот ABIR|SC 2 \+ ABIR|Puzzi \+ SC 2 \+ Jimmy \+ ABIR|ABIR WD8/.test(value)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT;
    }});
    const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
    nodes.forEach(node=>{
      const original=node.nodeValue||'';
      let value=original
        .split('Puzzi + SC 2 + Jimmy + ABIR').join('Puzzi + SC 2 + Jimmy + робот для вікон')
        .split('Puzzi + робот ABIR').join('Puzzi + робот для вікон')
        .split('SC 2 + ABIR').join('SC 2 + робот для вікон')
        .split('Робот ABIR').join('Робот для вікон');
      value=value.split('Робот для вікон Робот для вікон').join('Робот для вікон');
      if(value.includes('ABIR WD8')&&!value.includes('Робот для вікон · ABIR WD8')){
        value=value.split('ABIR WD8').join('Робот для вікон · ABIR WD8');
      }
      if(value!==original)node.nodeValue=value;
    });
  }

  function proofMarkup(){
    return `<section class="vx-proof" data-vx-proof="${VERSION}" aria-labelledby="vx-proof-title"><div class="vx-proof__inner"><div><p class="vx-proof__eyebrow">Оригінальні відгуки · Instagram Highlights</p><h2 id="vx-proof-title">Не кілька цитат. <em>Близько сотні реальних відгуків.</em></h2><p class="vx-proof__lead">У профілі VAcleaner збережено дві великі добірки повідомлень клієнтів. Ми не переписуємо їх «красивими словами» — відкривайте оригінальні сторіс і дивіться досвід людей із Полтави.</p><div class="vx-proof__actions"><a class="vx-proof__cta" href="${REVIEW_HIGHLIGHT_1}" target="_blank" rel="noreferrer">Відкрити першу добірку <svg class="vx-proof__external" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4 12 12 4M6 4h6v6"></path></svg></a><a class="vx-proof__secondary" href="/bronuvannia">Перевірити вільну дату</a></div></div><div class="vx-proof__panel"><div class="vx-proof__count"><span class="vx-proof__number">02</span><span class="vx-proof__count-copy">повні добірки реальних відгуків у Instagram Highlights</span></div><a class="vx-highlight" href="${REVIEW_HIGHLIGHT_1}" target="_blank" rel="noreferrer" aria-label="Відкрити першу добірку відгуків в Instagram"><span class="vx-highlight__ring"><span>01</span></span><span><strong>Відгуки · частина I</strong><small>Відкрити перший Highlight з відгуками</small></span></a><a class="vx-highlight" href="${REVIEW_HIGHLIGHT_2}" target="_blank" rel="noreferrer" aria-label="Відкрити другу добірку відгуків в Instagram"><span class="vx-highlight__ring"><span>02</span></span><span><strong>Відгуки · частина II</strong><small>Відкрити другий Highlight з відгуками</small></span></a><p class="vx-proof__note">Кожна картка відкриває відповідну добірку відгуків без переходу через профіль.</p></div></div></section>`;
  }
  function injectProof(){
    if(document.querySelector('[data-vx-proof]'))return;
    const path=location.pathname.replace(/\/+$/,'')||'/';
    if(!['/','/bronuvannia','/vidhuky'].includes(path))return;
    const box=document.createElement('div');box.innerHTML=proofMarkup();const section=box.firstElementChild;
    if(path==='/'){
      const existing=document.querySelector('.v21-reviews');
      if(existing)existing.insertAdjacentElement('afterend',section);
      else document.querySelector('footer')?.insertAdjacentElement('beforebegin',section);
    }else if(path==='/bronuvannia'){
      document.querySelector('.booking-form')?.insertAdjacentElement('afterend',section);
    }else{
      const old=document.querySelector('.social-proof');
      if(old)old.replaceWith(section);else document.querySelector('.final-cta')?.insertAdjacentElement('beforebegin',section);
    }
  }

  function retireLegacyPublicPwa(){
    if(!('serviceWorker' in navigator)||location.pathname.startsWith('/admin/'))return;
    navigator.serviceWorker.getRegistrations().then(registrations=>{
      registrations.forEach(registration=>{
        try{
          const scopePath=new URL(registration.scope).pathname;
          const worker=registration.active||registration.waiting||registration.installing;
          const scriptPath=worker?.scriptURL?new URL(worker.scriptURL).pathname:'';
          if(scopePath==='/'&&scriptPath==='/sw.js')registration.unregister();
        }catch{}
      });
    }).catch(()=>{});
  }

  const mobileBookingMedia=window.matchMedia('(max-width:620px)');
  const mobileBookingStepIds=['booking-products','booking-dates','booking-extras','booking-contact'];
  let mobileBookingMediaBound=false;

  function mobileBookingParts(){
    const form=document.querySelector('.booking-form');
    if(!form)return null;
    const steps=mobileBookingStepIds.map(id=>form.querySelector(`#${id}`)).filter(Boolean);
    const progress=form.querySelector('.booking-progress');
    const buttons=progress?[...progress.querySelectorAll('button')]:[];
    return steps.length===mobileBookingStepIds.length?{form,steps,progress,buttons}:null;
  }
  function syncMobileContactCta(parts){
    const button=parts.form.querySelector('.booking-mobile-summary button');if(!button)return;
    const contacts=mobileBookingMedia.matches&&Number(parts.form.dataset.vxActiveStep)===3;
    if(!contacts){if(button.hasAttribute('data-vx-contact-cta')){button.removeAttribute('data-vx-contact-cta');button.removeAttribute('aria-label');button.removeAttribute('aria-disabled')}return}
    // Keep React's native type=submit readiness and disabled/busy state. The
    // incomplete contact CTA is non-submitting and blocked below; no second
    // submit handler or alternate booking action.
    const state=button.disabled?'busy':'ready';
    if(button.dataset.vxContactCta!==state)button.dataset.vxContactCta=state;
    const label=state==='busy'?'Оформлюємо…':'Оформити заявку';
    if(button.getAttribute('aria-label')!==label)button.setAttribute('aria-label',label);
    if(button.type!=='submit'||button.disabled){if(button.getAttribute('aria-disabled')!=='true')button.setAttribute('aria-disabled','true')}else button.removeAttribute('aria-disabled');
  }
  function setMobileBookingStep(index,{scroll=false}={}){
    const parts=mobileBookingParts();
    if(!parts||!mobileBookingMedia.matches)return;
    const next=Math.max(0,Math.min(parts.steps.length-1,Number(index)||0));
    parts.form.dataset.vxActiveStep=String(next);
    parts.steps.forEach((step,stepIndex)=>{
      const active=stepIndex===next;
      step.classList.toggle('is-vx-active',active);
      step.setAttribute('aria-hidden',active?'false':'true');
    });
    parts.buttons.forEach((button,buttonIndex)=>{
      button.classList.toggle('is-vx-active',buttonIndex===next);
      if(buttonIndex===next)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');
    });
    syncMobileContactCta(parts);
    if(scroll){
      // Scroll to the wizard's stable document anchor, not a sticky bar whose
      // viewport position changes while the newly active step is laid out.
      // Reading layout flushes the active-step change immediately. Do not
      // queue a second scroll: the user may already be typing an address.
      const header=document.querySelector('.site-header');
      const headerHeight=header?.getBoundingClientRect().height||68;
      const formTop=parts.form.getBoundingClientRect().top+window.scrollY;
      window.scrollTo({top:Math.max(0,formTop-headerHeight),behavior:'instant'});
    }
  }
  function mobileStepFromCta(button){
    const label=(button?.textContent||'').trim();
    if(label.includes('Обрати техніку'))return 0;
    if(label.includes('Обрати дату'))return 1;
    if(label.includes('До отримання')||label.includes('Вказати адресу'))return 2;
    if(label.includes('До контактів'))return 3;
    return -1;
  }
  function enhanceMobileBookingFlow(){
    const parts=mobileBookingParts();
    if(!parts){document.documentElement.classList.remove('vx-booking-standalone-mobile');return}
    const mobile=mobileBookingMedia.matches;
    document.documentElement.classList.toggle('vx-booking-standalone-mobile',mobile);
    parts.form.classList.toggle('vx-mobile-stepper',mobile);
    if(!mobile){
      syncMobileContactCta(parts);
      parts.steps.forEach(step=>{step.classList.remove('is-vx-active');step.removeAttribute('aria-hidden')});
      parts.buttons.forEach(button=>{button.classList.remove('is-vx-active');button.removeAttribute('aria-current')});
      return;
    }
    if(!parts.form.dataset.vxMobileStepperBound){
      parts.form.dataset.vxMobileStepperBound='1';
      const dock=parts.form.querySelector('.booking-mobile-summary');if(dock)new MutationObserver(()=>syncMobileContactCta(parts)).observe(dock,{subtree:true,childList:true,attributes:true,attributeFilter:['type','disabled']});
      parts.form.addEventListener('click',event=>{
        const progressButton=event.target.closest('.booking-progress button');
        if(progressButton){
          event.preventDefault();
          event.stopPropagation();
          const liveButtons=[...parts.form.querySelectorAll('.booking-progress button')];
          const index=liveButtons.indexOf(progressButton);
          const active=Number(parts.form.dataset.vxActiveStep||0);
          const prerequisite=index<=0||index<=active||(index===1&&liveButtons[0]?.classList.contains('is-complete'))||(index===2&&liveButtons[1]?.classList.contains('is-complete'))||(index===3&&liveButtons[2]?.classList.contains('is-complete'));
          if(index>=0&&prerequisite)setMobileBookingStep(index,{scroll:true});
          return;
        }
        const button=event.target.closest('.booking-mobile-summary button');
        if(!button)return;
        if(Number(parts.form.dataset.vxActiveStep)===3&&button.type!=='submit'){
          event.preventDefault();event.stopImmediatePropagation();return;
        }
        if(button.type==='submit')return;
        const target=mobileStepFromCta(button);
        const liveButtons=[...parts.form.querySelectorAll('.booking-progress button')];
        const active=Number(parts.form.dataset.vxActiveStep||0);
        const prerequisite=target<=0||target<=active||(target===1&&liveButtons[0]?.classList.contains('is-complete'))||(target===2&&liveButtons[1]?.classList.contains('is-complete'))||(target===3&&liveButtons[2]?.classList.contains('is-complete'));
        if(target>=0&&prerequisite){
          event.preventDefault();
          event.stopPropagation();
          setMobileBookingStep(target,{scroll:true});
        }
      },true);
    }
    setMobileBookingStep(Number(parts.form.dataset.vxActiveStep||0));
    if(!mobileBookingMediaBound){
      mobileBookingMediaBound=true;
      mobileBookingMedia.addEventListener?.('change',()=>enhanceMobileBookingFlow());
    }
  }

  const HOME_RESET_GIFT_URL='https://vahome.com.ua/catalog?collection=entry';
  function enhanceHomeResetGift(){
    const cards=[...document.querySelectorAll('.v21-package-grid article,.package-card')].filter(el=>/HOME RESET/i.test(el.textContent||''));
    cards.forEach(card=>{
      let gift=card.querySelector('.vx-home-reset-gift');
      if(!gift){gift=document.createElement('a');gift.className='vx-home-reset-gift';gift.target='_blank';gift.rel='noreferrer';gift.textContent='У подарунок — будь-який аромадифузор VA HOME з колекції Entry';}
      gift.href=HOME_RESET_GIFT_URL;
      const action=card.querySelector('a[href*="bronuvannia"]');if(action&&gift.nextElementSibling!==action)action.insertAdjacentElement('beforebegin',gift);else if(!gift.parentElement)card.append(gift);
    });
    document.querySelectorAll('.booking-products button').forEach(button=>{
      if(!/HOME RESET/i.test(button.textContent||'')||button.querySelector('.vx-home-reset-gift-inline'))return;
      const gift=document.createElement('span');gift.className='vx-home-reset-gift-inline';gift.textContent='✦ Аромадифузор VA HOME · Entry у подарунок';button.append(gift);
    });
    const dayCards=[...document.querySelectorAll('.v21-day-grid article')];
    const finish=dayCards.find(card=>/Дім знову свіжий/i.test(card.textContent||''));
    const finishCopy=finish?.querySelector('p');
    if(finishCopy)finishCopy.textContent='Фінальний штрих — аромадифузор VA HOME · Entry у подарунок';
  }


  function enhanceMarketingConsent(){
    const form=document.querySelector('.booking-form');
    if(!form)return;
    const required=form.querySelector('.booking-consent:not(.vx-marketing-consent)');
    if(!required||form.querySelector('.vx-marketing-consent'))return;
    if(typeof globalThis.__VAC_MARKETING_SMS_CONSENT__!=='boolean')globalThis.__VAC_MARKETING_SMS_CONSENT__=false;
    const label=document.createElement('label');
    label.className='booking-consent vx-marketing-consent';
    label.innerHTML='<input type="checkbox"><span><b>Отримувати персональні пропозиції та бонуси VAcleaner</b><small>Необов’язково. Можна відмовитися будь-коли.</small></span>';
    const input=label.querySelector('input');input.checked=globalThis.__VAC_MARKETING_SMS_CONSENT__===true;
    input.addEventListener('change',()=>{globalThis.__VAC_MARKETING_SMS_CONSENT__=input.checked});
    required.insertAdjacentElement('afterend',label);
  }

  function bindBookingAnalytics(){
    const form=document.querySelector('.booking-form');
    if(!form||form.dataset.vxAnalyticsBound)return;
    form.dataset.vxAnalyticsBound='1';
    let started=false;
    const fireStarted=()=>{
      if(started)return;started=true;
      window.dataLayer=window.dataLayer||[];
      window.dataLayer.push({event:'booking_started',page_path:location.pathname});
    };
    form.addEventListener('click',event=>{if(event.target.closest('button,input,select,textarea'))fireStarted()},true);
    form.addEventListener('change',fireStarted,true);
  }

  function enhance(){
    if(location.pathname.startsWith('/admin/'))return;
    replacePublicLabels();
    syncBookingCatalog();
    syncPackageCatalog();
    syncPremiumCleanPrices();
    syncPublicSettings();
    document.querySelectorAll('a[href="/vidhuky"]').forEach(a=>{if(a.textContent.trim()==='Процес')a.textContent='Відгуки'});
    enhanceReviewLinks();
    document.querySelectorAll('.booking-date-grid input[type="date"]').forEach(enhanceDate);
    document.querySelectorAll('.booking-date-grid select').forEach(enhanceSelect);
    injectProof();
    injectTerms();
    enhanceCarePolicy();
    enhanceProcessSmartGuide();
    enhanceDepositSummary();
    syncDeliveryFee();
    enhanceHomeResetGift();
    enhanceMobileBookingFlow();
    enhanceMarketingConsent();
    bindBookingAnalytics();
  }

  let queued=false;
  const observer=new MutationObserver(()=>{
    if(queued)return;queued=true;
    requestAnimationFrame(()=>{queued=false;enhance()});
  });
  document.addEventListener('DOMContentLoaded',()=>{
    normalizeLegacyContactEvents();
    retireLegacyPublicPwa();
    loadDepositRules();
    enhance();observer.observe(document.body,{childList:true,subtree:true});
  });
  window.addEventListener('vacleaner:slots-updated',()=>document.querySelectorAll('.booking-date-grid select').forEach(updateSlots));
  document.addEventListener('click',e=>{if(e.target.closest('.booking-products button'))requestAnimationFrame(enhanceDepositSummary)});
  document.addEventListener('change',e=>{if(e.target.matches('.booking-date-grid input[type="date"],.booking-date-grid select'))requestAnimationFrame(enhanceDepositSummary)});
})();

/* v4.1.44 booking hardening route loader */
;(()=>{
  const loadBookingHardening=()=>{
    if(!document.querySelector('.booking-form'))return;
    if(!document.querySelector('link[href*="booking-hardening-v4144.css"]')){
      const link=document.createElement('link');link.rel='stylesheet';link.href='/assets/booking-hardening-v4144.css?v=4163';document.head.appendChild(link);
    }
    if(!document.querySelector('script[src*="booking-hardening-v4144.js"]')){
      const script=document.createElement('script');script.src='/assets/booking-hardening-v4144.js?v=4163';script.defer=true;document.head.appendChild(script);
    }
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',loadBookingHardening,{once:true});else loadBookingHardening();
  new MutationObserver(()=>requestAnimationFrame(loadBookingHardening)).observe(document.documentElement,{childList:true,subtree:true});
})();


/* v4.1.45 trust & rules route loader */
;(()=>{
  const loadBookingTrust=()=>{
    if(!document.querySelector('.booking-form'))return;
    if(!document.querySelector('link[href*="booking-trust-v4145.css"]')){const link=document.createElement('link');link.rel='stylesheet';link.href='/assets/booking-trust-v4145.css?v=4145';document.head.appendChild(link)}
    if(!document.querySelector('script[src*="booking-trust-v4145.js"]')){const script=document.createElement('script');script.src='/assets/booking-trust-v4145.js?v=4159';script.defer=true;document.head.appendChild(script)}
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',loadBookingTrust,{once:true});else loadBookingTrust();
  new MutationObserver(()=>requestAnimationFrame(loadBookingTrust)).observe(document.documentElement,{childList:true,subtree:true});
})();
