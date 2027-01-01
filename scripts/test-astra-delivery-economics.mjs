import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=readFileSync(new URL('../assets/admin-v250.js',import.meta.url),'utf8');
const fn=source.slice(source.indexOf('function recordedDeliveryEconomics(rows)'),source.indexOf('function deliveryProfitabilityRows(bounds)'));
const context=vm.createContext({money:n=>n+' грн',h:s=>String(s)});
vm.runInContext(fn,context);
const make=(vehicle,zone,legs,km,fuel,paid,opts={})=>({booking:{delivery_amount:paid,extras:{delivery:{tariff_version:2,zone,legs,actual:{vehicle,mileage:km===null?null:{km,source:opts.source??'manager_reported'},economics:fuel===null?null:{vehicle:opts.otherVehicle??vehicle,fuelCost:fuel,estimated:opts.estimated??true}}}}}});
const rows=[make('anna','red',2,60,330,500), make('vadym','red',2,63,605,500),make('anna','green',1,8,44,125),make('anna','green',1,null,44,0),make('anna','green',1,7,null,125),make('vadym','red',0,10,30,500),make('vadym','red',1,4,20,null,{source:'estimated'}),make('anna','red',1,5,60,100,{otherVehicle:'vadym'}),make('anna','red',1,null,60,100,{estimated:false})];
const data=context.recordedDeliveryEconomics(rows);
assert.equal(data.mileageCount,5);
assert.equal(data.totalMileage,143);
assert.equal(data.snapshotCount,5);
const cc=data.byCar.find(r=>r.label==='Passat CC'),fiesta=data.byCar.find(r=>r.label==='Fiesta');
assert.equal(cc.km,63);assert.equal(cc.fuel,625);assert.equal(cc.pairedCount,1);assert.equal(cc.pairedRevenue-cc.pairedFuel,-105);
assert.equal(fiesta.km,80);assert.equal(fiesta.fuel,418);assert.equal(fiesta.pairedCount,3);assert.equal(fiesta.pairedRevenue-fiesta.pairedFuel,207);
assert.equal(data.byZoneCar.length,3);
const html=context.recordedDeliveryEconomicsMarkup(data,rows.length);
assert.match(html,/Фактичні літри, час та витрати на знос не встановлено/);
assert.match(html,/Збережена оцінка пального/);
assert.match(html,/-105 грн/);
assert.match(html,/Червона · Passat CC/);
assert.match(context.recordedDeliveryEconomicsMarkup(context.recordedDeliveryEconomics([]),0),/немає збережених даних/);
assert.match(source,/row.routeKm\*row.tripMultiplier/);
console.log('PASS: recorded snapshot, reported mileage, one/two/no service legs, zero/missing price, mismatched vehicle and unestimated costs, grouped zones, negative contribution, blank state and actual direction multiplier');

