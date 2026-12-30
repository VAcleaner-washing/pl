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
  const showMessage = (message, state) => {
    status.textContent = message;
    status.dataset.state = state;
    delete status.dataset.zone;
  };
  const showQuote = quote => {
    const heading = document.createElement('span');
    heading.className = 'delivery-result-zone';
    heading.textContent = [labels[quote.zone], quote.routeKm.toLocaleString('uk-UA') + ' км'].join(' · ');
    const price = document.createElement('strong');
    price.textContent = format(quote.amount);
    const description = document.createElement('span');
    description.className = 'delivery-result-service';
    description.textContent = 'Привезти й забрати';
    status.replaceChildren(heading, price, description);
    status.dataset.zone = quote.zone;
    status.dataset.state = 'confirmed';
  };
  const addZone = (body, id, name, distance, amounts) => {
    const row = body.insertRow();
    row.dataset.zone = id;
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.className = 'delivery-zone-name';
    const label = document.createElement('span');
    label.className = 'delivery-zone-label';
    label.textContent = name;
    const km = document.createElement('span');
    km.className = 'delivery-zone-distance';
    km.textContent = distance;
    heading.append(label, km);
    row.append(heading);
    for (const amount of amounts) {
      const cell = row.insertCell();
      cell.textContent = amount;
    }
    if (id === 'far') row.cells[1].colSpan = 2;
  };
  address.addEventListener('input', () => {
    request?.abort();
    showMessage('', 'idle');
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    request?.abort();
    const current = new AbortController();
    request = current;
    showMessage('Розраховуємо…', 'loading');
    try {
      const response = await fetch(root + 'vacleaner-booking-v5', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delivery_quote', deliveryAddress: address.value.trim() }),
        signal: current.signal,
      });
      const { deliveryQuote: quote } = response.ok ? await response.json() : {};
      if (current.signal.aborted) return;
      if (quote && Number.isFinite(quote.amount)) showQuote(quote);
      else showMessage(pending, 'pending');
    } catch {
      if (!current.signal.aborted) showMessage(pending, 'pending');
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
      addZone(body, zone.id, labels[zone.id], previous ? '> ' + previous + '–' + zone.maxKm : '≤ ' + zone.maxKm,
        [format(zone.amount), format(Math.round(zone.amount / 2))]);
      previous = zone.maxKm;
    }
    addZone(body, 'far', 'Далека', '> ' + previous, ['За погодженням']);
    table.hidden = false;
    // The illustration uses fixed measured road-distance contours. If a manager
    // changes a distance boundary, keep the live table and hide the outdated map.
    const mapBounds = [['green', 4], ['lime', 6], ['yellow', 8], ['orange', 10], ['red', 15]];
    map.hidden = policy.zones.length !== mapBounds.length ||
      !mapBounds.every(([id, maxKm], i) => policy.zones[i]?.id === id &&
        policy.zones[i]?.maxKm === maxKm);
  }).catch(() => { showMessage(pending, 'pending'); });
})();
