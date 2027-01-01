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
    parser.add_argument('--widths',nargs='+',type=int,choices=(320,390,440,1440),default=(320,390,440,1440),help='Run selected delivery/admin widths; viewport regression still runs all widths.')
    args = parser.parse_args()
    args.artifacts.mkdir(parents=True, exist_ok=True)
    config = json.loads((smoke.PROJECT_ROOT / 'config/vacleaner.json').read_text())
    policy = {**config['deliveryZonesV2'], 'revision':'fixture-base'}
    active_policy = [policy]
    forbidden = []
    submitted = []
    delivery_requests = []
    address_requests = []
    hint_requests = []
    settings_submissions = []
    next_policy_during_hint = [None]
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
                    settings_submissions.append(payload)
                    assert set(payload) in ({'deliveryZonesV2'}, {'deliveryZonesV2','deliveryOperations'})
                    if 'deliveryOperations' in payload:
                        assert payload['deliveryOperations']['fuel']['petrolPerL'] == 81
                        assert payload['deliveryOperations']['fuelConfirmed'] is True
                    # PostgreSQL jsonb orders object keys by length then bytes.
                    # Preserve zone order and reproduce the policy key order from jsonb.
                    submitted_policy = payload['deliveryZonesV2']
                    jsonb_policy = {'zones': [
                        {'id': zone['id'], 'maxKm': zone['maxKm'], 'amount': zone['amount']}
                        for zone in submitted_policy['zones']
                    ], 'policyVersion': submitted_policy['policyVersion']}
                    assert list(jsonb_policy) != list(submitted_policy)
                    return route.fulfill(json={'deliveryPolicy': jsonb_policy,
                                               'deliveryPricing': {**config['deliveryPricing'], **payload.get('deliveryOperations', {})}}, headers=headers)
                if active_policy[0] == 'offline':
                    return route.abort()
                return route.fulfill(json={
                    'deliveryPolicy': active_policy[0], 'deliveryPricing': config['deliveryPricing'],
                    'settingsScope': 'admin', 'slots': config['slots'], 'catalog': config['catalog'],
                    'depositRules': config['depositRules'],
                }, headers=headers)
            if url.path.endswith('/vacleaner-booking-v5'):
                payload = request.post_data_json
                assert set(payload) == {'action', 'deliveryAddress'} and payload['action'] == 'delivery_quote'
                delivery_requests.append(payload['deliveryAddress'])
                quote = {'zone': 'yellow', 'amount': 350, 'routeKm': 6.5, 'quoteRequired': False} if payload['deliveryAddress'].endswith(', 81') else {'amount': None}
                return route.fulfill(json={'deliveryQuote': quote}, headers=headers)
            if url.path.endswith('/vacleaner-address-v1'):
                payload = request.post_data_json
                address_requests.append(payload)
                if payload.get('action')=='neighbor_estimate':
                    hint_requests.append(payload)
                    if next_policy_during_hint[0] is not None:
                        active_policy[0]=next_policy_during_hint[0]
                        next_policy_during_hint[0]=None
                    hint={'kind':'estimate_only','distanceMinKm':5.9,'distanceMaxKm':8.1} if payload.get('q')=='Полтава, вулиця Тестова, 20' else None
                    return route.fulfill(json={'estimate':hint},headers=headers)
                query = payload.get('q','')
                candidates = [
                    ('Полтава','Небесної Сотні','81'),
                    ('Розсошенці','Перспективна вулиця','10'),
                    ('Розсошенці','Степова вулиця','9'),
                    ('Гожули','Степова вулиця','9'),
                ]
                if query=='Персп':
                    suggestions=[{'label':'Перспективна вулиця · Розсошенці','address':'Розсошенці, Перспективна вулиця ','street':'Перспективна вулиця','houseNumber':'','settlement':'Розсошенці','lat':None,'lon':None,'provider':'osm_local_street_index','meta':'Вулиця · додайте номер будинку'}]
                else:
                    suggestions = [{'label':f'{street}, {house}','address':f'{city}, {street}, {house}','street':street,'houseNumber':house,'settlement':city,'lat':49.5,'lon':34.5,'provider':'osm_local_index','meta':f'{city} · точний будинок'} for city,street,house in candidates if street in query and house in query and (city in query or not any(c[0] in query for c in candidates))]
                return route.fulfill(json={'suggestions': suggestions, 'verified': False},headers=headers)
            if url.path.endswith('/vacleaner-admin-bookings-v4') and request.method == 'POST':
                payload = request.post_data_json
                if payload.get('action') in ('create','edit'):
                    submitted.append(payload)
                    return route.fulfill(status=409,json={'error':'fixture_captured'}, headers=headers)
            return fixture(route)

        for width, height in [(320, 760), (390, 844), (440, 894), (1440, 1000)]:
            if width not in args.widths:continue
            context = browser.new_context(viewport={'width': width, 'height': height}, has_touch=width<=440, service_workers='block')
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
            assert page.locator('#delivery-check button[type=submit]').evaluate('el => el.getBoundingClientRect().height >= 48')
            map_section = page.locator('#delivery-map')
            expect(map_section).to_be_visible()
            map_image = map_section.locator('img')
            map_image.scroll_into_view_if_needed()
            page.wait_for_function("document.querySelector('#delivery-map img').complete && document.querySelector('#delivery-map img').naturalWidth === 1920")
            assert map_image.evaluate('(img) => img.getBoundingClientRect().width <= window.innerWidth')
            map_section.screenshot(path=str(screen) + '-map.png')
            assert page.evaluate("""() => {
                const guide=document.querySelector('.delivery-zone-guide'), map=document.querySelector('#delivery-map'), table=document.querySelector('#delivery-zone-grid'), quote=document.querySelector('.delivery-quote-card');
                const m=map.getBoundingClientRect(), t=table.getBoundingClientRect();
                const ink=getComputedStyle(table.querySelector('[data-zone=yellow] .delivery-zone-label')).color;
                return quote.nextElementSibling===guide && guide.scrollWidth<=guide.clientWidth+1
                    && ink==='rgb(132, 100, 21)' && (window.innerWidth<=900 ? m.bottom<=t.top+1 : m.right<=t.left+1);
            }"""), f'map and live tariffs improperly grouped at {width}px'
            page.locator('.delivery-zone-guide').screenshot(path=str(screen) + '-zones.png')
            # A changed boundary must retain the current tariff table, but not
            # present the old measured illustration as representing the new grid.
            active_policy[0] = {**policy, 'zones': [{**zone, 'maxKm': 3.9} if n == 0 else zone
                                                    for n, zone in enumerate(policy['zones'])]}
            page.reload()
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            expect(page.locator('#delivery-map')).to_be_hidden()
            expect(page.locator('.delivery-zone-guide')).to_be_visible()
            active_policy[0] = {**policy, 'zones': [{**zone, 'amount': zone['amount'] + 50} if n == 0 else zone
                                                    for n, zone in enumerate(policy['zones'])]}
            page.reload()
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            expect(page.locator('#delivery-map')).to_be_visible()
            active_policy[0] = None
            page.reload()
            expect(page.locator('#delivery-check')).to_be_hidden()
            expect(page.locator('.delivery-quote-card')).to_be_hidden()
            expect(page.locator('.delivery-pricing-grid')).to_be_hidden()
            page.screenshot(path=str(screen) + '-off.png', full_page=True)
            active_policy[0] = 'offline'
            page.reload()
            expect(page.locator('.delivery-quote-card')).to_be_visible()
            expect(page.locator('.delivery-pricing-grid')).to_be_visible()
            expect(page.locator('#delivery-check-status')).to_contain_text('Не вдалося завантажити тарифи')
            active_policy[0] = policy
            page.get_by_role('button',name='Спробувати ще раз').click()
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            page.wait_for_timeout(100)
            page.screenshot(path=str(screen) + '-offline.png', full_page=True)
            active_policy[0] = {'policyVersion': 2, 'zones': []}
            page.reload()
            expect(page.locator('.delivery-quote-card')).to_be_visible()
            expect(page.locator('#delivery-check-status')).to_contain_text('Не вдалося завантажити тарифи')
            expect(page.locator('#delivery-map')).to_be_hidden()
            expect(page.locator('.delivery-zone-guide')).to_be_hidden()
            active_policy[0] = policy
            page.reload()
            expect(page.locator('#delivery-zone-grid tbody tr')).to_have_count(6)
            address = page.locator('#delivery-check-address')
            expect(page.locator('#delivery-check-locality')).to_have_count(0)
            address.fill('Небесної Сотні 81')
            # This public calculator page owns exactly one autocomplete listbox,
            # which can be portalled while the mobile address field is focused.
            listbox=page.locator('.vac-address-list[role="listbox"]')
            expect(listbox).to_have_count(1)
            options=listbox.locator('[role=option]')
            expect(options).to_have_count(1)
            before = len(delivery_requests)
            address.press('Enter')
            expect(options).to_have_count(1)
            assert len(delivery_requests) == before
            # iOS 'Done'/blur closes the list. Refocus the exact typed value
            # and require re-search without having to delete/retype a character.
            address.blur()
            expect(options).to_have_count(0)
            address.focus()
            expect(options).to_have_count(1)
            assert len(delivery_requests) == before
            expect(options).to_have_count(1)
            expect(options).to_be_visible()
            if width<=440:options.tap()
            else:options.click()
            expect(address).to_have_value('Полтава, Небесної Сотні, 81')
            assert page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().address')=='Полтава, Небесної Сотні, 81'
            page.locator('#delivery-check button[type=submit]').click()
            assert delivery_requests[-1]=='Полтава, Небесної Сотні, 81'
            expect(page.locator('#delivery-check-status')).to_contain_text('350 грн')
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state', 'confirmed')
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-zone', 'yellow')
            expect(page.locator('#delivery-check-status')).to_contain_text('Привезти й забрати')
            expect(page.locator('#delivery-check-status')).to_contain_text('175 грн')
            page.locator('.delivery-quote-card').evaluate("el => el.scrollIntoView({block: 'center'})")
            page.locator('.delivery-quote-card').screenshot(path=str(screen) + '-confirmed.png')
            def settled_calculate():
                expect(page.locator('#delivery-check .vac-address-status')).to_contain_text('Точного збігу немає.')
                calculate=page.locator('#delivery-check button[type=submit]')
                calculate.scroll_into_view_if_needed()
                # Ordinary pre-tap scrolling can settle asynchronously. Require
                # stable actual hit on three successive animation frames, never
                # force a covered tap or issue a retry.
                calculate.evaluate('el=>{delete el.__r4HitSample}')
                try:
                    page.wait_for_function("""el=>{const r=el.getBoundingClientRect(),hit=el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                      const key=[r.x,r.y,r.width,r.height,window.scrollY].map(n=>Math.round(n*10)).join(':');
                      const prev=el.__r4HitSample;el.__r4HitSample={key,count:hit?(prev?.key===key?prev.count+1:1):0};
                      return el.__r4HitSample.count>=3}""",arg=calculate.element_handle(),polling='raf',timeout=3000)
                except Exception:
                    print('CALCULATE HIT BLOCKED',calculate.evaluate("el=>{const r=el.getBoundingClientRect();return {rect:r.toJSON(),offender:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML?.slice(0,350),scrollY,viewportHeight:innerHeight}}"),flush=True)
                    raise
                assert calculate.evaluate('el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}')
                page.locator('#delivery-check').evaluate("form=>{form.__r4SubmitCount=0;if(!form.__r4SubmitCounting){form.__r4SubmitCounting=true;form.addEventListener('submit',()=>form.__r4SubmitCount++)}}")
                if width<=440:calculate.tap()
                else:calculate.click()
                assert page.locator('#delivery-check').evaluate('form=>form.__r4SubmitCount')==1
            count_before=len(delivery_requests)
            address.fill('Небесної Сотні, 82')
            settled_calculate()
            expect(page.locator('#delivery-check-status')).to_contain_text('Узгодимо вартість')
            assert len(delivery_requests)==count_before and not page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().verified')
            hint_before=len(hint_requests)
            address.fill('Полтава, вулиця Тестова, 20')
            expect(page.locator('#delivery-check-status')).to_be_empty()
            assert len(hint_requests)==hint_before
            # The exact-miss path is a deliberate user action after the
            # asynchronous exact-address search has settled, not a race
            # against autocomplete layout updates.
            settled_calculate()
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','estimate_only')
            assert page.locator('#delivery-check').evaluate('form=>form.__r4SubmitCount')==1
            expect(page.locator('#delivery-check-status')).to_contain_text('ОРІЄНТОВНО')
            expect(page.locator('#delivery-check-status')).to_contain_text('300–400 грн')
            expect(page.locator('#delivery-check-status')).to_contain_text('150–200 грн')
            assert page.locator('#delivery-check-status').get_attribute('data-zone') is None
            assert len(delivery_requests)==count_before and len(hint_requests)==hint_before+1
            assert hint_requests[-1]=={'action':'neighbor_estimate','q':'Полтава, вулиця Тестова, 20','publicLookup':True}
            assert not page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().verified')
            assert page.locator('#delivery-check-status').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
            page.locator('.delivery-quote-card').screenshot(path=str(screen)+'-estimate.png')
            # Existing open page must re-read the tariff, update table/map,
            # and never display a price from a changed in-flight revision.
            current_policy={**policy,'revision':'fixture-new','zones':[{**z,'amount':450} if z['id']=='yellow' else z for z in policy['zones']]}
            active_policy[0]=current_policy
            page.locator('#delivery-check button[type=submit]').click()
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','estimate_only')
            expect(page.locator('#delivery-check-status')).to_contain_text('300–450 грн')
            expect(page.locator('#delivery-check-status')).to_contain_text('150–225 грн')
            expect(page.locator('#delivery-zone-grid [data-zone=yellow]')).to_contain_text('450 грн')
            expect(page.locator('#delivery-map')).to_be_visible()
            drift_policy={**current_policy,'revision':'fixture-race','zones':[{**z,'amount':500,'maxKm':7.9} if z['id']=='yellow' else z for z in current_policy['zones']]}
            next_policy_during_hint[0]=drift_policy
            page.locator('#delivery-check button[type=submit]').click()
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','pending')
            expect(page.locator('#delivery-check-status')).not_to_contain_text('300–450 грн')
            expect(page.locator('#delivery-check-status')).not_to_contain_text('300–500 грн')
            expect(page.locator('#delivery-zone-grid [data-zone=yellow]')).to_contain_text('500 грн')
            expect(page.locator('#delivery-map')).to_be_hidden()
            assert len(hint_requests)==hint_before+3
            # A broken settings service reusing a revision string for a
            # different grid still cannot make the hint authoritative.
            same_revision={**drift_policy,'zones':[{**z,'amount':550} if z['id']=='yellow' else z for z in drift_policy['zones']]}
            next_policy_during_hint[0]=same_revision
            page.locator('#delivery-check button[type=submit]').click()
            expect(page.locator('#delivery-zone-grid [data-zone=yellow]')).to_contain_text('550 грн')
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','pending')
            expect(page.locator('#delivery-check-status')).not_to_contain_text('300–500 грн')
            expect(page.locator('#delivery-check-status')).not_to_contain_text('300–550 грн')
            assert len(hint_requests)==hint_before+4
            active_policy[0]={**policy,'revision':None}
            page.locator('#delivery-check button[type=submit]').click()
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','pending')
            expect(page.locator('#delivery-zone-grid')).to_be_hidden()
            assert len(hint_requests)==hint_before+4
            active_policy[0]=policy
            page.locator('#delivery-check button[type=submit]').click()
            expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','estimate_only')
            expect(page.locator('#delivery-check-status')).to_contain_text('300–400 грн')
            expect(page.locator('#delivery-zone-grid [data-zone=yellow]')).to_contain_text('350 грн')
            expect(page.locator('#delivery-map')).to_be_visible()
            assert len(hint_requests)==hint_before+5 and len(delivery_requests)==count_before
            page.locator('.delivery-quote-card').screenshot(path=str(screen)+'-estimate-recovered.png')

            address.fill('Небесної Сотні 81')
            expect(page.locator('#delivery-check-status')).to_be_empty()
            expect(options).to_have_count(1)
            expect(options).to_be_visible()
            if width<=440:options.tap()
            else:options.click()
            expect(address).to_have_value('Полтава, Небесної Сотні, 81')
            page.locator('#delivery-check button[type=submit]').click()
            expect(page.locator('#delivery-check-status')).to_contain_text('350 грн')
            assert len(delivery_requests)==count_before+1
            count_before=len(delivery_requests)
            address.fill('Невідома 23')
            expect(page.locator('#delivery-check-status')).to_be_empty()
            expect(page.locator('#delivery-check-status')).not_to_have_attribute('data-zone', 'yellow')
            # Same exact-miss contract: wait for stable pointer geometry, then
            # one actual tap/click and exactly one submit, without retrying.
            settled_calculate()
            expect(page.locator('#delivery-check-status')).to_contain_text('Узгодимо вартість')
            assert len(delivery_requests)==count_before
            address.fill('Персп')
            option=page.locator('.vac-address-list [role=option]').first
            expect(option).to_contain_text('Перспективна вулиця · Розсошенці')
            expect(option).to_contain_text('Вулиця · додайте номер будинку')
            option.click()
            expect(address).to_have_value('Розсошенці, Перспективна вулиця ')
            assert not page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().verified')
            assert len(delivery_requests)==count_before
            address.fill('Розсошенці, Перспективна вулиця 10')
            page.locator('.vac-address-list [role=option]').first.click()
            expect(address).to_have_value('Розсошенці, Перспективна вулиця, 10')
            assert page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().address')=='Розсошенці, Перспективна вулиця, 10'
            page.locator('#delivery-check button[type=submit]').click()
            expect(page.locator('#delivery-check-status')).to_contain_text('Узгодимо вартість')
            assert delivery_requests[-1]=='Розсошенці, Перспективна вулиця, 10'
            address.fill('Степова вулиця 9')
            options=page.locator('.vac-address-list [role=option]')
            expect(options).to_have_count(2)
            expect(options.filter(has_text='Гожули')).to_be_visible()
            expect(options.filter(has_text='Розсошенці')).to_be_visible()
            options.filter(has_text='Гожули').click()
            expect(address).to_have_value('Гожули, Степова вулиця, 9')
            assert page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().address')=='Гожули, Степова вулиця, 9'
            page.locator('.delivery-quote-card').evaluate("el => el.scrollIntoView({block: 'center'})")
            page.locator('.delivery-quote-card').screenshot(path=str(screen) + '-pending.png')

            assert page.evaluate("""() => {
                const hero=document.querySelector('.delivery-hero'), calc=document.querySelector('.delivery-pricing-grid'), terms=document.querySelector('.delivery-terms-grid');
                return hero.nextElementSibling===calc && calc.nextElementSibling===terms
                    && terms.querySelectorAll('article').length===4
                    && [...document.querySelectorAll('.delivery-terms-grid article,.delivery-quote-card,.delivery-faq-card,#delivery-map,footer')].every(el=>el.scrollWidth<=el.clientWidth+1);
            }"""), f'delivery sections reordered or overflowing at {width}px'
            faq = page.locator('.delivery-faq-card details').first
            summary = faq.locator('summary')
            assert summary.evaluate('el => el.getBoundingClientRect().height>=48 && el.scrollWidth<=el.clientWidth+1')
            summary.focus()
            summary.press('Enter')
            expect(faq).to_have_attribute('open', '')
            expect(faq.locator('p')).to_be_visible()
            summary.press('Space')
            expect(faq).not_to_have_attribute('open', '')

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
            before_settings=len(settings_submissions)
            page.locator('#deliveryFeeForm button[type=submit]').click()
            expect(page.locator('body')).to_contain_text('Тарифи збережено')
            assert len(settings_submissions)==before_settings+1 and set(settings_submissions[-1])=={'deliveryZonesV2'}
            fuel.fill('81')
            page.locator('#deliveryFeeForm button[type=submit]').click()
            expect(page.locator('body')).to_contain_text('Щоб зберегти зміни пального, підтвердьте всі параметри пального.')
            assert len(settings_submissions)==before_settings+1
            page.locator('#deliveryFeeForm [name=confirmDeliveryFuel]').check()
            page.locator('#deliveryFeeForm button[type=submit]').click()
            expect(page.locator('body')).to_contain_text('Тарифи й пальне збережено')
            assert len(settings_submissions)==before_settings+2 and set(settings_submissions[-1])=={'deliveryZonesV2','deliveryOperations'}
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
        from address_keyboard_viewport_qa import exercise
        for width in (320,390,440):exercise(browser,width)
        browser.close()
    assert not forbidden, forbidden
    print(f'PASS {args.browser}: delivery calculator and settings at 320px, 390px, 440×894 and desktop')


if __name__ == '__main__':
    main()
