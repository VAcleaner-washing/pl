import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const js=fs.readFileSync('assets/admin-v250.js','utf8');
const css=fs.readFileSync('assets/admin-v250.css','utf8');
const sql=fs.readFileSync('supabase/migrations/20261117090000_vacleaner_equipment_units_v4366.sql','utf8');
const api=fs.readFileSync('supabase/functions/vacleaner-equipment-admin-v1/index.ts','utf8');
const booking=fs.readFileSync('supabase/functions/vacleaner-booking-v5/index.ts','utf8');
const admin=fs.readFileSync('supabase/functions/vacleaner-admin-bookings-v4/index.ts','utf8');
const spec=fs.readFileSync('docs/VAcleaner-SYSTEM-SPEC.md','utf8');
const checks=[];
const check=(label,test)=>{assert.ok(test,label);checks.push(label);console.log('PASS',label)};
for(const k of [
  'create table if not exists public.vacleaner_equipment_units',
  'create table if not exists public.vacleaner_equipment_unit_events',
  "status in ('ready','repair','retired')",
  'alter table public.vacleaner_equipment_units enable row level security',
  'revoke all on public.vacleaner_equipment_units from public,anon,authenticated',
  'service_role',
  "pg_catalog.hashtext('vacleaner-slot-reservation-v1')",
  'public.vacleaner_booking_resources',
  'equipment_reserved_overlap',
  'v_current_ready<>v_inventory.capacity',
  "status='issued'",
  "capacity >= 0",
])check('migration safety '+k,sql.includes(k));
check('repair state and physical cost never coupled',!sql.includes('equipment_baselines') || sql.includes('NEVER edited'));
check('read uses authenticated admin',api.includes('db.auth.getUser(token)')&&api.includes('db.from("admin_users")'));
check('only admin-only POST endpoint',api.includes('request.method!=="POST"') && !api.includes('SUPABASE_ANON_KEY'));
check('status update via privileged RPC',api.includes('db.rpc("vacleaner_admin_set_equipment_unit_status"'));
check('asset-addition via privileged RPC',api.includes('db.rpc("vacleaner_admin_add_equipment_unit"'));
check('existing booking resource capacity gate preserved',booking.includes('from("vacleaner_inventory").select("resource_code,capacity")')&&admin.includes('from("vacleaner_inventory").select("resource_code,capacity")'));
check('public booking rejects overselling',booking.includes('if (minimum < Number(product.resources?.[code] || 0)) available = false'));
check('four equipment tabs in the same admin view',js.includes("overview:'Огляд'")&&js.includes("fleet:'Парк'")&&js.includes("pricing:'Тарифи'")&&js.includes("analytics:'Аналітика'"));
check('fleet client uses separate authenticated API',js.includes("EQUIPMENT_API=SUPABASE+'/functions/v1/vacleaner-equipment-admin-v1'")&&js.includes("action:'set_status'"));
check('physical units are the acquisition cost authority',js.includes('function equipmentFleetSummary(')&&js.includes('function equipmentCapitalForResource(')&&!js.includes('function equipmentBaselineEditor('));
check('no changes to financial baseline when changing unit status',!api.includes('equipment_baselines'));
check('mobile has explicit unit controls',css.includes('.equipment-unit-end')&&css.includes('@media(max-width:900px)'));
check('spec explains inventory/finance separation',spec.includes('FLEET-001'));

