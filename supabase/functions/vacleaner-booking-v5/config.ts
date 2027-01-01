// GENERATED from config/vacleaner.json. Do not edit by hand.
export const VACLEANER_RELEASE_VERSION="4.3.141";
export const VACLEANER_SOURCE_HASH="8cb4c8768c40b4c1";
export const VACLEANER_CONFIG={"slots":{"morningStart":"08:00","morningEnd":"10:00","eveningStart":"17:30","eveningEnd":"20:00"},"deliveryFee":250,"depositRules":{"oneUnit":{"day":1000,"weekend":2000},"twoUnits":{"day":1500,"weekend":3000},"general":{"day":2000,"weekend":3000},"elite":{"day":3000,"weekend":4000}},"images":{"puzzi":"/assets/puzzi.webp","sc2":"/assets/sc2.webp","jimmy":"/assets/jimmy.webp","abir":"/assets/abir.webp"},"catalog":{"puzziPacketPrice":50,"products":{"puzzi":{"label":"Kärcher Puzzi 8/1","shortLabel":"Kärcher Puzzi","category":"Миючий пилосос","description":"Дивани, матраци, крісла та текстиль; невеликі килими — після перевірки насадки й матеріалу.","weekday":700,"weekend":800,"resources":{"puzzi":1},"depositGroup":"oneUnit","imageKeys":["puzzi"],"aliases":["Kärcher Puzzi","Kärcher Puzzi 8/1"]},"puzzi_jimmy":{"label":"Глибоке очищення текстилю","shortLabel":"Глибоке очищення текстилю","category":"Комплект","description":"Puzzi + Jimmy · сухий етап проти пилу, пилових кліщів і пов’язаних алергенів перед глибоким промиванням матраців та м’яких меблів.","weekday":1050,"weekend":1150,"resources":{"puzzi":1,"jimmy":1},"depositGroup":"twoUnits","imageKeys":["puzzi","jimmy"],"aliases":["Puzzi + Jimmy","Глибоке очищення","Глибоке очищення текстилю"]},"puzzi_abir":{"label":"Текстиль + вікна","shortLabel":"Текстиль + вікна","category":"Комплект","description":"Puzzi + робот для вікон · м’які меблі, матраци, скло та дзеркала.","weekday":1500,"weekend":1700,"resources":{"puzzi":1,"abir":1},"depositGroup":"twoUnits","imageKeys":["puzzi","abir"],"aliases":["Puzzi + робот для вікон","Puzzi + робот ABIR","Текстиль + вікна"]},"sc2":{"label":"Kärcher SC 2 Deluxe","shortLabel":"Kärcher SC 2","category":"Пароочисник","description":"Кухня, плитка, ванна, шви та тверді поверхні.","weekday":500,"weekend":600,"resources":{"sc2":1},"depositGroup":"oneUnit","imageKeys":["sc2"],"aliases":["Kärcher SC 2","Kärcher SC 2 Deluxe"]},"abir":{"label":"Робот для вікон","shortLabel":"Робот для вікон","category":"Робот для вікон","description":"Вікна, плитка, дзеркала та скляні поверхні.","weekday":800,"weekend":900,"resources":{"abir":1},"depositGroup":"oneUnit","imageKeys":["abir"],"aliases":["Робот для вікон","Робот ABIR","Робот для вікон ABIR"]},"combo":{"label":"Дивани + кухня та ванна","shortLabel":"Дивани + кухня та ванна","category":"Комплект","description":"Puzzi + SC 2 · дивани й матраци, кухня, ванна, плитка та шви.","weekday":1000,"weekend":1200,"saturdaySunday":1800,"resources":{"puzzi":1,"sc2":1},"depositGroup":"twoUnits","imageKeys":["puzzi","sc2"],"aliases":["Комбо","Тариф «Комбо»","Комбо · Puzzi + SC 2","Текстиль + кухня та ванна"]},"general":{"label":"Генеральне прибирання","shortLabel":"Генеральне прибирання","category":"Комплект","description":"Jimmy для пилу, пилових кліщів і пов’язаних алергенів; Puzzi для текстилю; SC 2 для кухні, ванної та твердих поверхонь.","weekday":1300,"weekend":1400,"saturdaySunday":2200,"resources":{"puzzi":1,"sc2":1,"jimmy":1},"depositGroup":"general","imageKeys":["puzzi","sc2","jimmy"],"aliases":["Генеральне","Генеральне прибирання"]},"ideal_windows":{"label":"Ідеальні вікна","shortLabel":"Ідеальні вікна","category":"Комплект","description":"SC 2 + робот для вікон · скло, рами, кути, стики та дзеркала.","weekday":1200,"weekend":1300,"saturdaySunday":1900,"resources":{"sc2":1,"abir":1},"depositGroup":"twoUnits","imageKeys":["sc2","abir"],"aliases":["Ідеальні вікна","Вікна та гладкі поверхні"]},"puzzi_sc2_abir":{"label":"Premium Clean","shortLabel":"Premium Clean","category":"Комплект","description":"Puzzi + SC 2 + робот ABIR · текстиль, кухня, ванна та вікна.","weekday":1700,"weekend":1800,"saturdaySunday":2900,"resources":{"puzzi":1,"sc2":1,"abir":1},"depositGroup":"general","imageKeys":["puzzi","sc2","abir"],"adminOnly":false,"aliases":["Premium Clean","Puzzi + SC 2 + робот","Puzzi + SC 2 + ABIR"]},"elite":{"label":"HOME RESET","shortLabel":"HOME RESET","category":"Комплект","description":"Повний комплект для дому: Jimmy — пилові кліщі й пов’язані алергени, Puzzi — текстиль, SC 2 — кухня та ванна, робот — вікна. У подарунок — аромадифузор VA HOME Entry.","weekday":2300,"weekend":2500,"saturdaySunday":3500,"resources":{"puzzi":1,"sc2":1,"jimmy":1,"abir":1},"depositGroup":"elite","imageKeys":["puzzi","sc2","jimmy","abir"],"aliases":["HOME RESET","HOME RESET · повний комплект","Весь дім за один вікенд","Весь дім · HOME RESET","Елітний стандарт чистоти"]}},"extras":{"premium_nozzles":{"label":"Насадки «Преміум» до SC 2","price":200,"requires":["sc2","combo","general","ideal_windows","elite","puzzi_sc2_abir"],"aliases":["Насадки «Преміум» до SC 2"]},"odour_zero":{"label":"Odour Zero","price":250,"aliases":["Odour Zero","Odour Zero · 250 мл"]},"neutralix":{"label":"Neutralix · 250 мл","price":200,"aliases":["Neutralix · концентрат","Neutralix"]},"shower_care":{"label":"Shower Care · 250 мл","price":250,"aliases":["Shower Care"],"volumeMl":250,"shortDescription":"Мильний і вапняний наліт у душовій, ванній та на сантехніці."},"soft_degreaser":{"label":"Soft Degreaser · 250 мл","price":250,"aliases":["Soft Degreaser"],"volumeMl":250,"shortDescription":"Жирові забруднення на кухонних і твердих поверхнях."},"grill_force":{"label":"Grill Force · 250 мл","price":250,"aliases":["Grill Force"],"volumeMl":250,"shortDescription":"Нагар і стійкий пригорілий жир у духовках, на грилях і решітках."},"scalex_pro":{"label":"Scalex Pro · 250 мл","price":250,"aliases":["Scalex Pro"],"volumeMl":250,"shortDescription":"Водний камінь, іржа та стійкі мінеральні відкладення."},"eco_clean":{"label":"Eco Clean · 250 мл","price":250,"aliases":["Eco Clean"],"volumeMl":250,"shortDescription":"Щоденні забруднення на сталі, склі, пластику та кераміці."},"carp_deta":{"label":"Плямовивідник Carp-Deta 30 мл","price":100,"volumeMl":30,"active":false,"legacy":true,"aliases":["Плямовивідник Carp-Deta 30 мл","Carp-Deta 30 мл","Carp-Deta"]},"spot_lifter":{"label":"VA SPOT FIX · 50 мл","price":100,"volumeMl":50,"shortDescription":"Універсальний плямовивідник для локальної обробки свіжих і змішаних забруднень. Жирні сліди · їжа · косметика · побутові плями.","aliases":["VA SPOT FIX · 50 мл","VA SPOT FIX","Універсальний плямовивідник · 50 мл","Універсальний плямовивідник","Chemspec Professional Spot Lifter","SPOT LIFTER","Spot Lifter"]},"stain_exit":{"label":"VA STAIN OX · 30 мл","price":100,"volumeMl":30,"shortDescription":"Для стійких органічних плям. Кава · чай · червоне вино · ягоди · натуральні фруктові соки.","aliases":["Плямовивідник від кави, вина та ягід · 30 мл","VA STAIN OX · 30 мл","VA STAIN OX","Для стійких кольорових плям · 30 мл","Засіб для стійких кольорових плям","Chemspec Stain Exit","Stain Exit","STAIN EXIT","Stain Ox"]},"glass_perfect":{"label":"Glass Perfect Care · 250 мл","price":150,"aliases":["Glass Perfect Care"],"volumeMl":250,"shortDescription":"Скло, дзеркала та глянцеві поверхні без розводів."}}},"deliveryZonesV2":{"policyVersion":2,"zones":[{"id":"green","maxKm":4,"amount":250},{"id":"lime","maxKm":6,"amount":300},{"id":"yellow","maxKm":8,"amount":350},{"id":"orange","maxKm":10,"amount":400},{"id":"red","maxKm":15,"amount":500}]},"deliveryPricing":{"local":250,"zones":[{"maxKm":15,"amount":350},{"maxKm":20,"amount":500},{"maxKm":30,"amount":700},{"maxKm":40,"amount":900}],"maxRouteKm":40,"distanceBasis":"route_one_way","localSettlements":["Полтава","Розсошенці","Щербані","Горбанівка"],"outsideZone":"agreement","fuel":{"petrolPerL":83,"lpgPerL":45,"consumptionL100":7,"tripMultiplier":4,"cityCars":[{"id":"vadym","label":"Passat CC","fuelType":"petrol","consumptionL100":11},{"id":"anna","label":"Fiesta","fuelType":"lpg","consumptionL100":10}]},"suburb":350,"baseOutside":350,"includedKm":15,"perKm":15,"maxOutsideKm":40}} as const;
export const DEFAULT_SLOTS=structuredClone(VACLEANER_CONFIG.slots);
export const DEFAULT_DELIVERY_FEE=Number(VACLEANER_CONFIG.deliveryFee);
export const DEFAULT_DELIVERY_PRICING=structuredClone(VACLEANER_CONFIG.deliveryPricing);
export const DEFAULT_DEPOSIT_RULES=structuredClone(VACLEANER_CONFIG.depositRules);
export const DEFAULT_CATALOG=structuredClone(VACLEANER_CONFIG.catalog);
export function dayNumber(value:string){const time=Date.parse(String(value||'').slice(0,10)+'T12:00:00Z');return Number.isFinite(time)?Math.floor(time/86400000):NaN}
export function slotIndex(date:string,window='morning'){const day=dayNumber(date);return Number.isFinite(day)?day*2+(window==='evening'?1:0):NaN}
export function rentalDays(startDate:string,returnDate:string,pickupWindow='morning',returnWindow='evening'){const start=dayNumber(startDate),finish=dayNumber(returnDate);if(!Number.isFinite(start)||!Number.isFinite(finish)||finish<start)return 0;const calendarDays=finish-start,pickupOrder=pickupWindow==='evening'?1:0,returnOrder=returnWindow==='evening'?1:0;return calendarDays===0?(returnOrder>pickupOrder?1:0):calendarDays+(returnOrder>pickupOrder?1:0)}
export function isWeekendTariffMoment(date:string,window='morning'){const time=Date.parse(String(date||'').slice(0,10)+'T12:00:00Z');if(!Number.isFinite(time))return false;const day=new Date(time).getUTCDay();return day===6||(day===5&&window==='evening')||(day===0&&window==='morning')}
export function paidDayMoments(startDate:string,returnDate:string,pickupWindow='morning',returnWindow='evening'){const count=rentalDays(startDate,returnDate,pickupWindow,returnWindow),start=dayNumber(startDate);if(!count||!Number.isFinite(start))return[];return Array.from({length:count},(_,index)=>{const d=new Date((start+index)*86400000+12*3600000).toISOString().slice(0,10);return{date:d,window:pickupWindow,weekend:isWeekendTariffMoment(d,pickupWindow)}})}
export function isWeekendDeposit(startDate:string,returnDate:string,pickupWindow='morning',returnWindow='evening'){const moments=paidDayMoments(startDate,returnDate,pickupWindow,returnWindow);return moments.length>=2&&moments.some(item=>item.weekend)}
export function rentalBase(product:any,startDate:string,returnDate:string,pickupWindow='morning',returnWindow='evening'){if(!product)return 0;const moments=paidDayMoments(startDate,returnDate,pickupWindow,returnWindow);if(!moments.length)return 0;if(moments.length===2&&moments.every(item=>item.weekend)&&Number(product.saturdaySunday)>0)return Number(product.saturdaySunday);return moments.reduce((sum,item)=>sum+(Number(item.weekend?product.weekend:product.weekday)||0),0)}
export function periodsOverlap(aStartDate:string,aReturnDate:string,aPickupWindow='morning',aReturnWindow='evening',bStartDate:string,bReturnDate:string,bPickupWindow='morning',bReturnWindow='evening'){const a0=slotIndex(aStartDate,aPickupWindow),a1=slotIndex(aReturnDate,aReturnWindow),b0=slotIndex(bStartDate,bPickupWindow),b1=slotIndex(bReturnDate,bReturnWindow);if(![a0,a1,b0,b1].every(Number.isFinite))return false;return a0<b1&&a1>b0}