// Direction model: exact production helpers, not a duplicate implementation.
const grab=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
vm.runInContext(grab('const explicitDeliveryCount=','function depositGroup('),context);
vm.runInContext(grab('function fuelPriceForCar(','function bookingEstimatedFuelProfiles('),context);
const direction=(trip_multiplier,legs)=>context.deliveryTripMultiplierForBooking({extras:{delivery:{trip_multiplier,legs}}});
for(const unknown of [null,undefined,'',' ',false,NaN,3,'invalid']){
 assert.equal(direction(unknown,0),0);
 assert.equal(direction(unknown,1),2);
 assert.equal(direction(unknown,2),4);
 assert.equal(direction(unknown,undefined),null);
}
for(const stored of [0,2,4,'0','2','4'])assert.equal(direction(stored,undefined),Number(stored));
assert.equal(context.deliveryTripMultiplierForBooking({}),null);
assert.equal(direction(null,null),null);
const pricing={fuel:{petrolPerL:80,lpgPerL:55,consumptionL100:7,cityCars:[{id:'anna',label:'Fiesta',fuelType:'lpg',consumptionL100:10}]}};
const car=pricing.fuel.cityCars[0];
const cost=tripMultiplier=>context.sampleFuelCost({routeKm:10,isLocal:true,tripMultiplier},car,pricing);
assert.equal(cost(0),0);assert.equal(cost(2),110);assert.equal(cost(4),220);
for(const unknown of [null,undefined,'',false,3])assert.equal(cost(unknown),null);
const samples=[0,2,4,null].map((tripMultiplier,i)=>({routeKm:10,isLocal:true,tripMultiplier,routeNeedsRefresh:false,paid:100+i*100,priceKnown:true,booking:{}}));
Object.assign(context,{getDeliveryPricing:()=>pricing,recentDeliverySample:()=>samples,freshDeliveryFuel:()=>pricing.fuel,DELIVERY_FUEL_UNKNOWN:"Налаштування пального не підтверджено"});
vm.runInContext(grab('function deliveryProfitabilityRows(','function ukCount('),context);
const aggregate=context.deliveryProfitabilityRows({});
assert.equal(aggregate.freshCount,4);assert.equal(aggregate.costCount,3);assert.equal(aggregate.unknownDirectionCount,1);assert.equal(aggregate.matchedCount,3);
assert.equal(aggregate.avgTrip,20);assert.equal(aggregate.avgOneWay,10);assert.equal(aggregate.carRows[0].avgFuel,110);assert.equal(aggregate.carRows[0].avgNet,90);
assert.equal(aggregate.allFullCycles,false);
samples.splice(0,3);
const noDirection=context.deliveryProfitabilityRows({});
assert.equal(noDirection.freshCount,1);assert.equal(noDirection.costCount,0);assert.equal(noDirection.avgTrip,null);assert.equal(noDirection.avgFuel,null);assert.equal(noDirection.avgNet,null);
console.log('PASS: explicit 0, null/undefined/invalid multipliers with 0/1/2 known directions; no fabricated mileage/fuel for unknown directions; model denominators exclude unknown rows');
Object.assign(context,{
 CORE:{estimateDeliveryFuel:(quote,legs,vehicle)=>({fuelCost:quote.routeKm*legs*2*5,vehicle})},
 DEFAULT_DELIVERY_PRICING:pricing,DEFAULT_CITY_CARS:pricing.fuel.cityCars,
 bookingRouteNeedsRefresh:()=>false,bookingDeliveryTypeMeta:()=>({routeKm:10,isLocal:true}),
 bookingRouteKm:()=>10,analyticsBounds:()=>({}),financialSummary:()=>({established:false,completed:[],operating:0}),
 calc:()=>({expenses:1000}),detailRouteLabel:()=> '10 км',
});
vm.runInContext(grab('function bookingEstimatedFuelProfiles(','function clientDirectory('),context);
const booking=(trip_multiplier,legs,actual)=>({fulfillment:'delivery',total_amount:1000,extras:{delivery:{tariff_version:2,trip_multiplier,legs,quote_route:{routeKm:10},actual}}});
assert.equal(context.bookingEstimatedFuelProfiles(booking(null,0),pricing)[0].cost,0);
assert.equal(context.bookingEstimatedFuelProfiles(booking(null,1),pricing)[0].cost,100);
assert.equal(context.bookingEstimatedFuelProfiles(booking(null,2),pricing)[0].cost,200);
assert.equal(context.bookingEstimatedFuelProfiles(booking(null,null),pricing).length,0);
assert.equal(context.bookingEstimatedFuelProfiles(booking(null,null,{economics:{vehicle:'anna',fuelCost:37},mileage:{km:7,source:'manager_reported'}}),pricing)[0].cost,37);
const unknownMargin=context.bookingMarginEstimate(booking(null,null));
assert.equal(unknownMargin.fuelCost,null);assert.equal(unknownMargin.fullTripKm,null);
assert.match(context.bookingMarginPanel(booking(null,null)),/напрямки не підтверджено/);
const zeroMargin=context.bookingMarginEstimate(booking(0,undefined));
assert.equal(zeroMargin.fuelCost,0);assert.equal(zeroMargin.fullTripKm,0);
assert.match(context.bookingMarginPanel(booking(0,undefined)),/оцінка пробігу 0,0 км/);
console.log('PASS: actual booking fuel/finance preview renders explicit zero and unknown directions separately, saved manager mileage and fuel economics unchanged');
