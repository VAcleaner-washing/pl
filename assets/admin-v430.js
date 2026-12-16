(()=>{
  'use strict';
  const mobile=()=>window.matchMedia('(max-width: 900px)').matches;
  const labels={
    equipment:'Каталог та наявність',
    clients:'База клієнтів та контакти',
    campaigns:'Повідомлення, бонуси та акції',
    finances:'Платежі та звіти',
    analytics:'Статистика та показники',
    chemistry:'Засоби та витратні матеріали',
    settings:'Профіль і параметри'
  };
  const monthGenitive=['січня','лютого','березня','квітня','травня','червня','липня','серпня','вересня','жовтня','листопада','грудня'];
  const formatPhone=value=>{
    const digits=String(value||'').replace(/\D/g,'');
    const d=digits.startsWith('380')?digits:digits.length===10?'38'+digits:digits;
    if(d.length!==12||!d.startsWith('380'))return String(value||'');
    return `+${d.slice(0,3)} ${d.slice(3,5)} ${d.slice(5,8)} ${d.slice(8,10)} ${d.slice(10,12)}`;
  };
  const cleanText=node=>String(node?.textContent||'').replace(/\s+/g,' ').trim();
  const setText=(node,value)=>{if(node&&node.textContent!==value)node.textContent=value};
  const titleCaseDisplay=value=>{
    const text=String(value||'').trim();
    if(!text||/[a-zа-яіїєґ]/u.test(text))return text;
    return text.toLocaleLowerCase('uk-UA').replace(/(^|[\s'’\-])([\p{L}])/gu,(m,prefix,ch)=>prefix+ch.toLocaleUpperCase('uk-UA'));
  };
  const iconSvg=name=>({
    equipment:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 7h16v10H4z\"/><path d=\"M8 4h8M8 20h8\"/></svg>',
    client:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"8\" r=\"3.5\"/><path d=\"M5 20c.8-4 3.1-6 7-6s6.2 2 7 6\"/></svg>',
    delivery:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 12h16M12 4v16\"/><circle cx=\"12\" cy=\"12\" r=\"4\"/></svg>',
    extras:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 17l-5-9V3\"/><path d=\"M8 14h8\"/></svg>',
    gift:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 10h16v10H4zM3 7h18v3H3zM12 7v13\"/><path d=\"M12 7c-2-4-6-3-5-.5.6 1.5 3 1.5 5 .5Zm0 0c2-4 6-3 5-.5-.6 1.5-3 1.5-5 .5Z\"/></svg>',
    payment:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"3\" y=\"6\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M3 10h18\"/></svg>',
    note:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 4h14v16H5z\"/><path d=\"M8 8h8M8 12h8M8 16h5\"/></svg>',
    date:'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M8 3v4M16 3v4M3 10h18\"/></svg>'
  }[name]||'');
  let queued=false;
  const queue=()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;enhance()})};

  function enhanceShell(){
    if(!mobile())return;
    const view=document.documentElement.dataset.adminView||'upcoming';
    const nav=document.querySelector('.mobile-nav');
    if(nav){
      nav.querySelectorAll('button').forEach(btn=>btn.classList.remove('active'));
      const direct=nav.querySelector(`[data-mobile-view="${view}"]`);
      (direct||nav.querySelector('.more-nav'))?.classList.add('active');
    }
    const main=document.querySelector('.main');
    const head=main?.querySelector('.page-head');
    const search=document.querySelector('.search');
    if(main&&head&&search){
      const placeholders={
        upcoming:'Пошук: клієнт, адреса, техніка…',
        bookings:'Пошук: клієнт, код, адреса…',
        calendar:'Пошук по всій адмінці…',
        equipment:'Пошук по всій адмінці…',
        clients:'Пошук: клієнт, телефон, адреса…',
        campaigns:'Пошук: клієнт, кампанія, код…',
        finances:'Пошук: витрата, клієнт, код…',
        analytics:'Пошук по всій адмінці…',
        chemistry:'Пошук по всій адмінці…',
        settings:'Пошук по всій адмінці…'
      };
      const input=search.querySelector('input');
      if(input)input.placeholder=placeholders[view]||'Пошук по всій адмінці…';
      let row=main.querySelector('.native-search-row');
      if(!row){
        row=document.createElement('div');
        row.className='native-search-row';
        head.insertAdjacentElement('afterend',row);
      }
      if(search.parentElement!==row)row.appendChild(search);
      let filter=row.querySelector('.native-search-options');
      if(!filter){
        filter=document.createElement('button');
        filter.type='button';
        filter.className='native-search-options';
        filter.setAttribute('aria-label','Фільтри');
        filter.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M8 14v6"/></svg>';
        row.appendChild(filter);
      }
      const targets={upcoming:'.upcoming-scope',bookings:'.booking-toolbar',clients:'.clients-toolbar',analytics:'.analytics-periods',finances:'.finance-period-row'};
      const target=targets[view];
      filter.hidden=!target;
      filter.onclick=()=>document.querySelector(target||'')?.scrollIntoView({behavior:'smooth',block:'center'});
      let bell=head.querySelector('.native-alert-button');
      if(!bell){
        bell=document.createElement('button');
        bell.type='button';
        bell.className='native-alert-button';
        bell.setAttribute('aria-label','Нові бронювання');
        bell.onclick=()=>document.querySelector('.mobile-nav [data-mobile-view="bookings"]')?.click();
        head.appendChild(bell);
      }
      const badge=document.querySelector('#mobileNavBadge');
      const pending=Number(badge?.textContent);
      const count=Number.isSafeInteger(pending)&&pending>0?String(pending):'';
      if(bell.dataset.nativeAlertCount!==count||!bell.querySelector('svg')){
        bell.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>'+(count?`<b>${count}</b>`:'');
        bell.dataset.nativeAlertCount=count;
      }
      bell.hidden=!['upcoming','bookings'].includes(view);
      head.classList.toggle('native-head-has-action',!bell.hidden);
    }
  }

  function enhanceUpcoming(){
    if(!mobile())return;
    document.querySelectorAll('.upcoming-day>header').forEach(header=>{
      if(header.dataset.nativeDate==='1')return;
      const d=header.querySelector('span');
      const meta=header.querySelector('small');
      if(!d||!meta)return;
      const dm=(d.textContent||'').trim().match(/^(\d{2})\.(\d{2})$/);
      if(dm){
        const day=Number(dm[1]),month=Number(dm[2]);
        const monthName=monthGenitive[month-1]||'';
        const raw=(meta.textContent||'').trim();
        const lead=raw==='сьогодні'?'Сьогодні':raw==='завтра'?'Завтра':raw.charAt(0).toUpperCase()+raw.slice(1);
        d.textContent=`${lead}, ${day} ${monthName}`;
        meta.hidden=true;
        header.dataset.nativeDate='1';
      }
    });
    document.querySelectorAll('.upcoming-row').forEach(row=>{
      // The approved operational layout keeps status in .upcoming-title.
      // Moving it into time here fights restoreUpcomingOperationalLayout().
      const tel=row.querySelector('.upcoming-client-info a');
      if(tel){tel.classList.add('native-phone');setText(tel,formatPhone(tel.textContent))}
      const stateNode=row.querySelector('.status');
      if(stateNode){
        const cls=[...stateNode.classList].find(c=>['pending','waiting_payment','confirmed','issued','completed','cancelled','declined'].includes(c));
        if(cls)row.dataset.status=cls;
      }
      const open=row.querySelector('[data-up="open"]');
      setText(open,'Деталі');
      row.classList.add('native-card-ready');
    });
  }

  function enhanceBookings(){
    if(!mobile())return;
    document.querySelectorAll('.booking-card').forEach(card=>{
      const status=card.querySelector('.status');
      const cls=status&&[...status.classList].find(c=>['pending','waiting_payment','confirmed','issued','completed','cancelled','declined'].includes(c));
      if(cls)card.dataset.status=cls;
      const phone=card.querySelector('.booking-person>a');
      setText(phone,formatPhone(phone?.textContent));
      card.classList.add('native-booking-card');
    });
    document.querySelectorAll('.client-row a[href^="tel:"]').forEach(a=>setText(a,formatPhone(a.textContent)));
  }

  function enhanceNativeViews(){
    if(!mobile())return;
    const view=document.documentElement.dataset.adminView||'';
    document.body.dataset.nativeView=view;
    document.querySelectorAll('.campaign-row,.equipment-card,.client-row,.expense-row,.chem-card,.analytics-panel,.day-card,.global-search-card').forEach(el=>el.classList.add('native-surface-ready'));
    document.querySelectorAll('a[href^="tel:"]').forEach(a=>{const raw=cleanText(a);if((raw.match(/\d/g)||[]).length>=10)setText(a,formatPhone(raw))});
    document.querySelectorAll('.modal-form').forEach(modal=>modal.classList.add('native-full-modal'));
    const editor=document.querySelector('#clientEditor');
    if(editor)editor.classList.add('native-client-editor');
  }

  function enhanceMore(){
    if(!mobile())return;
    const menu=document.querySelector('.mobile-more-menu');
    if(!menu)return;
    const nav=document.querySelector('.mobile-nav');
    if(nav){nav.querySelectorAll('button').forEach(btn=>btn.classList.remove('active'));nav.querySelector('.more-nav')?.classList.add('active')}
    if(!menu.querySelector('.native-more-title')){
      const title=document.createElement('h1');
      title.className='native-more-title';
      title.textContent='Ще';
      menu.prepend(title);
    }
    if(!menu.querySelector('.native-profile-card')){
      let name=document.querySelector('.top-profile-copy strong')?.textContent?.trim()||'VAcleaner';
      if(name==='Vadim')name='Вадим';
      const card=document.createElement('button');
      card.type='button';
      card.className='native-profile-card';card.setAttribute('role','menuitem');card.tabIndex=-1;
      card.innerHTML=`<i>VA</i><span><b>${name}</b><small>Адміністратор</small></span><em>›</em>`;
      card.onclick=()=>document.querySelector('[data-more-view="settings"]')?.click();
      const grid=menu.querySelector('.mobile-more-grid');
      grid?.insertAdjacentElement('beforebegin',card);
    }
    if(!menu.querySelector('.native-data-refresh')){
      const refresh=document.createElement('button');
      refresh.type='button';
      refresh.className='native-data-refresh';refresh.setAttribute('role','menuitem');refresh.tabIndex=-1;
      refresh.setAttribute('aria-label','Оновити дані');
      refresh.innerHTML='<i aria-hidden="true">↻</i><span><b>Оновити дані</b><small>Автоматично кожні 15 с</small></span>';
      refresh.onclick=async()=>{
        if(refresh.disabled)return;
        const small=refresh.querySelector('small'),icon=refresh.querySelector('i');
        refresh.disabled=true;refresh.classList.add('busy');if(small)small.textContent='Оновлюємо…';if(icon)icon.textContent='↻';
        try{
          if(typeof window.VACLEANER_REFRESH_DATA!=='function')throw new Error('Оновлення даних недоступне');
          await window.VACLEANER_REFRESH_DATA();
          if(small)small.textContent='Оновлено щойно';
          setTimeout(()=>{if(small?.isConnected)small.textContent='Автоматично кожні 15 с'},1800);
        }catch(err){
          if(small)small.textContent='Не вдалося оновити';
          toastSafe(err?.message||'Не вдалося оновити дані');
        }finally{refresh.disabled=false;refresh.classList.remove('busy')}
      };
      const grid=menu.querySelector('.mobile-more-grid');
      grid?.insertAdjacentElement('beforebegin',refresh);
    }
    menu.querySelectorAll('[data-more-view]').forEach(btn=>{
      if(btn.querySelector('small'))return;
      const id=btn.dataset.moreView;
      const span=btn.querySelector('span');
      if(span){
        const small=document.createElement('small');
        small.textContent=labels[id]||'';
        span.appendChild(small);
      }
      btn.classList.toggle('native-secondary-group',['settings'].includes(id));
    });
  }

  function enhanceDetail(){
    if(!mobile())return;
    const detail=document.querySelector('.detail');
    if(!detail||detail.dataset.nativeDetail==='1')return;
    detail.dataset.nativeDetail='1';
    const shell=detail.querySelector('.detail-shell');
    const meta=detail.querySelector('.detail-top-meta span');
    const originalCode=cleanText(meta).replace(/^Бронювання\s+/i,'');
    if(meta)meta.textContent='Бронювання';
    const top=detail.querySelector('.detail-top');
    if(top&&!top.querySelector('.native-detail-code')){
      const code=document.createElement('em');
      code.className='native-detail-code';
      code.textContent=originalCode||'';
      top.appendChild(code);
    }
    const hero=detail.querySelector('.detail-hero');
    const heroStatus=detail.querySelector('.hero-status');
    const statusText=cleanText(heroStatus).replace(/^✓\s*/,'').toLowerCase();
    const canonicalStatus=String(heroStatus?.dataset.status||''),statusClass=['pending','waiting_payment','confirmed','issued','completed','cancelled','declined'].includes(canonicalStatus)?canonicalStatus:statusText.includes('видана')?'issued':statusText.includes('повернен')?'completed':statusText.includes('очікує')?'waiting_payment':statusText.includes('нова')?'pending':statusText.includes('скас')?'cancelled':statusText.includes('відхилен')?'declined':'confirmed';
    const flow=detail.querySelector('.flow');
    if(flow)flow.classList.add('native-detail-flow');
    const grid=detail.querySelector('.detail-grid');
    const info=detail.querySelector('.info-grid');
    const finance=detail.querySelector('.finance-panel');
    if(shell&&grid&&info&&!detail.querySelector('.native-detail-card')){
      const client=info.querySelector('.detail-client-link');
      const delivery=info.querySelector('.detail-delivery-panel');
      const extras=info.querySelector('.extras-panel');
      const gift=info.querySelector('.gift-panel');
      const customerComment=info.querySelector('.comment:not(.admin-note-panel)');
      const managerNote=info.querySelector('.admin-note-panel');
      const card=document.createElement('section');
      card.className='native-detail-card';
      card.dataset.status=statusClass;
      const periodNode=hero?.querySelector('.period');
      const periodClone=periodNode?.cloneNode(true);
      periodClone?.querySelector('small')?.remove();
      const period=cleanText(periodClone);
      const product=cleanText(hero?.querySelector('h1'));
      const clientName=cleanText(client?.querySelector('h2'));
      const phone=cleanText(client?.querySelector('a'));
      const deliveryTitle=cleanText(delivery?.querySelector('h2'));
      const deliveryPs=[...delivery?.querySelectorAll('p')||[]];
      const deliveryPrice=cleanText(deliveryPs[0]);
      const deliveryLink=delivery?.querySelector('a');
      const deliveryAddress=cleanText(deliveryLink||deliveryPs[1]);
      const access=cleanText(delivery?.querySelector('.detail-delivery-detail strong'));
      const deliveryDistance=cleanText(delivery?.querySelector('[data-detail-route-distance] strong'));
      const deliveryRouteRetry=delivery?.querySelector('[data-detail-route-retry]')?.outerHTML||'';
      const deliveryAddressHtml=deliveryLink?`<div class="native-detail-address">${deliveryLink.outerHTML}</div>`:`<strong class="native-detail-address">${deliveryAddress||'—'}</strong>`;
      const extraItems=extras?[...extras.querySelectorAll(':scope > div')].map(n=>({label:cleanText(n.querySelector('span')),price:cleanText(n.querySelector('strong'))})).filter(x=>x.label):[];
      const extrasNames=extraItems.map(x=>`<strong class="native-detail-extra-name">+ ${x.label}</strong>`).join('');
      const giftText=gift?[...gift.querySelectorAll('div')].map(n=>cleanText(n)).join(' · '):'';
      const originInfo=info.querySelector('template[data-mobile-detail-origin]')?.content;
      const source=cleanText(originInfo?.querySelector('[data-detail-source]'));
      const origin=cleanText(originInfo?.querySelector('[data-detail-origin]'));
      const discount=cleanText(originInfo?.querySelector('[data-detail-discount]'));
      // A quiz origin can include the same benefit as the applied discount.
      // Collapse only an exact canonical match; unrelated discounts keep their row.
      const quizBenefit=origin.startsWith('Підбір за 30 сек · ')?origin.slice('Підбір за 30 сек · '.length):'';
      const combinedQuiz=Boolean(source&&quizBenefit&&discount===`Знижка за підбір · ${quizBenefit}`);
      const noteRows=[customerComment,managerNote].map(note=>({
        title:cleanText(note?.querySelector('h3')),value:note?.querySelector('p')?.textContent.trim()
      })).filter(note=>note.title&&note.value);
      const safe=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
      let payRows='';
      if(finance){
        const rows=[...finance.querySelectorAll('.money-row')];
        const data=rows.map(r=>({node:r,label:cleanText(r.querySelector('span')),amount:cleanText(r.querySelector('strong'))}));
        const pick=(test)=>data.find(test);
        const pre=pick(x=>x.label.startsWith('Передоплата'));
        const dep=pick(x=>x.label.startsWith('Залог')||x.label.startsWith('Фактичний залоговий'));
        const rental=pick(x=>x.label.startsWith('Оренда після знижки'))||pick(x=>x.label==='Оренда')||pick(x=>x.label.startsWith('Оренда до знижки'));
        const extra=pick(x=>x.node.classList.contains('finance-extra-row'));
        const deliveryMoney=pick(x=>x.label==='Доставка');
        const line=(label,item)=>item?`<div class="native-pay-line"><span>${label}</span><b>${item.amount}</b></div>`:'';
        payRows=[
          line('Передоплата',pre),
          line('Залог',dep),
          line('Оренда',rental),
          line('Додатково',extra),
          line('Доставка',deliveryMoney)
        ].join('');
      }
      const deliveryMeta=deliveryTitle.toLowerCase().includes('доставка')&&deliveryDistance?`<div class="native-detail-distance-line" data-native-detail-distance><div class="native-detail-route-status"><span>Відстань до точки</span><b aria-live="polite">${safe(deliveryDistance)}</b></div>${deliveryRouteRetry}</div>`:'';
      const row=(icon,label,body,extra='',attrs='')=>`<div class="native-detail-info-row" ${attrs}><i aria-hidden="true">${iconSvg(icon)}</i><div><small>${label}</small>${body}${extra}</div></div>`;
      card.innerHTML=[
        row('date','Дата і час',`<strong class="native-period">${period.includes('→')?period.split('→').map((x,i)=>`<span>${i?'→ ':''}${x.trim()}</span>`).join(''):(period||'—')}</strong>`,'','data-v2-date="1"'),
        row('equipment','Техніка',`<strong>${product||'—'}</strong>`),
        extrasNames?row('extras','Додатково',`<div class="native-detail-extra-list">${extrasNames}</div>`):'',
        giftText?row('gift','Подарунок',`<strong>${giftText}</strong>`):'',
        row('client','Клієнт',`<strong>${titleCaseDisplay(clientName)||'—'}</strong>${phone?`<a href="tel:${phone.replace(/\s/g,'')}">${formatPhone(phone)}</a>`:''}`,'','data-native-detail-client role="button" tabindex="0"'),
        row('delivery',deliveryTitle||'Видача',`${deliveryAddressHtml}${access?`<span class="native-detail-access"><span>Уточнення адреси:</span> ${safe(access)}</span>`:''}${deliveryMeta}`),
        source?row('note','Джерело заявки',`<strong>${safe(source)}</strong>${combinedQuiz?`<span>Підбір за 30 сек · <b data-native-detail-discount>Знижка ${safe(quizBenefit)}</b></span>`:origin?`<span>${safe(origin)}</span>`:''}`):'',
        discount&&!combinedQuiz?row('gift','Застосована знижка',`<strong data-native-detail-discount>${safe(discount)}</strong>`):'',
        payRows?row('payment','Фінанси',`<div class="native-payments">${payRows}</div>`):'',
        ...noteRows.map(note=>row('note',safe(note.title),`<strong>${safe(note.value).replace(/\r?\n/g,'<br>')}</strong>`))
      ].join('');
      hero?.insertAdjacentElement('afterend',card);
      const nativeClient=card.querySelector('[data-native-detail-client]');
      if(nativeClient&&client){
        nativeClient.setAttribute('aria-label',`Відкрити картку клієнта ${clientName||''}`);
        nativeClient.addEventListener('click',event=>{if(event.target.closest('a'))return;client.click()});
        nativeClient.addEventListener('keydown',event=>{if((event.key==='Enter'||event.key===' ')&&!event.target.closest('a')){event.preventDefault();client.click()}});
      }
      const stack=document.createElement('section');
      stack.className='native-detail-stack';
      stack.dataset.status=statusClass;
      [...info.children].forEach(node=>stack.appendChild(node));
      if(finance)stack.appendChild(finance);
      grid.insertAdjacentElement('beforebegin',stack);
      grid.classList.add('native-detail-grid-empty');
      stack.querySelectorAll(':scope > article').forEach(a=>a.classList.add('native-detail-row'));
    }
    const oldStack=detail.querySelector('.native-detail-stack');
    if(oldStack)oldStack.dataset.status=statusClass;
    const actions=detail.querySelector('.detail-actions');
    if(actions)actions.classList.add('native-detail-actions');
  }

  let closeBookingMore=null,bookingMoreAnchor=null;
  function enhanceV2Cleanup(){
    if(closeBookingMore&&(!mobile()||!bookingMoreAnchor?.isConnected))closeBookingMore(false);
    if(!mobile())return;
    document.documentElement.classList.add('native-v2');

    // Human display names only; source values / form values stay untouched.
    document.querySelectorAll('.booking-person>strong,.client-row .client-name,.client-card-v245>header h2').forEach(node=>{
      const value=cleanText(node);
      const titled=titleCaseDisplay(value);
      if(titled&&titled!==value)node.textContent=titled;
    });

    // Settings range labels: avoid Cyrillic “З” looking like the digit 3.
    document.querySelectorAll('.settings-slot-editor .slot-editor-row').forEach(row=>{
      const labels=[...row.querySelectorAll(':scope > label > small')];
      setText(labels[0],'Початок');
      setText(labels[1],'Кінець');
    });

    // Mobile record actions share an anchored portal; desktop details remain native.
    document.querySelectorAll('.booking-card .booking-action-more,.campaign-more').forEach(details=>{
      if(details.dataset.v2Bound==='1')return;
      details.dataset.v2Bound='1';
      details.open=false;
      const summary=details.querySelector(':scope > summary');
      const campaign=details.matches('.campaign-more');
      const originalButtons=[...details.querySelectorAll(campaign?'.campaign-more-menu button':'.booking-action-more-items .btn')];
      summary?.addEventListener('click',e=>{
        if(!mobile())return;
        e.preventDefault();e.stopPropagation();details.open=false;
        closeBookingMore?.(false);
        document.querySelector('.native-v2-action-sheet-layer')?.remove();
        if(!originalButtons.length)return;
        const layer=document.createElement('div');
        layer.className='native-v2-action-sheet-layer booking-more-popover-layer';
        const sheet=document.createElement('div');
        sheet.className='native-v2-action-sheet booking-more-sheet';
        sheet.dataset.actionScope=campaign?'campaign':'booking';
        sheet.setAttribute('role','dialog');
        sheet.setAttribute('aria-labelledby','booking-more-sheet-title');
        const controller=new AbortController();
        const dismiss=(restore=true)=>{
          controller.abort();layer.remove();summary.setAttribute('aria-expanded','false');closeBookingMore=null;bookingMoreAnchor=null;
          if(restore&&summary.isConnected)summary.focus({preventScroll:true});
        };
        closeBookingMore=dismiss;bookingMoreAnchor=summary;
        summary.setAttribute('aria-expanded','true');
        const position=()=>{
          if(!summary.isConnected||!mobile()){dismiss(false);return}
          const v=window.visualViewport,anchor=summary.getBoundingClientRect();
          const left=v?.offsetLeft||0,top=v?.offsetTop||0,right=left+(v?.width||innerWidth);
          const nav=document.querySelector('.mobile-nav')?.getBoundingClientRect();
          const end=top+(v?.height||innerHeight),bottom=nav?.height&&nav.top>top?Math.min(nav.top,end):end;
          if(anchor.bottom<top||anchor.top>=bottom){dismiss(false);return}
          const margin=8,gap=6,above=anchor.top-top-gap-margin,below=bottom-anchor.bottom-gap-margin;
          sheet.style.maxHeight='';
          const height=sheet.getBoundingClientRect().height;
          const opensAbove=below<height&&above>below;
          const space=Math.max(0,opensAbove?above:below);
          if(space<48){dismiss();return}
          sheet.style.maxHeight=Math.floor(space)+'px';
          const box=sheet.getBoundingClientRect();
          sheet.style.left=Math.max(left+margin,Math.min(right-margin-box.width,anchor.right-box.width))+'px';
          sheet.style.top=(opensAbove?anchor.top-gap-box.height:anchor.bottom+gap)+'px';
          sheet.dataset.placement=opensAbove?'above':'below';
        };
        const head=document.createElement('div');head.className='native-v2-action-sheet-head';
        head.innerHTML='<b id="booking-more-sheet-title">Інші дії</b>';
        const close=document.createElement('button');close.type='button';close.className='native-v2-sheet-close';
        close.setAttribute('aria-label','Закрити');close.textContent='×';close.onclick=()=>dismiss();
        head.appendChild(close);sheet.appendChild(head);
        const paths={status:'M20 7h-9m-4 0H4m16 10h-3m-4 0H4M7 4v6m10 4v6',cancel:'M8 8l8 8M16 8l-8 8'};
        originalButtons.forEach(original=>{
          const proxy=document.createElement('button');
          proxy.type='button';
          proxy.className=`btn native-v2-sheet-action ${original.classList.contains('danger')?'danger':''}`;
          const campaignIcon=original.hasAttribute('data-campaign-delete')?'M5 7h14m-12 0 1 13h8l1-13M9 7V4h6v3':
            original.hasAttribute('data-campaign-archive')?'M4 7h16V4H4zm1 0v13h14V7M10 12h4':
            original.dataset.nextStatus==='paused'?'M9 5v14m6-14v14':'M8 5l11 7-11 7z';
          const iconPath=campaign?campaignIcon:paths[original.dataset.action];
          if(iconPath){
            const icon=document.createElement('span');icon.className='booking-more-sheet-icon';icon.setAttribute('aria-hidden','true');
            icon.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="${iconPath}"/></svg>`;
            proxy.appendChild(icon);
          }
          proxy.append(document.createTextNode(cleanText(original)));
          proxy.addEventListener('click',()=>{dismiss(false);original.click()});
          sheet.appendChild(proxy);
        });
        sheet.addEventListener('keydown',event=>{
          if(event.key!=='Tab')return;
          const buttons=[...sheet.querySelectorAll('button:not(:disabled)')];
          event.preventDefault();event.stopPropagation();
          const current=buttons.indexOf(document.activeElement);
          const next=(current+(event.shiftKey?-1:1)+buttons.length)%buttons.length;
          buttons[next]?.focus();
        });
        layer.appendChild(sheet);
        layer.addEventListener('click',ev=>{if(ev.target===layer)dismiss()});
        document.body.appendChild(layer);
        position();
        if(!layer.isConnected)return;
        window.addEventListener('resize',position,{signal:controller.signal});
        window.addEventListener('scroll',event=>{if(!(event.target instanceof Node)||!sheet.contains(event.target))position()},{capture:true,signal:controller.signal});
        window.visualViewport?.addEventListener('resize',position,{signal:controller.signal});
        window.visualViewport?.addEventListener('scroll',position,{signal:controller.signal});
        close.focus({preventScroll:true});
      });
    });
  }

  function enhanceFinanceModal(){
    if(!mobile())return;
    const form=document.querySelector('.finance-form');
    if(!form||form.dataset.v43FinanceUx==='1')return;
    form.dataset.v43FinanceUx='1';
    const section=form.querySelector('.modal-section');
    const summary=form.querySelector('.modal-summary');
    if(summary&&section){
      summary.classList.add('native-finance-breakdown');
      const title=summary.querySelector('h3');if(title)title.textContent='Фінансовий розрахунок';
      const anchor=section.querySelector('.manual-discount-editor')||section.querySelector('.deposit-return-box')||section.querySelector('.note');
      if(anchor)anchor.insertAdjacentElement('beforebegin',summary);else section.appendChild(summary);
    }
    const editor=form.querySelector('.manual-discount-editor');
    const editorTitle=editor?.querySelector('.manual-discount-head b');if(editorTitle)editorTitle.textContent='Знижка на оренду';
    const note=section?.querySelector('.note');
    if(note)note.textContent='Знижка застосовується лише до оренди. Доставка, додаткові позиції, хімія та залоговий платіж рахуються без знижки.';
  }

  function enhance(){
    enhanceShell();
    enhanceUpcoming();
    enhanceBookings();
    enhanceMore();
    enhanceDetail();
    enhanceFinanceModal();
    enhanceNativeViews();
    enhanceV2Cleanup();
  }
  const observer=new MutationObserver(queue);
  observer.observe(document.documentElement,{subtree:true,childList:true,characterData:false});
  window.addEventListener('resize',queue,{passive:true});
  window.addEventListener('DOMContentLoaded',queue,{once:true});
  queue();
})();
(()=>{
  'use strict';
  const mobile=()=>matchMedia('(max-width:900px)').matches;
  let queued=false;
  const q=()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;apply()})};
  const text=e=>(e?.textContent||'').trim().toLowerCase();

  function markBookings(){
    document.querySelectorAll('.booking-card').forEach(card=>{
      const status=card.querySelector('.status');
      const cls=[...status?.classList||[]].find(x=>['pending','waiting_payment','confirmed','issued','completed','cancelled'].includes(x));
      if(cls){
        card.dataset.v22Status=cls;
        card.classList.toggle('native-v22-compact',cls==='completed'||cls==='cancelled');
      }
    });
  }

  function normalizeSettings(){
    document.querySelectorAll('.settings-slot-editor .slot-editor-row').forEach(row=>{
      if(row.querySelector(':scope > .v22-slot-range'))return;
      const labels=[...row.querySelectorAll(':scope > label')];
      if(labels.length<2)return;
      const wrap=document.createElement('div');wrap.className='v22-slot-range';
      labels[0].querySelector('small')&&(labels[0].querySelector('small').textContent='Початок');
      labels[1].querySelector('small')&&(labels[1].querySelector('small').textContent='Кінець');
      labels[0].before(wrap);labels.forEach(l=>wrap.appendChild(l));
    });
  }

  function cleanDetail(){
    document.querySelectorAll('.native-detail-info-row[data-v2-date]').forEach(row=>row.remove());
  }

  function markFlows(){
    document.querySelectorAll('.process-form,.issue-form,.finance-form,.extend-form,.booking-form').forEach(form=>form.classList.add('native-v22-flow'));
  }

  function apply(){
    if(!mobile())return;
    document.documentElement.classList.add('native-v22');
    markBookings();normalizeSettings();cleanDetail();markFlows();
  }
  new MutationObserver(q).observe(document.documentElement,{subtree:true,childList:true});
  addEventListener('resize',q,{passive:true});
  addEventListener('DOMContentLoaded',q,{once:true});
  q();
})();

(()=>{
  'use strict';
  const mobile=()=>matchMedia('(max-width:900px)').matches;
  let queued=false;
  const queue=()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;apply()})};
  const cleanPhone=value=>String(value||'').replace(/\s+/g,'').trim();
  const text=node=>String(node?.textContent||'').replace(/\s+/g,' ').trim();
  const toastSafe=(message,type)=>{try{if(typeof toast==='function')toast(message,type)}catch{}};

  function syncOnline(){document.documentElement.classList.toggle('native-v24-offline',navigator.onLine===false)}

  function enhanceAudit(){
    const panel=document.querySelector('.detail .audit-panel');
    if(!panel||panel.dataset.v43Audit==='1')return;
    panel.dataset.v43Audit='1';
    const head=panel.querySelector('.audit-panel-head');if(!head)return;
    head.setAttribute('role','button');head.setAttribute('tabindex','0');head.setAttribute('aria-expanded','false');
    const toggle=()=>{const open=panel.classList.toggle('native-v23-audit-open');head.setAttribute('aria-expanded',String(open))};
    head.addEventListener('click',e=>{if(e.target.closest('#auditReload'))return;toggle()});
    head.addEventListener('keydown',e=>{if(e.target===head&&(e.key==='Enter'||e.key===' ')){e.preventDefault();toggle()}});
  }

  function restoreUpcomingOperationalLayout(){
    document.querySelectorAll('.upcoming-row').forEach(row=>{
      row.classList.add('native-v25-upcoming');
      const time=row.querySelector('.upcoming-time'),title=row.querySelector('.upcoming-title');
      const status=time?.querySelector(':scope > .status');
      if(status&&title&&!title.contains(status))title.appendChild(status);
      const badge=time?.querySelector('.schedule-badge');if(badge)badge.hidden=false;
    });
  }

  function makeProfileInformational(){
    const old=document.querySelector('.mobile-more-menu .native-profile-card:not(.native-v25-profile-static)');
    if(!old)return;
    const info=document.createElement('div');
    info.className='native-profile-card native-v25-profile-static';
    info.setAttribute('role','group');info.setAttribute('aria-label','Профіль адміністратора');
    const avatar=old.querySelector('i')?.outerHTML||'<i>VA</i>';
    const copy=old.querySelector('span')?.outerHTML||'<span><b>Вадим</b><small>Адміністратор</small></span>';
    info.innerHTML=avatar+copy;old.replaceWith(info);
  }

  function processDocumentTools(){
    const form=document.querySelector('.process-form');
    if(!form||form.querySelector('.native-v25-document-tools'))return;
    const anchor=form.querySelector('#documentProfileState');if(!anchor)return;
    const tools=document.createElement('section');tools.className='native-v25-document-tools';
    tools.innerHTML=`<div class="native-v25-document-head"><div><b>Фото документа</b><small>Приватно · доступне тільки в адмінці</small></div><span data-v25-document-state>Не перевірено</span></div><div class="native-v25-document-actions"><label class="btn subtle native-v25-document-upload"><input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden data-v25-document-file><span>Додати / замінити</span></label><button class="btn subtle" type="button" data-v25-document-view>Переглянути фото</button></div><div class="native-v25-document-preview" hidden><img alt="Фото документа клієнта"><div><b data-v25-document-name>Фото документа</b><small data-v25-document-meta></small><a target="_blank" rel="noopener">Відкрити оригінал ↗</a></div></div>`;
    anchor.insertAdjacentElement('afterend',tools);
    const fileInput=tools.querySelector('[data-v25-document-file]'),viewBtn=tools.querySelector('[data-v25-document-view]'),stateNode=tools.querySelector('[data-v25-document-state]'),preview=tools.querySelector('.native-v25-document-preview'),img=preview.querySelector('img'),name=tools.querySelector('[data-v25-document-name]'),meta=tools.querySelector('[data-v25-document-meta]'),link=preview.querySelector('a');
    const phone=()=>cleanPhone(form.querySelector('[name="customerPhone"]')?.value);
    const busy=v=>{viewBtn.disabled=v;fileInput.disabled=v;tools.classList.toggle('busy',v)};
    const showDocument=data=>{if(!data?.document){preview.hidden=true;stateNode.textContent='Фото не додано';stateNode.classList.remove('stored');return false}stateNode.textContent='Фото збережено';stateNode.classList.add('stored');preview.hidden=false;img.hidden=false;img.src=data.document.url||'';link.href=data.document.url||'#';name.textContent=data.document.name||'Фото документа';meta.textContent=data.document.uploadedAt?`Завантажено ${new Intl.DateTimeFormat('uk-UA',{day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(data.document.uploadedAt))}`:'Збережено у приватному сховищі';img.onerror=()=>{img.hidden=true;meta.textContent='Попередній перегляд недоступний — відкрийте оригінал.'};return true};
    const load=async({quiet=false}={})=>{if(typeof documentRequest!=='function'){if(!quiet)toastSafe('Перегляд документа недоступний');return false}if(!phone()){if(!quiet)toastSafe('Спочатку вкажіть телефон клієнта');return false}busy(true);try{const data=await documentRequest('view',{phone:phone()});const ok=showDocument(data);if(!ok&&!quiet)toastSafe('Фото документа ще не додано');return ok}catch(err){stateNode.textContent='Не вдалося завантажити';if(!quiet)toastSafe(err?.message||'Не вдалося відкрити фото');return false}finally{busy(false)}};
    viewBtn.addEventListener('click',async()=>{if(!preview.hidden){preview.hidden=true;viewBtn.textContent='Переглянути фото';return}const ok=await load();if(ok)viewBtn.textContent='Сховати фото'});
    fileInput.addEventListener('change',async()=>{const file=fileInput.files?.[0];if(!file)return;if(typeof documentRequest!=='function'){toastSafe('Завантаження документа недоступне');return}if(!phone()){toastSafe('Спочатку вкажіть телефон клієнта');fileInput.value='';return}busy(true);stateNode.textContent='Завантажуємо…';try{await documentRequest('upload',{phone:phone(),file});toastSafe('Фото документа збережено','success');await load({quiet:true});viewBtn.textContent='Сховати фото'}catch(err){stateNode.textContent='Помилка';toastSafe(err?.message||'Фото документа не завантажено')}finally{busy(false);fileInput.value=''}});
    load({quiet:true});
  }

  function shortenSmsStepper(){
    document.querySelectorAll('.sms-campaign-modal .sms-stepper b[data-short]').forEach(el=>{if(!el.dataset.v43Long)el.dataset.v43Long=el.textContent||'';if(mobile()){const label=el.dataset.short||el.textContent;if(el.textContent!==label)el.textContent=label}});
  }

  function openFilterSheet(view){
    document.querySelector('.v43-filter-sheet')?.remove();
    const layer=document.createElement('div');layer.className='native-v2-action-sheet-layer v43-filter-sheet';
    const sheet=document.createElement('div');sheet.className='native-v2-action-sheet';
    const head=document.createElement('div');head.className='native-v2-action-sheet-head';
    const finish=()=>{layer.appendChild(sheet);layer.addEventListener('click',e=>{if(e.target===layer)layer.remove()});document.body.appendChild(layer)};

    if(view==='clients'){
      const segment=document.querySelector('#clientSegment'),sort=document.querySelector('#clientSort');
      if(!segment||!sort){toastSafe('Фільтри клієнтів тимчасово недоступні');return}
      head.innerHTML='<b>Фільтри клієнтів</b><small>Сегмент і сортування</small>';sheet.appendChild(head);
      const controls=document.createElement('div');controls.className='v43-filter-fields';
      const makeSelect=(label,source,name)=>{
        const wrap=document.createElement('label');wrap.className='v43-filter-field';
        const caption=document.createElement('span');caption.textContent=label;
        const select=source.cloneNode(true);select.id='';select.name=name;select.value=source.value;
        wrap.append(caption,select);controls.appendChild(wrap);
      };
      makeSelect('Сегмент',segment,'clientSegmentProxy');makeSelect('Сортування',sort,'clientSortProxy');sheet.appendChild(controls);
      const apply=document.createElement('button');apply.type='button';apply.className='btn primary native-v2-sheet-action';apply.textContent='Застосувати';
      apply.onclick=()=>{
        const segmentValue=sheet.querySelector('[name="clientSegmentProxy"]')?.value||segment.value;
        const sortValue=sheet.querySelector('[name="clientSortProxy"]')?.value||sort.value;
        layer.remove();
        const liveSegment=document.querySelector('#clientSegment');
        if(liveSegment&&liveSegment.value!==segmentValue){liveSegment.value=segmentValue;liveSegment.dispatchEvent(new Event('change',{bubbles:true}))}
        setTimeout(()=>{const liveSort=document.querySelector('#clientSort');if(liveSort&&liveSort.value!==sortValue){liveSort.value=sortValue;liveSort.dispatchEvent(new Event('change',{bubbles:true}))}},0);
      };
      sheet.appendChild(apply);
      const close=document.createElement('button');close.type='button';close.className='native-v2-sheet-close';close.textContent='Закрити';close.onclick=()=>layer.remove();sheet.appendChild(close);
      finish();return;
    }

    const selector=view==='bookings'?'.booking-toolbar [data-filter]':view==='upcoming'?'.upcoming-scope [data-upcoming-scope]':view==='finances'?'.finance-period-row [data-analytics-period]':view==='analytics'?'.analytics-periods [data-analytics-period]':'';
    const originals=selector?[...document.querySelectorAll(selector)]:[];
    if(!originals.length){toastSafe('Для цього екрана додаткових фільтрів немає');return}
    const titles={bookings:['Статус бронювання','Оберіть статус'],upcoming:['Показати події','Оберіть фільтр'],finances:['Період фінансів','Оберіть період'],analytics:['Період аналітики','Оберіть період']};
    const [title,subtitle]=titles[view]||['Фільтри','Оберіть фільтр'];head.innerHTML=`<b>${title}</b><small>${subtitle}</small>`;sheet.appendChild(head);
    originals.forEach(original=>{
      const proxy=document.createElement('button');proxy.type='button';proxy.className='btn native-v2-sheet-action'+(original.classList.contains('active')?' active':'');
      const label=text(original.querySelector('span')||original),count=text(original.querySelector('b'));
      proxy.innerHTML=`<span>${label}</span>${count?`<b>${count}</b>`:''}`;
      proxy.addEventListener('click',()=>{layer.remove();original.click()});sheet.appendChild(proxy);
    });
    const close=document.createElement('button');close.type='button';close.className='native-v2-sheet-close';close.textContent='Закрити';close.onclick=()=>layer.remove();sheet.appendChild(close);
    finish();
  }

  function bindHeaderControls(){
    if(document.documentElement.dataset.v43HeaderBound==='1')return;
    document.documentElement.dataset.v43HeaderBound='1';
    document.addEventListener('click',event=>{
      const filter=event.target.closest('.native-search-options');
      if(filter){
        event.preventDefault();event.stopImmediatePropagation();
        const root=document.documentElement,view=root.dataset.adminView||'';
        if(view==='clients'&&root.dataset.adminUi==='operations'&&document.querySelector('#view .clients-toolbar'))return;
        openFilterSheet(view);return
      }
      const bell=event.target.closest('.native-alert-button');
      if(bell){
        event.preventDefault();event.stopImmediatePropagation();
        const badge=document.querySelector('#mobileNavBadge');const count=Number(String(badge?.textContent||'0').trim())||0;
        if(count<=0){toastSafe('Нових заявок немає');return}
        document.querySelector('.mobile-nav [data-mobile-view="bookings"]')?.click();
        setTimeout(()=>{const pending=document.querySelector('.booking-toolbar [data-filter="pending"]');pending?.click();setTimeout(()=>document.querySelector('.booking-list')?.scrollIntoView({behavior:'smooth',block:'start'}),30)},60);
      }
    },true);
  }

  function apply(){
    if(!mobile())return;
    document.documentElement.classList.add('v43-prod','native-v23','native-v24','native-v25','native-v26','native-v27','native-v28');
    syncOnline();enhanceAudit();restoreUpcomingOperationalLayout();makeProfileInformational();processDocumentTools();shortenSmsStepper();bindHeaderControls();
  }
  new MutationObserver(queue).observe(document.documentElement,{subtree:true,childList:true});
  addEventListener('online',queue,{passive:true});addEventListener('offline',queue,{passive:true});addEventListener('resize',queue,{passive:true});addEventListener('DOMContentLoaded',queue,{once:true});queue();
})();
