(() => {
  'use strict';
  const form = document.querySelector('#delivery-check');
  const status = document.querySelector('#delivery-check-status');
  const table = document.querySelector('#delivery-zone-grid');
  const map = document.querySelector('#delivery-map');
  const pricing = form?.closest('.delivery-pricing-grid');
  if (!form || !status || !table || !map || !pricing) return;
  const root = 'https://yweluzclearwrazdkahu.supabase.co/functions/v1/';
  const labels = { green: 'Зелена', lime: 'Салатова', yellow: 'Жовта', orange: 'Помаранчева', red: 'Червона' };
  const format = amount => amount.toLocaleString('uk-UA') + ' грн';
  const pending = 'Узгодимо вартість доставки до оплати бронювання.';
  const address = form.elements.address;
  let request,policyAttempt;
  const guide=pricing.querySelector('.delivery-zone-guide');
  const retry=document.createElement('button');
  retry.type='button';retry.className='button button-gold';retry.textContent='Спробувати ще раз';retry.hidden=true;
  const contact=document.createElement('a');contact.href='https://www.instagram.com/vacleaner_washing.pl/';contact.className='button';contact.textContent='Запитати менеджера';contact.hidden=true;
  const actions=document.createElement('div');actions.className='delivery-result-actions';actions.append(retry,contact);status.after(actions);
  const setActions=(showRetry=false,showContact=false)=>{retry.hidden=!showRetry;contact.hidden=!showContact;actions.hidden=!showRetry&&!showContact};
  const hideActions=()=>setActions();
  const unavailable='Не вдалося завантажити тарифи. Спробуйте ще раз або надішліть адресу менеджеру.';
  const handoffKey='vacleaner_delivery_handoff_v1';
  const bounded=async (signal,run,ms)=>{
    const controller=new AbortController();let rejectAbort;
    const cancelled=new Promise((_,reject)=>{rejectAbort=reject});
    const abort=()=>{controller.abort();rejectAbort(new Error('cancelled'))};
    signal.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,ms);
    try{if(signal.aborted)abort();return await Promise.race([cancelled,Promise.resolve().then(()=>run(controller.signal))])}
    finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
  };
  let reloadPolicy;
  retry.addEventListener('click',()=>{if(form.hidden)void reloadPolicy();else form.requestSubmit()});

  const showMessage = (message, state) => {
    hideActions();
    status.textContent = message;
    status.dataset.state = state;
    delete status.dataset.zone;
  };
  const showQuote = (quote,quotedAddress) => {
    const heading = document.createElement('span');
    heading.className = 'delivery-result-zone';
    heading.textContent = [labels[quote.zone], quote.routeKm.toLocaleString('uk-UA') + ' км'].join(' · ');
    const price = document.createElement('strong');
    price.textContent = format(quote.amount);
    const description = document.createElement('span');
    description.className = 'delivery-result-service';
    description.textContent = 'Привезти й забрати';
    const one=document.createElement('span');one.className='delivery-result-one';
    one.textContent='В один бік: '+format(Math.round(quote.amount/2));
    const next=document.createElement('button');next.type='button';next.className='button button-gold delivery-book-address';next.textContent='Взяти цю адресу в бронювання';
    next.addEventListener('click',()=>{
      const selected=window.__VAC_DELIVERY_CALCULATOR_META__?.();
      if(!selected?.verified||selected.displayAddress!==address.value.trim()||selected.address!==quotedAddress)return;
      // One explicit handoff, one tab; never put house data into a URL.
      try{sessionStorage.setItem(handoffKey,JSON.stringify({address:quotedAddress,created:Date.now()}))}catch{return showMessage('Не вдалося перенести адресу. Введіть її в бронюванні.','pending')}
      location.assign('/bronuvannia/');
    });
    hideActions();status.replaceChildren(heading, price, description,one,next);
    status.dataset.zone = quote.zone;
    status.dataset.state = 'confirmed';
  };
  const showEstimate = hint => {
    const title=document.createElement('span');
    title.className='delivery-estimate-title';title.textContent=(hint.kind==='street_estimate_only'?'ОРІЄНТИР ЗА ВУЛИЦЕЮ · ':'ОРІЄНТОВНО · ')+hint.distanceText;
    const price=document.createElement('strong');
    price.textContent=hint.fullText;
    const description=document.createElement('span');
    description.className='delivery-estimate-detail';description.textContent='Привезти й забрати · в один бік '+hint.oneText;
    const note=document.createElement('small');
    note.className='delivery-estimate-note';note.textContent=hint.note;
    if(hint.kind==='street_estimate_only'){const source=document.createElement('a');source.href='https://www.openstreetmap.org/copyright';source.target='_blank';source.rel='noopener noreferrer';source.textContent=' © OpenStreetMap contributors';note.append(source)}
    hideActions();status.replaceChildren(title,price,description,note);
    status.dataset.state='estimate_only';
    delete status.dataset.zone;
  };
  const addZone = (body, id, name, distance, amounts) => {
    const row = body.insertRow();
    row.dataset.zone = id;
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.className = 'delivery-zone-name';
    const label = document.createElement('span');
    label.className = 'delivery-zone-label';
    label.textContent = name;
    const km = document.createElement('span');
    km.className = 'delivery-zone-distance';
    km.textContent = distance;
    heading.append(label, km);
    row.append(heading);
    for (const amount of amounts) {
      const cell = row.insertCell();
      cell.textContent = amount;
    }
    if (id === 'far') row.cells[1].colSpan = 2;
  };
  const mapBounds = [['green', 4], ['lime', 6], ['yellow', 8], ['orange', 10], ['red', 15]];
  const validPolicy = policy => {
    if(policy?.policyVersion!==2||!Array.isArray(policy.zones)||policy.zones.length!==mapBounds.length)return null;
    let previous=0;
    for(const [index,zone] of policy.zones.entries()){
      if(zone?.id!==mapBounds[index][0]||!Number.isFinite(zone.maxKm)||Math.round(zone.maxKm*10)/10!==zone.maxKm||
        zone.maxKm<=previous||zone.maxKm>15||!Number.isSafeInteger(zone.amount)||zone.amount<250||zone.amount>100000)return null;
      previous=zone.maxKm;
    }
    return previous===15?policy:null;
  };
  const fingerprint=policy=>policy&&typeof policy.revision==='string'&&policy.revision.trim()?
    JSON.stringify([policy.revision,policy.zones.map(z=>[z.id,z.maxKm,z.amount])]):null;
  const readPolicy=async (signal,{allowOff=false}={})=>{
    const controller=new AbortController(),abort=()=>controller.abort();
    if(signal?.aborted)return null;
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,8000);
    try{
      const response=await fetch(root+'vacleaner-settings',{cache:'no-store',signal:controller.signal});
      const settings=response.ok?await response.json():null;
      return signal?.aborted||controller.signal.aborted?null:allowOff&&response.ok&&(settings?.deliveryPolicy===null||(settings?.deliveryPolicy===undefined&&settings?.deliveryPricing&&settings?.slots&&settings?.catalog))?false:validPolicy(settings?.deliveryPolicy);
    }catch{return null}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  };
  const renderPolicy=policy=>{
    const body=table.tBodies[0];body.replaceChildren();
    if(!policy){table.hidden=true;map.hidden=true;guide.hidden=true;return}
    guide.hidden=false;
    let previous=0;
    for(const zone of policy.zones){
      addZone(body,zone.id,labels[zone.id],previous?'> '+previous+'–'+zone.maxKm:'≤ '+zone.maxKm,
        [format(zone.amount),format(Math.round(zone.amount/2))]);
      previous=zone.maxKm;
    }
    addZone(body,'far','Далека','> '+previous,['За погодженням']);
    table.hidden=false;
    // The existing illustration is truthful only at its measured boundaries.
    map.hidden=!mapBounds.every(([id,maxKm],i)=>policy.zones[i]?.id===id&&policy.zones[i]?.maxKm===maxKm);
    form.hidden=false;
    pricing.hidden=false;
  };
  address.addEventListener('input', () => {
    request?.abort();
    showMessage('', 'idle');
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    request?.abort();
    const selected=window.__VAC_DELIVERY_CALCULATOR_META__?.();
    const display=address.value.trim();
    const current = new AbortController();
    request = current;
    const owns=()=>request===current&&!current.signal.aborted&&address.value.trim()===display;
    const slow=setTimeout(()=>{if(owns())setActions(false,true)},3000);
    const deadline=setTimeout(()=>{
      if(!owns())return;
      current.abort();showMessage('Розрахунок тимчасово недоступний. '+pending,'pending');setActions(true,true);
    },12000);
    try{
    if(!selected?.verified||!selected.settlement||!selected.address||selected.displayAddress!==display){
      // Exact confirmation remains separate: only an explicit calculation
      // may ask for a display-only estimate on complete unverified text.
      const parsed=window.__VAC_PARSE_DELIVERY_ADDRESS__?.(display);
      if(!parsed?.safe||!parsed.street||!parsed.house||!window.__VAC_CAN_DELIVERY_ESTIMATE_HINT__||!window.__VAC_DELIVERY_ESTIMATE_HINT__){
        showMessage(pending,'pending');setActions(true,true);window.__VAC_DELIVERY_CALCULATOR_RETRY__?.();return;
      }
      showMessage('Перевіряємо актуальний тариф…','loading');
      const policy=await readPolicy(current.signal);
      if(!owns()||window.__VAC_DELIVERY_CALCULATOR_META__?.()?.verified)return;
      const revision=fingerprint(policy);
      renderPolicy(revision?policy:null);
      if(!revision){showMessage(unavailable,'pending');setActions(true,true);return}
      if(!window.__VAC_CAN_DELIVERY_ESTIMATE_HINT__(display,policy)){
        showMessage(pending,'pending');setActions(true,true);window.__VAC_DELIVERY_CALCULATOR_RETRY__?.();return;
      }
      showMessage('Уточнюємо орієнтовну вартість…','loading');
      let hint=null;try{hint=await bounded(current.signal,signal=>window.__VAC_DELIVERY_ESTIMATE_HINT__({address:display,policy,signal}),12000)}catch{}
      if(!owns()||window.__VAC_DELIVERY_CALCULATOR_META__?.()?.verified)return;
      // Re-read immediately before display: even a new revision with the same
      // numeric grid (or drift under the same revision) invalidates this hint.
      // No provider retry on a policy change; the next calculation is explicit.
      const latest=await readPolicy(current.signal);
      if(!owns()||window.__VAC_DELIVERY_CALCULATOR_META__?.()?.verified)return;
      const latestRevision=fingerprint(latest);
      renderPolicy(latestRevision?latest:null);
      if(!latestRevision||latestRevision!==revision){
        showMessage('Тариф змінився або тимчасово недоступний. '+pending,'pending');setActions(true,true);return;
      }
      if(hint)showEstimate(hint);
      else{showMessage(pending,'pending');setActions(true,true);window.__VAC_DELIVERY_CALCULATOR_RETRY__?.()}
      return;
    }
    showMessage('Розраховуємо…', 'loading');
    try {
      const quote = await bounded(current.signal, async signal => {const response = await fetch(root + 'vacleaner-booking-v5', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delivery_quote', deliveryAddress: selected.address }),
        signal,
      });
      return response.ok?(await response.json())?.deliveryQuote:null},12000);
      if (!owns()) return;
      if (quote?.quoteRequired===false && Number.isFinite(quote.amount) && quote.amount>0 && Number.isFinite(quote.routeKm) && quote.routeKm>0 && Object.hasOwn(labels,quote.zone)) showQuote(quote,selected.address);
      else {showMessage(pending, 'pending');setActions(true,true)}
    } catch {
      if (owns()){showMessage('Розрахунок тимчасово недоступний. '+pending, 'pending');setActions(true,true)}
    }
    }finally{clearTimeout(slow);clearTimeout(deadline)}
  });
  reloadPolicy=async()=>{
    policyAttempt?.abort();const startup=new AbortController();policyAttempt=startup;
    pricing.hidden=false;form.hidden=true;guide.hidden=true;showMessage('Завантажуємо актуальні тарифи…','loading');
    const policy=await readPolicy(startup.signal,{allowOff:true});
    if(policyAttempt!==startup||startup.signal.aborted)return;
    if(policy===false){pricing.hidden=true;return}
    if(policy){renderPolicy(policy);showMessage(pending,'pending')}
    else{renderPolicy(null);showMessage(unavailable,'pending');setActions(true,true)}
  };
  void reloadPolicy();
})();
