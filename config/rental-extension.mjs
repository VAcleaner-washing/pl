// Extension pricing is incremental. The issued booking is the authority for
// every already agreed amount; only newly added paid-day moments use today's
// per-day catalog. Do not re-bundle a previously sold weekend or re-spend a
// fixed promotion, a manual fixed adjustment, or a referral reward.
export function rentalExtensionQuote(booking, product, returnDate, returnWindow) {
  const whole = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  const oldBase = booking?.base_amount, oldTotal = booking?.total_amount;
  if (!whole(oldBase) || !whole(oldTotal) || oldTotal < oldBase || !product) return null;
  const pickupWindow = booking.pickup_window === 'evening' ? 'evening' : 'morning';
  const oldWindow = booking.return_window === 'morning' ? 'morning' : 'evening';
  const oldDays = paidDayMoments(booking.start_date, booking.return_date, pickupWindow, oldWindow);
  const newDays = paidDayMoments(booking.start_date, returnDate, pickupWindow, returnWindow);
  if (!oldDays.length || newDays.length < oldDays.length || newDays.length > 14 ||
      (booking.rental_days != null && Number(booking.rental_days) !== oldDays.length)) return null;
  const extras = booking.extras || {}, discount = extras.discount || {};
  const gross = extras.base_before_discount, discountAmount = discount.amount;
  if ((gross != null && (!whole(gross) || gross < oldBase)) ||
      (discountAmount != null && !whole(discountAmount)) ||
      (gross != null && discountAmount != null && gross - oldBase !== discountAmount)) return null;
  const oldGross = gross ?? oldBase + (discountAmount ?? 0), oldDiscount = oldGross - oldBase;
  const source = discount.source;
  const percentAllowed = oldDiscount > 0 && ['loyalty','loyalty_referral','promo','manual'].includes(source) &&
    discount.type !== 'fixed' && !(source === 'promo' && extras.promo?.discount_type === 'fixed') &&
    !(source === 'manual' && extras.manual_discount?.type === 'fixed');
  const percent = percentAllowed && typeof discount.percent === 'number' &&
    Number.isFinite(discount.percent) && discount.percent > 0 && discount.percent <= 100 ? discount.percent : 0;
  const addedDays = newDays.slice(oldDays.length).map(moment => ({
    date: moment.date, window: moment.window, weekend: moment.weekend,
    rate: product[moment.weekend ? 'weekend' : 'weekday'],
  }));
  if (addedDays.some(day => !whole(day.rate))) return null;
  const addedGross = addedDays.reduce((sum, day) => sum + day.rate, 0);
  const addedDiscount = Math.min(addedGross, Math.round(addedGross * percent / 100));
  const added = addedGross - addedDiscount;
  const newBase = oldBase + added, newTotal = oldTotal + added, newGross = oldGross + addedGross;
  if (![newBase,newTotal,newGross].every(whole)) return null;
  return {oldBase,oldTotal,oldGross,oldDiscount,addedDays,addedGross,addedDiscount,added,
    newBase,newTotal,newGross,discountAmount:oldDiscount+addedDiscount,percent,days:newDays.length};
}
