"""Render shipped admin HTML using GitHub Pages extensionless-file precedence.

This deliberately loads every production asset instead of injecting fixture CSS.
All backend calls are mocked; finance forms are opened but never submitted.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import threading
from contextlib import contextmanager
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
import e2e_smoke as smoke


class PagesHandler(smoke.QuietStaticHandler):
    def do_GET(self):
        # Pages resolves the old .html export before the directory at this URL.
        if urlsplit(self.path).path == '/admin/bronuvannia':
            self.path = self.path.replace('/admin/bronuvannia', '/admin/bronuvannia.html', 1)
        super().do_GET()


@contextmanager
def pages_server(root):
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(PagesHandler, directory=str(root)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{server.server_port}'
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def fixtures(*, include_actual_delivery=False):
    puzzi = smoke.booking('00000000-0000-4000-8000-000000000081', 'VAC-ROUTE-PUZZI', 'issued', 0, 1)
    puzzi.update(base_amount=800, total_amount=800)
    combo = smoke.booking('00000000-0000-4000-8000-000000000082', 'VAC-ROUTE-COMBO', 'issued', 0, 1, 'combo', 'Puzzi + SC 2')
    combo.update(base_amount=1200, total_amount=1200, prepayment_amount=0, prepayment_paid=False, deposit_amount=1400)
    if not include_actual_delivery:
        return [puzzi, combo]
    actual = smoke.booking('00000000-0000-4000-8000-000000000083', 'VAC-ROUTE-ACTUAL', 'issued', 0, 1)
    # This delivery scenario belongs to a different synthetic customer.
    # Preserve the original two-booking client history in mobile_forms_qa.
    actual.update(fulfillment='delivery', delivery_amount=250, total_amount=950,
                  customer_phone='+380951111112', customer_name='Тестовий клієнт доставки',
                  customer_telegram='@test_delivery_client')
    actual['extras']['delivery'] = {'outbound_method':'delivery','return_method':'pickup','legs':2,'factor':1,'round_trip_amount':250,'amount':250,'trip_multiplier':4,'zone':'local'}
    return [puzzi, combo, actual]


def api_handler(config, *, include_actual_delivery=False):
    bookings = fixtures(include_actual_delivery=include_actual_delivery)
    smoke.BOOKINGS = bookings
    fallback = smoke.make_api_handler(config)

    def handle(route):
        if '/functions/v1/vacleaner-admin-bookings-v4' in route.request.url:
            payload = route.request.post_data_json or {}
            # Fail if this render-only regression accidentally submits data.
            action = payload.get('action')
            if action not in {'list', 'calendar', 'clients', 'referrals_expiring', 'audit_log', 'lookup_customer'}:
                raise AssertionError(f'Unexpected backend action: {payload.get("action")}')
            body = {'list': {'bookings': bookings}, 'calendar': {'days': smoke.calendar_days()}, 'clients': {'customers': []}, 'referrals_expiring': {'referrals': []}, 'audit_log': {'entries': []}, 'lookup_customer': {'customer': None}}[action]
            route.fulfill(status=200, content_type='application/json', body=json.dumps(body))
        else:
            fallback(route)
    return handle


def aligned_rows(locator):
    return locator.evaluate_all('''rows => rows.map(row => {
      const label = row.querySelector(':scope > span')?.getBoundingClientRect();
      const amount = row.querySelector(':scope > strong, :scope > b')?.getBoundingClientRect();
      return label && amount ? {labelRight:label.right, labelBottom:label.bottom, amountTop:amount.top, amountLeft:amount.left, amountRight:amount.right} : null;
    }).filter(Boolean)''')


def exercise(page, checks, label):
    # The approved mobile home opens Upcoming first; navigate using its real tab.
    mobile_bookings = page.locator('.mobile-nav button[data-mobile-view="bookings"]')
    if mobile_bookings.is_visible():
        mobile_bookings.click()
    page.wait_for_selector('.booking-card')
    checks.check(bool(re.search(r'\bv43-prod\b', page.locator('html').get_attribute('class') or '')), f'{label}: canonical admin shell')
    checks.check(page.locator('link[href*="admin-v436.css"]').count() == 1 and page.locator('script[src*="admin-v437.js"]').count() == 1, f'{label}: shipped finance assets loaded')
    card = page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000081"]')
    finance = card.locator('.booking-finance')
    expect(finance.locator('.booking-finance-received-breakdown')).to_contain_text('Передоплата')
    checks.check(smoke.normalized_text(finance.locator('.booking-finance-received-summary > strong').inner_text()) == '1 200 грн', f'{label}: received 1200 preserved')
    checks.check(smoke.normalized_text(finance.locator('em > strong').inner_text()) == '400 грн', f'{label}: preliminary refund 400 preserved')
    checks.check(not finance.locator('.booking-deposit-state').is_visible() and not finance.locator('.booking-finance-received-legacy').is_visible(), f'{label}: paid deposit and legacy receipt are not duplicated')
    axis = aligned_rows(finance.locator(':scope > .booking-finance-expenses, :scope > .booking-finance-received-summary, :scope > em'))
    # Mobile intentionally stacks the expense headline; received/refund use rows.
    checks.check(len(axis) == 3 and all(x['labelRight'] <= x['amountLeft'] + 1 or x['labelBottom'] <= x['amountTop'] + 1 for x in axis) and max(x['amountRight'] for x in axis)-min(x['amountRight'] for x in axis) <= 2, f'{label}: booking finance labels do not overlap and amounts align')
    if page.locator('.toast').count():
        expect(page.locator('.toast').last).not_to_be_visible(timeout=5000)
    finance.evaluate("el => el.scrollIntoView({block:'center'})")
    checks.screenshot(page, f'{label}-bookings.png')
    finance.screenshot(path=str(checks.artifacts/f'{label}-booking-finance.png'))

    combo = page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000082"]')
    for action, title in [('finance', 'Попередній розрахунок'), ('complete', 'Закриття оренди')]:
        button = combo.locator(f'[data-action="{action}"]')
        if not button.is_visible():
            combo.locator('.booking-row-head').click()
            button = page.locator(f'.detail [data-action="{action}"]')
        button.click()
        form = page.locator('#financeForm')
        expect(form).to_be_visible()
        checks.check(page.get_by_role('heading', name=title, exact=True).is_visible(), f'{label}: {title} opens')
        actual_controls = form.locator('.actual-delivery-control')
        if action == 'complete':
            checks.check(actual_controls.count()==1 and not form.locator('[name="actualDeliveryOutbound"]').is_checked() and not form.locator('[name="actualDeliveryReturn"]').is_checked(), f'{label}: self-pickup starts with both directions unchecked')
            checks.check(actual_controls.evaluate("el=>el.closest('.modal-section')!==null && !el.closest('.modal-summary')"),f'{label}: actual controls belong to factual data, not the finance summary')
        else:
            checks.check(actual_controls.count()==0, f'{label}: preliminary finance is not changed by the actual-close editor')
        rows = aligned_rows(form.locator('.finance-flow-group > div:not(.finance-flow-title)'))
        checks.check(len(rows) >= 7 and all(x['labelRight'] <= x['amountLeft'] + 1 for x in rows), f'{label}/{action}: all finance labels have separate amount columns')
        checks.check(bool(rows) and max(x['amountRight'] for x in rows)-min(x['amountRight'] for x in rows) <= 2, f'{label}/{action}: amounts share right edge')
        checks.check(smoke.normalized_text(form.locator('.received-total > strong').inner_text()) == '1 400 грн' and smoke.normalized_text(form.locator('.expenses-total > strong').inner_text()) == '1 200 грн' and smoke.normalized_text(form.locator('.finance-flow-final > strong').inner_text()) == '200 грн', f'{label}/{action}: received, expenses and refund preserved')
        helper = form.locator('.finance-flow-received > div:not(.received-total) span > small')
        checks.check(helper.evaluate("el => getComputedStyle(el).display === 'block'"), f'{label}/{action}: deposit explanation occupies separate line')
        checks.check(smoke.no_horizontal_overflow(page), f'{label}/{action}: no horizontal overflow')
        form.locator('.finance-flow-final').scroll_into_view_if_needed()
        result_visible = form.locator('.finance-flow-final').evaluate('''el => {
          const result = el.getBoundingClientRect(), footer = el.closest('form').querySelector('footer').getBoundingClientRect();
          const header = el.closest('form').querySelector('header').getBoundingClientRect();
          return result.top >= header.bottom - 1 && result.bottom <= footer.top + 1;
        }''')
        checks.check(result_visible, f'{label}/{action}: full settlement result scrolls clear of fixed header/footer')
        checks.screenshot(page, f'{label}-{action}.png')
        footer = form.locator(':scope > footer')
        footer.get_by_role('button', name='Назад' if action == 'complete' else 'Закрити', exact=True).click()
        expect(form).not_to_be_attached()
        if page.locator('.detail').count():
            page.locator('.detail .back').click()
            combo = page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000082"]')

    # Separate two-leg delivery fixture, no writes: exercise the exact close form.
    actual = page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000083"]')
    button = actual.locator('[data-action="complete"]')
    if not button.is_visible():
        actual.locator('.booking-row-head').click()
        button = page.locator('.detail [data-action="complete"]')
    button.click()
    form = page.locator('#financeForm')
    expect(form).to_be_visible()
    outbound = form.locator('[name="actualDeliveryOutbound"]')
    back = form.locator('[name="actualDeliveryReturn"]')
    checks.check(outbound.is_checked() and back.is_checked(),f'{label}: two-leg booking preselects both directions')
    for out, ret, delivery, refund in [(True,True,250,250),(True,False,125,375),(False,True,125,375),(False,False,0,500),(True,True,250,250)]:
        outbound.set_checked(out)
        back.set_checked(ret)
        checks.check(smoke.normalized_text(form.locator('#actualDeliveryAmount').inner_text()) == f'{delivery} грн' and smoke.normalized_text(form.locator('.finance-flow-final > strong').inner_text()) == f'{refund} грн',f'{label}: actual directions {out}/{ret} update price and refund')
    confirmation = form.locator('[name="settlementCompleted"]')
    # The amount attestation must be invalidated even when only the actual
    # direction changes at the same price, and when refund flips into due.
    confirmation.check()
    expect(confirmation).to_be_checked()
    back.uncheck()
    expect(confirmation).not_to_be_checked()
    expect(form.locator('#settlementCheckLabel')).to_contain_text('375 грн')
    confirmation.check()
    outbound.uncheck()
    expect(confirmation).not_to_be_checked()
    expect(form.locator('#settlementCheckLabel')).to_contain_text('500 грн')
    outbound.check()
    confirmation.check()
    outbound.uncheck()
    back.check()
    expect(confirmation).not_to_be_checked()
    expect(form.locator('#settlementCheckLabel')).to_contain_text('375 грн')
    confirmation.check()
    charge = form.locator('[name="manualChargeAmount"]')
    charge.fill('500')
    expect(confirmation).not_to_be_checked()
    expect(form.locator('#settlementCheckLabel')).to_contain_text('доплатив')
    charge.fill('')
    outbound.check()
    back.check()
    checks.check(smoke.normalized_text(form.locator('.finance-flow-final > strong').inner_text()) == '250 грн',f'{label}: changing facts invalidates confirmation and restores original amount')
    checks.check(smoke.no_horizontal_overflow(page),f'{label}: actual delivery options fit without horizontal overflow')
    form.locator('.actual-delivery-control').scroll_into_view_if_needed()
    checks.screenshot(page, f'{label}-actual-delivery.png')
    form.locator(':scope > footer').get_by_role('button',name='Назад',exact=True).click()
    expect(form).not_to_be_attached()



def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', default='dist')
    parser.add_argument('--artifacts', default='admin-entrypoint-test-results')
    parser.add_argument('--widths', default='320,390,430,768,1024,1280,1440,1648,1920')
    parser.add_argument('--routes', default='/admin/bronuvannia,/admin/bronuvannia/,/admin/bronuvannia.html')
    args = parser.parse_args()
    checks = smoke.Checks(Path(args.artifacts).resolve())
    config = json.loads((smoke.PROJECT_ROOT / 'config/vacleaner.json').read_text())
    with pages_server(Path(args.root).resolve()) as base, sync_playwright() as p:
        options = {'headless': True, 'args': ['--no-sandbox']}
        if os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):
            options['executable_path'] = os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']
        browser = p.chromium.launch(**options)
        for width in map(int, args.widths.split(',')):
            for number, route in enumerate(args.routes.split(',')):
                label = f'{width}-route-{number}'
                context = browser.new_context(viewport={'width': width, 'height': 1000}, service_workers='block')
                context.add_init_script(smoke.session_script())
                smoke.install_routes(context, base, api_handler(config, include_actual_delivery=True))
                page = context.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                try:
                    page.goto(base+route+'?entrypoint=qa#bookings', wait_until='networkidle')
                    checks.check(page.url == base+route+'?entrypoint=qa#bookings', f'{label}: URL, query and hash preserved')
                    exercise(page, checks, label)
                    checks.check(not errors, f'{label}: no runtime errors {errors}')
                except Exception as exc:
                    checks.check(False, f'{label}: {exc}')
                    checks.capture_failure(page, label)
                finally:
                    context.close()
        browser.close()
    checks.artifacts.mkdir(parents=True, exist_ok=True)
    result = {'passed': checks.passed, 'failed': checks.failed, 'status': 'failed' if checks.failed else 'passed'}
    (checks.artifacts/'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps(result, ensure_ascii=False))
    return int(bool(checks.failed))


if __name__ == '__main__':
    raise SystemExit(main())
