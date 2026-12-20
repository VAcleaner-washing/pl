import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../assets/admin-v250.js',import.meta.url),'utf8');
const from=source.indexOf('function bindCalendarWeekSwipe(');
const until=source.indexOf("adminMobileMedia.addEventListener('change',",from);
assert.ok(from>=0&&until>from);
let strip,grid,buttons,markup;
const root={
 set innerHTML(html){
  markup=html;
  strip=Object.assign(new EventTarget(),{style:{}});
  grid=Object.assign(new EventTarget(),{style:{}});
  buttons=Object.fromEntries(['prev','next','today'].map(x=>[x,{focus(){}}]));
 },
 querySelector(s){
  if(s==='.c4-days')return strip;
  return buttons[s.match(/data-c4-action="([^"]+)"/)?.[1]]??null;
 },
 querySelectorAll(selector){return selector==='.c4-days,.calendar-grid'?[strip,grid]:[];}
};
const key=d=>d.toISOString().slice(0,10);
const shift=(d,i)=>new Date(+d+i*86400000);
const today='2026-12-20';
const dates=Array.from({length:14},(_,i)=>({date:key(shift(new Date(today),i))}));
const c=vm.createContext({
 $:()=>root,$$:()=>[],state:{calendar:dates},calendarPage:0,calendarSelectedDate:'',
 document:{documentElement:{dataset:{adminUi:'operations'}}},
 adminMobileMedia:{matches:true},calendarBusinessClock:()=>({date:today}),calendarDate:x=>new Date(x),
 calendarShift:shift,calendarKey:key,calendarNextSeven:d=>Array.from({length:7},(_,i)=>key(shift(d,i))),
 calendarDateShort:{format:key},calendarDateLong:{format:key},calendarDayHasBooking:()=>false,
 calendarDayCard:day=>'<article>'+day.date+'</article>',calendarSetupSearch:()=>{}
});
vm.runInContext(source.slice(from,until)+'\nrenderCalendar();',c);
assert.equal(strip.style.touchAction,'pan-y pinch-zoom');
assert.equal(grid.style.touchAction,'pan-y pinch-zoom');
const touch=(clientX,clientY,identifier=1)=>({clientX,clientY,identifier});
function event(target,type,touches,changedTouches=[],cancelable=true){
 const e=Object.assign(new Event(type,{cancelable}),{touches,changedTouches});
 target.dispatchEvent(e);
 return e.defaultPrevented;
}
function gesture(x,y,{x0=160,y0=100,move,extra=false,cancel=false,cancelable=true,surface=strip}={}){
 const target=surface, start=touch(x0,y0);
 event(target,'touchstart',extra?[start,touch(220,110,2)]:[start]);
 if(move)event(target,'touchmove',[touch(...move)]);
 if(cancel)event(target,'touchcancel',[]);
 return event(target,'touchend',[],[touch(x,y)],cancelable);
}
const range=page=>assert.match(markup,new RegExp('data-c4-page="'+page+'"'));
range(0);
assert.equal(gesture(155,100),false);range(0);
assert.equal(gesture(121,104),false);range(0);
assert.equal(gesture(70,210),false);range(0);
assert.equal(gesture(70,100,{move:[157,118]}),false);range(0);
assert.equal(gesture(70,100,{extra:true}),false);range(0);
assert.equal(gesture(70,100,{cancel:true}),false);range(0);
assert.equal(gesture(70,100,{cancelable:false,move:[120,100]}),false);range(1);
assert.equal(gesture(230,100,{surface:grid,move:[199,102]}),true);range(0);
let initial=touch(160,100);
event(strip,'touchstart',[initial]);
assert.equal(event(strip,'touchmove',[touch(113,102)]),true);
event(strip,'touchcancel',[]);
event(strip,'touchstart',[initial]);
assert.equal(event(strip,'touchmove',[touch(158,126)]),false);
event(strip,'touchcancel',[]);
assert.equal(gesture(230,100),true);range(0);
assert.equal(gesture(70,100),true);range(1);assert.match(markup,/<article>2026-12-27<\/article>/);
assert.equal(gesture(70,100),true);range(1);
assert.equal(gesture(230,100),true);range(0);
buttons.next.onclick();range(1);buttons.today.onclick();range(0);buttons.next.onclick();buttons.prev.onclick();range(0);
c.adminMobileMedia.matches=false;vm.runInContext('renderCalendar()',c);
assert.doesNotMatch(markup,/data-c4-page/);
console.log('Calendar swipe: 18 gesture, button, and desktop scenarios passed.');
