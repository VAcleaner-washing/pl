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
export function peakReservedExact(bookings,code,start,end,slots) {
  if (!Number.isFinite(start)||!Number.isFinite(end)||end<=start) return Infinity;
  const changes = new Map();
  const add=(time,delta)=>changes.set(time,(changes.get(time)||0)+delta);
  for(const row of bookings) {
    const matching=(row.vacleaner_booking_resources||[]).filter(r=>r.resource_code===code);
    if(!matching.length) continue;
    if(matching.some(r=>!Number.isInteger(Number(r.quantity))||Number(r.quantity)<=0)) return Infinity;
    const qty=matching.reduce((sum,r)=>sum+Number(r.quantity),0);
    const [a,b]=exactBookingBounds(row,slots);
    if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a) return Infinity;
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