function extract(name){
 const start=js.indexOf('function '+name+'(');
 assert.ok(start>=0,'missing function '+name);
 const tail=js.slice(start);
 const end=tail.slice(1).search(/\n(?=(?:async )?function )/)+1;
 return end<=0?tail:tail.slice(0,end);
}
const units=[
 ...Array.from({length:2},(_,i)=>({id:'p'+i,resource_code:'puzzi',unit_number:i+1,status:'ready',purchase_cost:24000,purchase_source:'legacy_baseline'})),
 ...Array.from({length:2},(_,i)=>({id:'s'+i,resource_code:'sc2',unit_number:i+1,status:'ready',purchase_cost:6500,purchase_source:'legacy_baseline'})),
 ...Array.from({length:2},(_,i)=>({id:'a'+i,resource_code:'abir',unit_number:i+1,status:'ready',purchase_cost:5000,purchase_source:'legacy_baseline'})),
 {id:'old',resource_code:'jimmy',unit_number:1,status:'retired',physical_model:'Jimmy JV35',purchase_cost:4500,purchase_source:'recorded_purchase',purchased_on:'2024-04-02'},
 {id:'bx',resource_code:'jimmy',unit_number:2,status:'ready',physical_model:'BX 7 Pro',purchase_cost:3750,purchase_source:'recorded_purchase',purchased_on:'2026-06-17'},
 {id:'new',resource_code:'jimmy',unit_number:3,status:'ready',physical_model:'Jimmy JV35',purchase_cost:2900,purchase_source:'pending_reconciliation'}
];
const fakeFleet={tab:'fleet',loading:false,error:'',data:{units,inventory:['puzzi','sc2','abir','jimmy'].map(resource_code=>({resource_code,capacity:2})),issued:{jimmy:1}}};
const cx=vm.createContext({fleetState:fakeFleet,state:{expenses:[]},h:s=>String(s).replaceAll('<','&lt;'),money:n=>String(n)+' грн',expenseEquipmentKey:e=>e.equipment_resource_code||'',
 EQUIPMENT_MODELS:{'Jimmy JV35':'jimmy','BX 7 Pro':'jimmy'},
 EQUIPMENT_RESOURCE_LABELS:{puzzi:'Puzzi',sc2:'SC2',abir:'ABIR',jimmy:'Jimmy / BX'},
 EQUIPMENT_STATUS_LABELS:{ready:'Справна',repair:'У ремонті',retired:'Списана'},
 EQUIPMENT_SECTION_NAMES:{overview:'Огляд',fleet:'Парк',pricing:'Тарифи',analytics:'Аналітика'}});