// Booking timestamps are stored as UTC-encoded business clock values (not converted
// instants). Compare them on the same axis as configured local clock slots.
// Tariffs and selected morning/evening labels deliberately remain unchanged.
export function exactClock(date,time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time))) return NaN;
  return Date.parse(date+'T'+time+':00.000Z');
}
export function exactBookingBounds(row,slots) {
  const start = row.start_at != null ? Date.parse(row.start_at) :
    exactClock(row.start_date,row.extras?.pickup_time || (row.pickup_window==='evening'?slots.eveningStart:slots.morningStart));
  const end = row.end_at != null ? Date.parse(row.end_at) :
    exactClock(row.return_date,row.extras?.return_time || (row.return_window==='evening'?slots.eveningEnd:slots.morningEnd));
  return [start,end];
}
// Convert a real instant to the same Kyiv business-clock axis used by SQL.
// Use an explicit time zone rather than the device or server's local zone.
let exactBusinessClockFormatter;
export function exactBusinessNow(now=Date.now()) {
  exactBusinessClockFormatter ||= new Intl.DateTimeFormat('en-GB',{
    timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  });
  const fields=Object.fromEntries(exactBusinessClockFormatter.formatToParts(new Date(now)).map(part=>[part.type,part.value]));
  return Date.UTC(Number(fields.year),Number(fields.month)-1,Number(fields.day),
    Number(fields.hour),Number(fields.minute),Number(fields.second),new Date(now).getUTCMilliseconds());
}
export function peakReservedExact(bookings,code,start,end,slots,nowExact=exactBusinessNow()) {
  if (!Number.isFinite(start)||!Number.isFinite(end)||end<=start) return Infinity;
  const changes = new Map();
  const add=(time,delta)=>changes.set(time,(changes.get(time)||0)+delta);
  for(const row of bookings) {
    const matching=(row.vacleaner_booking_resources||[]).filter(r=>r.resource_code===code);
    if(!matching.length) continue;
    if(matching.some(r=>!Number.isInteger(Number(r.quantity))||Number(r.quantity)<=0)) return Infinity;
    const qty=matching.reduce((sum,r)=>sum+Number(r.quantity),0);
    const [a,scheduledEnd]=exactBookingBounds(row,slots);
    if(!Number.isFinite(a)||!Number.isFinite(scheduledEnd)||scheduledEnd<=a) return Infinity;
    // A delayed physical return never creates fictitious free stock.
    const b=row.status==='issued'&&scheduledEnd<=nowExact?Infinity:scheduledEnd;
    if(a>=end||b<=start) continue;
    add(Math.max(a,start),qty);
    add(Math.min(b,end),-qty);
  }
  let used=0,peak=0;
  for(const [,delta] of [...changes].sort((a,b)=>a[0]-b[0])) { used+=delta; peak=Math.max(peak,used); }
  return peak;
}
export function exactSlotBounds(date,window,slots) {
  return window==='evening' ? [exactClock(date,slots.eveningStart),exactClock(date,slots.eveningEnd)] :
    [exactClock(date,slots.morningStart),exactClock(date,slots.morningEnd)];
}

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

// Booking actions send only the street address to the internal resolver.
export async function resolveConfirmedDeliveryRoute(url, key, address) {
  if (!address) return null;
  try {
    const response = await fetch(`${url}/functions/v1/vacleaner-address-v1`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ action: "confirmed_house_route", address }),
      signal: AbortSignal.timeout(14500),
    });
    if (!response.ok) return null;
    return (await response.json())?.route ?? null;
  } catch {
    return null;
  }
}
