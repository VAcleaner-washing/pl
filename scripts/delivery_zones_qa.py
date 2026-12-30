"""Exercise the staged delivery policy in the shipped Pages tree with intercepted APIs."""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

import admin_idle_qa as idle
import e2e_smoke as smoke
from admin_entrypoint_finance_qa import pages_server


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--browser', required=True, choices=['chromium', 'webkit'])
    parser.add_argument('--artifacts', required=True, type=Path)
    args = parser.parse_args()
    args.artifacts.mkdir(parents=True, exist_ok=True)
    config = json.loads((smoke.PROJECT_ROOT / 'config/vacleaner.json').read_text())
    policy = config['deliveryZonesV2']
    active_policy = [policy]
    forbidden = []
    fixture = idle.fixtures(config, 21, 7, forbidden)
    with pages_server(args.root.resolve()) as base, sync_playwright() as pw:
        options = {}
        if args.browser == 'chromium' and os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):
            options['executable_path'] = os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']
        browser = getattr(pw, args.browser).launch(**options)

        def intercept(route):
            request = route.request
            url = urlsplit(request.url)
            if request.url.startswith(base + '/'):
                return route.continue_()
            if url.scheme + '://' + url.netloc != smoke.SUPABASE_HOST:
                return route.abort()
            headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
                       'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'}
            if request.method == 'OPTIONS':
                return route.fulfill(status=204, headers=headers)
            if url.path.endswith('/vacleaner-settings'):
                if request.method == 'POST':
                    payload = request.post_data_json
                    assert set(payload) == {'deliveryZonesV2'}
                    return route.fulfill(json={'deliveryPolicy': payload['deliveryZonesV2']}, headers=headers)
                return route.fulfill(json={
                    'deliveryPolicy': active_policy[0], 'deliveryPricing': config['deliveryPricing'],
                    'settingsScope': 'admin', 'slots': config['slots'], 'catalog': config['catalog'],
                    'depositRules': config['depositRules'],
                }, headers=headers)
            if url.path.endswith('/vacleaner-booking-v5'):
                payload = request.post_data_json
                assert set(payload) == {'action', 'deliveryAddress'} and payload['action'] == 'delivery_quote'
                quote = {'zone': 'yellow', 'amount': 350, 'routeKm': 6.5} if payload['deliveryAddress'].endswith(', 81') else {'amount': None}
                return route.fulfill(json={'deliveryQuote': quote}, headers=headers)
            return fixture(route)

        for width, height in [(440, 894), (1440, 1000)]:
            context = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
            context.add_init_script(smoke.session_script())
            context.route('**/*', intercept)
            page = context.new_page()
            page.goto(base + '/dostavka/')
            screen = args.artifacts / f'{args.browser}-delivery-{width}'
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
            map_section = page.locator('#delivery-map')
            expect(map_section).to_be_visible()
            map_image = map_section.locator('img')
            map_image.scroll_into_view_if_needed()
            page.wait_for_function("document.querySelector('#delivery-map img').complete && document.querySelector('#delivery-map img').naturalWidth === 1920")
            assert map_image.evaluate('(img) => img.getBoundingClientRect().width <= window.innerWidth')
            map_section.screenshot(path=str(screen) + '-map.png')
            # A changed boundary must retain the current tariff table, but not
            # present the old measured illustration as representing the new grid.
            active_policy[0] = {**policy, 'zones': [{**zone, 'maxKm': 3.9} if n == 0 else zone
                                                    for n, zone in enumerate(policy['zones'])]}
            page.reload()
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            expect(page.locator('#delivery-map')).to_be_hidden()
            active_policy[0] = {**policy, 'zones': [{**zone, 'amount': zone['amount'] + 50} if n == 0 else zone
                                                    for n, zone in enumerate(policy['zones'])]}
            page.reload()
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            expect(page.locator('#delivery-map')).to_be_visible()
            active_policy[0] = None
            page.reload()
            expect(page.locator('#delivery-check')).to_be_hidden()
            expect(page.locator('#delivery-map')).to_be_hidden()
            active_policy[0] = policy
            page.reload()
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            address = page.locator('#delivery-check-address')
            address.fill('Полтава, Небесної Сотні, 81')
            page.locator('#delivery-check button').click()
            expect(page.locator('#delivery-check-status')).to_contain_text('350 грн')
            page.locator('#delivery-check').locator('..').screenshot(path=str(screen) + '-confirmed.png')
            address.fill('Полтава, Невідома, 23')
            expect(page.locator('#delivery-check-status')).to_be_empty()
            page.locator('#delivery-check button').click()
            expect(page.locator('#delivery-check-status')).to_contain_text('Узгодимо вартість')
            page.locator('#delivery-check').locator('..').screenshot(path=str(screen) + '-pending.png')

            page.goto(base + '/admin/bronuvannia/')
            page.wait_for_selector('#view .booking-card,#view .upcoming-row')
            idle.navigate(page, 'settings')
            page.locator('[data-settings-tab=delivery]').click()
            rows = page.locator('.delivery-zone-settings .delivery-tariff-row')
            expect(rows).to_have_count(5)
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
            amount = rows.nth(0).locator('[name=zoneAmount0]')
            amount.fill('302')
            expect(rows.nth(0).locator('output')).to_contain_text('151 грн')
            page.locator('#deliveryFeeForm button[type=submit]').click()
            expect(page.locator('body')).to_contain_text('Тарифи збережено')
            rows.first.scroll_into_view_if_needed()
            page.locator('.delivery-zone-settings').screenshot(path=str(args.artifacts / f'{args.browser}-admin-{width}.png'))
            context.close()
        browser.close()
    assert not forbidden, forbidden
    print(f'PASS {args.browser}: delivery calculator and settings at 440×894 and desktop')


if __name__ == '__main__':
    main()
