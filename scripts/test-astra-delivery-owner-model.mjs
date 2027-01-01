import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estimateDeliveryFuel, quoteDeliveryZones } from '../config/delivery-zones.mjs';
const c = JSON.parse(readFileSync(new URL('../config/vacleaner.json',import.meta.url)));
const actualDefaults = c.deliveryPricing.fuel;
const ownerModel={...actualDefaults,petrolPerL:80,lpgPerL:55,cityCars:[{...actualDefaults.cityCars[0],consumptionL100:12},{...actualDefaults.cityCars[1],consumptionL100:10}]};
const policy=c.deliveryZonesV2;
const expected=[[154,88],[230,132],[307,176],[384,220],[576,330]];
const tariff=[250,300,350,400,500];
for (const [i,z] of policy.zones.entries()) {
  const route={routeKm:z.maxKm,verified:true,distanceSource:'road'};
  for (const legs of [1,2]) {
    const quote=quoteDeliveryZones(policy,route,legs,policy);
    assert.equal(quote.amount,Math.round(tariff[i]*legs/2));
    for (const [j,car] of ['vadym','anna'].entries()) {
      const e=estimateDeliveryFuel(route,legs,car,ownerModel);
      assert.equal(e.roundTripKm,z.maxKm*legs*2);
      assert.equal(e.fuelCost,legs===2?expected[i][j]:Math.round(z.maxKm*legs*2*[9.6,5.5][j]));
      assert.equal(e.estimated,true);
    }
  }
}
assert.equal(quoteDeliveryZones(policy,null,0,policy).amount,0);
assert.equal(quoteDeliveryZones(policy,{routeKm:15.1,verified:true,distanceSource:'road'},2,policy).amount,null);
assert.equal(estimateDeliveryFuel({routeKm:15},2,'unknown',ownerModel),null);
console.log('PASS: 5 zones × 2 delivery directions × 2 cars, tariff, mileage, fuel, estimate flag; pickup/15.1km/unknown car controls');
