// Candidate pure calculation; not wired into production runtime yet.
// Historical baseline and recorded cash investments are distinct sources.
export function reconcileCapital({units,expenses,resourceCode}) {
 const fleet=units.filter(u=>u.resource_code===resourceCode);
 const known=fleet.filter(u=>Number.isSafeInteger(u.purchase_cost)&&u.purchase_cost>0);
 const ids=new Set(fleet.map(u=>u.id));
 const linked=expenses.filter(e=>!e.archived_at&&!e.archived&&ids.has(e.equipment_unit_id));
 const issues=[];
 for(const u of known.filter(u=>u.purchase_source==='recorded_purchase')){
   const matches=linked.filter(e=>e.equipment_unit_id===u.id);
   if(matches.length!==1||matches[0].amount!==u.purchase_cost||matches[0].spent_on!==u.purchased_on||matches[0].category!=='equipment'||matches[0].cost_type!=='investment')issues.push(u.id);
 }
 const sum=rows=>rows.reduce((n,u)=>n+u.purchase_cost,0);
 return {acquiredCount:fleet.length,activeCount:fleet.filter(u=>u.status!=='retired').length,
 historicalKnownCost:sum(known),activeKnownCost:sum(known.filter(u=>u.status!=='retired')),
 legacyCapital:sum(known.filter(u=>u.purchase_source==='legacy_baseline')),
 unknownCostCount:fleet.length-known.length,issues,
 complete:known.length===fleet.length&&issues.length===0};
}