for(const name of ['equipmentFleetSummary','equipmentReadState','equipmentCostText','equipmentOverviewPanel','equipmentMetadataProposal','equipmentModelLabel','equipmentDateLabel','equipmentUnitMarkup','equipmentFleetPanel','equipmentSectionTabs','equipmentUsageRows','equipmentCapitalForResource','equipmentCapitalModels','equipmentCapitalPanel'])vm.runInContext(extract(name),cx);
const sum=cx.equipmentFleetSummary(fakeFleet.data),fleet=cx.equipmentFleetPanel(),overview=cx.equipmentOverviewPanel(),tabs=cx.equipmentSectionTabs();
check('approved 9 purchased, 8 active, 1 retired and exact costs',sum.acquiredCount===9&&sum.activeCount===8&&sum.retiredCount===1&&sum.historicalCost===82150&&sum.activeCost===77650&&sum.retiredCost===4500);
check('Jimmy and BX share capacity but show distinct physical models',sum.resources.find(r=>r.code==='jimmy').capacity===2&&fleet.includes('BX 7 Pro')&&fleet.includes('Jimmy JV35'));
check('overview lists five active physical model groups and separate archive', (overview.match(/class="equipment-overview-model"/g)||[]).length===5&&overview.includes('equipment-overview-archive')&&overview.includes('77650 грн')&&overview.includes('4500 грн'));
check('compact overview retains active and lifetime acquisition totals',overview.includes('equipment-overview-historical')&&overview.includes('82150 грн')&&overview.includes('77650 грн'));
check('overview exposes unit editing without attributing rental availability to model',overview.includes('data-eq-details="bx"')&&overview.includes('data-eq-details="old"')&&overview.includes('Доступність ресурсів оренди'));
check('issued and free are aggregate, not per-unit assignments',sum.issued===1&&sum.free===7&&overview.includes('Вільно 1')&&!fleet.includes('В оренді'));
check('archive collapsed with retired cost preserved',fleet.includes('id="equipmentArchive"')&&!fleet.includes('class="equipment-archive" open')&&fleet.includes('4500 грн'));
check('four real tabs and unit details',tabs.includes('data-eq-tab="overview"')&&tabs.includes('data-eq-tab="fleet"')&&tabs.includes('data-eq-tab="pricing"')&&tabs.includes('data-eq-tab="analytics"')&&fleet.includes('data-eq-details="bx"'));
check('unknown acquisition date is disclosed',fleet.includes('Дата невідома')&&fleet.includes('Очікує звірки'));
check('fleet row is one named button and date uses local format',fleet.includes('class="equipment-unit-row"')&&fleet.includes('aria-label="BX 7 Pro №2')&&fleet.includes('17.06.2026'));
const modelRows=cx.equipmentCapitalModels(units),capitalPanel=cx.equipmentCapitalPanel(sum);
check('capital models preserve all historical and active sums',modelRows.reduce((n,r)=>n+r.activeCost+r.retiredCost,0)===82150&&modelRows.reduce((n,r)=>n+r.activeCost,0)===77650);
check('capital presentation separates five active models from one retired aggregate', (capitalPanel.match(/data-capital-kind="active"/g)||[]).length===5&&(capitalPanel.match(/data-capital-kind="archive"/g)||[]).length===1&&capitalPanel.includes('Списана техніка')&&capitalPanel.includes('2900 грн')&&!capitalPanel.includes('7400 грн'));
check('capital chart discloses estimates and pending data',capitalPanel.includes('історичних оцінок')&&capitalPanel.includes('очікують звірки')&&capitalPanel.includes('4500 грн'));
const partial=units.map(u=>u.id==='new'?{...u,purchase_cost:null,purchase_source:null}:u);
const partialSummary=cx.equipmentFleetSummary({...fakeFleet.data,units:partial});
check('missing purchase price is not invented',partialSummary.historicalCost===79250&&partialSummary.unknownCost===1&&cx.equipmentCapitalPanel(partialSummary).includes('1 без ціни'));
const expenses=[{category:'equipment',cost_type:'investment',equipment_unit_id:'old',amount:4500,spent_on:'2024-04-02'},{category:'equipment',cost_type:'investment',equipment_unit_id:'bx',amount:3750,spent_on:'2026-06-17'},{category:'improvement',cost_type:'investment',amount:3050,equipment_resource_code:'puzzi'}];
const capital=cx.equipmentCapitalForResource(fakeFleet.data,expenses,'jimmy');
check('linked expenses never double count; pending date blocks payback',capital.startCost===11150&&capital.capitalIncomplete);
check('Puzzi improvement does not create a physical acquisition',cx.equipmentCapitalForResource(fakeFleet.data,expenses,'puzzi').startCost===48000);
const proposed=units.map(u=>u.id==='bx'?{...u,purchase_metadata_proposal:{model:'BX 7 Pro',cost:4000,date:'2026-06-18',reason:'QA'}}:u);
check('proposed correction cannot silently alter canonical capital or payback',cx.equipmentFleetSummary({...fakeFleet.data,units:proposed}).historicalCost===82150&&cx.equipmentFleetSummary({...fakeFleet.data,units:proposed}).proposals===1&&cx.equipmentCapitalForResource({...fakeFleet.data,units:proposed},expenses,'jimmy').capitalIncomplete);
const usage=cx.equipmentUsageRows([{status:'completed',start_date:'2026-12-01',return_date:'2026-12-02',pickup_window:'morning',return_window:'morning',vacleaner_booking_resources:[{resource_code:'jimmy',quantity:2},{resource_code:'puzzi',quantity:1}]}],7,'2026-12-02');
check('actual resource slots account for kit quantity',usage.incomplete===0&&usage.rows.find(r=>r.code==='jimmy').slots===4&&usage.rows.find(r=>r.code==='jimmy').peak===2&&usage.rows.find(r=>r.code==='puzzi').slots===2);
fakeFleet.data.units=units.map(u=>u.id==='bx'?{...u,status:'repair'}:u);
fakeFleet.data.inventory=fakeFleet.data.inventory.map(r=>r.resource_code==='jimmy'?{...r,capacity:1}:r);
check('repair preserves capital and reduces ready availability',cx.equipmentFleetSummary(fakeFleet.data).activeCost===77650&&cx.equipmentFleetSummary(fakeFleet.data).repair===1&&cx.equipmentFleetSummary(fakeFleet.data).resources.find(r=>r.code==='jimmy').free===0);

