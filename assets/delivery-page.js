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
  let request;
  const showMessage = (message, state) => {
    status.textContent = message;
    status.dataset.state = state;
    delete status.dataset.zone;
  };
  const showQuote = quote => {
    const heading = document.createElement('span');
    heading.className = 'delivery-result-zone';
    heading.textContent = [labels[quote.zone], quote.routeKm.toLocaleString('uk-UA') + ' км'].join(' · ');
    const price = document.createElement('strong');
    price.textContent = format(quote.amount);
    const description = document.createElement('span');
    description.className = 'delivery-result-service';
    description.textContent = 'Привезти й забрати';
    status.replaceChildren(heading, price, description);
    status.dataset.zone = quote.zone;
    status.dataset.state = 'confirmed';
  };
  const showEstimate = hint => {
    const title=document.createElement('span');
    title.className='delivery-estimate-title';title.textContent='ОРІЄНТОВНО · '+hint.distanceText;
    const price=document.createElement('strong');
    price.textContent=hint.fullText;
    const description=document.createElement('span');
    description.className='delivery-estimate-detail';description.textContent='Привезти й забрати · в один бік '+hint.oneText;
    const note=document.createElement('small');
    note.className='delivery-estimate-note';note.textContent=hint.note;
    status.replaceChildren(title,price,description,note);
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
  const readPolicy=async signal=>{
    const controller=new AbortController(),abort=()=>controller.abort();
    if(signal?.aborted)return null;
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,8000);
    try{
      const response=await fetch(root+'vacleaner-settings',{cache:'no-store',signal:controller.signal});
      const settings=response.ok?await response.json():null;
      return signal?.aborted||controller.signal.aborted?null:validPolicy(settings?.deliveryPolicy);
    }catch{return null}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  };
  const renderPolicy=policy=>{
    const body=table.tBodies[0];body.replaceChildren();
    if(!policy){table.hidden=true;map.hidden=true;return}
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
    if(!selected?.verified||!selected.settlement||!selected.address||selected.displayAddress!==display){
      // Exact confirmation remains separate: only an explicit calculation
      // may ask for a display-only estimate on complete unverified text.
      const parsed=window.__VAC_PARSE_DELIVERY_ADDRESS__?.(display);
      if(!parsed?.safe||!parsed.street||!parsed.house||!window.__VAC_CAN_DELIVERY_ESTIMATE_HINT__||!window.__VAC_DELIVERY_ESTIMATE_HINT__){
        showMessage(pending,'pending');window.__VAC_DELIVERY_CALCULATOR_RETRY__?.();return;
      }
      showMessage('Перевіряємо актуальний тариф…','loading');
      const policy=await readPolicy(current.signal);
      if(!owns()||window.__VAC_DELIVERY_CALCULATOR_META__?.()?.verified)return;
      const revision=fingerprint(policy);
      renderPolicy(revision?policy:null);
      if(!revision){showMessage(pending,'pending');return}
      if(!window.__VAC_CAN_DELIVERY_ESTIMATE_HINT__(display,policy)){
        showMessage(pending,'pending');window.__VAC_DELIVERY_CALCULATOR_RETRY__?.();return;
      }
      showMessage('Уточнюємо орієнтовну вартість…','loading');
      const hint=await window.__VAC_DELIVERY_ESTIMATE_HINT__({address:display,policy,signal:current.signal});
      if(!owns()||window.__VAC_DELIVERY_CALCULATOR_META__?.()?.verified)return;
      // Re-read immediately before display: even a new revision with the same
      // numeric grid (or drift under the same revision) invalidates this hint.
      // No provider retry on a policy change; the next calculation is explicit.
      const latest=await readPolicy(current.signal);
      if(!owns()||window.__VAC_DELIVERY_CALCULATOR_META__?.()?.verified)return;
      const latestRevision=fingerprint(latest);
      renderPolicy(latestRevision?latest:null);
      if(!latestRevision||latestRevision!==revision){
        showMessage('Тариф змінився або тимчасово недоступний. '+pending,'pending');return;
      }
      if(hint)showEstimate(hint);
      else{showMessage(pending,'pending');window.__VAC_DELIVERY_CALCULATOR_RETRY__?.()}
      return;
    }
    showMessage('Розраховуємо…', 'loading');
    try {
      const response = await fetch(root + 'vacleaner-booking-v5', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delivery_quote', deliveryAddress: selected.address }),
        signal: current.signal,
      });
      const { deliveryQuote: quote } = response.ok ? await response.json() : {};
      if (!owns()) return;
      if (quote?.quoteRequired===false && Number.isFinite(quote.amount) && quote.amount>=0 && Number.isFinite(quote.routeKm) && quote.routeKm>0 && Object.hasOwn(labels,quote.zone)) showQuote(quote);
      else showMessage(pending, 'pending');
    } catch {
      if (owns()) showMessage(pending, 'pending');
    }
  });
  const startup=new AbortController();
  request=startup;
  readPolicy(startup.signal).then(policy=>{
    if(request!==startup||startup.signal.aborted)return;
    if(policy)renderPolicy(policy);
    else pricing.hidden=true;
  });
})();
