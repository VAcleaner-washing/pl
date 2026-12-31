import fs from 'node:fs';
import * as exact from '../config/exact-availability.mjs';
import {database,handler,variants} from './helpers/backend-admin-harness.mjs';
const slots={morningStart:'08:00',morningEnd:'10:00',eveningStart:'17:30',eveningEnd:'20:00'};
const src=fs.readFileSync(new URL('../assets/admin-v250.js',import.meta.url),'utf8');
let passed=0;const check=(ok,msg)=>{if(!ok){console.error('FAIL:',msg);process.exitCode=1}else{passed++;console.log('PASS:',msg)}};
check(src.includes("if(v==='calendar'&&state.calendar.length)state.calendar=recalcCalendarSlots(state.calendar,state.bookings)"),'entering Calendar recalculates its snapshot from current bookings before render');
check(src.includes("if(state.calendar.length)state.calendar=recalcCalendarSlots(state.calendar,state.bookings);renderBadges()"),'live booking sync refreshes cached Calendar even while another view is open');
check(src.includes("past?'Минув'"),'today/past Calendar slots are not labelled as available');
check(src.includes("$$('[data-calendar-slot]:not(:disabled)')"),'past/occupied Calendar slots cannot open a new booking');
const line=src.split('\n').find(x=>x.startsWith('function recalcCalendarSlots(days,bookings)'));
check(Boolean(line),'calendar recalculation function is present');
if(line){
  const fixedExact={...exact,peakReservedExact:(...args)=>exact.peakReservedExact(...args,Date.parse('2026-08-22T12:00:00Z'))};
  const recalc=new Function('CORE','getSlots',`${line};return recalcCalendarSlots;`)(fixedExact,()=>slots);
  const recalcCurrent=new Function('CORE','getSlots',`${line};return recalcCalendarSlots;`)(exact,()=>slots);
  const days=[{date:'2026-08-23',resources:{puzzi:{label:'Puzzi',capacity:2,morning:2,evening:2},sc2:{label:'SC2',capacity:2,morning:2,evening:2}}}];
  const bookings=[
    {status:'issued',start_date:'2026-08-22',return_date:'2026-08-23',pickup_window:'morning',return_window:'morning',start_at:'2026-08-22T08:00:00Z',end_at:'2026-08-23T08:00:00Z',vacleaner_booking_resources:[{resource_code:'puzzi',quantity:1}]},
    {status:'confirmed',start_date:'2026-08-23',return_date:'2026-08-24',pickup_window:'morning',return_window:'morning',start_at:'2026-08-23T08:00:00Z',end_at:'2026-08-24T08:00:00Z',vacleaner_booking_resources:[{resource_code:'puzzi',quantity:1}]},
  ];
  const out=recalc(days,bookings)[0].resources;
  check(out.puzzi.morning===1 && out.puzzi.evening===1,'23.08 Puzzi reflects one remaining unit instead of full availability for the real transition-day pattern');
  check(out.sc2.morning===2 && out.sc2.evening===2,'unrelated equipment remains fully available');
  const actual=[{status:'waiting_payment',hold_expires_at:'2099-01-01T00:00:00Z',start_date:'2026-12-28',return_date:'2026-12-29',pickup_window:'morning',return_window:'morning',start_at:'2026-12-28T16:00:00Z',end_at:'2026-12-29T16:00:00Z',vacleaner_booking_resources:[{resource_code:'puzzi',quantity:1}]}];
  const result=recalc([{...days[0],date:'2026-12-29'}],actual)[0].resources;
  check(result.puzzi.morning===1 && result.puzzi.evening===2,'16:00 return occupies next morning, not evening');
  const expires=recalc([{...days[0],date:'2026-12-29'}],actual.map(b=>({...b,hold_expires_at:'2000-01-01T00:00:00Z'})))[0].resources;
  check(expires.puzzi.morning===2,'expired hold cannot reserve capacity');
  // Real current browser re-calculation and deployed admin calendar action.
  const tomorrow=new Date(exact.exactBusinessNow()+86400000).toISOString().slice(0,10);
  const overdue={id:'overdue-fixture',status:'issued',start_date:'2000-01-01',return_date:'2000-01-02',pickup_window:'morning',return_window:'morning',start_at:'2000-01-01T08:00:00Z',end_at:'2000-01-02T08:00:00Z',vacleaner_booking_resources:[{resource_code:'puzzi',quantity:1}]};
  const loaded=recalcCurrent([{...days[0],date:tomorrow}],[overdue])[0].resources;
  check(loaded.puzzi.morning===1&&loaded.puzzi.evening===1&&loaded.sc2.morning===2,'overdue issued remains busy on future calendar slots, only its own resource');
  const returned=recalcCurrent([{...days[0],date:tomorrow}],[{...overdue,status:'completed'}])[0].resources;
  check(returned.puzzi.morning===2&&returned.puzzi.evening===2,'actual completion releases both future calendar slots');
  for(const variant of variants){
    const db=database(),call=handler(variant,db);
    db.tables.vacleaner_bookings.push(overdue);
    const before=await call({action:'calendar',from:tomorrow,days:7});
    check(before.status===200&&before.body.days.every(d=>d.resources.puzzi.morning===1&&d.resources.puzzi.evening===1),variant+' actual calendar blocks overdue unit throughout horizon');
    db.tables.vacleaner_bookings[0]={...overdue,status:'completed'};
    const after=await call({action:'calendar',from:tomorrow,days:7});
    check(after.status===200&&after.body.days.every(d=>d.resources.puzzi.morning===2&&d.resources.puzzi.evening===2),variant+' actual calendar releases completed unit');
  }
}
if(!process.exitCode)console.log(`Calendar live consistency PASS: ${passed} checks`);
