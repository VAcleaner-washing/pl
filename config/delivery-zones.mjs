// The same pure functions run in the browser and Edge. Server callers must
// provide route evidence obtained independently of the booking request.
export function normalizeDeliveryZones(policy, defaults) {
  if (policy?.policyVersion !== 2 || !Array.isArray(policy.zones) ||
      policy.zones.length !== defaults.zones.length) return null;
  let previous = 0;
  const zones = [];
  for (const [index, row] of policy.zones.entries()) {
    const template = defaults.zones[index];
    if (row?.id !== template.id || !Number.isFinite(row.maxKm) ||
        Math.round(row.maxKm * 10) / 10 !== row.maxKm ||
        row.maxKm <= previous || row.maxKm > 15 ||
        !Number.isSafeInteger(row.amount) || row.amount < 250 || row.amount > 100000) return null;
    zones.push({ id: template.id, maxKm: row.maxKm, amount: row.amount });
    previous = row.maxKm;
  }
  return previous === 15 ? { policyVersion: 2, zones } : null;
}

export function quoteDeliveryZones(policy, route, services, defaults) {
  if (services === 0) return { zone: "pickup", amount: 0, fullCycleAmount: 0, routeKm: null, quoteRequired: false };
  const valid = normalizeDeliveryZones(policy, defaults);
  const km = route?.verified === true && ["road", "road_city"].includes(route.distanceSource) &&
    typeof route.routeKm === "number" && Number.isFinite(route.routeKm) && route.routeKm >= 0
    ? Math.round(route.routeKm * 10) / 10 : null;
  const zone = km === null ? null : valid?.zones.find(row => km <= row.maxKm);
  if (!zone || (services !== 1 && services !== 2)) {
    return { zone: "agreement", amount: null, fullCycleAmount: null, routeKm: km, quoteRequired: true };
  }
  return { zone: zone.id, amount: Math.round(zone.amount * services / 2),
    fullCycleAmount: zone.amount, routeKm: km, quoteRequired: false };
}

export function estimateDeliveryFuel(route, legs, vehicle, fuel) {
  const km = route?.routeKm;
  const roadKm = route?.outsideKm;
  const car = fuel?.cityCars?.find(candidate => candidate.id === vehicle);
  const price = vehicle === "anna" ? fuel?.lpgPerL : fuel?.petrolPerL;
  if (!car || ![1,2].includes(legs) || !Number.isFinite(km) || km < 0 ||
      ![price,car.consumptionL100,fuel.consumptionL100].every(value => Number.isFinite(value) && value > 0)) return null;
  const outside = Number.isFinite(roadKm) && roadKm >= 0 && roadKm <= km ? roadKm : null;
  const cityKm = outside === null ? null : km - outside;
  const multiplier = legs * 2;
  const consumption = outside === null ? km * car.consumptionL100 :
    cityKm * car.consumptionL100 + outside * fuel.consumptionL100;
  return {
    vehicle, roundTripKm: Math.round(km * multiplier * 10) / 10,
    cityKm: cityKm === null ? null : Math.round(cityKm * multiplier * 10) / 10,
    roadKm: outside === null ? null : Math.round(outside * multiplier * 10) / 10,
    fuelCost: Math.round(consumption * multiplier * price / 100),
    estimated: true,
  };
}