// Zero ready units is now a valid state. Calendar must not call 0/0 free.
const calendarContext=vm.createContext({calendarSlotPast:()=>false});
vm.runInContext(extract('availabilityClass')+'\n'+extract('calendarSlotHtml'),calendarContext);
const emptyCalendar=calendarContext.calendarSlotHtml('2035-01-01','jimmy','morning',0,0);
check('zero-capacity calendar slot is disabled and explicitly unavailable',emptyCalendar.includes('disabled')&&emptyCalendar.includes('Недоступно')&&!emptyCalendar.includes('Вільно'));
check('reserved positive capacity keeps its busy label',calendarContext.calendarSlotHtml('2035-01-01','jimmy','morning',0,2).includes('Зайнято'));
check('available positive capacity keeps its free label',calendarContext.calendarSlotHtml('2035-01-01','jimmy','morning',2,2).includes('Вільно'));

check('equipment note editor has exactly one implementation with verified readback and return to unit', (js.match(/function openEquipmentNote\(/g)||[]).length===1&&js.includes("String(fresh.note||'')!==note")&&js.includes("if(form.isConnected)openEquipmentUnit(unit.id)")&&js.includes("action:'update_note',unitId:unit.id,note"));
vm.runInContext(extract('equipmentHistoryMarkup'),cx);
const historyEvent=(note,action='metadata_updated')=>({action,note:JSON.stringify(note),created_at:'2026-12-02T16:28:00Z'});
const costHistory=cx.equipmentHistoryMarkup([historyEvent({oldCost:4500,newCost:3500,oldDate:'2024-04-02',newDate:'2024-04-02',oldModel:'Jimmy JV35',model:'Jimmy JV35'})]);
check('cost-only history shows both amounts without unchanged date or model',costHistory.includes('4500 грн → 3500 грн')&&costHistory.includes('Змінено закупівельну вартість')&&!costHistory.includes('Дата придбання')&&!costHistory.includes('Jimmy JV35'));
const proposedHistory=cx.equipmentHistoryMarkup([historyEvent({kind:'linked_purchase_proposal',recordedCost:4500,recordedDate:'2024-04-02',recordedModel:'Jimmy JV35',proposal:{cost:3500,date:'2024-04-02',model:'Jimmy JV35',reason:'<test>'}})]);
check('proposal history is separate, escaped and shows actual differences',proposedHistory.includes('Запропоновано (без зміни фінансів)')&&proposedHistory.includes('4500 грн → 3500 грн')&&proposedHistory.includes('&lt;test>')&&!proposedHistory.includes('Дата придбання')&&!proposedHistory.includes('Jimmy JV35'));
const confirmedHistory=cx.equipmentHistoryMarkup([historyEvent({kind:'linked_purchase_confirmed',oldCost:4500,newCost:3500,reason:'уточнення'})]);
check('confirmation history remains distinct',confirmedHistory.includes('Фінансове коригування підтверджено')&&confirmedHistory.includes('4500 грн → 3500 грн'));
check('clearing acquisition date notifies shared form change guard',js.includes("clearDate.onclick=()=>{dateInput.value='';dateInput.dispatchEvent(new Event('change',{bubbles:true}));};"));
console.log(JSON.stringify({passed:checks.length,failed:0}));
