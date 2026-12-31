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
