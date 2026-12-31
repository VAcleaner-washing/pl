"""Real Operations and public package cards: keep an amount and грн together.

Read-only, network-isolated Playwright test on built artifacts. Test zero and
received deposits through actual issue controls; never click submit. Verify
package price and tariff breakdown, including edited catalog rates.
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from admin_entrypoint_finance_qa import pages_server
from admin_idle_qa import fixtures, navigate
import e2e_smoke as smoke

WIDTHS = {320: 568, 390: 664, 440: 894, 1440: 900}
MONEY_RANGES = r"""nodes => {
  const result = [];
  for (const el of nodes) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; n = walker.nextNode();) {
      for (const match of n.textContent.matchAll(/(?<!\d)(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)[ \u00a0\u202f]+грн/g)) {
        const range = new Range();
        range.setStart(n, match.index);
        range.setEnd(n, match.index + match[0].length);
        const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
        const parent = el.getBoundingClientRect();
        result.push({
          amount: match[0],
          text: el.textContent,
          lines: new Set(rects.map(r => Math.round(r.y))).size,
          fits: rects.length > 0 && rects.every(r => r.left >= parent.left - 1 && r.right <= parent.right + 1),
        });
      }
    }
  }
  return result;
}"""


def assert_amounts(entries, case, failures):
    assert entries, f'{case}: no rendered amounts found'
    for amount in entries:
        if amount['lines'] != 1 or not amount['fits']:
            failures.append({'case': case, **amount})


def capture(page, el, target):
    el.scroll_into_view_if_needed()
    el.screenshot(path=str(target), animations='disabled', timeout=10000)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', default='dist')
    parser.add_argument('--browser', choices=['chromium', 'webkit'], default='chromium')
    parser.add_argument('--widths', default='320,390,440,1440')
    parser.add_argument('--artifacts', required=True)
    parser.add_argument('--report-only', action='store_true')
    a = parser.parse_args()
    config = json.loads((smoke.PROJECT_ROOT / 'config/vacleaner.json').read_text())
    output = Path(a.artifacts)
    output.mkdir(parents=True, exist_ok=True)
    failures = []
    evidence = []
    with pages_server(Path(a.root).resolve()) as base, sync_playwright() as pw:
        opts = {'headless': True}
        if a.browser == 'chromium':
            opts['args'] = ['--no-sandbox', '--disable-dev-shm-usage']
        if binary := os.environ.get('PLAYWRIGHT_' + a.browser.upper() + '_EXECUTABLE'):
            opts['executable_path'] = binary
        browser = getattr(pw, a.browser).launch(**opts)
        for width in map(int, a.widths.split(',')):
            ctx = browser.new_context(viewport={'width': width, 'height': WIDTHS[width]}, service_workers='block',
                                      device_scale_factor=1, timezone_id='Europe/Kyiv')
            ctx.add_init_script(smoke.session_script() + ("Object.defineProperty(navigator,'standalone',{value:true});" if width < 900 else ''))
            forbidden = []
            api = fixtures(config, 7, 7, forbidden)
            smoke.install_routes(ctx, base, api)
            page = ctx.new_page()
            page.set_default_timeout(8000)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(base + '/admin/bronuvannia/')
            expect(page.locator('html')).to_have_attribute('data-admin-ui', 'operations')
            page.wait_for_selector('#view .booking-card,#view .upcoming-row')
            navigate(page, 'bookings')
            filter_ = page.locator('#view .booking-toolbar [data-filter="all"]')
            if not filter_.is_visible():
                page.get_by_role('button', name='Фільтри', exact=True).click()
            filter_.click()
            b = api.bookings[3]
            card = page.locator(f'.booking-card[data-id="{b["id"]}"]')
            expect(card).to_be_visible()
            issue = card.locator('[data-action="issue"]')
            if not issue.is_visible():
                card.locator('.booking-row-head').click()
                issue = page.locator('.detail [data-action="issue"]:visible')
            issue.first.click()
            form = page.locator('#issueForm')
            expect(form).to_be_visible()
            amounts = form.locator('.issue-only-live > div:not(.balance) strong')
            summary = form.locator('.modal-summary')
            expect(amounts).to_have_count(3)
            for name, deposit in [('unreceived', None), ('received', '2500')]:
                if deposit is not None:
                    form.locator('input[name="depositAmount"]').fill(deposit)
                    form.locator('input[name="depositPaid"]').check()
                    expect(amounts.last).to_have_text(re.compile(r'2\s500\sгрн'))
                # Read exact rendered nodes, not just computed white-space.
                data = amounts.evaluate_all(MONEY_RANGES)
                assert len(data) == 3, data
                case = f'{width}-issue-{name}'
                assert_amounts(data, case, failures)
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                capture(page, summary, output / (case + '.png'))
                evidence.append({'case': case, 'amounts': data})
                print(case, [(x['amount'], x['lines'], x['fits']) for x in data], flush=True)
            assert not forbidden, forbidden
            assert not errors, errors
            ctx.close()

            # Use the normal public route; preserve copy/prices and inspect line boxes.
            live_config = copy.deepcopy(config)
            live_config['catalog']['products']['puzzi_sc2_abir'].update(weekday=1750, weekend=1850, saturdaySunday=2950)
            for rate_case, catalog in [('default', config), ('live-edited', live_config)]:
                ctx = browser.new_context(viewport={'width': width, 'height': WIDTHS[width]}, service_workers='block',
                                          is_mobile=width <= 620, has_touch=width <= 620)
                smoke.install_routes(ctx, base, smoke.make_api_handler(catalog))
                page = ctx.new_page()
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto(base + '/komplekty/', wait_until='networkidle')
                expect(page.locator('html')).to_have_attribute('data-vacleaner-hydrated', '1')
                premium = page.locator('.package-page-grid article:has(a[href*="product=puzzi_sc2_abir"])')
                expect(premium).to_have_count(1)
                if rate_case == 'live-edited':
                    expect(premium.locator('.package-value')).to_contain_text(re.compile(r'2\s950\sгрн'))
                else:
                    expect(premium.locator('.package-value')).to_contain_text(re.compile(r'2\s900\sгрн'))
                rates = page.locator('.package-page-grid .package-price strong,.package-page-grid .package-value')
                data = rates.evaluate_all(MONEY_RANGES)
                case = f'{width}-packages-{rate_case}'
                assert len(data) >= 15, (case, data)
                assert_amounts(data, case, failures)
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                evidence.append({'case': case, 'amounts': data})
                print(case, 'amounts:', len(data), 'split:', [x['amount'] for x in data if x['lines'] != 1 or not x['fits']], flush=True)
                if rate_case == 'default':
                    for code in ('combo', 'general'):
                        capture(page, page.locator(f'.package-page-grid article:has(a[href*="product={code}"])').first,
                                output / (case + '-' + code + '.png'))
                else:
                    capture(page, premium, output / (case + '-premium.png'))
                assert not errors, errors
                ctx.close()
        browser.close()
    (output / 'result.json').write_text(json.dumps({'evidence': evidence, 'failures': failures}, ensure_ascii=False, indent=2))
    print('R7 layout:', len(evidence), 'states;', len(failures), 'split/clipped amounts', flush=True)
    if failures and not a.report_only:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
