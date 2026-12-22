import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {database,handler,input,variants} from './helpers/backend-admin-harness.mjs';
const context=vm.createContext({window:{},structuredClone});
for(const f of ['assets/vacleaner-core.js','assets/admin-v4319-triple-kit.js'])vm.runInContext(fs.readFileSync(f,'utf8'),context);
const catalog=structuredClone(context.window.VACLEANER_CORE.catalog),sku='puzzi_sc2_abir';
const mode=process.argv.find(x=>x.startsWith('--case='))?.slice(7);
function fixture(){const db=database();db.tables.vacleaner_settings.push({key:'catalog',value:structuredClone(catalog)});db.tables.vacleaner_inventory=['puzzi','sc2','jimmy','abir'].map(resource_code=>({resource_code,capacity:2,active:true}));return db}
const request={...input,action:'create',productCode:sku,startDate:'2026-12-22',returnDate:'2026-12-23',fulfillment:'pickup',deliveryOutboundMethod:'pickup',deliveryReturnMethod:'return_to_location',prepaymentPaid:true,selectedExtras:[]};
for(const variant of variants){
  const name=variant.split('/').at(-1);
  const make=async selected=>{const db=fixture(),call=handler(variant,db),created=await call({...request,selectedExtras:selected});assert.equal(created.status,201,JSON.stringify(created.body));const row=db.tables.vacleaner_bookings[0];return{db,call,row,edit:async patch=>{const r=await call({...request,action:'edit',bookingId:row.id,...patch});assert.equal(r.status,200,JSON.stringify(r.body));return r.body.booking}}};
  if(!mode||mode==='hidden'){
    // Legacy UI does not render inactive Carp-Deta; old [] must never delete it.
    const {db,row,edit}=await make([]);
    const historical={code:'carp_deta',label:'Carp-Deta · історична позиція',price:100,quantity:2,payment_mode:'upfront'};
    row.extras.selected_items=[historical];row.extras.selected_items_amount=100;row.extras_amount=100;row.total_amount=1800;
    db.tables.vacleaner_settings[0].value.products[sku].weekday=1750;
    db.tables.vacleaner_settings[0].value.extras.carp_deta.price=150;
    const note=await edit({adminNote:'Тільки примітка',selectedExtras:[]});
    assert.equal(note.base_amount,1700);assert.equal(note.extras_amount,100);assert.equal(note.total_amount,1800);assert.deepEqual(note.extras.selected_items,[historical]);
    console.log('PASS '+name+' hidden historical item survives old-client note-only []');
    const mixed=await edit({selectedExtras:['odour_zero'],adminNote:'Додано інший засіб'});
    assert.equal(mixed.extras_amount,350);assert.deepEqual(mixed.extras.selected_items[0],historical);assert.equal(mixed.total_amount,2050);
    const remove=await edit({selectedExtras:['odour_zero'],removedSavedExtraCodes:['carp_deta']});
    assert.equal(remove.extras_amount,250);assert.equal(remove.total_amount,1950);assert.ok(!remove.extras.selected_items.some(x=>x.code==='carp_deta'));
    const noReadd=await edit({selectedExtras:['odour_zero','carp_deta']});
    assert.equal(noReadd.extras_amount,250);
    console.log('PASS '+name+' hidden item survives new item, explicit removal works, inactive re-add denied');
  }
  if(!mode||mode==='mixed'){
    const {db,row,edit}=await make(['premium_sc2']);
    const selected=structuredClone(row.extras.selected_items[0]);assert.equal(selected.price,200);
    db.tables.vacleaner_settings[0].value.extras.premium_nozzles.price=250;
    db.tables.vacleaner_settings[0].value.products[sku].weekday=1750;
    const mixed=await edit({selectedExtras:['premium_nozzles','odour_zero']});
    assert.equal(mixed.base_amount,1700);assert.equal(mixed.extras_amount,450);assert.equal(mixed.total_amount,2150);assert.deepEqual(mixed.extras.selected_items[0],selected);
    const repeat=await edit({selectedExtras:['odour_zero','premium_sc2']});assert.deepEqual(repeat.extras.selected_items,mixed.extras.selected_items);assert.equal(repeat.total_amount,2150);
    const remove=await edit({selectedExtras:['odour_zero']});assert.equal(remove.extras_amount,250);
    const newNozzle=await edit({selectedExtras:['odour_zero','premium_sc2','premium_nozzles','premium_sc2']});
    assert.equal(newNozzle.extras_amount,500);assert.equal(newNozzle.extras.selected_items.filter(x=>x.code.includes('premium')).length,1);
    console.log('PASS '+name+' mixed add retains original nozzle200, explicit remove, re-add at250 and alias dedupe');
  }
  if(!mode||mode==='slot'){
    for(const endpoint of ['pickup','return']){
      const db=fixture(),call=handler(variant,db);
      const original={...request,pickupTime:endpoint==='pickup'?'17:00':'09:00',returnTime:endpoint==='pickup'?'18:00':'17:00'};
      const created=await call(original);assert.equal(created.status,201);
      const booked=created.body.booking;
      db.tables.vacleaner_settings.push({key:'booking_slots',value:{morningStart:'08:00',morningEnd:'10:00',eveningStart:'16:30',eveningEnd:'20:00'}});
      db.tables.vacleaner_settings[0].value.products[sku].weekday=1950;
      const changed={...original,...(endpoint==='pickup'?{returnTime:'19:00'}:{pickupTime:'10:00'})};
      const edit=await call({...changed,action:'edit',bookingId:booked.id,adminNote:'Змінено інший точний час у тому ж слоті'});
      assert.equal(edit.status,200);const saved=edit.body.booking;
      assert.equal(saved.pickup_window,booked.pickup_window);
      assert.equal(saved.return_window,booked.return_window);
      assert.equal(saved.base_amount,booked.base_amount);assert.equal(saved.total_amount,booked.total_amount);
      // An intentionally changed endpoint across the current boundary must reprice.
      const crossed={...changed,[endpoint==='pickup'?'pickupTime':'returnTime']:'18:30'};
      const cross=await call({...crossed,action:'edit',bookingId:booked.id});
      assert.equal(cross.status,200);assert.equal(cross.body.booking[endpoint==='pickup'?'pickup_window':'return_window'],'evening');
      const expected=context.window.VACLEANER_CORE.rentalBase(db.tables.vacleaner_settings[0].value.products[sku],original.startDate,original.returnDate,cross.body.booking.pickup_window,cross.body.booking.return_window);
      assert.equal(cross.body.booking.base_amount,expected);assert.notEqual(cross.body.booking.base_amount,booked.base_amount);
      console.log('PASS '+name+' unchanged '+endpoint+' survives new slot boundary while other clock changes; explicit crossing uses new rate');
    }
  }
  if(mode)continue;
  {
    const {db,row,edit}=await make([]);
    const legacy=[{code:'carp_deta',label:'Carp-Deta 2 шт',amount:100,quantity:2,unitPrice:50},{code:'legacy_unknown',label:'Раніше замовлено',amount:0,quantity:3,unitPrice:99},{code:'carpet_chemistry_kit',label:'Хімія',amount:50,quantity:1},{code:'story_mention_bonus',label:'Бонус',amount:0,quantity:1}];
    delete row.extras.selected_items;delete row.extras.selected_items_amount;row.extras.items=legacy;row.extras_amount=150;row.total_amount=1850;
    const note=await edit({selectedExtras:[]});
    assert.equal(note.total_amount,1850);assert.equal(note.extras_amount,150);assert.equal(note.extras.selected_items_amount,100);
    assert.deepEqual(note.extras.selected_items.map(x=>[x.code,x.label,x.price,x.quantity]),[['carp_deta','Carp-Deta 2 шт',100,2],['legacy_unknown','Раніше замовлено',0,3]]);
    const added=await edit({selectedExtras:['odour_zero']});assert.equal(added.extras_amount,400);assert.equal(added.total_amount,2100);
    assert.equal(added.extras.selected_items_amount,350);assert.equal(added.extras.selected_items[0].quantity,2);assert.equal(added.extras.selected_items[0].price,100);
    const removed=await edit({selectedExtras:['odour_zero'],removedSavedExtraCodes:['carp_deta']});assert.equal(removed.extras_amount,300);assert.equal(removed.extras.selected_items[0].price,0);
    console.log('PASS '+name+' legacy total amount precedence, quantity and zero preserved; chemistry/gift not selected; other saved charge intact');
  }
  {
    const {call}=await make([]);
    const offered=await call({...request,clientRequestId:crypto.randomUUID(),selectedExtras:['carp_deta','premium_nozzles','premium_sc2','premium_sc2','__proto__','constructor']});
    assert.equal(offered.status,201);assert.equal(offered.body.booking.extras_amount,200);assert.equal(offered.body.booking.extras.selected_items.length,1);
    console.log('PASS '+name+' inactive unavailable for new booking; aliases dedupe');
  }
  for(const paid of [true,false]){
    const db=fixture(),call=handler(variant,db);
    const fixed={...request,prepaymentPaid:paid,selectedExtras:[],manualDiscountType:'fixed',manualDiscountValue:100,manualDiscountReason:'Домовленість'};
    const c=await call(fixed);assert.equal(c.status,201);const r=db.tables.vacleaner_bookings[0];
    r.prepayment_amount=120;r.extras.selected_items=[{code:'carp_deta',label:'Історична',price:100,quantity:2}];r.extras.selected_items_amount=100;r.extras_amount=100;r.total_amount=1700;
    db.tables.vacleaner_settings[0].value.products[sku].weekday=1750;
    const changed=await call({...fixed,action:'edit',bookingId:r.id,selectedExtras:[],adminNote:'Примітка'});
    assert.equal(changed.status,200);const b=changed.body.booking;assert.equal(b.base_amount,1600);assert.equal(b.extras_amount,100);assert.equal(b.total_amount,1700);assert.equal(b.prepayment_amount,120);assert.equal(b.prepayment_paid,paid);assert.equal(b.status,paid?'confirmed':'waiting_payment');
    console.log('PASS '+name+' unchanged discount100 and irregular prepayment120, '+b.status);
  }
}
if(!mode){
 const source=fs.readFileSync('assets/admin-v250.js','utf8');
 const vmContext=vm.createContext({});
 vm.runInContext(['getSelectedExtras','adminExtraCode','bookingExtrasForEdit'].map(n=>source.split('\n').find(s=>s.startsWith('function '+n+'('))).join('\n')+';globalThis.api={getSelectedExtras,bookingExtrasForEdit}',vmContext);
 const booking={product_code:sku,extras:{items:[{code:'carp_deta',label:'Carp-Deta 2 шт',amount:100,quantity:2,unitPrice:50},{code:'legacy_unknown',label:'Нуль',amount:0,quantity:3,unitPrice:99}]}};
 const rows=vmContext.api.bookingExtrasForEdit(booking,catalog);
 assert.equal(rows.carp_deta.price,100);assert.equal(rows.carp_deta.quantity,2);assert.equal(rows.carp_deta.historical,true);assert.equal(rows.carp_deta.stored,true);
 assert.equal(rows.legacy_unknown.price,0);assert.equal(rows.legacy_unknown.quantity,3);assert.equal(rows.legacy_unknown.historical,true);
 assert.equal(vmContext.api.bookingExtrasForEdit(null,catalog).carp_deta,undefined);
 console.log('PASS actual UI helper: legacy amount total100/quantity2, zero amount, hidden saved row, no new inactive row');
 const live=structuredClone(catalog);live.products[sku].weekday=1950;
 const ui=vm.createContext({CORE:context.window.VACLEANER_CORE,getCatalog:()=>live,normalizePhone:x=>String(x||'')});
 vm.runInContext(['rawRentalBase','bookingEditTariffWindows','bookingRentalTermsMatch','bookingEditDiscountDecision','storedManualDiscount','discountDecision'].map(n=>source.split('\n').find(s=>s.startsWith('function '+n+'('))) .join('\n')+';globalThis.preview=bookingEditDiscountDecision',ui);
 const previous={product_code:sku,start_date:'2026-12-22',return_date:'2026-12-23',pickup_window:'morning',return_window:'evening',customer_phone:'0500000000',base_amount:3400,extras:{pickup_time:'17:00',return_time:'18:00',base_before_discount:3400}};
 const preview=(b,pick,ret,pickTime,retTime)=>ui.preview(b,sku,b.start_date,b.return_date,pick,ret,b.customer_phone,0,null,{type:'none',value:0},0,pickTime,retTime);
 assert.equal(preview(previous,'evening','evening','17:00','19:00').baseAmount,3400);
 const opposite={...previous,return_window:'morning',base_amount:1700,extras:{pickup_time:'09:00',return_time:'17:00',base_before_discount:1700}};
 assert.equal(preview(opposite,'morning','evening','10:00','17:00').baseAmount,1700);
 assert.equal(preview(previous,'evening','evening','18:30','19:00').baseAmount,1950);
 console.log('PASS actual preview helper: untouched individual clocks preserve booked slots and true crossing reprices');

}
