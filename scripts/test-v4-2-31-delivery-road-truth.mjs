import fs from 'node:fs';
import vm from 'node:vm';
const read=p=>fs.readFileSync(p,'utf8');
let n=0;const ok=(c,m)=>{n++;if(!c)throw new Error(`FAIL ${m}`);console.log(`PASS ${m}`)};
const admin=read('assets/admin-v250.js');
const css=read('assets/admin-glass-test.css');
const address=read('supabase/functions/vacleaner-address-v1/index.ts');
const spec=read('docs/VAcleaner-SYSTEM-SPEC.md');
ok(admin.includes('function requestUuid()') && admin.includes("const createRequestId=b?'':requestUuid()"),'new booking has UUID fallback outside secure browser contexts');
ok(address.includes('if (localCity) return { outsideKm: 0, routeKm, source: "road_city" }'),'local delivery route uses OSRM road distance');
ok(!address.includes('if (directFromCenter <= CITY_BOUNDARY_RADIUS_KM) {\n    return { outsideKm: 0, routeKm: distanceKm('),'old straight-line city route shortcut removed');
ok(admin.includes("['city','local','estimate','estimate_city','admin_backfill'].includes(source)"),'legacy/estimate route sources are marked stale');
ok(admin.includes("if(b.fulfillment!=='delivery'||bookingRouteNeedsRefresh(b))return[]"),'stale routes cannot feed booking fuel estimate');
ok(admin.includes('costBase=fresh'),'Finance fuel uses only fresh/trusted route rows');
ok(admin.includes('Середня відстань до клієнта'),'Finance exposes km to client directly');
ok(admin.includes('До клієнта ${meta.routeKm.toFixed(1)'),'booking margin exposes one-way km');
// 4439 corrects the old unconditional four-leg label and multiplier.
ok(admin.includes('оцінка пробігу ${meta.fullTripKm.toFixed(1)')&&admin.includes("meta.fullTripKm===null?'напрямки не підтверджено'"),'booking margin distinguishes known modeled mileage from unknown directions');
const helpers=admin.slice(admin.indexOf('const explicitDeliveryCount='),admin.indexOf('function depositGroup('));
const context=vm.createContext({});
vm.runInContext(helpers,context);
for(const [legs,multiplier] of [[0,0],[1,2],[2,4],[null,null],[undefined,null]]){
 const actual=context.deliveryTripMultiplierForBooking({extras:{delivery:{legs,trip_multiplier:null}}});
 ok(actual===multiplier,'explicit delivery legs '+String(legs)+' produce multiplier '+String(multiplier));
}
for(const multiplier of [0,2,4])ok(context.deliveryTripMultiplierForBooking({extras:{delivery:{trip_multiplier:multiplier}}})===multiplier,'persisted explicit multiplier '+multiplier+' is preserved');
ok(context.deliveryTripMultiplierForBooking({})===null,'missing delivery directions never imply full cycle');
ok(admin.includes('fullTripKm=routeKm===null||tripMultiplier===null?null:routeKm*tripMultiplier'),'mileage uses trusted route and actual known direction count');
ok(admin.includes('Passat CC')&&admin.includes('Fiesta'),'named vehicle profiles remain visible');
ok(css.includes('finance readability — vehicle costs are structured metrics')&&css.includes('.delivery-car-metric strong{font-size:18px')&&css.includes('.delivery-car-cost>div+div{border-left:1px solid'), 'vehicle finance cards use readable structured metric layout');
ok(admin.includes('Виручка — за фактом завершення оренди. Витрати — за датою оплати.'),'finance copy is human-readable');
ok(!admin.includes('completed_at; для старої історії'),'technical completed_at copy removed');
ok(!admin.includes('лише фактична route distance'),'technical route distance copy removed');
ok(admin.includes('Залишається після пального'),'vehicle net metric has explicit human label');
ok(admin.includes('середнє по ${row.costCount}')&&admin.includes('costBase=fresh.filter(row=>[0,2,4].includes(row.tripMultiplier))')&&admin.includes('дорожніх маршрутах'),'vehicle fuel basis is explicit');
ok(admin.includes('Для ${missing}')&&admin.includes('дорожній маршрут ще не збережено'),'missing route copy is human-readable');
ok(spec.includes('DELIVERY-ROAD-001')&&/Baseline version:\*\* (?:4\.2\.(?:3[1-9]|[4-9]\d)|4\.[3-9]\.\d+)/.test(spec),'system spec records road-distance contract');
console.log(`v4.2.31 delivery road truth: ${n}/${n} PASS`);
