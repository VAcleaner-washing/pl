"""Exercise shipped mobile forms in Chromium/WebKit with read-only, isolated I/O.

The iPhone profile and standalone flag are emulation, not a physical-device claim.
No fixture CSS or compatibility DOM is injected into the production shell.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
import e2e_smoke as smoke
import admin_idle_qa as idle
from modal_keyboard_qa import KEYBOARD_FIXTURE, expense_keyboard
from admin_entrypoint_finance_qa import exercise as finance_exercise, fixtures, pages_server


def readonly_api(config, forbidden, *, include_actual_delivery=False):
    bookings = fixtures(include_actual_delivery=include_actual_delivery)
    for row in bookings:
        if row['customer_phone'] == '+380951111111':
            row.update(customer_name='Тестова Олександра Олександрівна', customer_telegram='@test_client')
    smoke.BOOKINGS = bookings
    fallback = smoke.make_api_handler(config)
    client = {'phone': '+380951111111', 'name': bookings[0]['customer_name'],
              'telegram': '@test_client', 'preferred_contact': 'telegram',
              'address': 'Полтава, тестова вулиця, 10 · під’їзд 2, квартира 6',
              'document_type': 'ID-картка', 'document_verified_at': None}
    reads = {'list', 'calendar', 'clients', 'campaigns', 'referrals_expiring',
             'audit_log', 'lookup_customer', 'referral_summary', 'customer_sms_history', 'pending_bonus'}

    def handle(route):
        request = route.request
        payload = request.post_data_json if request.post_data else {}
        action = (payload or {}).get('action')
        if '/vacleaner-customer-documents-v1' in request.url and request.method in {'GET','POST'} and parse_qs(urlsplit(request.url).query).get('action') == ['view']:
            route.fulfill(status=200, content_type='application/json', body='{"url":null}')
            return
        if '/vacleaner-settings' in request.url and request.method != 'GET':
            forbidden.append({'url':request.url,'method':request.method})
            route.fulfill(status=409, content_type='application/json', body='{"error":"qa_write_forbidden"}')
            return
        if '/functions/v1/' in request.url and 'vacleaner-settings' not in request.url:
            if action not in reads:
                forbidden.append({'url': request.url, 'action': action})
                route.fulfill(status=409, content_type='application/json', body='{"error":"qa_write_forbidden"}')
                return
            body = {'list': {'bookings': bookings}, 'calendar': {'days': smoke.calendar_days()},
                    'clients': {'customers': [client]}, 'campaigns': {'campaigns': []},
                    'referrals_expiring': {'rewards': [], 'referrals': []},
                    'audit_log': {'entries': []}, 'lookup_customer': {'customer': None},
                    'referral_summary': {'referral': None},
                    'pending_bonus': {'bonus': None},
                    'customer_sms_history': {'consent': 'explicit', 'history': []}}[action]
            route.fulfill(status=200, content_type='application/json', body=json.dumps(body))
        else:
            fallback(route)
    return handle


def readable_fields(form, checks, label):
    small = form.locator('input:visible,select:visible,textarea:visible').evaluate_all('''els => els
      .filter(el => !['checkbox','radio','hidden'].includes(el.type))
      .filter(el => getComputedStyle(el).opacity !== '0' && getComputedStyle(el).pointerEvents !== 'none')
      .filter(el => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map(el => ({name:el.name,size:getComputedStyle(el).fontSize}))''')
    checks.check(not small, f'{label}: readable form fields {small}')


def close_edited_form(page, form, checks, label):
    operations = page.locator('html').get_attribute('data-admin-ui') == 'operations'
    form.locator('header [data-close]').click()
    if operations:
        # The reviewed operations UI protects an edited form. Exercise its real
        # keep/discard controls rather than bypassing the guard to close a fixture.
        dialog = page.locator('#labLeaveDialog')
        expect(dialog).to_be_visible()
        expect(form).to_be_attached()
        dialog.locator('[data-lab-keep]').click()
        expect(dialog).not_to_be_attached()
        expect(form).to_be_visible()
        form.locator('header [data-close]').click()
        expect(dialog).to_be_visible()
        dialog.locator('[data-lab-discard]').click()
        checks.check(True, label+': edited form requires explicit discard and supports continued editing')
    expect(form).not_to_be_attached()


def booking_form(page, checks, label):
    page.locator('#mobileNewBooking:visible,#newBooking:visible').first.click()
    form = page.locator('#bookingForm')
    expect(form).to_be_visible()
    readable_fields(form, checks, label+'/rental')
    checks.check(form.locator('footer').evaluate('''el=>{const r=el.getBoundingClientRect();
      return r.top>=0&&r.bottom<=innerHeight+1&&r.height>=44}'''), label+': booking footer fits viewport')
    form.locator('input[name="startDate"]').fill(smoke.iso(0))
    form.locator('input[name="returnDate"]').fill(smoke.iso(1))
    next_step = form.locator('.mobile-booking-next')
    if next_step.is_visible():
        next_step.click()
    form.locator('input[name="customerName"]').fill('Тестова Олександра Олександрівна')
    form.locator('input[name="customerPhone"]').fill('+380951111111')
    readable_fields(form, checks, label+'/client')
    if next_step.is_visible():
        next_step.click()
        readable_fields(form, checks, label+'/extras')
        next_step.click()
    readable_fields(form, checks, label+'/payment')
    outbound = form.locator('[data-logistics-kind="outbound"][data-logistics-value="delivery"]')
    returned = form.locator('[data-logistics-kind="return"][data-logistics-value="return_to_location"]')
    outbound.click()
    returned.click()
    checks.check(form.locator('[data-logistics-kind]').evaluate_all('els=>els.every(el=>el.getBoundingClientRect().height>=44)'), label+': logistics touch targets are at least 44 px')
    checks.check(form.locator('[name="deliveryOutboundMethod"]').input_value() == 'delivery'
                 and form.locator('[name="deliveryReturnMethod"]').input_value() == 'return_to_location',
                 label+': real independent logistics controls remain usable')
    readable_fields(form, checks, label+'/delivery')
    checks.check(smoke.no_horizontal_overflow(page), label+': booking has no horizontal overflow')
    checks.screenshot(page, label+'-booking-payment.png')
    close_edited_form(page, form, checks, label+'/rental')


def client_card(page, checks, label, width):
    card = page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000081"]')
    card.locator('[data-client-card]').first.click()
    form = page.locator('#clientEditor')
    expect(form).to_be_visible()
    checks.check(form.locator('h2').inner_text() == 'Тестова Олександра Олександрівна', label+': long client name preserved')
    history = form.locator('.client-rental-history article')
    history_ids = history.locator('[data-client-booking]').evaluate_all('els=>els.map(el=>el.dataset.clientBooking).sort()')
    checks.check(history.count() == 2 and history_ids == [
        '00000000-0000-4000-8000-000000000081',
        '00000000-0000-4000-8000-000000000082',
    ], label+': full rental history preserved for the selected client only')
    values = form.locator('.client-editor-summary strong').all_text_contents()
    checks.check(values[0] == '0' and smoke.normalized_text(values[1]) == '0 грн', label+': completed-only client statistics preserved')
    if width <= 900:
        checks.check(form.locator('.client-editor-summary').evaluate('el=>getComputedStyle(el).gridTemplateColumns.split(" ").length===2'), label+': four client metrics form two balanced rows')
        actions = form.locator('.client-quick-actions-v245 > *').evaluate_all('els=>els.map(el=>el.getBoundingClientRect().toJSON())')
        checks.check(len(actions) == 4 and abs(actions[0]['width']-actions[-1]['width']) <= 1, label+': primary and final client actions fill their rows')
        blocks = form.locator('.client-contact-read > div').evaluate_all('els=>els.map(el=>el.getBoundingClientRect().height)')
        checks.check(bool(blocks) and max(blocks) < 120, label+': contact rows do not stretch into empty space')
        summary_heights = form.locator('details.client-secondary-section > summary').evaluate_all('els=>els.map(el=>el.getBoundingClientRect().height)')
        checks.check(all(44 <= h <= 100 for h in summary_heights), label+': closed secondary sections stay compact and tappable')
    checks.check(smoke.no_horizontal_overflow(page), label+': client card has no horizontal overflow')
    checks.check(not form.locator('.client-contact-edit-fields').is_visible(), label+': contact editing starts closed')
    checks.screenshot(page, label+'-client-top.png')
    form.locator('.client-history-section').scroll_into_view_if_needed()
    history = form.locator('.client-rental-history article')
    checks.check(history.evaluate_all('''els=>els.every(el=>{
      const p=el.getBoundingClientRect();return [...el.querySelectorAll('strong,span,b,button')]
        .every(c=>{const r=c.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1});})'''), label+': history status, amount and button fit their card')
    checks.screenshot(page, label+'-client-history.png')
    form.locator('#clientContactEdit').click()
    expect(form.locator('.client-contact-edit-fields')).to_be_visible()
    readable_fields(form, checks, label+'/edit-client')
    form.locator('[name="customerName"]').fill('Тестова Олександра Олександрівна QA')
    expect(form.locator('footer')).to_be_visible()
    checks.check(form.locator('footer').evaluate('''el=>{const r=el.getBoundingClientRect();
      return r.top>=0&&r.bottom<=innerHeight+1}'''), label+': editing footer remains reachable')
    close_edited_form(page, form, checks, label+'/client')


def check_c2_header(page, checks, label, width):
    for view, title in [('bookings', 'Бронювання'), ('upcoming', 'Найближчі')]:
        idle.navigate(page, view)
        head = page.locator('.page-head')
        heading = head.locator('#pageTitle')
        row = head.locator('.admin-c2-heading-line')
        expect(heading).to_have_text(title)
        expect(row.locator('.admin-c2-wordmark')).to_have_count(1)
        if width > 900:
            expect(row.locator('.admin-c2-wordmark')).to_be_hidden()
            expect(page.locator('.sidebar .admin-c2-wordmark')).to_be_visible()
            checks.check(True, f'{label}/{view}: desktop sidebar wordmark visible')
            continue
        expect(row.locator('.admin-c2-wordmark')).to_be_visible()
        expect(row.locator('.admin-c2-wordmark')).to_have_attribute('aria-hidden', 'true')
        expect(head.locator('.native-alert-button')).to_be_visible()
        expect(page.locator('html')).to_have_attribute('data-c3-active', view)
        geometry = row.evaluate("""row=>{
          const [brand,title]=row.children, snippet=new Range();
          snippet.selectNodeContents(title);
          const br=brand.getBoundingClientRect(), tr=title.getBoundingClientRect();
          const bell=row.closest('.page-head').querySelector('.native-alert-button').getBoundingClientRect();
          const center=document.elementFromPoint(bell.x+bell.width/2,bell.y+bell.height/2);
          return [Math.round(tr.left-br.right),row.getBoundingClientRect().height,
            snippet.getClientRects().length, snippet.getBoundingClientRect().right<=bell.left+1,
            Boolean(center?.closest('.native-alert-button')),
            Math.abs((tr.left+tr.right)/2-innerWidth/2)<=1,
            bell.width>=44 && bell.height>=44];
        }""")
        gap_ok = geometry[0] >= 8 and geometry[5]
        checks.check(gap_ok and geometry[1:5] == [35,1,True,True] and geometry[6],
                     f'{label}/{view}: centered header fits, bell remains a 44px target {geometry}')
    idle.navigate(page, 'bookings')


def more_screen_layout(page, checks, label, width, height, mode):
    # The classic and actual production operations PWA share this More DOM. Simulate the physical phone safe
    # areas explicitly; WebKit/Chromium cannot attest the real iOS inset.
    short_webview=(width,height) in ((440,780),(402,760),(402,650))
    if mode != 'standalone' or (width, height) not in ((440,956),(440,894),(390,664),(320,568),(440,780),(402,760),(402,650)):
        return
    prior = page.evaluate("""() => ['--pwa-safe-top','--pwa-safe-bottom'].map(k =>
        [k,document.documentElement.style.getPropertyValue(k)])""")
    page.evaluate("""([t,b])=>{document.documentElement.style.setProperty('--pwa-safe-top',t+'px');
        document.documentElement.style.setProperty('--pwa-safe-bottom',b+'px')}""",
        [0,34] if short_webview else (([0,34] if height==894 else [62,34]) if width==440 else [20,0]))
    page.locator('.mobile-nav .more-nav:visible').click()
    menu = page.locator('.mobile-more-menu')
    expect(menu).to_be_visible()
    expect(menu.locator('[data-more-view]')).to_have_count(7)
    page.wait_for_timeout(150)
    # Native More enhancement is scheduled by a MutationObserver through RAF.
    # On a repeated opening immediately after viewport resize, the base tiles
    # can be visible before the profile/refresh rows exist. Wait for the real
    # enhanced controls (not a guessed delay or an optional geometry check).
    expect(menu.locator('.native-profile-card.native-v25-profile-static')).to_be_visible(timeout=5000)
    expect(menu.locator('.native-data-refresh')).to_be_visible(timeout=5000)
    expect(menu.locator('.mobile-more-grid')).to_be_visible(timeout=5000)
    expect(menu.locator('[data-quick-delivery]')).to_be_visible(timeout=5000)
    expect(menu.locator('.pwa-app-version')).to_have_count(1, timeout=5000)
    expect(menu.locator('.mobile-more-logout')).to_have_count(1, timeout=5000)
    geometry = menu.evaluate("""e=>{const b=e.getBoundingClientRect(),
       version=e.querySelector('.pwa-app-version').getBoundingClientRect(),
       logout=e.querySelector('.mobile-more-logout').getBoundingClientRect(),
       nav=document.querySelector('.mobile-nav').getBoundingClientRect();
       return {overflow:e.scrollHeight-e.clientHeight,version:version.bottom<=b.bottom+1,
         logout:logout.bottom<=b.bottom+1,nav:nav.height>=44,
         targets:[...e.querySelectorAll('[data-more-view],[data-quick-delivery]')].every(el=>el.getBoundingClientRect().height>=44),
         flex:getComputedStyle(e).overflowY};}""")
    # Approved premium 2×3 tiles and full-width settings row. Geometry must
    # be checked on the real menu, not a frozen prototype or hardcoded screenshot.
    grid = menu.evaluate("""e=>{
      const all=[...e.querySelectorAll('[data-more-view]')];
      const rects=all.map(el=>el.getBoundingClientRect()), g=e.querySelector('.mobile-more-grid').getBoundingClientRect();
      const profile=e.querySelector('.native-profile-card').getBoundingClientRect(),
        refresh=e.querySelector('.native-data-refresh').getBoundingClientRect();
      const ids=all.map(el=>el.dataset.moreView), quick=e.querySelector('[data-quick-delivery]'), qr=quick.getBoundingClientRect();
      const paired=[0,2,4].every(i=>Math.abs(rects[i].top-rects[i+1].top)<=1 &&
        rects[i].right<=rects[i+1].left+1 && rects[i].width>100 && rects[i+1].width>100 &&
        (i===0 || rects[i].top>=rects[i-2].bottom-1));
      return {ids,paired,quick:Math.abs(qr.left-g.left)<=1&&Math.abs(qr.right-g.right)<=1&&qr.bottom<=rects[0].top+1&&qr.height>=44,settings:Math.abs(rects[6].left-g.left)<=1 && Math.abs(rects[6].right-g.right)<=1 &&
        rects[6].top>=rects[5].bottom-1,joined:Math.abs(profile.bottom-refresh.top)<=1,
        horizontal:e.scrollWidth-e.clientWidth,
        visible:all.every(el=>{const text=el.querySelector('span');return text && text.scrollWidth<=text.clientWidth+1;}),
        refresh:refresh.height>=44,divider:getComputedStyle(e.querySelector('.mobile-more-grid'),'::before').backgroundImage!=='none',
        tileHeights:rects.slice(0,6).map(r=>r.height),settingsHeight:rects[6].height,
        tileGap:rects[2].top-rects[0].bottom,
        verticalContent:all.every(el=>{const t=el.querySelector('span').getBoundingClientRect(),r=el.getBoundingClientRect();return t.bottom<=r.bottom+1;}),
        footerGap:document.querySelector('.mobile-nav').getBoundingClientRect().top-e.querySelector('.pwa-app-version').getBoundingClientRect().bottom};
    }""")
    checks.check(grid['ids']==['equipment','clients','campaigns','finances','analytics','chemistry','settings'] and
                 grid['paired'] and grid['quick'] and grid['settings'] and grid['joined'] and grid['horizontal']<=1 and
                 grid['visible'] and grid['refresh'] and grid['divider'] and grid['verticalContent'],
                 f'{label}: premium More layout, all original targets and no horizontal overflow {grid}')
    if (width,height) in ((440,956),(440,894)):
        checks.check(geometry['overflow']<=1 and geometry['version'] and geometry['logout'] and geometry['targets'] and geometry['nav'],
                     f'{label}: physical-size More fits without scrolling {geometry}')
        checks.check(all(84<=h<=94 for h in grid['tileHeights']) and 60<=grid['settingsHeight']<=66 and
                     8<=grid['tileGap']<=12 and 35<=grid['footerGap']<=65,
                     f'{label}: approved tall-phone visual proportions (tile, settings, gap, footer) {grid}')
    else:
        checks.check(geometry['flex'] in ('auto','scroll') and geometry['targets'],
                     f'{label}: compact viewport retains accessible scrolling {geometry}')
        if short_webview and geometry['overflow']>1 and page.context.browser.browser_type.name=='chromium':
            box=menu.bounding_box()
            page.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2)
            page.mouse.wheel(0,geometry['overflow']+200)
            page.wait_for_function("() => document.querySelector('#mobileMoreMenu').scrollTop>0")
            checks.check(menu.evaluate('el=>el.scrollTop>0'), f'{label}: real scrolling moves the menu content')
        menu.locator('.mobile-more-logout').scroll_into_view_if_needed()
        checks.check(menu.locator('.mobile-more-logout').evaluate("""el=>{const r=el.getBoundingClientRect(),b=el.closest('.mobile-more-menu').getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1}"""),
                     f'{label}: logout remains reachable, no clipping')
    # Match the existing production worker QA's minimum readable footer size,
    # and prove the version is reachable above fixed navigation on small screens.
    version_item = menu.locator('.pwa-app-version')
    expect(version_item).to_have_count(1)
    version_item.scroll_into_view_if_needed()
    expect(version_item).to_be_visible()
    if short_webview and geometry['overflow']>1:
        # Mobile WebKit does not support wheel input through Playwright; the
        # actual scrollport must still change and reveal the real footer.
        checks.check(menu.evaluate('el=>el.scrollTop>0'), f'{label}: scrollport reached the footer')
    footer = version_item.evaluate("""el=>{const r=el.getBoundingClientRect(),nav=document.querySelector('.mobile-nav').getBoundingClientRect(),menu=el.closest('.mobile-more-menu').getBoundingClientRect();
      return {font:parseFloat(getComputedStyle(el).fontSize),
        clear:r.x>=0&&r.right<=innerWidth+1&&r.top>=menu.top-1&&r.bottom<=menu.bottom+1&&r.bottom<=nav.top+1};}""")
    checks.check(footer['font']>=12 and footer['clear'],
                 f'{label}: More version readable (>=12px) and clear of navigation {footer}')
    page.keyboard.press('Escape')
    expect(menu).not_to_be_attached()
    page.evaluate("""prior=>prior.forEach(([k,v])=>v?document.documentElement.style.setProperty(k,v):document.documentElement.style.removeProperty(k))""",prior)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', default='dist')
    parser.add_argument('--browser', choices=['chromium', 'webkit'], default='chromium')
    parser.add_argument('--artifacts', default='pwa-test-results/mobile-forms')
    args = parser.parse_args()
    checks = smoke.Checks(Path(args.artifacts).resolve())
    config = json.loads((smoke.PROJECT_ROOT/'config/vacleaner.json').read_text())
    forbidden = []
    with pages_server(Path(args.root).resolve()) as base, sync_playwright() as p:
        options = {'headless': True}
        if args.browser == 'chromium':
            options['args'] = ['--no-sandbox']
        executable = os.environ.get(f'PLAYWRIGHT_{args.browser.upper()}_EXECUTABLE')
        if executable:
            options['executable_path'] = executable
        browser = getattr(p, args.browser).launch(**options)
        version = browser.version
        for mode in ['browser', 'standalone']:
            for width, height in [(320,568),(390,664),(440,956),(844,390),(932,430)]:
                label = f'{args.browser}-{mode}-{width}x{height}'
                profile = {k:v for k,v in p.devices['iPhone 13'].items() if k != 'default_browser_type'}
                profile.update(viewport={'width':width,'height':height}, device_scale_factor=1, service_workers='block')
                context = browser.new_context(**profile)
                context.add_init_script(smoke.session_script())
                if mode == 'standalone':
                    context.add_init_script("Object.defineProperty(navigator,'standalone',{get:()=>true})")
                smoke.install_routes(context, base, readonly_api(config, forbidden, include_actual_delivery=True))
                page = context.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                try:
                    page.goto(base+'/admin/bronuvannia/#bookings', wait_until='networkidle')
                    if page.locator('html').get_attribute('data-admin-ui') == 'operations':
                        check_c2_header(page, checks, label, width)
                        # Full-view finance assertions stay intact; select it using
                        # the same visible preference control as the administrator.
                        bookings_tab = page.locator('.mobile-nav [data-mobile-view="bookings"]')
                        if bookings_tab.is_visible():
                            bookings_tab.click()
                        page.locator('#labListMode [data-compact="false"]').click()
                        expect(page.locator('#labListMode [data-compact="false"]')).to_have_attribute('aria-pressed', 'true')
                    more_screen_layout(page, checks, label, width, height, mode)
                    if mode == 'standalone' and (width,height) == (440,956):
                        # iOS black status-bar occupies screen space outside the
                        # installed webview. The same 440x956 physical screen can
                        # expose a 440x894 CSS viewport with safe-top zero.
                        page.set_viewport_size({'width':440,'height':894})
                        try:
                            more_screen_layout(page, checks, label+'-black-status-webview',440,894,mode)
                            # Embedded ChatGPT/Safari webviews expose a shorter viewport.
                            # Do not compress to impossible height: real scrolling must
                            # still reach both Logout and version above fixed navigation.
                            for sw,sh in ((440,780),(402,760),(402,650)):
                                page.set_viewport_size({'width':sw,'height':sh})
                                more_screen_layout(page, checks, label+f'-short-webview-{sw}x{sh}',sw,sh,mode)
                        finally:
                            page.set_viewport_size({'width':width,'height':height})
                    finance_exercise(page, checks, label)
                    booking_form(page, checks, label)
                    client_card(page, checks, label, width)
                    checks.check(not errors, label+': no runtime errors '+repr(errors))
                except Exception as exc:
                    checks.check(False, label+': '+str(exc))
                    checks.capture_failure(page, label)
                finally:
                    context.close()
        if (Path(args.root)/'assets/admin-operations-forms.js').is_file():
            # Isolate simulated viewport events from all native form exercises.
            for width, height in ((390,664),(844,390)):
                profile.update(viewport={'width':width,'height':height})
                context = browser.new_context(**profile)
                context.add_init_script(smoke.session_script())
                context.add_init_script(KEYBOARD_FIXTURE)
                smoke.install_routes(context, base, readonly_api(config, forbidden))
                page = context.new_page()
                try:
                    page.goto(base+'/admin/bronuvannia/#bookings', wait_until='networkidle')
                    expense_keyboard(page, checks.artifacts/f'c1-expense-keyboard-{width}')
                    checks.check(True, f'C1/{width}: expense field and submit stay above keyboard; input retained')
                except Exception as exc:
                    checks.check(False, f'C1/{width} expense keyboard: '+str(exc))
                    checks.capture_failure(page, f'c1-expense-keyboard-{width}')
                finally:
                    context.close()
        browser.close()
    checks.check(not forbidden, 'No business mutations attempted: '+repr(forbidden))
    checks.artifacts.mkdir(parents=True, exist_ok=True)
    result = {'browser':args.browser,'engineVersion':version,'passed':checks.passed,'failed':checks.failed,
              'physicalDevice':False,'liveWrites':False,'status':'failed' if checks.failed else 'passed'}
    (checks.artifacts/'result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result,ensure_ascii=False))
    return int(bool(checks.failed))


if __name__ == '__main__':
    raise SystemExit(main())
