#!/usr/bin/env python3
from __future__ import annotations
import json, os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
BOOKING_API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5'
SETTINGS_API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-settings'

HTML='''<!doctype html><html><body>
<form class="booking-form">
<nav class="booking-progress"><button type="button">1</button><button type="button">2</button><button type="button">3</button><button type="button">4</button></nav>
<section id="booking-products" class="booking-step"><div class="booking-products"><button type="button" class="is-selected">Kärcher Puzzi</button></div></section>
<section id="booking-dates" class="booking-step"><div class="booking-date-grid">
<label>Отримання<input type="date" min="2026-08-07" max="2027-01-01" value="2026-08-07"></label>
<label>Вікно видачі<select><option value="morning">Ранок · 08:00–10:00</option><option value="evening" selected>Вечір · 17:30–20:00</option></select></label>
<label>Повернення<input type="date" min="2026-08-07" max="2027-01-01" value="2026-08-08"></label>
<label>Вікно повернення<select><option value="morning">Ранок · 08:00–10:00</option><option value="evening" selected>Вечір · 17:30–20:00</option></select></label>
</div><div class="availability-card idle"><strong>Перевірка</strong><span>...</span></div></section>
<section id="booking-extras" class="booking-step"></section><section id="booking-contact" class="booking-step"><label>Телефон<input type="tel"></label><label class="booking-consent"><input type="checkbox" required><span>Погоджуюсь з умовами</span></label></section>
<div class="booking-summary"><div class="booking-summary-total"><span>Разом</span><strong>700 грн</strong></div><p></p></div>
<div class="booking-mobile-summary"><div></div></div>
<div class="booking-conditions"><ul><li></li><li></li><li></li></ul></div>
</form></body></html>'''

def route_handler(route):
    url=route.request.url
    if url.startswith(SETTINGS_API):
        route.fulfill(status=200,content_type='application/json',body=json.dumps({'slots':{'morningStart':'08:00','morningEnd':'10:00','eveningStart':'17:30','eveningEnd':'20:00'},'depositRules':{'oneUnit':{'day':1000,'weekend':2000}}}))
        return
    if url.startswith(BOOKING_API):
        try: body=route.request.post_data_json or {}
        except Exception: body={}
        action=body.get('action')
        if action=='loyalty_lookup':
            route.fulfill(status=200,content_type='application/json',body=json.dumps({'loyalty':{'level':'Start','percent':0}})); return
        if body.get('productCode')=='sc2':
            route.fulfill(status=200,content_type='application/json',body=json.dumps({'available':True,'remaining':{'sc2':1},'estimate':{'totalAmount':500,'depositAmount':1000,'rentalDays':1}})); return
        payload={'available':False,'remaining':{'puzzi':0},'nextAvailable':{'startDate':'2026-08-08','pickupWindow':'morning','returnDate':'2026-08-09','returnWindow':'morning'},'estimate':{'totalAmount':700,'depositAmount':1000}}
        route.fulfill(status=409 if action=='create' else 200,content_type='application/json',body=json.dumps({'error':'not_available',**payload})); return
    route.continue_()

