/* An opt-in presentation layer. It delegates every business action to the existing UI. */
(()=>{'use strict';
if(!['synthetic','staging'].includes(document.documentElement.dataset.adminLab))return;
const hosted=document.documentElement.dataset.adminLab==='staging';
const layoutMedia=hosted?matchMedia('(max-width:900px)'):null;
const text=node=>String(node?.textContent||'').replace(/\s+/g,' ').trim();
const el=(tag,className,value)=>{const node=document.createElement(tag);node.className=className;if(value)node.textContent=value;return node};
const banner=el('aside','lab-banner');banner.setAttribute('aria-label','Тестове середовище');
banner.innerHTML='<div><b>LAB</b><span>Тестові дані · лише цей пристрій</span></div><button type="button" id="labTools" aria-expanded="false" aria-controls="labToolsPanel">Керування</button><a data-lab-stable href="https://vacleaner.pp.ua/admin/bronuvannia/" target="_blank" rel="noopener noreferrer">Робоча 46 ↗</a>';
if(hosted)banner.innerHTML='<div><b>R4</b><span role="status">Перевіряємо тестовий доступ…</span></div><button type="button" id="labTools" aria-expanded="false" aria-controls="labToolsPanel">Про R4</button><a data-stage-stable href="https://vacleaner.pp.ua/admin/bronuvannia/" target="_blank" rel="noopener noreferrer">Робоча 46 ↗</a>';
document.body.append(banner);
const panel=el('section','lab-tools');panel.id='labToolsPanel';panel.hidden=true;
panel.innerHTML='<h2>Пісочниця VAcleaner</h2><p>Це синтетичні записи. Не вводьте реальні дані клієнтів чи документи. Наявність техніки й доставки тут демонстраційна; SMS, push, реферальні транзакції та зовнішні контакти заблоковані.</p><label><input type="checkbox" id="labReadError"> Помилка читання API</label><label><input type="checkbox" id="labWriteError"> Помилка збереження API</label><label>Затримка відповіді <select id="labDelay"><option value="0">Без затримки</option><option value="800">800 мс</option><option value="2500">2,5 с</option></select></label><div class="lab-tool-actions"><button type="button" id="labExport">Експорт тестових даних</button><button type="button" id="labReset">Скинути пісочницю</button></div><p>Скидання видалить лише тестові зміни в цьому браузері. Робоча версія й production-база залишаться без змін.</p>';
if(hosted){
 panel.innerHTML='<h2>R4 · тестова база</h2><p>Зміни зберігаються на окремому сервері та видимі іншому тестовому менеджеру. Використовуйте тільки вигадані контакти й тестові зображення. Робочі клієнти та фінанси залишаються у версії 46.</p><p>SMS, push, зовнішні повідомлення та адресні інтеграції вимкнені. Недоступна дія показує помилку; успішне надсилання не симулюється.</p><p>Для входу потрібні manager-a або manager-b та окремий тестовий пароль. Пароль робочої версії не підходить.</p><a data-stage-demo href="/admin/bronuvannia/">Відкрити попередній LAB із локальними демоданими</a>';
 const readinessStatus=ready=>{banner.querySelector('[role="status"]').textContent=ready?'Тестові дані · сервер':'Тестовий вхід закрито';if(!ready){panel.hidden=false;banner.querySelector('#labTools').setAttribute('aria-expanded','true')}};
 window.addEventListener('vacleaner:stage-readiness',event=>readinessStatus(event.detail?.ready===true));
 window.VA_STAGE.readiness.then(()=>readinessStatus(true),()=>readinessStatus(false));
}
document.body.append(panel);
const tools=banner.querySelector('button');tools.onclick=()=>{panel.hidden=!panel.hidden;tools.setAttribute('aria-expanded',String(!panel.hidden))};
if(!hosted){
panel.querySelector('#labReadError').onchange=e=>{window.VA_LAB.faults.read=e.target.checked;document.dispatchEvent(new Event('vacleaner:lab-conditions'))};
panel.querySelector('#labWriteError').onchange=e=>{window.VA_LAB.faults.write=e.target.checked;document.dispatchEvent(new Event('vacleaner:lab-conditions'))};
panel.querySelector('#labDelay').onchange=e=>window.VA_LAB.faults.delay=Number(e.target.value);
panel.querySelector('#labReset').onclick=()=>{if(confirm('Видалити всі тестові зміни лише в цій пісочниці й повернути початкові демодані?'))window.VA_LAB.reset()};
panel.querySelector('#labExport').onclick=()=>{const url=URL.createObjectURL(new Blob([window.VA_LAB.export()],{type:'application/json'})),a=el('a','');a.href=url;a.download='VAcleaner-LAB-test-data.json';a.dataset.labDownload='';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
}
let compact=localStorage.getItem('vacleaner_lab_compact')!=='0';
function listUI(){
 const list=document.querySelector('#view .booking-list');
 if(!list){document.querySelector('.c3-bar #labListMode')?.remove();return}
 list.classList.toggle('lab-compact',compact);list.classList.remove('compact');
 if(!document.querySelector('#labListMode')){
  const toggle=el('div','lab-list-mode');toggle.id='labListMode';toggle.setAttribute('role','group');toggle.setAttribute('aria-label','Вигляд списку бронювань');
  for(const [value,label] of [[true,'Стисло'],[false,'Повністю']]){
   const button=el('button','',label);button.type='button';button.dataset.compact=String(value);
   button.onclick=()=>{compact=value;localStorage.setItem('vacleaner_lab_compact',value?'1':'0');listUI()};toggle.append(button);
  }list.before(toggle);
 }
 document.querySelectorAll('#labListMode button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.compact===String(compact))));
 list.querySelectorAll('.booking-card:not([data-lab-card])').forEach(card=>{
  card.dataset.labCard='';
  const summary=el('div','lab-booking-summary'),name=el('strong','lab-booking-client',text(card.querySelector('.booking-person strong')).replace(/›$/,''));
  const period=el('div','lab-booking-period',text(card.querySelector('.booking-time strong')));
  const money=el('div','lab-booking-money');
  const service=card.querySelector('.booking-finance-expenses');
  if(service){
   const row=el('div','lab-money-row lab-service-total');
   row.append(el('span','',text(service.querySelector('span'))),el('strong','',text(service.querySelector('b'))));
   money.append(row);
  }
  for(const [selector,className] of [['.booking-finance-received-summary','lab-received-total'],['.booking-deposit-state','lab-deposit-total'],['.booking-finance>em','lab-balance']]){
   const source=card.querySelector(selector);if(!source)continue;
   const row=el('div','lab-money-row '+className),label=className==='lab-deposit-total'?'Застава '+text(source.querySelector('small')):text(source.querySelector('span'));
   row.append(el('span','',label),el('strong','',text(source.querySelector('strong'))));money.append(row);
  }
  const delivery=el('span','lab-booking-delivery',text(card.querySelector('.booking-delivery-head strong'))),timing=card.querySelector('.schedule-badge');summary.append(name,period,delivery);
  if(text(timing))summary.append(el('span','lab-booking-timing'+(timing.classList.contains('danger')?' danger':''),text(timing)));
  summary.append(money);card.querySelector('.booking-row-head').after(summary);
  const open=el('button','btn lab-open-detail','Деталі');open.type='button';open.setAttribute('aria-label',`Деталі ${text(card.querySelector('.booking-identity small'))} · ${name.textContent}`);
  open.onclick=e=>{e.stopPropagation();card.querySelector('.booking-row-head').click()};
  const actions=card.querySelector('.booking-actions'),more=actions.querySelector('.booking-action-more');
  actions.insertBefore(open,more);
  const moreIcon=more?.querySelector('summary>span');if(moreIcon)moreIcon.textContent='⋯';
  if(hosted){
   actions.dataset.stageSecondary=String([...actions.children].filter(node=>node.matches('.btn:not(.primary-action):not(.lab-open-detail)')).length);
   actions.dataset.stageMore=String(Boolean(more));
  }
 });
}
function detailUI(){
 const detail=document.querySelector('#layer .detail');if(!detail)return;
 const actions=detail.querySelector('.detail-actions'),primary=actions?.querySelector('.primary-action');
 if(primary&&!detail.querySelector('.lab-action-dock')){
  const dock=el('div','lab-action-dock'),label=el('span','',text(detail.querySelector('.detail-top-meta span'))),button=el('button','btn primary',text(primary));button.type='button';button.onclick=()=>primary.click();dock.append(label,button);detail.append(dock);primary.classList.add('lab-original-primary');
 }
 const dockButton=detail.querySelector('.lab-action-dock button');
 if(primary&&dockButton){const disabled=primary.disabled||detail.dataset.liveDetailStale==='true';if(dockButton.disabled!==disabled)dockButton.disabled=disabled}
 // R4 uses real layout rows: keep the original header node/listeners, and
 // let only the content shell scroll between the header and delegated action.
 if(hosted){
  const shell=detail.querySelector(':scope>.detail-shell'),head=detail.querySelector('.detail-top');
  if(shell&&head&&detail.querySelector(':scope>.lab-action-dock')){
   const mobile=layoutMedia.matches;
   if(mobile&&head.parentElement===shell)detail.insertBefore(head,shell);
   else if(!mobile&&head.parentElement===detail)shell.prepend(head);
   detail.classList.toggle('stage-detail-layout',mobile);
  }
 }
 // Existing renderers create this card asynchronously; process it once when ready.
 const finance=detail.querySelector('.v4321-finance-card');
 if(finance&&!finance.dataset.labFinance){
  finance.dataset.labFinance='1';
  const disclosure=el('details','lab-ledger'),summary=el('summary','', 'Склад розрахунку');disclosure.append(summary);
  for(const group of finance.querySelectorAll(':scope > .v4321-finance-group'))disclosure.append(group);
  finance.append(disclosure);
 }
}
// UX-01: project canonical report nodes; calculations and actions keep their owners.
const dashboardDisclosureState=new Map();
let dashboardPeriodFocus=null;
function dashboardRemember(root){if(root.nodeType!==1)return;for(const item of root.querySelectorAll('.ux01-detail[data-disclosure-key]'))dashboardDisclosureState.set(item.dataset.disclosureKey,item.open)}
const dashboardIcons={
 profit:'<path d="M5 9c0-2 14-2 14 0s-14 2-14 0v10c0 2 14 2 14 0V9M5 14c0 2 14 2 14 0M5 18c0 2 14 2 14 0"/>',
 revenue:'<path d="M4 20V12h4v8M10 20V7h4v13M16 20V3h4v17"/>',
 expense:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M6 15h4"/>',
 completed:'<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4M16 3v4M4 10h16m-9 5 2 2 4-4"/>',
 utilization:'<path d="M12 3v9h9A9 9 0 0 0 12 3Z"/><path d="M8 5a8 8 0 1 0 11 11L8 13Z"/>',
 ledger:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',
 investment:'<path d="m3 7 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4"/>',
 result:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18m-12 4 2 2 4-4"/>',
 delivery:'<path d="M3 7h12v12H3zM15 11h4l3 4v4h-7M6 19a2 2 0 1 0 4 0m7 0a2 2 0 1 0 4 0"/>'
};
function dashboardIcon(kind){const node=el('span','ux01-icon');node.setAttribute('aria-hidden','true');node.innerHTML=`<svg viewBox="0 0 24 24" focusable="false">${dashboardIcons[kind]||dashboardIcons.ledger}</svg>`;return node}
function dashboardReportScope(surface){
 const payback=surface.classList.contains('equipment-payback-card'),delivery=surface.classList.contains('delivery-map-card');
 if(!payback&&!delivery)return;
 const copy=surface.querySelector('.ops-card-head p');if(!copy)return;
 const scope=el('p','c8-report-scope',payback?'За весь час · завершені оренди':'До 30 останніх завершених доставок');
 const method=el('details','c8-report-method'),label=el('summary','','Як рахуємо'), explanation=el('p','',text(copy));
 // Preserve the registry attribution link when moving the delivery explanation into its mobile disclosure.
 if(delivery&&copy.querySelector('a[href="https://mbk.rada-poltava.gov.ua/"]'))explanation.replaceChildren(...Array.from(copy.childNodes,node=>node.cloneNode(true)));
 method.append(label,explanation);copy.classList.add('c8-report-desktop-method');copy.after(scope,method);
 if(delivery)for(const row of surface.querySelectorAll('.delivery-car-cost')){
  if(/^[+][1-9]/.test(text(row.querySelector('.delivery-car-metric:last-child strong'))))row.dataset.visibleNet='positive';
 }
}
function dashboardDisclosure(surface,view,index,kind){
 if(view==='finances')dashboardReportScope(surface);
 const details=el('details','ux01-detail'),summary=el('summary','ux01-detail-title'),heading=surface.querySelector('h3'),key=view+':'+text(heading);
 details.dataset.disclosureKey=key;
 const caption=el('span','ux01-detail-caption');if(heading)caption.append(heading);
 const chevron=el('span','ux01-chevron','›');chevron.setAttribute('aria-hidden','true');
 summary.append(dashboardIcon(kind),caption,chevron);details.append(summary,surface);
 details.open=dashboardDisclosureState.has(key)?dashboardDisclosureState.get(key):(innerWidth>900&&view==='finances'&&index<2);
 details.addEventListener('toggle',()=>{if(details.isConnected)dashboardDisclosureState.set(key,details.open)});return details;
}
function dashboardPeriods(control){
 const chips=control.querySelector('.admin-periods');if(!chips)return;
 const row=el('div','ux01-period-row'),select=el('select','ux01-period-select');select.id='dashboardPeriod';select.setAttribute('aria-label','Період звіту');
 const labels={'7':'Останні 7 днів','30':'Останні 30 днів',month:'Місяць',year:'Рік',all:'Увесь час'};
 for(const button of chips.querySelectorAll('[data-analytics-period]')){const option=el('option','',labels[button.dataset.analyticsPeriod]||text(button));option.value=button.dataset.analyticsPeriod;option.selected=button.classList.contains('active');select.append(option)}
 let mobilePointer=false;
 select.addEventListener('pointerdown',()=>{mobilePointer=innerWidth<=900});
 select.addEventListener('keydown',()=>{mobilePointer=false});
 select.addEventListener('change',()=>{const button=[...chips.querySelectorAll('[data-analytics-period]')].find(node=>node.dataset.analyticsPeriod===select.value);if(button&&!button.disabled){dashboardPeriodFocus=!mobilePointer&&document.activeElement===select?document.documentElement.dataset.adminView:null;button.click()}mobilePointer=false});
 const chevron=el('span','ux01-period-chevron','⌄');chevron.setAttribute('aria-hidden','true');row.append(dashboardIcon('completed'),select,chevron);chips.hidden=true;control.prepend(row);control.classList.add('ux01-period-controls');
}
function dashboardExpenseAction(view,root){
 let proxy=document.querySelector('#dashboardAddExpense');
 const native=view==='finances'?root?.querySelector('#addExpense'):null;if(!native){proxy?.remove();return}
 const header=document.querySelector('.page-head');if(!native||!header)return;
 if(!proxy){proxy=el('button','btn primary ux01-page-action','＋ Витрата');proxy.id='dashboardAddExpense';proxy.type='button';proxy.setAttribute('aria-label','Додати витрату');proxy.onclick=()=>{const button=document.querySelector('#view #addExpense');if(button&&!button.disabled)button.click()};header.append(proxy)}
 if(proxy.disabled!==native.disabled)proxy.disabled=native.disabled;
}
const financeReportGroups=[
  ['Витрати', [['Журнал витрат','ledger'],['Структура операційних витрат','expense']]],
  ['Техніка й доставка',[['Окупність техніки','payback'],['Доставка по факту','truck']]],
  ['', [['Як читається результат','info']]],
 ];
const analyticsReportGroups=[
  ['Гроші',[['З чого складається виручка','bars'],['Прибуток і витрати','expense'],['Тижневий звіт','calendar'],['Продажі додаткових засобів','bag']]],
  ['Техніка',[['Окупність техніки','payback'],['Завантаження по техніці','gauge'],['Популярність техніки','star']]],
  ['Клієнти й попит',[['Звідки приходять заявки','pin'],['Попит за днями видачі','calendar'],['Повторні клієнти','people'],['Приведи друга','link'],['Кого повертати першими','clock'],['Воронка заявок','funnel']]],
 ];
const groupedReportIcons={
  ledger:'M6 3h10l3 3v15H6z M9 9h7 M9 13h7 M9 17h4',expense:'M3 6h18v12H3z M3 10h18 M7 14h4',
  payback:'M3 20h18 M5 16l5-5 4 2 5-7 M15 6h4v4',truck:'M3 6h12v12H3z M15 11h4l3 4v3h-7 M7 21a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z M18 21a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z',
  info:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 10v6m0-9v.4',
  bars:'M4 20v-5h3v5 M10 20V11h3v9 M16 20V5h3v15',calendar:'M4 6h16v15H4z M8 3v6 M16 3v6 M4 10h16 M8 14h3 M13 14h3 M8 17h3',
  gauge:'M3 16a9 9 0 1 1 18 0H3z M12 16l4-5',star:'m12 3 2.7 5.5 6.1.9-4.4 4.3 1.1 6-5.5-2.8-5.5 2.8 1.1-6L3.2 9.4l6.1-.9z',
  pin:'M19 10c0 4-7 10-7 10S5 14 5 10a7 7 0 1 1 14 0z M12 8a2 2 0 1 0 .01 4.01A2 2 0 0 0 12 8z',
  people:'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8v-2c0-3 4-4 7-4s7 1 7 4v2 M17 5a3 3 0 0 1 0 6m2 3c2 0 3 2 3 4v2',
  bag:'M5 8h14l1 12H4z M9 9V6a3 3 0 0 1 6 0v3',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2',funnel:'M3 5h18l-7 8v5l-4 2v-7z',
  link:'M10 8l2-2a4 4 0 1 1 6 6l-2 2 M14 16l-2 2a4 4 0 0 1-6-6l2-2 M9 15l6-6',
 };
const dashboardReportLayouts=new WeakMap();
function syncDashboardReports(root,view){
 if(document.documentElement.dataset.adminUi!=='operations')return;
 const list=root.querySelector(':is(.ux01-finance-details,.ux01-analytics-details)');
 if(!list)return;
 const mobile=matchMedia('(max-width:900px)').matches;
 let state=dashboardReportLayouts.get(list);
 if(!mobile&&!state||state?.mobile===mobile)return;
 if(!state){
  state={mobile:false,originals:[...list.querySelectorAll(':scope > .ux01-detail')].map(row=>({
   row,title:text(row.querySelector('summary h3')),icon:row.querySelector('.ux01-icon'),indicator:row.querySelector('.ux01-chevron')
  })).map(item=>({...item,iconHtml:item.icon.innerHTML,indicatorText:item.indicator.textContent}))};
  dashboardReportLayouts.set(list,state);
 }
 const focus=list.contains(document.activeElement)?document.activeElement:null;
 if(mobile){
  const remaining=new Set(state.originals);
  const renderGroup=(label,items)=>{
   if(!items.length)return;
   const group=el('section','ux01-report-group'),groupRows=el('div','ux01-report-rows');
   if(label)group.append(el('h3','ux01-report-label',label));
   group.append(groupRows);list.append(group);
   for(const {item,kind} of items){
    item.icon.innerHTML=`<svg viewBox="0 0 24 24" focusable="false"><path d="${groupedReportIcons[kind]||groupedReportIcons.ledger}"/></svg>`;
    item.indicator.innerHTML='<svg viewBox="0 0 16 16" focusable="false"><path d="m4 6 4 4 4-4"/></svg>';
    groupRows.append(item.row);remaining.delete(item);
   }
  };
  const groups=view==='finances'?financeReportGroups:analyticsReportGroups;
  for(const [label,pairs] of groups){
   const items=pairs.map(([name,kind])=>({item:[...remaining].find(item=>item.title===name),kind})).filter(({item})=>item);
   renderGroup(label,items);
  }
  renderGroup('Інші звіти',[...remaining].map(item=>({item,kind:'ledger'})));
 }else{
  for(const item of state.originals){
   item.icon.innerHTML=item.iconHtml;item.indicator.textContent=item.indicatorText;list.append(item.row);
  }
  list.querySelectorAll(':scope > .ux01-report-group').forEach(group=>group.remove());
 }
 state.mobile=mobile;
 list.classList.toggle('ux01-report-list',mobile);
 if(focus?.isConnected)focus.focus({preventScroll:true});
}
function dashboardUI(){
 const view=document.documentElement.dataset.adminView,root=document.querySelector('#view');dashboardExpenseAction(view,root);
 if(!root||!['analytics','finances'].includes(view)){dashboardPeriodFocus=null;if(document.documentElement.hasAttribute('data-ux01-ready'))document.documentElement.removeAttribute('data-ux01-ready');return}
 if(root.querySelector(':scope>.ux01-dashboard')){syncDashboardReports(root,view);return}
 const cards=[...root.querySelectorAll(view==='analytics'?'.analytics-kpis>.kpi':'.finance-kpis>.kpi')];
 const toolbar=root.querySelector(view==='analytics'?'.analytics-toolbar':'.finance-toolbar'),control=root.querySelector(view==='analytics'?'.analytics-period-controls':'.finance-period-row>.analytics-period-controls'),trend=root.querySelector('.analytics-trend-chart')?.closest('article');
 if((view==='analytics'?cards.length!==4:![4,6].includes(cards.length))||!toolbar||!control||(view==='analytics'&&!trend)){if(document.documentElement.hasAttribute('data-ux01-ready'))document.documentElement.removeAttribute('data-ux01-ready');return}
 const workspace=el('div','ux01-dashboard'),notes=el('details','ux01-notes'),noteTitle=el('summary','',view==='analytics'?'Як рахуються показники':'Дати та правила обліку');notes.append(noteTitle);
 const intro=toolbar.querySelector('p');if(intro)notes.append(intro);if(view==='finances')control.classList.add('finance-period-row');dashboardPeriods(control);workspace.append(control);
 if(view==='analytics'){
  // Keep the canonical .analytics-kpis descendant order for asynchronous decorators.
  const report=el('div','analytics-kpis ux01-analytics-report'),hero=cards[3],[revenue,average,utilization]=cards;
  hero.classList.add('ux01-profit-hero');hero.prepend(dashboardIcon('profit'));
  for(const [card,kind] of [[revenue,'revenue'],[utilization,'utilization']]){card.classList.add('ux01-mini-kpi');card.prepend(dashboardIcon(kind))}
  const operating=root.querySelector('[data-analytics-operating-amount]'),count=revenue.querySelector('[data-analytics-completed-count]');
  if(!operating||!count)return;
  const expense=el('article','ux01-mini-kpi ux01-projected-expense'),completed=el('article','ux01-mini-kpi ux01-projected-completed');
  expense.append(dashboardIcon('expense'),el('span','', 'Операційні витрати'),el('strong','',operating.textContent));
  completed.append(dashboardIcon('completed'),el('span','', 'Завершені оренди'),el('strong','',text(count)));
  average.classList.add('ux01-average-kpi');
  for(const card of [revenue,average,utilization]){const context=el('div','ux01-metric-context');context.append(el('b','',text(card.querySelector('span:not(.ux01-icon)'))));for(const detail of card.querySelectorAll(':scope>small'))context.append(detail);notes.append(context)}
  const canonical=el('div','ux01-canonical-metrics ux01-kpi-grid');
  canonical.append(revenue,average,utilization,hero,expense,completed);report.append(canonical);
  trend.classList.add('ux01-trend');const graphHeading=trend.querySelector('h3'),graphLabel=trend.querySelector('[role="img"]')?.getAttribute('aria-label');if(graphHeading&&graphLabel)graphHeading.textContent=graphLabel;
  const explanation=trend.querySelector('.analytics-trend-head p');if(explanation)notes.append(explanation);
  const panels=[...root.querySelectorAll('.analytics-decision-grid > article')].filter(surface=>surface!==trend),details=el('div','analytics-grid analytics-decision-grid ux01-analytics-details');
  panels.forEach((surface,index)=>details.append(dashboardDisclosure(surface,view,index,'revenue')));
  workspace.append(report,trend,notes,details);
 }else{
  const [revenue,cost,profit,margin]=cards,summary=el('section','finance-kpis ux01-finance-summary'),primary=el('div','ux01-finance-primary'),components=el('div','ux01-finance-components');summary.setAttribute('aria-label','Фінансовий результат');
  profit.classList.add('ux01-finance-profit');profit.prepend(dashboardIcon('profit'));margin.classList.add('ux01-finance-margin');
  const warning=profit.querySelector('small'),equation=profit.querySelector('small:last-child');warning?.classList.add('ux01-finance-warning');equation?.classList.add('ux01-equation');
  primary.append(profit,margin);for(const [card,kind] of [[revenue,'revenue'],[cost,'expense']]){card.prepend(dashboardIcon(kind));components.append(card)}
  for(const [i,card] of cards.slice(4).entries()){card.classList.add('ux01-finance-investment');card.prepend(dashboardIcon(i===0?'investment':'result'));components.append(card);}
  summary.append(primary,components);if(warning)summary.append(warning);if(equation&&equation!==warning)notes.append(equation);
  for(const card of [revenue,cost,margin,...cards.slice(4)]){const context=el('div','ux01-metric-context');context.append(el('b','',text(card.querySelector('span:not(.ux01-icon)'))));for(const detail of card.querySelectorAll(':scope>small'))context.append(detail);notes.append(context)}
  const shown=text(margin.querySelector('strong')),percent=/^\d+(?:[.,]\d+)?%$/.test(shown)?Number(shown.slice(0,-1).replace(',','.')):NaN;
  if(Number.isFinite(percent)&&percent>=0&&percent<=100){const meter=el('div','ux01-margin-meter'),bar=el('i','');meter.setAttribute('aria-hidden','true');bar.style.width=percent+'%';meter.append(bar);primary.after(meter)}
  const panels=[root.querySelector('.finance-ledger'),root.querySelector('.equipment-payback-card'),root.querySelector('.delivery-map-card'),root.querySelector('.finance-breakdown'),root.querySelector('.finance-method')].filter(Boolean),details=el('div','ux01-finance-details');
  panels.forEach((surface,index)=>{const disclosure=dashboardDisclosure(surface,view,index,['ledger','revenue','delivery','expense','investment'][index]);if(surface.classList.contains('finance-method'))disclosure.classList.add('ux01-finance-method-disclosure');details.append(disclosure);});
  const native=el('div','ux01-native-actions');native.hidden=true;native.append(toolbar);
  workspace.append(summary,details,notes,native);
 }
 root.replaceChildren(workspace);document.documentElement.setAttribute('data-ux01-ready','true');dashboardExpenseAction(view,root);syncDashboardReports(root,view);
 if(dashboardPeriodFocus===view){dashboardPeriodFocus=null;workspace.querySelector('#dashboardPeriod')?.focus({preventScroll:true})}
}

let timeUIState=null;
const periodOf=time=>{const hour=Number(String(time).slice(0,2));return hour<12?'morning':hour<17?'day':'evening'};
function timeUI(){
 const overlay=document.querySelector('.admin-v4315-time-overlay');if(!overlay)return;
 const grid=overlay.querySelector('.admin-v4315-time-grid');if(!grid)return;
 if(!timeUIState){
  const periods=el('div','lab-time-periods');periods.setAttribute('role','group');periods.setAttribute('aria-label','Період дня');
  const scroll=overlay.querySelector('.admin-v4315-time-scroll'),heading=overlay.querySelector('.admin-v4315-time-sheet-head strong'),caption=el('small','');
  const headingGroup=el('div','lab-time-heading');heading.before(headingGroup);headingGroup.append(heading,caption);
  for(const [value,label] of [['morning','Ранок'],['day','День'],['evening','Вечір']]){
   const button=el('button','',label);button.type='button';button.dataset.timePeriod=value;
   button.onclick=()=>{showTimePeriod(value);scroll.scrollTop=0};periods.append(button);
  }
  scroll.before(periods);grid.setAttribute('role','group');
  timeUIState={overlay,grid,periods,caption,first:null};
  observer.observe(overlay,{attributes:true,attributeFilter:['class']});observer.observe(grid,{childList:true});
  overlay.addEventListener('click',event=>{
   if(!event.target.closest('.admin-v4315-time-close,[data-time-sheet-close]'))return;
   const trigger=document.querySelector('.admin-v4315-time-trigger[aria-expanded="true"]');
   queueMicrotask(()=>{if(!overlay.classList.contains('is-open')&&trigger?.isConnected)trigger.focus({preventScroll:true})});
  },true);
 }
 if(!overlay.classList.contains('is-open')||timeUIState.first===grid.firstElementChild)return;
 timeUIState.first=grid.firstElementChild;
 const selected=grid.querySelector('.is-selected'),current=selected?.dataset.time||'';
 timeUIState.caption.textContent=current?'Обрано '+current:'';
 grid.setAttribute('aria-label',overlay.querySelector('.admin-v4315-time-sheet-head strong').textContent);
 showTimePeriod(periodOf(current));
}
function showTimePeriod(period){
 const {grid,periods}=timeUIState;
 for(const button of periods.children)button.setAttribute('aria-pressed',String(button.dataset.timePeriod===period));
 for(const option of grid.children)option.hidden=!option.classList.contains('admin-v4315-current-off-grid')&&periodOf(option.dataset.time)!==period;
}
document.addEventListener('keydown',event=>{
 const overlay=timeUIState?.overlay;if(!overlay?.classList.contains('is-open'))return;
 if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();overlay.querySelector('.admin-v4315-time-close').click();return}
 if(event.key!=='Tab')return;
 event.stopImmediatePropagation();
 const controls=[...overlay.querySelectorAll('button:not(:disabled)')].filter(button=>!button.hidden&&button.getClientRects().length);
 const first=controls[0],last=controls.at(-1);if(!first)return;
 if(event.shiftKey&&(document.activeElement===first||!overlay.contains(document.activeElement))){event.preventDefault();last.focus()}
 else if(!event.shiftKey&&(document.activeElement===last||!overlay.contains(document.activeElement))){event.preventDefault();first.focus()}
},true);
// One scheduled pass per DOM batch. Existing listeners, status guards and saves stay owned
// by the canonical application. No timers, network polling or duplicate business handlers.
let queued=false;
const addAdminWordmark=(host, before)=>{
 const logo=document.createElement('span');logo.className='admin-c2-wordmark';
 logo.setAttribute('aria-hidden','true');
 logo.innerHTML='<span class="admin-c2-mark">VA</span><span class="admin-c2-wordmark-copy"><b>CLEANER</b><small>POLTAVA</small></span>';
 host.insertBefore(logo,before||null);
};
const brandUI=()=>{
 const title=document.querySelector('.page-head #pageTitle');
 if(title&&!title.closest('.admin-c2-heading-line')){
  const row=document.createElement('div');row.className='admin-c2-heading-line';
  title.before(row);addAdminWordmark(row);row.append(title);
 }
 const desktop=document.querySelector('.sidebar .brand');
 if(desktop&&!desktop.querySelector('.admin-c2-wordmark'))addAdminWordmark(desktop,desktop.firstChild);
};
// C3 proxies existing scopes; the original search input and handlers never move.
let c3View='',c3SearchOpen=false,c3FiltersOpen=false;
let c3Bar;
const c3Icon=(label,path)=>{
 const button=el('button','c3-icon');button.type='button';button.setAttribute('aria-label',label);
 button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+path+'</svg>';return button;
};
const c3UI=()=>{
 const html=document.documentElement,view=html.dataset.adminView||'upcoming';
 const mobile=matchMedia('(max-width:900px)').matches;
 const inlineUpcoming=html.dataset.adminUi==='operations'&&view==='upcoming'&&mobile;
 if(html.hasAttribute('data-c8-upcoming-inline')!==inlineUpcoming)html.toggleAttribute('data-c8-upcoming-inline',inlineUpcoming);
 const row=document.querySelector('.native-search-row'),root=document.querySelector('#view'),input=row?.querySelector('input');
 if(!mobile){
  // The native mobile shell moves the live search label into the page.
  // Return that same control, including its value and canonical listeners.
  const search=row?.querySelector('.search');
  const topbar=document.querySelector('.topbar');
  if(html.dataset.adminUi==='operations'&&search&&topbar){
   const focused=search.contains(document.activeElement)?document.activeElement:null;
   topbar.prepend(search);
   focused?.focus({preventScroll:true});
  }
  const inlineMode=c3Bar?.querySelector('#labListMode');
  if(inlineMode){const anchor=root?.querySelector('.d2-bookings')||root?.querySelector('.booking-list');if(anchor&&!root.querySelector('.d2-filters')&&inlineMode.nextSibling!==anchor)anchor.before(inlineMode);}
  html.removeAttribute('data-c3-active');
  root?.classList.remove('c3-filters-open');
  c3View='';c3FiltersOpen=false;
  // Preserve the mobile-only website filter's established desktop boundary.
  if(view==='bookings'&&root?.querySelector('.booking-toolbar [data-filter="new_website"].active')){
   root.querySelector('.booking-toolbar [data-filter="all"]')?.click();
  }
  return;
 }
 if(!['bookings','upcoming'].includes(view)||!root||!input){if(c3View==='upcoming')c3FiltersOpen=false;html.removeAttribute('data-c3-active');return}
 if(c3View!==view){c3View=view;c3SearchOpen=false;c3FiltersOpen=false}
 const originals=[...root.querySelectorAll(view==='upcoming'?'.upcoming-scope [data-upcoming-scope]':'.booking-toolbar [data-filter]')];
 if(!originals.length&&!input.value.trim()){html.removeAttribute('data-c3-active');return}
 if(!c3Bar?.isConnected){
  c3Bar=el('div','c3-bar');const scopes=el('div','c3-scopes');scopes.setAttribute('role','group');scopes.setAttribute('aria-label','Статус');
  const search=c3Icon('Пошук','<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>');
  const filter=c3Icon('Фільтри','<path d="M4 7h10m4 0h2M4 17h4m4 0h8M14 4v6M8 14v6"/>');
  search.classList.add('c3-search-toggle');filter.classList.add('c3-filter-toggle');
  search.setAttribute('aria-controls','c3SearchRow');
  search.onclick=()=>{
   if(input.value.trim()&&c3SearchOpen){input.focus();return}
   c3SearchOpen=!c3SearchOpen;c3FiltersOpen=false;c3UI();
   if(c3SearchOpen)input.focus({preventScroll:true});
  };
  filter.onclick=event=>{
   const inline=html.hasAttribute('data-c8-upcoming-inline');
   if(c3View==='upcoming'&&!inline){row.querySelector('.native-search-options')?.click();return}
   c3FiltersOpen=!c3FiltersOpen;
   if(inline&&c3FiltersOpen){c3SearchOpen=false;input.blur()}
   c3UI();
   if(inline&&c3FiltersOpen&&event.detail===0)c3Bar.querySelector('.c3-scope[aria-pressed="true"]')?.focus();
  };
  c3Bar.addEventListener('keydown',event=>{
   if(event.key!=='Escape'||!html.hasAttribute('data-c8-upcoming-inline')||!c3FiltersOpen)return;
   event.preventDefault();event.stopPropagation();c3FiltersOpen=false;c3UI();filter.focus();
  });
  const scopeSummary=el('div','c8-upcoming-summary');
  const scopeCaption=el('small','','Події');
  const scopeValue=el('b','');
  scopeSummary.append(scopeCaption,scopeValue);
  row.id='c3SearchRow';row.before(c3Bar);c3Bar.append(scopeSummary,scopes,search,filter);
  input.addEventListener('input',()=>{if(c3SearchOpen)c3UI()});
  input.addEventListener('keydown',event=>{
   if(event.key!=='Escape'||!c3SearchOpen||!html.hasAttribute('data-c3-active'))return;
   event.preventDefault();event.stopPropagation();
   if(input.value.trim()){search.focus();return}
   c3SearchOpen=false;c3UI();search.focus();
  });
 }
 const scope=c3Bar.querySelector('.c3-scopes'),search=c3Bar.querySelector('.c3-search-toggle'),filter=c3Bar.querySelector('.c3-filter-toggle');
 if(view==='bookings'){
  const localMode=root.querySelector('#labListMode');
  if(localMode)c3Bar.insertBefore(localMode,search);
 }
 const selected=originals.find(button=>button.classList.contains('active'))||originals[0];
 const summary=c3Bar.querySelector('.c8-upcoming-summary');
 summary.hidden=!inlineUpcoming;
 if(inlineUpcoming&&selected){
  const label=text(selected.querySelector('span'))+' · '+text(selected.querySelector('b'));
  if(summary.lastElementChild.textContent!==label)summary.lastElementChild.textContent=label;
 }
 const wanted=view==='upcoming'?originals:originals.filter(button=>['all','new_website'].includes(button.dataset.filter));
 while(scope.children.length>wanted.length)scope.lastElementChild.remove();
 wanted.forEach((original,i)=>{
  let proxy=scope.children[i];if(!proxy){proxy=el('button','c3-scope');proxy.type='button';scope.append(proxy)}
  const count=text(original.querySelector('b'));
  const website=original.dataset.filter==='new_website';
  const label=website?'Нові':text(original.querySelector('span'))||text(original).replace(/\s*\d+$/,'');
  const accent=website&&Number(count)>0;
  if(accent){
   if(proxy.dataset.c3Count!==count||!proxy.querySelector('b'))proxy.replaceChildren(document.createTextNode(label+' '),el('b','c3-count',count));
  }else{
   const value=label+(count&&!website?' '+count:'');
   if(proxy.textContent!==value||proxy.children.length)proxy.textContent=value;
  }
  proxy.dataset.c3Count=accent?count:'';
  if(website)proxy.setAttribute('aria-label',Number(count)>0?'Нові '+count+', заявки з сайту':'Нові, заявок з сайту немає');else proxy.removeAttribute('aria-label');
  proxy.setAttribute('aria-pressed',String(original===selected));
  proxy.onclick=()=>{
   if(inlineUpcoming)c3FiltersOpen=false;
   original.click();
   if(inlineUpcoming){c3UI();filter.focus({preventScroll:true})}
  };
 });
 html.dataset.c3Active=view;
 const mode=view==='bookings'?c3Bar.querySelector('#labListMode'):null;
 const controlSpan=group=>{
  const children=[...group.children];
  return children.length?children.at(-1).getBoundingClientRect().right-children[0].getBoundingClientRect().left:0;
 };
 if(mode){
  // Read occupied label widths, not the stretched grid columns. Counts can
  // grow on live refresh without a viewport resize.
  const gap=parseFloat(getComputedStyle(c3Bar).columnGap)||0;
  const required=controlSpan(scope)+controlSpan(mode)+
    search.getBoundingClientRect().width+filter.getBoundingClientRect().width+gap*3;
  c3Bar.toggleAttribute('data-c3-mode-inline',innerWidth>375&&
    Math.ceil(required)+1<=Math.floor(c3Bar.getBoundingClientRect().width));
 }else c3Bar.removeAttribute('data-c3-mode-inline');
 filter.hidden=!originals.length;
 // Keep a nonempty query visible, including after a route change.
 if(input.value.trim())c3SearchOpen=true;
 row.classList.toggle('c3-search-open',c3SearchOpen);
 root.classList.toggle('c3-filters-open',c3FiltersOpen);
 search.setAttribute('aria-expanded',String(c3SearchOpen));
 if(view==='bookings'||inlineUpcoming)filter.setAttribute('aria-expanded',String(c3FiltersOpen));else filter.removeAttribute('aria-expanded');
 c3Bar.toggleAttribute('data-c8-upcoming-open',inlineUpcoming&&c3FiltersOpen);
 if(inlineUpcoming){scope.id='c8UpcomingOptions';filter.setAttribute('aria-controls',scope.id)}
 else {scope.removeAttribute('id');filter.removeAttribute('aria-controls')}
 filter.classList.toggle('c3-filter-active',!!selected&&(view==='upcoming'?selected!==originals[0]:!wanted.includes(selected)));
};
let c8CampaignSearchOpen=false,c8CampaignSearchRow=null,c8CampaignSearchButton=null;
function c8CampaignUI(){
 const html=document.documentElement,head=document.querySelector('.page-head'),row=document.querySelector('.native-search-row'),input=row?.querySelector('input');
 const active=html.dataset.adminView==='campaigns'&&layoutMedia?.matches&&!!(head&&input);
 if(!active){
  html.removeAttribute('data-c8-campaign-ready');
  c8CampaignSearchButton?.remove();
  c8CampaignSearchRow?.classList.remove('c8-camp-open');
  c8CampaignSearchOpen=false;
  return;
 }
 if(c8CampaignSearchRow!==row){
  c8CampaignSearchButton?.remove();
  c8CampaignSearchRow=row;
  const button=c3Icon('Пошук','<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>');
  button.classList.add('c8-camp-search');c8CampaignSearchButton=button;
  const paint=()=>{
   const open=c8CampaignSearchOpen||Boolean(input.value.trim());
   row.classList.toggle('c8-camp-open',open);
   button.setAttribute('aria-expanded',String(open));
  };
  button.onclick=()=>{
   if(input.value.trim()){input.focus({preventScroll:true});return}
   c8CampaignSearchOpen=!c8CampaignSearchOpen;paint();
   if(c8CampaignSearchOpen)input.focus({preventScroll:true});
  };
  input.addEventListener('keydown',event=>{
   if(event.key!=='Escape'||!html.hasAttribute('data-c8-campaign-ready')||input.value.trim())return;
   event.preventDefault();event.stopPropagation();c8CampaignSearchOpen=false;paint();button.focus();
  });
  button.dataset.c8CampaignSearch='';
 }
 if(!head.contains(c8CampaignSearchButton))head.append(c8CampaignSearchButton);
 if(!row.id)row.id='c3SearchRow';
 c8CampaignSearchButton.setAttribute('aria-controls',row.id);
 html.setAttribute('data-c8-campaign-ready','');
 const shown=c8CampaignSearchOpen||Boolean(input.value.trim());
 c8CampaignSearchButton.setAttribute('aria-expanded',String(shown));row.classList.toggle('c8-camp-open',shown);
 document.querySelectorAll('#view .campaign-main:not([data-c8-enhanced])').forEach(main=>{
  const note=main.querySelector('.campaign-metrics-note'),typeNode=main.querySelector('.campaign-type'),title=main.querySelector(':scope > strong');
  if(!note||!typeNode||!title)return;
  main.dataset.c8Enhanced='';
  const type=text(typeNode),original=text(title),friendly=title.dataset.compactCampaignName;
  if(friendly&&friendly!==original){
   title.replaceChildren(el('span','c8-camp-original-name',original),el('span','c8-camp-friendly-name',friendly));
  }
  const details=el('details','c8-camp-note');
  details.append(el('summary','','ⓘ Про конверсію'));
  if(!note.hasAttribute('data-campaign-metric-alert'))details.append(el('small','c8-camp-copy',text(note)));
  details.append(el('small','c8-camp-copy','Тип кампанії: '+type));
  main.append(details);
 });
}
let calendarPane=null;
const calendarSize=new ResizeObserver(()=>schedule());
function fitCalendar(){
 if(document.documentElement.dataset.adminUi!=='operations')return;
 const calendar=document.querySelector('#view .c4-calendar');
 const main=calendar?.closest('.main')||null;
 if(main!==calendarPane){
  calendarSize.disconnect();
  calendarPane=main;
  if(main)calendarSize.observe(main);
 }
 if(!calendar)return;
 const setAir=value=>calendar.style.setProperty('--c4-air',value+'px');
 if(!matchMedia('(min-width:390px) and (max-width:900px) and (orientation:portrait)').matches||
    document.querySelector('.keyboard-open')||calendar.querySelectorAll('.calendar-grid>.day-card').length!==2){
  calendar.style.removeProperty('--c4-air');
  return;
 }
 const viewport=window.visualViewport;
 const limit=Math.min(main.getBoundingClientRect().bottom,document.querySelector('.mobile-nav').getBoundingClientRect().top,
   viewport?viewport.offsetTop+viewport.height:innerHeight)-18;
 const bottom=()=>calendar.getBoundingClientRect().bottom+main.scrollTop;
 setAir(0);
 const spare=limit-bottom();
 if(spare<=0)return;
 let air=Math.min(18,spare/2.88);
 setAir(air);
 // Recheck actual wrapped labels; round down until the clearance is satisfied.
 while(air>0&&bottom()>limit){
  air=Math.max(0,Math.floor(air-1));
  setAir(air);
 }
}
const desktopActionMoves=new WeakMap();
function desktop02UI(){
 const desktop=matchMedia('(min-width:901px)').matches,root=document.querySelector('#view');
 if(!root)return;
 const list=root.querySelector('.booking-list'),ops=root.querySelector('.operations-bar');
 if(desktop&&list&&!list.querySelector('.d2-table-head')){
  const header=el('div','d2-table-head');
  for(const label of ['Оренда / клієнт','Період','Статус','Послуги','Дії'])header.append(el('span','',label));
  list.prepend(header);
 }else if(!desktop)list?.querySelector('.d2-table-head')?.remove();

 if(desktop&&list&&ops&&!list.closest('.d2-bookings')){
  const columns=el('div','d2-bookings');list.before(columns);columns.append(ops,list);
 }else if(!desktop){
  const columns=root.querySelector('.d2-bookings');
  if(columns){for(const node of [...columns.children])columns.before(node);columns.remove()}
 }
 const toolbar=root.querySelector('.booking-toolbar'),mode=root.querySelector('#labListMode');
 if(desktop&&toolbar&&mode&&!root.querySelector('.d2-filters')){
  const bar=el('div','d2-filters');toolbar.before(bar);bar.append(toolbar,mode);
 }else if(!desktop){
  const bar=root.querySelector('.d2-filters');if(bar){for(const child of [...bar.children])bar.before(child);bar.remove()}
 }
 root.querySelectorAll('.booking-actions').forEach(actions=>{
  let moves=desktopActionMoves.get(actions);
  if(desktop&&!moves){
   moves=[];desktopActionMoves.set(actions,moves);
   let menu=actions.querySelector('.booking-action-more');
   if(!menu){
    menu=el('details','booking-action-more');menu.dataset.d2Created='';
    const summary=el('summary','btn'),label=el('span','','Ще⌄');summary.append(label);
    summary.setAttribute('aria-label','Інші дії');menu.append(summary,el('div','booking-action-more-items'));actions.append(menu);
   }
   const body=menu.querySelector('.booking-action-more-items');
   for(const button of [...actions.children].filter(n=>n.matches('.btn:not(.primary-action):not(.lab-open-detail)'))){
    const placeholder=document.createComment('desktop action');button.before(placeholder);moves.push({button,placeholder});body.append(button);
   }
  }else if(!desktop&&moves){
   for(const {button,placeholder} of moves)placeholder.replaceWith(button);
   actions.querySelector('[data-d2-created]')?.remove();desktopActionMoves.delete(actions);
  }
 });
 root.querySelectorAll('.booking-action-more summary>span').forEach(span=>{
  const label=desktop?'Ще⌄':'⋯';if(span.textContent!==label)span.textContent=label;
 });
 root.querySelectorAll('.client-name').forEach(name=>{
  const avatar=name.querySelector('.d2-avatar');
  if(desktop&&!avatar){const initials=el('span','d2-avatar',text(name).split(' ').slice(0,2).map(word=>word[0]).join(''));initials.setAttribute('aria-hidden','true');name.prepend(initials)}
  else if(!desktop)avatar?.remove();
 });
 root.querySelectorAll('.client-open-indicator').forEach(span=>{
  const label=desktop?'Відкрити':'›';if(span.textContent!==label)span.textContent=label;
 });
}
const schedule=()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;brandUI();listUI();detailUI();dashboardUI();c3UI();c8CampaignUI();fitCalendar();desktop02UI()})};
if(hosted){
 // Retain the MediaQueryList and also observe viewport resize. WebKit can
 // deliver the breakpoint update later than its first responsive style pass.
 layoutMedia.addEventListener('change',schedule);
}
window.visualViewport?.addEventListener('resize',schedule,{passive:true});
document.fonts?.addEventListener('loadingdone',schedule);
window.addEventListener('resize',schedule,{passive:true});
const observer=new MutationObserver(records=>{for(const record of records)for(const removed of record.removedNodes)dashboardRemember(removed);timeUI();schedule()});
observer.observe(document.querySelector('#adminMount'),{childList:true,subtree:true});
observer.observe(document.querySelector('#layer'),{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
observer.observe(document.body,{childList:true});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden){panel.hidden=true;tools.setAttribute('aria-expanded','false');tools.focus()}});
schedule();
})();
