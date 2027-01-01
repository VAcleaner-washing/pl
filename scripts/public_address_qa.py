#!/usr/bin/env python3
"""Customer address resilience on the exact artifact; all upstream and create calls are synthetic."""
from __future__ import annotations
import argparse, json, os, re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from e2e_smoke import SUPABASE_HOST, choose_booking_slot, iso, make_api_handler, static_server

PROJECT=Path(__file__).resolve().parents[1]
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',default='release-candidate-test-results/dist')
    parser.add_argument('--browser',choices=['chromium','webkit'],default='chromium')
    parser.add_argument('--artifacts',default='public-address-qa-results')
    parser.add_argument('--delivery-v2',action='store_true')
    args=parser.parse_args()
    root=Path(args.root).resolve();artifacts=Path(args.artifacts).resolve();artifacts.mkdir(parents=True,exist_ok=True)
    config=json.loads((PROJECT/'config/vacleaner.json').read_text())
    results=[]
    def check(label,condition):
        assert condition,label
        results.append(label);print('PASS',label,flush=True)
    with static_server(root) as base,sync_playwright() as p:
        options={'headless':True}
        if args.browser=='chromium':options['args']=['--no-sandbox']
        executable=os.environ.get(f'PLAYWRIGHT_{args.browser.upper()}_EXECUTABLE')
        if executable:options['executable_path']=executable
        elif args.browser=='chromium' and Path('/usr/bin/chromium').exists():options['executable_path']='/usr/bin/chromium'
        browser=getattr(p,args.browser).launch(**options)
        context=browser.new_context(viewport={'width':440 if args.delivery_v2 else 390,'height':894 if args.delivery_v2 else 844},service_workers='block')
        page=context.new_page();page.clock.install();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        if args.delivery_v2:
            page.on('dialog',lambda dialog:dialog.accept())
        api=make_api_handler(config);searches=[];held_search=[];held_quote=[];created=[];held_create=[]
        settings_down=False
        headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
        def fulfill(route,body,status=200):
            route.fulfill(status=status,headers=headers,content_type='application/json',body=json.dumps(body,ensure_ascii=False))
        def handle(route):
            request=route.request;url=request.url
            if url.startswith(base+'/'):return route.continue_()
            if not url.startswith(SUPABASE_HOST+'/'):return route.abort()
            if request.method=='OPTIONS':return route.fulfill(status=204,headers=headers)
            payload=request.post_data_json if request.post_data else {}
            if args.delivery_v2 and url.endswith('/vacleaner-settings'):
                if settings_down:return fulfill(route,{'error':'settings_unavailable'},503)
                return fulfill(route,{'slots':config['slots'],'depositRules':config['depositRules'],
                    'deliveryPricing':config['deliveryPricing'],'deliveryPolicy':{**config['deliveryZonesV2'],'revision':'2026-12-30T00:00:00Z'},'catalog':config['catalog']})
            if args.delivery_v2 and url.endswith('/vacleaner-booking-v5') and payload.get('action')=='delivery_quote':
                assert set(payload)=={'action','deliveryAddress'}
                held_quote.append(route);return
            if url.endswith('/vacleaner-address-v1'):
                if payload.get('action')=='quote':
                    held_quote.append(route);return
                searches.append(payload)
                assert set(payload)=={'q','publicLookup'} and payload['publicLookup'] is True
                q=payload['q']
                if q=='Персп':
                    return fulfill(route,{'suggestions':[{'label':'Перспективний','address':'Полтава, Перспективний ','street':'Перспективний','houseNumber':'','settlement':'Полтава','lat':None,'lon':None,'provider':'poltava_municipal_registry','meta':'Вулиця · додайте номер будинку'}]})
                if q=='Полтава, Перспективний 7a':
                    return fulfill(route,{'suggestions':[{'label':'Перспективний, 7-А','address':'Полтава, Перспективний, 7-А','street':'Перспективний','houseNumber':'7-А','settlement':'Полтава','areaType':'city','distanceKm':2.4,'lat':49.58,'lon':34.55,'provider':'poltava_municipal_registry','meta':'Адресний реєстр Полтави'}]})
                if q=='Перспективна 2, Розсошенці':
                    return fulfill(route,{'suggestions':[{'label':'Перспективна, 2','address':'Розсошенці, Перспективна, 2','street':'Перспективна','houseNumber':'2','settlement':'Розсошенці','lat':49.55,'lon':34.51,'areaType':'outside','meta':'Розсошенці · точний будинок'},{'label':'Перспективна, 2','address':'Полтава, Перспективна, 2','street':'Перспективна','houseNumber':'2','settlement':'Полтава','lat':49.58,'lon':34.55,'areaType':'city'}]})
                if q=='Полтава, Тестова 8':
                    return fulfill(route,{},503)
                held_search.append(route);return
            if url.endswith('/vacleaner-booking-v5') and payload.get('action')=='create':
                created.append(payload);held_create.append(route);return
            return api(route)
        context.route('**/*',handle)
        page.goto(base+'/bronuvannia/',wait_until='networkidle')
        page.wait_for_selector('html[data-vacleaner-hydrated="1"]',state='attached')
        cta=page.locator('.booking-mobile-summary button')
        progress=page.locator('.booking-progress button')
        page.locator('[data-vx-task="mattress"]').click()
        page.locator('.booking-products button[data-product-code="puzzi_jimmy"]').click()
        expect(cta).to_contain_text('Обрати дату');cta.click()
        dates=page.locator('#booking-dates input[type="date"]')
        dates.nth(0).fill(iso(2));choose_booking_slot(page,0,'morning','#booking-dates')
        dates.nth(1).fill(iso(3));choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change')
        expect(cta).to_contain_text('До отримання',timeout=10000);cta.click()
        page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').click()
        address=page.locator('.booking-delivery-address input:not([data-vac-address-detail])')
        detail=page.locator('.booking-delivery-address input[data-vac-address-detail]')
        status=page.locator('.booking-delivery-address .vac-address-status')
        option=page.locator('.booking-delivery-address .vac-address-list [role="option"]')
        address.fill('Соборності')
        page.wait_for_timeout(850)
        check('a street search has one outstanding request',len(held_search)==1)
        # Staging cold-start response was ~18 s; the public client must not
        # discard that response at its former 16 s ceiling. Fast-forward only
        # the browser timers; all requests are intercepted.
        page.clock.fast_forward(18000)
        fulfill(held_search.pop(),{'suggestions':[{'label':'Соборності','address':'Полтава, Соборності ','street':'Соборності','houseNumber':'','settlement':'Полтава','lat':None,'lon':None,'provider':'poltava_municipal_registry','meta':'Вулиця · додайте номер будинку'}]})
        expect(option.first).to_contain_text('Соборності',timeout=10000)
        check('a valid cold-start street response is still accepted after 18 seconds',option.first.is_visible())
        address.fill('Персп')
        expect(option.first).to_contain_text('Перспективний',timeout=10000)
        option.first.click()
        expect(address).to_have_value(re.compile(r'Полтава, Перспективний'))
        check('street hint does not mark any building or route verified',not page.evaluate('window.__VAC_DELIVERY_META__().verified'))
        address.fill('Полтава, Перспективний 7a')
        expect(option.first).to_contain_text('7-А',timeout=10000)
        option.first.click()
        expect(address).to_have_value('Полтава, Перспективний, 7-А')
        expect(status).to_contain_text('Розраховуємо' if args.delivery_v2 else '250 грн')
        expect(status.locator('a[href="https://mbk.rada-poltava.gov.ua/"]')).to_be_visible()
        page.wait_for_timeout(150)
        check('a municipal exact Latin/Cyrillic suffix selects the correct building; tariff is immediately available',page.evaluate('window.__VAC_DELIVERY_META__().verified') and len(held_quote)==1)
        expect(cta).to_contain_text('До контактів')
        check('pending road quote never blocks the local address, and route remains unknown',page.evaluate('window.__VAC_DELIVERY_META__().routeKm') is None)
        page.screenshot(path=str(artifacts/'registry-selected.png'),full_page=False)
        address.fill('Полтава, Тестова 8')
        expect(status).to_contain_text('менеджер перевірить',timeout=10000)
        expect(cta).to_contain_text('До контактів')
        # A previous response cannot overwrite a freshly typed address. The
        # browser may already have canceled the request; either is acceptable.
        try:fulfill(held_quote.pop(),{'deliveryQuote':{'routeKm':8.2,'amount':400,'zone':'orange','quoteRequired':False}} if args.delivery_v2 else {'routeKm':8.2,'pricingDistanceKm':0,'distanceSource':'road_city'})
        except Exception:pass
        page.wait_for_timeout(100)
        check('a late road response cannot attach coordinates or kilometres to edited address',page.evaluate('''()=>{const m=window.__VAC_DELIVERY_META__();return !m.verified&&m.routeKm===null&&m.lat===null}'''))
        address.fill('Перспективна 2, Розсошенці')
        expect(option.first).to_contain_text('Розсошенці',timeout=10000)
        expect(option).to_have_count(1)
        option.first.click()
        expect(address).to_have_value('Розсошенці, Перспективна, 2')
        expect(status).to_contain_text('Розраховуємо' if args.delivery_v2 else '250 грн')
        check('suffix settlement keeps the correct suburb, does not offer wrong city, and retains local tariff',page.evaluate('window.__VAC_DELIVERY_META__().settlement')=='Розсошенці')
        if args.delivery_v2:
            fulfill(held_quote.pop(),{'deliveryQuote':{'routeKm':11.9,'amount':500,'zone':'red','quoteRequired':False}})
            expect(status).to_contain_text('маршрут підтверджено')
            expect(page.locator('#booking-extras .booking-choice-row')).to_contain_text('500 грн')
            page.screenshot(path=str(artifacts/'booking-confirmed-zone.png'),full_page=False)
        address.fill('Перспективна 9')
        page.wait_for_timeout(850)
        check('one public request per typed address, no repeated client variants',len(held_search)==1 and sum(r['q']=='Перспективна 9' for r in searches)==1)
        expect(status).to_contain_text('Можна продовжити')
        if args.delivery_v2:
            expect(page.locator('#booking-extras .booking-choice-row')).to_contain_text('за погодженням')
            expect(page.locator('#booking-extras .booking-choice-row')).not_to_contain_text('500 грн')
            page.screenshot(path=str(artifacts/'booking-pending-zone.png'),full_page=False)
        detail.fill('Тестовий під’їзд')
        expect(cta).to_be_hidden()
        expect(cta).to_contain_text('До контактів')
        detail.press('Enter')
        expect(detail).not_to_be_focused()
        expect(cta).to_be_visible()
        check('Done dismisses editing and restores the actual contacts button',cta.is_visible())
        cta.click()
        expect(page.locator('#booking-contact')).to_have_class(re.compile(r'\bis-vx-active\b'))
        inputs=page.locator('#booking-contact .booking-contact-grid input')
        inputs.nth(0).fill('Тестовий клієнт');inputs.nth(1).fill('+380951111111')
        expect(cta).to_be_hidden()
        inputs.nth(1).press('Enter')
        expect(inputs.nth(1)).not_to_be_focused()
        expect(cta).to_be_visible()
        page.locator('#booking-contact .booking-consent:not(.vx-marketing-consent) > input').check()
        expect(cta).to_have_attribute('aria-label','Оформити заявку')
        expect(cta).to_have_attribute('type','submit')
        expect(cta).to_be_enabled()
        check('visible final submit uses the approved label and native readiness',cta.evaluate("e=>getComputedStyle(e,'::before').content.includes('Оформити заявку')") and cta.get_attribute('aria-disabled')!='true')
        if args.delivery_v2:
            settings_down=True
            page.evaluate("window.dispatchEvent(new Event('offline'))")
            blocked=page.evaluate('''async url=>{
                const response=await fetch(url,{method:'POST',body:JSON.stringify({action:'create',fulfillment:'delivery'})});
                return [response.status,(await response.json()).error];
            }''',SUPABASE_HOST+'/functions/v1/vacleaner-booking-v5')
            check('offline settings fail closed before delivery create',blocked==[503,'delivery_settings_unavailable'] and not created)
            page.wait_for_timeout(100)
            settings_down=False
            with page.expect_response(lambda r:r.url.endswith('/vacleaner-settings') and r.ok):
                page.evaluate("window.dispatchEvent(new Event('online'))")
            expect(page.locator('#booking-extras .booking-choice-row')).to_contain_text('за погодженням')
        cta.click()
        page.wait_for_timeout(350)
        check('manual address can reach actual submit while geocoder was stalled',len(created)==1)
        sent=created[0]
        if args.delivery_v2:
            check('pending delivery acceptance carries a null amount and the typed address',sent.get('deliveryQuoteAcceptance')=={'policyVersion':2,'address':'Перспективна 9','amount':None,'revision':'2026-12-30T00:00:00Z'})
        check('manual create has the typed address, separate entrance and no fabricated route/coordinates',sent.get('deliveryAddress')=='Перспективна 9' and sent.get('deliveryAddressDetail')=='Тестовий під’їзд' and sent.get('deliveryAddressVerified') is False and bool(re.fullmatch(r'[0-9a-f-]{36}', sent.get('clientRequestId',''),re.I)) and all(k not in sent or sent[k] is None for k in ('deliveryRouteKm','deliveryLat','deliveryLon')))
        if cta.is_visible() and cta.is_enabled():cta.click()
        page.wait_for_timeout(250)
        check('pending submission is not duplicated',len(created)==1)
        fulfill(held_create.pop(),{'success':True,'bookingCode':'VAC-QA-SYNTHETIC','status':'pending'})
        page.wait_for_timeout(400)
        check('all provider requests use only address query or route coordinates; no JS errors',not errors and len(created)==1)
        for pending in held_search+held_quote+held_create:
            try:pending.abort()
            except Exception:pass
        page.wait_for_timeout(50)
        context.close();browser.close()
    (artifacts/'summary.json').write_text(json.dumps({'passed':len(results),'productionWrites':0,'checks':results},ensure_ascii=False,indent=2))
    print(json.dumps({'passed':len(results),'productionWrites':0}))
if __name__=='__main__':main()
