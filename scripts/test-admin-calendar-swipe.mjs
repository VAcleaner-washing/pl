import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../assets/admin-v250.js',import.meta.url),'utf8');
const from=source.indexOf('function bindCalendarDaySwipe(');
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
const selected=offset=>{
 const date=dates[offset].date;
 assert.match(markup,new RegExp('data-c4-select="'+date+'"[^>]*aria-pressed="true"'));
 assert.match(markup,new RegExp('<article>'+date+'</article>'));
 range(Math.floor(offset/7));
};
selected(0);
for(const [x,y,options] of [[155,100],[121,104],[70,210],[70,100,{move:[157,118]}],[70,100,{extra:true}],[70,100,{cancel:true}]]){
 assert.equal(gesture(x,y,options),false);selected(0);
}
assert.equal(gesture(70,100,{cancelable:false,move:[120,100]}),false);selected(1);
assert.equal(gesture(230,100,{surface:grid,move:[199,102]}),true);selected(0);
let initial=touch(160,100);
event(strip,'touchstart',[initial]);
assert.equal(event(strip,'touchmove',[touch(113,102)]),true);
event(strip,'touchcancel',[]);
event(strip,'touchstart',[initial]);
assert.equal(event(strip,'touchmove',[touch(158,126)]),false);
event(strip,'touchcancel',[]);
gesture(230,100);selected(0);
for(let day=1;day<14;day++){gesture(70,100,{surface:day%2?grid:strip});selected(day);}
gesture(70,100);selected(13);
for(let day=12;day>=0;day--){gesture(230,100,{surface:day%2?grid:strip});selected(day);}
buttons.next.onclick();selected(7);
gesture(230,100,{surface:grid});selected(6);
buttons.today.onclick();selected(0);
buttons.next.onclick();selected(7);
buttons.prev.onclick();selected(0);
c.state.calendar=dates.filter((_,i)=>i!==1);vm.runInContext('renderCalendar()',c);gesture(70,100);selected(0);
c.adminMobileMedia.matches=false;vm.runInContext('renderCalendar()',c);
assert.doesNotMatch(markup,/data-c4-page/);
console.log('Calendar swipe: adjacent days, both surfaces, week transitions, limits, missing day, gestures, controls and desktop passed.');
