import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const runtimeArg=process.argv.find(value=>value.startsWith('--runtime='));
const runtime=fs.readFileSync(runtimeArg?.slice(10)||'assets/admin-v250.js','utf8');
function extract(name){const start=runtime.indexOf(`function ${name}(`);if(start<0)return'';const ends=['\nfunction ','\nasync function '].map(token=>runtime.indexOf(token,start+1)).filter(n=>n>=0);return runtime.slice(start,Math.min(...ends));}
const state={bookings:[],expenses:[]};
const fleetState={data:{units:[{id:'historical',resource_code:'puzzi',purchase_cost:1000,purchase_source:'legacy_baseline'}]}};
const c=vm.createContext({state,fleetState,EQUIPMENT_MODELS:{'Kärcher Puzzi 8/1':'puzzi','Kärcher SC 2 Deluxe':'sc2','ABIR WD8':'abir','Jimmy JV35':'jimmy','BX 7 Pro':'jimmy'},expenseEquipmentKey:e=>e.equipment_resource_code||'puzzi',bookingResourceQuantities:b=>b.resources||{puzzi:1},equipmentRevenueWeightsForBooking:()=>({puzzi:700,sc2:500,jimmy:350,abir:800}),getEquipmentBaselines:()=>({puzzi:{qty:1,unitCost:1000,total:1000}}),equipmentExpenseTotals:()=>({repairs:0,upgrades:0}),money:n=>`${n} грн`,h:x=>String(x),console});
for(const name of ['bookingRentalRevenue','bookingEquipmentAllocationState','bookingEquipmentRevenueAllocation','equipmentMetadataProposal','equipmentCapitalForResource','equipmentPaybackRows','equipmentAllocationWarningsMarkup','equipmentPaybackMarkup','equipmentPaybackCompactMarkup']){const source=extract(name);if(source)vm.runInContext(source,c);}
const snapshot=(revenue,amounts,extra={})=>({status:'completed',booking_code:'R4-ALLOCATION-QA',base_amount:revenue,total_amount:revenue,resources:{puzzi:1},extras:{equipment_revenue_allocation:{amounts,...extra}}});
const plain=value=>JSON.parse(JSON.stringify(value));
const checks=[];
function check(name,run){try{run();checks.push({name,passed:true});}catch(error){checks.push({name,passed:false,error:error.message});}}
check('zero rental pool cannot accept a positive stored allocation',()=>assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(snapshot(0,{puzzi:700}))),{}));
check('valid stored snapshot remains authoritative despite current tariff weights',()=>assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(snapshot(700,{puzzi:700},{model:'historical_v1',rental_amount:700}))),{puzzi:700}));
check('valid zero snapshot stays zero and is not reported as corrupt',()=>{
  state.bookings=[snapshot(0,{},{rental_amount:0})];
  assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(state.bookings[0])),{});
  assert.equal(c.equipmentPaybackRows()[0].invalidAllocationCount,0);
});
check('over-allocation by one is rejected rather than accepted by tolerance',()=>assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(snapshot(700,{puzzi:701}))),{}));
check('under-allocation is flagged instead of repriced using current catalog',()=>assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(snapshot(700,{puzzi:500}))),{}));
check('stored positive allocation to a resource absent from booking is rejected',()=>assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(snapshot(700,{sc2:700}))),{}));
check('malformed and nonfinite stored snapshots do not silently use legacy fallback',()=>{
  for(const value of [{},{amounts:[]},{amounts:{puzzi:'NaN'}},{amounts:{puzzi:-1}},{amounts:{puzzi:0.4}},{amounts:{puzzi:' '}},{amounts:{puzzi:[]}},{amounts:{puzzi:false}},{amounts:{unknown:700}},null]){
    const b=snapshot(700,{});b.extras.equipment_revenue_allocation=value;
    assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(b)),{},JSON.stringify(value));
  }
});
check('missing legacy allocation remains a disclosed estimate and conserves rental pool',()=>{
  const b={status:'completed',base_amount:1050,total_amount:1050,resources:{puzzi:1,jimmy:1},extras:{}};
  assert.deepEqual(plain(c.bookingEquipmentRevenueAllocation(b)),{puzzi:700,jimmy:350});
  state.bookings=[b];assert.equal(c.equipmentPaybackRows()[0].estimatedAllocationCount,1);
});
check('small discounted legacy rental never creates extra allocation by rounding',()=>{
  for(let revenue=0;revenue<=20;revenue++){
    const b={base_amount:revenue,total_amount:revenue,resources:{puzzi:1,sc2:1,jimmy:1,abir:1},extras:{}};
    assert.equal(Object.values(c.bookingEquipmentRevenueAllocation(b)).reduce((sum,n)=>sum+n,0),revenue);
    const uneven={...b,resources:{puzzi:2,sc2:3,jimmy:4,abir:1}};
    assert.equal(Object.values(c.bookingEquipmentRevenueAllocation(uneven)).reduce((sum,n)=>sum+n,0),revenue);
  }
});
check('rendering never rewrites a stored historical snapshot',()=>{
  const b=snapshot(0,{puzzi:700});const before=JSON.stringify(b);state.bookings=[b];
  c.equipmentPaybackMarkup();c.equipmentPaybackCompactMarkup();assert.equal(JSON.stringify(b),before);
});
check('payback excludes invalid snapshot and both surfaces disclose its booking code',()=>{
  state.bookings=[snapshot(0,{puzzi:700}),snapshot(300,{puzzi:300})];
  const row=c.equipmentPaybackRows()[0];
  assert.equal(row.revenue,300);assert.equal(row.payback,30);assert.equal(row.invalidAllocationCount,1);
  for(const html of [c.equipmentPaybackMarkup(),c.equipmentPaybackCompactMarkup()]){
    assert.match(html,/data-allocation-discrepancy/);assert.match(html,/R4-ALLOCATION-QA/);assert.match(html,/не включені/);
  }
});
check('gross recovery uses total costs including additional purchases and repairs',()=>{
  const previous=c.equipmentExpenseTotals,previousUnits=fleetState.data.units,previousExpenses=state.expenses;
  try{
    c.equipmentExpenseTotals=()=>({repairs:100,upgrades:400});
    fleetState.data.units=[...previousUnits,{id:'purchase',resource_code:'puzzi',purchase_cost:500,purchase_source:'recorded_purchase',purchased_on:'2026-12-01'}];
    state.expenses=[{category:'equipment',cost_type:'investment',equipment_unit_id:'purchase',amount:500,spent_on:'2026-12-01'}];
    state.bookings=[snapshot(1000,{puzzi:1000})];
    const row=c.equipmentPaybackRows()[0];
    assert.equal(row.totalCapital,2000);
    assert.equal(row.payback,50);
    assert.equal(row.remaining,1000);
    assert.equal(row.status,'work');
  }finally{c.equipmentExpenseTotals=previous;fleetState.data.units=previousUnits;state.expenses=previousExpenses}
});
check('unresolved purchase proposal prevents definitive payback without changing recorded costs',()=>{
 const previous=fleetState.data.units;
 try{
  fleetState.data.units=previous.map(u=>({...u,purchase_metadata_proposal:{model:'Kärcher Puzzi 8/1',cost:1200,date:null,reason:'QA'}}));
  const row=c.equipmentPaybackRows()[0];
  assert.equal(row.startCost,1000);assert.equal(row.capitalIncomplete,true);assert.equal(row.payback,null);
 }finally{fleetState.data.units=previous;}
});
vm.runInContext(extract('expenseInBounds'),c);
vm.runInContext(extract('financialSummary'),c);
c.inBounds=()=>true;
const bounds={start:new Date('2026-12-01T00:00:00'),end:new Date('2027-01-01T00:00:00')};
check('equipment purchase reduces result after investments but not operating profit',()=>{
  state.bookings=[snapshot(25000,{puzzi:25000})];
  state.expenses=[{spent_on:'2026-12-01',amount:4500,cost_type:'operating'},{spent_on:'2026-12-01',amount:2900,cost_type:'investment',category:'equipment',equipment_unit_id:'fixture'}];
  const row=c.financialSummary(bounds);
  assert.equal(row.profit,20500);
  assert.equal(row.margin,82);
  assert.equal(row.investments,2900);
  assert.equal(row.afterInvestment,17600);
});
check('4376 owner acceptance: 11150 revenue, 230 operating, 2900 investment',()=>{
  const oldBookings=state.bookings,oldExpenses=state.expenses;
  try{
    state.bookings=[snapshot(11150,{puzzi:11150})];
    state.expenses=[{spent_on:'2026-12-01',amount:230,cost_type:'operating'},{spent_on:'2026-12-01',amount:2900,cost_type:'investment',category:'equipment',equipment_unit_id:'fixture-jimmy'}];
    const row=c.financialSummary(bounds);
    assert.equal(row.revenue,11150);assert.equal(row.operating,230);assert.equal(row.profit,10920);
    assert.equal(row.margin,98);assert.equal(row.investments,2900);assert.equal(row.afterInvestment,8020);
  }finally{state.bookings=oldBookings;state.expenses=oldExpenses;}
});
check('out of period acquisition does not change current financial result',()=>{
  state.expenses=[{spent_on:'2026-11-30',amount:2900,cost_type:'investment'}];
  const row=c.financialSummary(bounds);
  assert.equal(row.investments,0);
  assert.equal(row.afterInvestment,row.profit);
});
check('unavailable financial data never fabricates result after investments',()=>{
  state.financialDataAvailable=false;
  try{assert.equal(c.financialSummary(bounds).afterInvestment,null);}
  finally{delete state.financialDataAvailable;}
});
const failed=checks.filter(row=>!row.passed);
console.log(JSON.stringify({passed:checks.length-failed.length,failed:failed.length,checks}));
if(failed.length)process.exitCode=1;
