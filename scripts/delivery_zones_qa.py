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
    submitted = []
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
                    assert set(payload) == {'deliveryZonesV2','deliveryOperations'}
                    assert payload['deliveryOperations']['fuel']['petrolPerL'] == 81
                    # PostgreSQL jsonb orders object keys by length then bytes.
                    # Preserve zone order and reproduce the policy key order from jsonb.
                    submitted_policy = payload['deliveryZonesV2']
                    jsonb_policy = {'zones': [
                        {'id': zone['id'], 'maxKm': zone['maxKm'], 'amount': zone['amount']}
                        for zone in submitted_policy['zones']
                    ], 'policyVersion': submitted_policy['policyVersion']}
                    assert list(jsonb_policy) != list(submitted_policy)
                    return route.fulfill(json={'deliveryPolicy': jsonb_policy,
                                               'deliveryPricing': {**config['deliveryPricing'], **payload['deliveryOperations']}}, headers=headers)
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
            if url.path.endswith('/vacleaner-address-v1'):
                return route.fulfill(json={'suggestions': [], 'verified': False},headers=headers)
            if url.path.endswith('/vacleaner-admin-bookings-v4') and request.method == 'POST':
                payload = request.post_data_json
                if payload.get('action') in ('create','edit'):
                    submitted.append(payload)
                    return route.fulfill(status=409,json={'error':'fixture_captured'}, headers=headers)
            return fixture(route)

        for width, height in [(320, 760), (390, 844), (440, 894), (1440, 1000)]:
            context = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
            context.add_init_script(smoke.session_script())
            context.route('**/*', intercept)
            page = context.new_page()
            page.goto(base + '/dostavka/')
            screen = args.artifacts / f'{args.browser}-delivery-{width}'
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
            assert page.evaluate("""() => {
                const grid = document.querySelector('#delivery-zone-grid');
                const card = document.querySelector('.delivery-quote-card');
                const bounded = el => el.scrollWidth <= el.clientWidth + 1;
                const cells = [...grid.querySelectorAll('tbody th,tbody td')];
                return bounded(card) && cells.every(bounded)
                    && [...grid.querySelectorAll('.delivery-zone-distance')].every(el => {
                        const range = document.createRange(); range.selectNodeContents(el);
                        return range.getBoundingClientRect().width <= el.clientWidth + 1;
                    })
                    && grid.querySelector('tbody tr:last-child td').colSpan === 2;
            }"""), f'clipped delivery table at {width}px'
            expect(page.locator('#delivery-zone-grid tbody th[scope=row]')).to_have_count(6)
            assert page.locator('#delivery-check-address').evaluate(
                'el => el.getBoundingClientRect().height >= 48 && parseFloat(getComputedStyle(el).borderTopWidth) >= 1')
            assert page.locator('#delivery-check button').evaluate('el => el.getBoundingClientRect().height >= 48')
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
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state', 'confirmed')
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-zone', 'yellow')
            expect(page.locator('#delivery-check-status')).to_contain_text('Привезти й забрати')
            page.locator('.delivery-quote-card').evaluate("el => el.scrollIntoView({block: 'center'})")
            page.locator('.delivery-quote-card').screenshot(path=str(screen) + '-confirmed.png')
            address.fill('Полтава, Невідома, 23')
            expect(page.locator('#delivery-check-status')).to_be_empty()
            expect(page.locator('#delivery-check-status')).not_to_have_attribute('data-zone', 'yellow')
            page.locator('#delivery-check button').click()
            expect(page.locator('#delivery-check-status')).to_contain_text('Узгодимо вартість')
            page.locator('.delivery-quote-card').evaluate("el => el.scrollIntoView({block: 'center'})")
            page.locator('.delivery-quote-card').screenshot(path=str(screen) + '-pending.png')

            page.goto(base + '/admin/bronuvannia/')
            page.wait_for_selector('#view .booking-card,#view .upcoming-row')
            idle.navigate(page, 'settings')
            page.locator('[data-settings-tab=delivery]').click()
            rows = page.locator('.delivery-zone-settings .delivery-tariff-row')
            expect(rows).to_have_count(5)
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
            assert rows.evaluate_all("""rows => rows.every(row => {
                const rect = row.getBoundingClientRect();
                const inputs = [...row.querySelectorAll('input')];
                return rect.height <= 100 && row.scrollWidth <= row.clientWidth + 1
                    && inputs.every(input => {
                        const box = input.getBoundingClientRect();
                        return box.left >= rect.left - 1 && box.right <= rect.right + 1
                            && box.height >= 44 && parseFloat(getComputedStyle(input).fontSize) >= 16;
                    });
            })"""), f'clipped or oversized tariff fields at {width}px'
            # Capture the approved prices, not the synthetic edit below.
            page.locator('.delivery-zone-settings').evaluate("el => el.scrollIntoView({block: 'center'})")
            page.locator('.delivery-zone-settings').screenshot(path=str(args.artifacts / f'{args.browser}-admin-{width}.png'))
            amount = rows.nth(0).locator('[name=zoneAmount0]')
            expect(amount).to_have_value('250')
            amount.fill('302')
            expect(rows.nth(0).locator('output')).to_contain_text('151 грн')
            fuel = page.locator('#deliveryFeeForm [name=fuelPetrol]')
            expect(fuel).to_be_visible()
            expect(page.locator('#deliveryFeeForm [name=deliveryOrigin]')).to_be_visible()
            expect(page.locator('#deliveryFeeForm [name=deliveryOrigin]')).not_to_be_editable()
            fuel.fill('81')
            page.locator('#deliveryFeeForm button[type=submit]').click()
            expect(page.locator('body')).to_contain_text('Тарифи й пальне збережено')
            if width < 440:
                context.close()
                continue
            idle.navigate(page, 'bookings')
            page.locator('#newBooking:visible,#mobileNewBooking:visible').first.click()
            form = page.locator('#bookingForm')
            expect(form).to_be_visible()
            form.locator('[name=startDate]').fill(smoke.iso(8))
            form.locator('[name=returnDate]').fill(smoke.iso(9))
            if width < 901:
                form.locator('.mobile-booking-next').click()
            form.locator('[name=customerName]').fill('QA Доставка')
            form.locator('[name=customerPhone]').fill('+380501234567')
            form.locator('[name=deliveryAddress]').fill('Полтава, Невідома, 23')
            if width < 901:
                form.locator('.mobile-booking-next').click()
                form.locator('.mobile-booking-next').click()
            form.locator('[data-logistics-kind=outbound][data-logistics-value=delivery]').click()
            form.locator('[data-logistics-kind=return][data-logistics-value=pickup]').click()
            field = form.locator('[name=deliveryAmountOverride]')
            expect(field).to_have_value('')
            before = len(submitted)
            with page.expect_response(lambda r: 'vacleaner-admin-bookings-v4' in r.url and r.status == 409):
                form.locator('button[type=submit]').click()
            assert len(submitted)==before+1 and submitted[-1]['action']=='create', submitted
            assert 'deliveryAmountOverride' not in submitted[-1], submitted[-1]
            expect(form.locator('button[type=submit]')).to_be_enabled()
            # An automatically displayed price must not be sent as an override.
            page.evaluate("window.__VAC_ADMIN_DELIVERY_META__=()=>({verified:true,routeKm:6.5,distanceSource:'road_city',pricingDistanceKm:6.5})")
            form.locator('[data-logistics-kind=outbound][data-logistics-value=delivery]').click()
            expect(field).to_have_value('350')
            with page.expect_response(lambda r: 'vacleaner-admin-bookings-v4' in r.url and r.status == 409):
                form.locator('button[type=submit]').click()
            assert len(submitted)==before+2 and 'deliveryAmountOverride' not in submitted[-1], submitted
            expect(form.locator('button[type=submit]')).to_be_enabled()
            field.fill('420')
            with page.expect_response(lambda r: 'vacleaner-admin-bookings-v4' in r.url and r.status == 409):
                form.locator('button[type=submit]').click()
            assert len(submitted)==before+3 and submitted[-1]['deliveryAmountOverride']==420, submitted
            context.close()
        browser.close()
    assert not forbidden, forbidden
    print(f'PASS {args.browser}: delivery calculator and settings at 320px, 390px, 440×894 and desktop')


if __name__ == '__main__':
    main()