def main():
    with sync_playwright() as p:
        options={'headless':True,'args':['--no-sandbox','--disable-dev-shm-usage']}
        executable=os.environ.get('CHROMIUM_PATH')
        if executable: options['executable_path']=executable
        elif Path('/usr/bin/chromium').exists(): options['executable_path']='/usr/bin/chromium'
        browser=p.chromium.launch(**options)
        consent_page=browser.new_page(viewport={'width':390,'height':844})
        consent_page.route('**/*',route_handler)
        consent_page.set_content(HTML,wait_until='domcontentloaded')
        consent_page.add_script_tag(path=str(ROOT/'assets/vacleaner-core.js'))
        consent_page.add_script_tag(path=str(ROOT/'assets/public-booking-slots.js'))
        consent_page.add_script_tag(path=str(ROOT/'assets/public-experience.js'))
        consent_page.evaluate("document.dispatchEvent(new Event('DOMContentLoaded'))")
        consent_page.wait_for_timeout(120)
        assert consent_page.locator('.vx-marketing-consent').count()==1, 'Optional marketing consent was not injected'
        assert consent_page.locator('.vx-marketing-consent input').is_checked() is False, 'Marketing consent must default to unchecked'
        assert 'Отримувати персональні пропозиції та бонуси VAcleaner' in consent_page.locator('.vx-marketing-consent').inner_text()
        consent_page.close()

        # Astra privacy DTO: render tier rules from exact new response shape,
        # never fake progress when completedOrders is intentionally absent.
        loyalty_page=browser.new_page(viewport={'width':390,'height':844})
        tier={'level':'Start','percent':0}
        def loyalty_route(route):
            url=route.request.url
            if url.startswith(BOOKING_API) and (route.request.post_data_json or {}).get('action')=='loyalty_lookup':
                return route.fulfill(status=200,content_type='application/json',body=json.dumps({'loyalty':tier}))
            if 'vacleaner-phone-promo-v1' in url:
                return route.fulfill(status=200,content_type='application/json',body='{"promo":null}')
            if url.startswith(SETTINGS_API) or url.startswith(BOOKING_API):
                return route_handler(route)
            return route.abort()
        loyalty_page.route('**/*',loyalty_route)
        loyalty_page.route('https://booking-fixture.invalid/loyalty',lambda route:route.fulfill(status=200,content_type='text/html; charset=utf-8',body=HTML))
        loyalty_page.goto('https://booking-fixture.invalid/loyalty',wait_until='domcontentloaded')
        loyalty_page.add_script_tag(path=str(ROOT/'assets/vacleaner-core.js'))
        loyalty_page.add_script_tag(path=str(ROOT/'assets/public-booking-slots.js'))
        loyalty_page.evaluate("document.dispatchEvent(new Event('DOMContentLoaded'))")
        for num,(level,percent,expected) in enumerate([('Start',0,'Start'),('Regular',5,'Regular · −5%'),('VIP',10,'VIP · −10%')]):
            tier.update(level=level,percent=percent)
            loyalty_page.locator('input[type=tel]').fill('000000000'+str(num))
            box=loyalty_page.locator('.public-loyalty-status')
            box.locator('strong').filter(has_text=expected).wait_for(timeout=5000)
            label=box.inner_text()
            assert 'залишилось' not in label and '0 завершених' not in label, label
        print('PASS Chromium public loyalty tier DTO in mobile contact UI')
        loyalty_page.close()


        # Targeted calendar regression runs in its own short-lived page so the
        # existing mutation-plateau resilience scenario stays untouched.
        calendar_page=browser.new_page(viewport={'width':390,'height':844})
        calendar_page.route('**/*',route_handler)
        calendar_page.set_content(HTML,wait_until='domcontentloaded')
        calendar_page.add_script_tag(path=str(ROOT/'assets/vacleaner-core.js'))
        calendar_page.add_script_tag(path=str(ROOT/'assets/public-booking-slots.js'))
        calendar_page.add_script_tag(path=str(ROOT/'assets/public-experience.js'))
        calendar_page.evaluate("document.dispatchEvent(new Event('DOMContentLoaded'))")
        calendar_page.wait_for_timeout(160)
        bounds=calendar_page.evaluate("""()=>{const input=document.querySelector('.booking-date-grid input[type="date"]');const now=new Date();now.setHours(12,0,0,0);const pad=n=>String(n).padStart(2,'0');const today=now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate());const minDate=new Date(input.min+'T12:00:00');const maxDate=new Date(input.max+'T12:00:00');const months=['січень','лютий','березень','квітень','травень','червень','липень','серпень','вересень','жовтень','листопад','грудень'];return {today,min:input.min,max:input.max,span:Math.round((maxDate-minDate)/86400000),month:months[now.getMonth()]+' '+now.getFullYear()}}""")
        assert bounds['min']==bounds['today'], f"Stale static min was not rolled to today: {bounds}"
        assert bounds['span']==147, f"Fixture booking horizon changed while rolling bounds: {bounds}"
        calendar_page.locator('.vx-date-trigger').first.click()
        shown_month=calendar_page.locator('.vx-calendar-month').text_content().strip()
        assert shown_month==bounds['month'], f"Calendar opened on stale static-export month: {shown_month!r} != {bounds['month']!r}"
        assert calendar_page.locator('.vx-calendar-prev').is_disabled(), 'Previous-month navigation must be disabled at the current rolling minimum month'
        calendar_page.close()

        page=browser.new_page(viewport={'width':390,'height':844})
        errors=[]
        page.on('pageerror',lambda exc: errors.append(str(exc)))
        page.route('**/*',route_handler)
        # Public create must have durable browser storage and Web Crypto;
        # about:blank has no usable origin. This serves the exact local
        # synthetic fixture via an intercepted HTTPS navigation.
        page.route('https://booking-fixture.invalid/booking',lambda route:route.fulfill(status=200,content_type='text/html; charset=utf-8',body=HTML))
        page.goto('https://booking-fixture.invalid/booking',wait_until='domcontentloaded')
        page.evaluate("""window.__mutationCount=0;window.__cardChildMutations=0;window.__qaObserver=new MutationObserver(list=>window.__mutationCount+=list.length);window.__qaObserver.observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true});window.__cardObserver=new MutationObserver(list=>window.__cardChildMutations+=list.filter(m=>m.type==='childList'||m.type==='characterData').length);window.__cardObserver.observe(document.querySelector('.availability-card'),{childList:true,subtree:true,characterData:true});""")
        page.add_script_tag(path=str(ROOT/'assets/vacleaner-core.js'))
        page.add_script_tag(path=str(ROOT/'assets/public-booking-slots.js'))
        page.add_script_tag(path=str(ROOT/'assets/public-experience.js'))
        page.wait_for_timeout(450)
        first=page.evaluate('window.__mutationCount')
        page.wait_for_timeout(700)
        second=page.evaluate('window.__mutationCount')
        delta=second-first
        assert delta <= 5, f'Mutation storm detected after settle: {first} -> {second} (delta {delta})'

        before=page.url
        result=page.evaluate("""async()=>{const r=await fetch('https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'create',productCode:'puzzi',startDate:'2026-08-07',returnDate:'2026-08-08',pickupWindow:'evening',returnWindow:'evening'})});let d={};try{d=await r.clone().json()}catch{};return {status:r.status,data:d}}""")
        page.wait_for_timeout(260)
        card_text=page.locator('.availability-card').inner_text()
        panel_text=page.locator('.vx-nearest-availability-panel').inner_text()
        assert result['status']==409, result
        assert card_text=='Перевірка...', f'React-owned availability card was rewritten: {card_text!r}'
        assert page.evaluate('window.__cardChildMutations')==0, f"Nearest UX mutated React-owned availability card: {page.evaluate('window.__cardChildMutations')} mutations"
        assert 'На цей час техніка зайнята' in panel_text, panel_text
        assert '8 серпня' in panel_text, panel_text
        assert page.locator('.vx-use-nearest').count()==1
        # Repeated unavailable responses must update one external panel, never duplicate it.
        page.evaluate("""async()=>{await fetch('https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'availability',productCode:'puzzi',startDate:'2026-08-07',returnDate:'2026-08-08',pickupWindow:'evening',returnWindow:'evening'})})}""")
        page.wait_for_timeout(120)
        assert page.locator('.vx-nearest-availability-panel').count()==1
        assert page.evaluate('window.__cardChildMutations')==0
        # An available response removes only our external suggestion.
        page.evaluate("""async()=>{await fetch('https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'availability',productCode:'sc2',startDate:'2026-08-08',returnDate:'2026-08-09',pickupWindow:'morning',returnWindow:'morning'})})}""")
        page.wait_for_timeout(120)
        assert page.locator('.vx-nearest-availability-panel').count()==0
        assert page.evaluate('window.__cardChildMutations')==0
        assert page.url==before, f'Unavailable flow navigated away: {before} -> {page.url}'
        assert not errors, f'Page errors: {errors}'

        # Regression: generic delivery-copy normalization must never overwrite React booking totals.
        total_page=browser.new_page(viewport={'width':390,'height':844})
        total_page.set_content('''<!doctype html><html><body><form class="booking-form"><div class="booking-mobile-summary"><div><span>Разом · 1 доба</span><strong>1 250 грн</strong><small class="vx-mobile-delivery">Доставка: 250 грн</small></div></div><div class="booking-summary"><div class="booking-summary-total"><span>Разом</span><strong>1 250 грн</strong></div><p>Доставка: 250 грн</p></div></form></body></html>''',wait_until='domcontentloaded')
        total_page.add_style_tag(path=str(ROOT/'assets/booking-hardening-v4144.css'))
        # The minimal fixture represents the already initialized mobile stepper.
        total_page.locator('.booking-form').evaluate("e=>e.classList.add('vx-mobile-stepper')")
        total_page.add_script_tag(path=str(ROOT/'assets/vacleaner-core.js'))
        total_page.add_script_tag(path=str(ROOT/'assets/public-booking-slots.js'))
        total_page.add_script_tag(path=str(ROOT/'assets/public-experience.js'))
        total_page.evaluate("document.dispatchEvent(new Event('DOMContentLoaded'))")
        total_page.wait_for_timeout(260)
        active_total=total_page.get_by_role('button',name='Деталі розрахунку · 1 250 грн',exact=True)
        assert active_total.count()==1 and active_total.is_visible(), 'Accessible mobile total was not visible exactly once'
        assert active_total.get_attribute('aria-haspopup')=='dialog', 'Mobile total does not expose the details dialog'
        mobile_total=active_total.locator(':scope > .vx-total-number > strong').inner_text().strip()
        legacy_total=total_page.locator('.booking-mobile-summary > div > strong')
        assert not legacy_total.is_visible(), 'Legacy mobile total must not duplicate the active visible total'
        assert legacy_total.text_content().strip()==mobile_total, 'Legacy and active mobile totals diverged'
        desktop_total=total_page.locator('.booking-summary-total strong').inner_text().strip()
        assert mobile_total=='1 250 грн', f'Delivery normalizer overwrote mobile booking total: {mobile_total!r}'
        assert desktop_total=='1 250 грн', f'Delivery normalizer overwrote desktop booking total: {desktop_total!r}'
        assert '250 грн' in total_page.locator('.vx-mobile-delivery').inner_text(), 'Delivery note was lost while protecting booking total'
        total_page.close()

        print(f'Public booking resilience PASS: mutation plateau {first}->{second}; calendar opens on current rolling month; nearest suggestion never mutates React-owned availability card; booking total survives delivery-copy normalization.')
        browser.close()

if __name__=='__main__': main()
