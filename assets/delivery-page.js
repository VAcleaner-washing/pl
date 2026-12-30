(() => {
  'use strict';
  const form = document.querySelector('#delivery-check');
  const status = document.querySelector('#delivery-check-status');
  const table = document.querySelector('#delivery-zone-grid');
  const map = document.querySelector('#delivery-map');
  if (!form || !status || !table || !map) return;
  const root = 'https://yweluzclearwrazdkahu.supabase.co/functions/v1/';
  const labels = { green: 'Зелена', lime: 'Салатова', yellow: 'Жовта', orange: 'Помаранчева', red: 'Червона' };
  const format = amount => amount.toLocaleString('uk-UA') + ' грн';
  const pending = 'Узгодимо вартість доставки до передоплати.';
  const address = form.elements.address;
  let request;
  address.addEventListener('input', () => {
    request?.abort();
    status.textContent = '';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    request?.abort();
    const current = new AbortController();
    request = current;
    status.textContent = 'Розраховуємо…';
    try {
      const response = await fetch(root + 'vacleaner-booking-v5', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delivery_quote', deliveryAddress: address.value.trim() }),
        signal: current.signal,
      });
      const { deliveryQuote: quote } = response.ok ? await response.json() : {};
      if (current.signal.aborted) return;
      status.textContent = quote && Number.isFinite(quote.amount)
        ? [labels[quote.zone], quote.routeKm.toLocaleString('uk-UA') + ' км', format(quote.amount)].join(' · ')
        : pending;
    } catch {
      if (!current.signal.aborted) status.textContent = pending;
    }
  });
  fetch(root + 'vacleaner-settings', { cache: 'no-store' }).then(response => response.ok ? response.json() : null).then(settings => {
    const policy = settings?.deliveryPolicy;
    if (policy?.policyVersion !== 2) return;
    form.hidden = false;
    if (!Array.isArray(policy.zones)) return;
    const body = table.tBodies[0];
    let previous = 0;
    for (const zone of policy.zones) {
      const row = body.insertRow();
      for (const value of [labels[zone.id], previous ? '> ' + previous + ' – ' + zone.maxKm : '≤ ' + zone.maxKm,
        format(zone.amount), format(Math.round(zone.amount / 2))]) row.insertCell().textContent = value;
      previous = zone.maxKm;
    }
    const far = body.insertRow();
    for (const value of ['Далека', '> ' + previous, 'За погодженням', 'За погодженням']) far.insertCell().textContent = value;
    table.hidden = false;
    // The illustration uses fixed measured road-distance contours. If a manager
    // changes a distance boundary, keep the live table and hide the outdated map.
    const mapBounds = [['green', 4], ['lime', 6], ['yellow', 8], ['orange', 10], ['red', 15]];
    map.hidden = policy.zones.length !== mapBounds.length ||
      !mapBounds.every(([id, maxKm], i) => policy.zones[i]?.id === id &&
        policy.zones[i]?.maxKm === maxKm);
  }).catch(() => { status.textContent = pending; });
})();
