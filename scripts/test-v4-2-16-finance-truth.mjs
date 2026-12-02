import fs from 'node:fs';
const js=fs.readFileSync('assets/admin-v250.js','utf8');
const css=fs.readFileSync('assets/admin-v250.css','utf8');
const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));
const rel=JSON.parse(fs.readFileSync('release.json','utf8'));
const atLeast=(actual,target)=>{const a=String(actual).split('.').map(Number),b=String(target).split('.').map(Number);for(let i=0;i<Math.max(a.length,b.length);i++){if((a[i]||0)>(b[i]||0))return true;if((a[i]||0)<(b[i]||0))return false}return true};
const checks=[
 ['release coherent',pkg.version===rel.version&&atLeast(rel.version,'4.2.16')&&Number(rel.build)>=4216],
 ['sidebar renders finances once', (js.match(/nav\('finances','Фінанси'/g)||[]).length===1],
 ['payback uses physical-unit acquisition cost',js.includes('equipmentCapitalForResource(fleetState.data,state.expenses,item.key)')&&js.includes('known.reduce((n,u)=>n+u.purchase_cost,0)')],
 ['payback counts physical purchase once and adds only repairs and upgrades',js.includes('capital=basis.capitalIncomplete?null:startCost+costs.repairs+costs.upgrades')&&!js.includes('totalCapital:startCost+costs.additionalInvestment')],
 ['delivery never renders dash distance tier',!js.includes("`До ${meta.quote.maxKm||'—'} км`")],
 ['unknown delivery distance does not fabricate fuel profit',js.includes('sample.filter(row=>row.routeKm>0)')&&js.includes('unknownCount:sample.length-known.length')&&!js.includes('meta.routeKm||8')],
 ['city delivery uses both cars and exposes their average',js.includes("consumptionL100:11")&&js.includes("consumptionL100:10")&&js.includes('carRows=cars.map')&&js.includes('Середнє пальне між Passat CC і Fiesta')],
 ['finance truth styles exist',css.includes('v4.2.16 — finance truth UX')&&css.includes('.ops-footnote')],
];
let bad=0;for(const [name,ok] of checks){console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok)bad++;}if(bad)process.exit(1);console.log(`Finance truth: ${checks.length}/${checks.length}`);
