"""Normal-path candidate acceptance, with every remote request intercepted.

CI runs in the pinned remote runtime. --local-fixtures explicitly marks a
supplementary local run. Neither mode connects to production or stage,
installs a physical PWA, sends a message, or proves native iPhone behavior.
"""
import argparse
import datetime
import json
import os
import re
import traceback
from pathlib import Path
from urllib.parse import urlsplit

from e2e_smoke import admin_catalog_fixture
from playwright.sync_api import expect, sync_playwright
from admin_entrypoint_finance_qa import pages_server
from admin_purchase_comment_qa import verify_purchase_comment
from admin_payment_confirmation_qa import verify_payment_confirmation
from admin_idle_qa import navigate
from desktop_shell_qa import verify_desktop_shell
from admin_equipment_fleet_qa import verify_equipment_tabs
from ux01_dashboard_qa import verify_dashboard, verify_financial_states

ROOT = Path(__file__).resolve().parents[1]
PRODUCTION_ORIGIN = 'https://yweluzclearwrazdkahu.supabase.co'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', choices=['chromium', 'webkit'], required=True)
    parser.add_argument('--width', type=int, choices=[440, 1440], required=True)
    parser.add_argument('--artifacts', required=True)
    parser.add_argument('--local-fixtures', action='store_true', help='Supplementary local run; all APIs remain intercepted, not native iPhone acceptance')
    args = parser.parse_args()
    if os.environ.get('GITHUB_ACTIONS') != 'true' and not args.local_fixtures:
        parser.error('Run in the existing remote CI browser environment only')
    out = Path(args.artifacts).resolve()
    out.mkdir(parents=True, exist_ok=True)
    fixture = json.loads((ROOT / 'staging/fixtures/mobile-layout.json').read_text())
    candidate = ROOT / 'release-candidate-test-results/dist'
    assert fixture['mode'] == 'synthetic-stage-layout-fixture'
    assert json.loads((candidate / 'release.json').read_text())['build'] == json.loads((ROOT / 'release.json').read_text())['build']
    first_day = datetime.datetime.fromisoformat(fixture['fixedTime']).date()
    calendar = [{'date': (first_day + datetime.timedelta(days=i)).isoformat(),
                 'resources': {key: {'label': key, 'capacity': 2, 'morning': 2, 'evening': 2}
                               for key in ['abir', 'jimmy', 'puzzi', 'sc2']}}
                for i in range(14)]
    results, calls, unexpected, errors = [], [], [], []
    baseline_saves, reject_baseline_once = [], [True]
    dashboard_fixture = [None]
    fleet_units = []
    for code, model, cost in [('puzzi', 'Kärcher Puzzi 8/1', 24000), ('sc2', 'Kärcher SC 2 Deluxe', 6500), ('abir', 'ABIR WD8', 5000)]:
        for n in (1,2):
            fleet_units.append({'id': f'{code}-{n}', 'resource_code': code, 'physical_model': model, 'unit_number': n, 'status': 'ready', 'purchase_cost': cost, 'purchase_source': 'legacy_baseline'})
    fleet_units.extend([
        {'id':'bx','resource_code':'jimmy','physical_model':'BX 7 Pro','unit_number':1,'status':'ready','purchase_cost':3750,'purchased_on':'2026-06-17','purchase_source':'recorded_purchase'},
        {'id':'old-jimmy','resource_code':'jimmy','physical_model':'Jimmy JV35','unit_number':2,'status':'retired','purchase_cost':4500,'purchased_on':'2024-04-02','purchase_source':'recorded_purchase'},
        {'id':'new-jimmy','resource_code':'jimmy','physical_model':'Jimmy JV35','unit_number':3,'status':'ready','purchase_cost':2900,'purchase_source':'pending_reconciliation'}
    ])
    fleet_fixture = {'units': fleet_units, 'inventory':[{'resource_code': code, 'capacity':2,'active':True} for code in ('puzzi','sc2','abir','jimmy')], 'issued':{'jimmy':1}}

    campaign_fixture = [
        dict(id='c8-product', name='PRODUCT · abir', campaign_type='product', status='active',
             discount_type='percent', discount_value=10, smsRecipientCount=11, assignedCodes=3,
             activationCount=3, usedCount=2, revenue=2900, discountGiven=290, conversion=18.2,
             conversionBasis='sms', conversionBase=11, conversionUses=2,
             conversionDefinition='distinct_customers', codes=[]),
        dict(id='c8-weekday', name='WEEKDAY', campaign_type='weekday', status='active',
             discount_type='percent', discount_value=10, codes=[]),
        dict(id='c8-custom', name='Тестова назва власника', campaign_type='return', status='paused',
             assignedCodes=1, usedCount=0, revenue=0, discountGiven=0, conversion=None,
             conversionReason='missing_timestamps', conversionBasis='sms', smsRecipientCount=1,
             conversionDefinition='distinct_customers', codes=[]),
        dict(id='expired-issue', name='Закрита видача', campaign_type='return', status='active',
             starts_at='2000-01-01T00:00:00Z', issuance_ends_at='2000-02-01T00:00:00Z',
             ends_at='2199-01-01T00:00:00Z', codes=[{'code': 'FIXTURE-CODE'}]),
        dict(id='expired-end', name='Минула кампанія', campaign_type='product', status='active',
             ends_at='2000-01-01T00:00:00Z', codes=[]),
        dict(id='ended', name='Архівна кампанія', campaign_type='return', status='ended', codes=[]),
        dict(id='future', name='Майбутня кампанія', campaign_type='personal', status='active',
             starts_at='2199-01-01T00:00:00Z', codes=[]),
    ]
    sms_audience_mode = ['inactive']
    settings_without_baseline = {key: value for key, value in fixture['settings'].items() if key != 'equipmentBaselines'}

    def check(name, passed, **evidence):
        results.append({'name': name, 'passed': bool(passed), **evidence})
        print(('PASS: ' if passed else 'FAIL: ') + name, flush=True)

    def route_api(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname in ['127.0.0.1', 'localhost']:
            return route.continue_()
        if url.scheme + '://' + url.netloc != PRODUCTION_ORIGIN:
            unexpected.append({'host': url.hostname, 'path': url.path, 'method': req.method})
            return route.abort()
        headers = {'Access-Control-Allow-Origin': '*',
                   'Access-Control-Allow-Headers': 'authorization,apikey,content-type',
                   'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Cache-Control': 'no-store'}
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers=headers)
        payload = req.post_data_json if req.method == 'POST' else {}
        payload = payload or {}
        action = payload.get('action')
        calls.append({'path': url.path, 'method': req.method, 'action': action})
        status = 200
        if url.path == '/auth/v1/token':
            assert payload.get('email') == 'vahome.aroma@gmail.com'
            body = {'access_token': 'candidate-synthetic-token', 'refresh_token': 'candidate-synthetic-refresh',
                    'expires_in': 3600, 'token_type': 'bearer',
                    'user': {'id': '00000000-0000-4000-8000-000000000061', 'email': 'fixture-only@invalid.example'}}
        elif url.path == '/auth/v1/settings':
            body = {'disable_signup': True}
        elif url.path == '/auth/v1/user':
            body = {'id': '00000000-0000-4000-8000-000000000061', 'email': 'fixture-only@invalid.example'}
        elif url.path.endswith('/vacleaner-settings'):
            if req.method == 'GET':
                body = {**fixture['settings'], 'settingsScope':'admin','catalog':admin_catalog_fixture(fixture['settings']['catalog'])}
            elif isinstance(payload.get('equipmentBaselines'), dict):
                assert set(payload) == {'equipmentBaselines'}, 'Purchase save must not include unrelated settings'
                baseline_saves.append(payload['equipmentBaselines'])
                if reject_baseline_once[0]:
                    reject_baseline_once[0] = False
                    body, status = {'error': 'service_error'}, 503
                else:
                    fixture['settings']['equipmentBaselines'] = payload['equipmentBaselines']
                    body = {'equipmentBaselines': payload['equipmentBaselines']}
            else:
                body, status = {'error': 'service_error'}, 503
        elif url.path.endswith('/vacleaner-equipment-admin-v1'):
            if action == 'list': body = fleet_fixture
            elif action == 'unit_history': body = {'events': [], 'nextOffset': None}
            else:
                unexpected.append({'path': url.path, 'method': req.method, 'action': action})
                return route.abort()
        elif action == 'list':
            body = dashboard_fixture[0] or {'bookings': fixture['bookings'], 'expenses': []}
        elif action == 'clients':
            body = {'customers': []}
        elif action == 'campaigns':
            body = {'campaigns': campaign_fixture}
        elif action in {'sms_status', 'sms_dispatches'}:
            body = {'dispatches': [], 'senderStatus': {'status': 1}}
        elif action == 'sms_audience':
            if sms_audience_mode[0] == 'inactive':
                body, status = {'error': 'campaign_inactive'}, 409
            elif sms_audience_mode[0] == 'offline':
                body, status = {'error': 'service_error'}, 503
            elif sms_audience_mode[0] == 'available':
                body = {'customers': [
                    {'phone': '+380000000001', 'name': 'Тест A', 'selectable': True, 'consent': 'explicit', 'completedOrders': 2, 'daysDormant': 200},
                    {'phone': '+380000000002', 'name': 'Тест B', 'selectable': True, 'consent': 'explicit', 'completedOrders': 5, 'daysDormant': 100},
                ]}
            else:
                body = {'customers': []}
        elif action == 'calendar':
            from_date = datetime.date.fromisoformat(payload.get('from') or first_day.isoformat())
            body = {'days': [dict(calendar[i],date=(from_date+datetime.timedelta(days=i)).isoformat()) for i in range(14)]}
        elif action == 'referrals_expiring':
            body = {'rewards': []}
        elif action == 'referral_analytics':
            body = {'messages': [], 'uses': [], 'rewards': [], 'customers': [], 'bookings': []}
        elif action == 'lookup_customer':
            body = {'customer': None}
        elif action == 'audit_log':
            body = {'entries': [{'event_type': 'insert', 'created_at': fixture['fixedTime']}]}
        elif action == 'health':
            body = {'reservation': {'healthy': True}, 'push': {'healthy': False, 'activeSubscriptions': 0}}
        elif url.path.endswith(('/vacleaner-push', '/vacleaner-sms-v2', '/vacleaner-address-v1', '/vacleaner-reminders-v1')):
            body, status = {'error': 'fixture_integration_unavailable', 'delivered': False}, 503
        else:
            unexpected.append({'path': url.path, 'method': req.method, 'action': action})
            return route.abort()
        return route.fulfill(status=status, headers=headers, content_type='application/json', body=json.dumps(body))

    def capture(page, name):
        # Capture the completed visual state without disabling animations or
        # changing the original behavioral assertions. Infinite spinners remain.
        page.evaluate('''async()=>{
          await Promise.all(document.getAnimations().filter(a=>
            Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));
        }''')
        page.screenshot(path=str(out / (name + '.png')))

    def surface(page, name, selector='#view'):
        node = page.locator(selector)
        expect(node).to_be_visible()
        box = node.evaluate('''el=>({width:innerWidth,root:document.documentElement.scrollWidth,
          scroll:el.scrollWidth,client:el.clientWidth})''')
        check(name + ' remains within the real content width', box['root'] <= args.width + 1 and box['scroll'] <= box['client'] + 1, geometry=box)

    with pages_server(candidate) as base, sync_playwright() as pw:
        options = {'headless': True}
        if args.browser == 'chromium':
            options['args'] = ['--no-sandbox']
            if args.local_fixtures and os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):
                options['executable_path'] = os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']
        browser = getattr(pw, args.browser).launch(**options)
        device = {k: v for k, v in pw.devices['iPhone 17 Pro Max'].items() if k != 'default_browser_type'} if args.width == 440 else {}
        device.update(viewport={'width': args.width, 'height': 956}, timezone_id='Europe/Kyiv', service_workers='block')
        context = browser.new_context(**device)
        context.route('**/*', route_api)
        context.tracing.start(screenshots=True, snapshots=True, sources=True)
        if args.width == 440:
            context.add_init_script("Object.defineProperty(navigator,'standalone',{value:true})")
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.clock.set_fixed_time(datetime.datetime.fromisoformat(fixture['fixedTime']))
        try:
            # Use the actual candidate's inline guard and base CSS, outside auth/data.
            shell = context.new_page()
            try:
                markup = (candidate / 'admin/bronuvannia/index.html').read_text()
                guard = re.search(r'<style id="mobile-shell-first-paint">(.*?)</style>', markup)
                assert guard, 'Missing mobile boot guard in the served artifact'
                shell.set_content('<meta name="viewport" content="width=device-width,initial-scale=1">'
                                  + '<style>' + guard.group(1) + '</style>'
                                  + '<body class="admin-shell-ready"><aside class="sidebar">Desktop</aside>'
                                  + '<nav class="mobile-nav">Mobile</nav></body>')
                if args.width == 440:
                    expect(shell.locator('.sidebar')).to_be_hidden()
                    expect(shell.locator('.mobile-nav')).to_be_hidden()
                shell.add_style_tag(content=(candidate / 'assets/admin-v250.css').read_text())
                expect(shell.locator('.mobile-nav' if args.width == 440 else '.sidebar')).to_be_visible()
                expect(shell.locator('.sidebar' if args.width == 440 else '.mobile-nav')).to_be_hidden()
                check('Fallback prevents raw mobile navigation and yields to fully styled mobile and desktop shells', True)
            finally:
                shell.close()
            page.goto(base + '/admin/bronuvannia/')
            expect(page.locator('#authForm')).to_be_visible()
            expect(page.locator('.lab-banner,.lab-tools')).to_have_count(0)
            expect(page.locator('#authForm [name=login]')).to_have_value('vacleaner')
            page.locator('#authForm [name=password]').fill('candidate-synthetic-fixture-password')
            page.locator('#authForm [type=submit]').click()
            expect(page.locator('.booking-card,.upcoming-row').first).to_be_visible()
            expect(page.locator('html')).to_have_attribute('data-admin-ui', 'operations')
            check('normal login uses canonical aliases and no test banner or transport', True)
            if args.width == 1440:
                verify_desktop_shell(page)
                check('D1 desktop chrome, keyboard, scroll, hit targets and responsive boundary', True)
            if args.width == 440:
                navigate(page, 'upcoming')
                # The shared presentation attaches on the next scheduled frame.
                expect(page.locator('html')).to_have_attribute('data-c3-active', 'upcoming')
                expect(page.locator('.c3-bar')).to_be_visible()
                page.evaluate("()=>{document.documentElement.style.setProperty('--pwa-safe-top','59px');document.documentElement.style.setProperty('--pwa-safe-bottom','34px')}")
                chrome = page.evaluate('''()=>{
                  const link=document.querySelector('link[href*="/assets/admin-operations.css"]'),
                    main=document.querySelector('.main'),title=document.querySelector('#pageTitle');
                  if(!link||!main||!title)throw Error('Normal chrome comparison controls missing');
                  const measure=()=>{const m=main.getBoundingClientRect(),t=title.getBoundingClientRect(),s=getComputedStyle(main);
                    return{mainTop:m.top,mainHeight:m.height,paddingTop:parseFloat(s.paddingTop),
                      titleTop:t.top,titleBottom:t.bottom,scrollTop:main.scrollTop}};
                  const disabled=link.disabled,inline=main.style.getPropertyValue('padding-top'),
                    priority=main.style.getPropertyPriority('padding-top');
                  let canonical,candidate,withReservedGap,restored;
                  try{
                    // The approved normal PWA can own its safe area through
                    // inner padding while its scroll owner begins at y=0.
                    // Compare first visible content with the same canonical
                    // chrome, rather than requiring a different scroll owner.
                    candidate=measure();
                    main.style.setProperty('padding-top',(candidate.paddingTop+48)+'px','important');
                    withReservedGap=measure();
                  }finally{
                    if(inline)main.style.setProperty('padding-top',inline,priority);else main.style.removeProperty('padding-top');
                    restored=measure();
                  }
                  try{link.disabled=true;canonical=measure()}
                  finally{link.disabled=disabled}
                  return{safeTop:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pwa-safe-top')),
                    canonical,candidate,withReservedGap,restored};
                }''')
                expected = chrome['canonical']['titleTop']
                check('normal mobile visible content keeps canonical safe-area spacing without a reserved test-header gap',
                      chrome['safeTop'] == 59 and expected >= 59 and
                      chrome['candidate']['titleTop'] >= 59 and
                      abs((chrome['canonical']['paddingTop'] - chrome['candidate']['paddingTop']) - 14) <= 1 and
                      abs(chrome['restored']['titleTop'] - chrome['candidate']['titleTop']) <= 1,
                      geometry=chrome)
                check('the same visible-content check rejects an injected48px reserved header gap',
                      chrome['withReservedGap']['titleTop'] - chrome['candidate']['titleTop'] >= 47 and
                      abs(chrome['withReservedGap']['titleTop'] - expected) > 1,
                      geometry=chrome)
                nav = page.locator('.mobile-nav').bounding_box()
                targets = page.locator('.mobile-nav>button').evaluate_all('els=>els.map(el=>el.getBoundingClientRect().toJSON())')
                check('five navigation targets remain reachable above the viewport edge', len(targets) == 5 and all(t['height'] >= 44 and t['width'] >= 44 and t['bottom'] <= 957 for t in targets) and abs(nav['y'] + nav['height'] - 956) <= 1, targets=targets)
                # Measure real geometry after navigation, not the presence of a CSS rule.
                original = page.viewport_size
                page.set_viewport_size({'width':390,'height':original['height']})
                headings = {}
                for section in ('bookings','upcoming','calendar','equipment','clients','campaigns','finances','analytics','chemistry','settings'):
                    navigate(page, section)
                    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
                    page.locator('.main').evaluate('el=>el.scrollTop=0')
                    headings[section]=page.evaluate('''()=>{
                      const rect=s=>document.querySelector(s).getBoundingClientRect();
                      const line=rect('.admin-c2-heading-line'), logo=rect('.page-head .admin-c2-wordmark'), title=rect('#pageTitle');
                      return {top:line.top,logo:logo.top,title:title.top,logoRight:logo.right,titleLeft:title.left};
                    }''')
                reference=headings['bookings']
                check('all ten main mobile headers share the Booking safe-area baseline',
                      abs(reference['top']-75)<=1 and all(
                        all(abs(m[k]-reference[k])<=1 for k in ('top','logo','title')) and m['logoRight']<=m['titleLeft']
                        for m in headings.values()),headings=headings)
                page.locator('.mobile-nav .more-nav').click()
                expect(page.locator('#mobileMoreMenu [data-more-view]')).to_have_count(7)
                page.keyboard.press('Escape')
                expect(page.locator('#mobileMoreMenu')).not_to_be_attached()
                page.set_viewport_size(original)
            for name in ['upcoming', 'bookings', 'calendar', 'equipment', 'clients', 'campaigns', 'finances', 'analytics', 'chemistry', 'settings']:
                navigate(page, name)
                surface(page, name)
                if name in ('equipment', 'finances'):
                    if name == 'equipment':
                        page.locator('[data-eq-tab=overview]').click()
                        page.locator('#equipmentAcquire').click()
                        form = page.locator('#equipmentAcquisitionForm')
                        field = form.locator('[name=date]')
                    else:
                        page.locator('#dashboardAddExpense:visible, #addExpense:visible').first.click()
                        form = page.locator('#expenseForm')
                        field = form.locator('[name=spentOn]')
                    display = form.locator('.admin-finance-date .expense-date-display')
                    expect(field).to_have_attribute('type', 'date')
                    expect(field).to_have_attribute('lang', 'uk-UA')
                    expect(field).to_have_attribute('required', '')
                    test_date='2025-12-05'
                    field.fill(test_date)
                    expect(field).to_have_value(test_date)
                    expect(display).to_have_text('05.12.2025')
                    if name == 'equipment':
                        form.locator('[name=model]').select_option('Kärcher SC 2 Deluxe')
                        form.locator('[name=cost]').fill('2300')
                    else:
                        # A real text change deterministically exercises discard
                        # in both native date-input engines; never submit here.
                        form.locator('[name=amount]').fill('23')
                        expect(form.locator('[name=amount]')).to_have_value('23')
                    widths=(320,390,440) if args.width==440 else (1440,)
                    initial=page.viewport_size
                    for width in widths:
                        page.set_viewport_size({'width':width,'height':initial['height']})
                        visual=display.evaluate("""el=>{
                          const box=el.parentElement, input=box.querySelector('input'), s=getComputedStyle(el);
                          const a=el.getBoundingClientRect(),b=box.getBoundingClientRect(),c=input.getBoundingClientRect();
                          return {font:s.fontSize,weight:s.fontWeight,align:s.textAlign,
                            inset:a.left-b.left,center:Math.abs((a.top+a.bottom-b.top-b.bottom)/2),
                            overlay:c.width>=b.width-3,height:b.height,right:b.right};
                        }""")
                        assert visual['font']=='16px' and visual['weight']=='500' and visual['align']=='left',visual
                        assert 13<=visual['inset']<=17 and visual['center']<=1 and visual['overlay'] and visual['height']>=44 and visual['right']<=width,visual
                        if width in (390,1440):
                            page.evaluate('document.activeElement?.blur()')
                            display.scroll_into_view_if_needed()
                            capture(page,f'finance-date-{name}-{width}')
                    page.set_viewport_size(initial)
                    form.locator('footer [data-close]').first.click()
                    page.locator('#labLeaveDialog [data-lab-discard]').click()
                    expect(form).to_have_count(0)
                    check(f'{name}: matching finance date typography, geometry and native value',True)
                if name == 'bookings' and args.width == 440:
                    issued = next(b for b in fixture['bookings'] if b['status']=='issued' and b['product_code']=='puzzi')
                    card = page.locator(f'.booking-card[data-id="{issued["id"]}"]')
                    form = page.locator('#financeForm')
                    submit = form.locator('footer [type=submit]')
                    back = form.locator('footer [data-close]')
                    fixed = form.locator('[data-return-story-fixed]')
                    used = form.locator('[name=used]')
                    summary = form.locator('.finance-flow-summary')
                    card.locator('[data-action="finance"]').click()
                    expect(form.get_by_role('heading', name='Попередній розрахунок')).to_be_visible()
                    expect(back).to_have_text('Закрити')
                    expect(fixed).to_be_visible()
                    expect(summary).to_contain_text('0 − 0 бонус = 0 грн')
                    back.click()
                    expect(form).not_to_be_attached()
                    card.locator('[data-action="complete"]').click()
                    expect(form.get_by_role('heading', name='Закриття оренди')).to_be_visible()
                    expect(back).to_have_text('Назад')
                    expect(submit).to_have_text('Зберегти й закрити оренду')
                    expect(fixed).to_have_count(0)
                    expect(form.locator('.return-story-switch small')).to_contain_text('Перші 2')
                    used.fill('1')
                    expect(summary).to_contain_text('1 платна порція · 50 грн')
                    expect(summary).to_contain_text('450 грн')
                    form.locator('[name=storyMention]').check()
                    expect(summary).to_contain_text('0 платних порцій · 0 грн')
                    expect(summary).to_contain_text('500 грн')
                    used.fill('3')
                    expect(summary).to_contain_text('1 платна порція · 50 грн')
                    expect(summary).to_contain_text('450 грн')
                    used.fill('0')
                    form.locator('[name=storyMention]').uncheck()
                    back.click()
                    leave = page.locator('#labLeaveDialog')
                    expect(leave).to_be_visible()
                    leave.get_by_role('button',name='Вийти без збереження').click()
                    expect(form).not_to_be_attached()
                    check('closing copy shows actual paid portions and unchanged totals, leaves preliminary copy untouched',True)
                if name == 'upcoming':
                    board = page.locator('#view')
                    toggle = page.locator('.c3-filter-toggle')
                    scopes = page.locator('#c8UpcomingOptions')
                    if args.width == 440:
                        for width in (320, 390, 440):
                            page.set_viewport_size({'width':width,'height':956})
                            expect(scopes).not_to_be_visible()
                            toggle.click()
                            expect(toggle).to_have_attribute('aria-expanded','true')
                            expect(toggle).to_have_attribute('aria-controls','c8UpcomingOptions')
                            expect(scopes.get_by_role('button')).to_have_count(3)
                            expect(scopes.get_by_role('button',name=re.compile('Усі'))).to_have_attribute('aria-pressed','true')
                            expect(page.get_by_text('Показати події',exact=True)).not_to_be_visible()
                            expect(board.locator('.upcoming-row').first).to_be_visible()
                            layout = scopes.evaluate('''el=>{
                              const b=el.getBoundingClientRect(),bar=el.closest('.c3-bar'),filter=bar.querySelector('.c3-filter-toggle').getBoundingClientRect();
                              return b.top>=filter.bottom && b.bottom<=document.querySelector('#view').getBoundingClientRect().top &&
                                [...el.querySelectorAll('button')].every(btn=>{const r=btn.getBoundingClientRect();return r.height>=44&&r.width>=44&&r.left>=0&&r.right<=innerWidth}) &&
                                document.documentElement.scrollWidth<=innerWidth+1;
                            }''')
                            check(f'C8 {width}: filter opens above the list with three 44px targets',layout)
                            toggle.press('Escape')
                            expect(scopes).not_to_be_visible()
                        rows = board.locator('.upcoming-row')
                        before = rows.count()
                        toggle.press('Enter')
                        expect(scopes.get_by_role('button',name=re.compile('Усі'))).to_be_focused()
                        scopes.get_by_role('button',name=re.compile('Сьогодні')).click()
                        expect(page.locator('.c8-upcoming-summary b')).to_have_text('Сьогодні · 2')
                        expect(rows).to_have_count(2)
                        expect(scopes).not_to_be_visible()
                        expect(toggle).to_be_focused()
                        toggle.click()
                        scopes.get_by_role('button',name=re.compile('Прострочені')).click()
                        expect(page.locator('.c8-upcoming-summary b')).to_have_text('Прострочені · 0')
                        expect(rows).to_have_count(0)
                        toggle.click()
                        scopes.get_by_role('button',name=re.compile('Усі')).click()
                        expect(rows).to_have_count(before)
                        toggle.click()
                        page.locator('.c3-search-toggle').click()
                        expect(scopes).not_to_be_visible()
                        expect(page.locator('#globalSearch')).to_be_focused()
                        page.locator('#globalSearch').press('Escape')
                        expect(page.locator('#globalSearch')).to_be_hidden()
                        toggle.click()
                        page.set_viewport_size({'width':1440,'height':956})
                        expect(board.locator('.upcoming-scope [data-upcoming-scope]:visible')).to_have_count(3)
                        # CSS switches immediately; wait for the shared C3 controller
                        # to leave mobile mode before testing entry back into it.
                        expect(page.locator('html')).not_to_have_attribute('data-c3-active','upcoming')
                        page.set_viewport_size({'width':440,'height':956})
                        expect(page.locator('html')).to_have_attribute('data-c3-active','upcoming')
                        expect(scopes).not_to_be_visible()
                        check('C8 Upcoming filters preserve canonical rows, empty state, keyboard, search and desktop resize',True)
                    else:
                        expect(toggle).not_to_be_visible()
                        expect(board.locator('.upcoming-scope [data-upcoming-scope]:visible')).to_have_count(3)
                        board.locator('.upcoming-scope [data-upcoming-scope="today"]').click()
                        expect(board.locator('.upcoming-row')).to_have_count(2)
                        board.locator('.upcoming-scope [data-upcoming-scope="all"]').click()
                        check('C8 desktop retains its existing Upcoming scope controls',True)
                if name == 'calendar':
                    if args.width == 440:
                        selected = page.locator('[data-c4-select][aria-pressed=true]')
                        cards = page.locator('.calendar-grid .day-card')
                        iso = lambda offset: (first_day + datetime.timedelta(days=offset)).isoformat()
                        expect(selected).to_have_attribute('data-c4-select',iso(0))
                        expect(cards).to_have_count(2)
                        tomorrow = page.locator(f'[data-c4-select="{iso(1)}"]')
                        return_day = page.locator(f'[data-c4-select="{iso(2)}"]')
                        unbooked = page.locator(f'[data-c4-select="{iso(3)}"]')
                        expect(tomorrow).to_have_attribute('data-booked','true')
                        expect(return_day).to_have_attribute('data-booked','true')
                        # The shared fixture includes an ISSUED Puzzi whose due time
                        # is already past the frozen business clock. That physical
                        # unit must remain unavailable until a real return is recorded,
                        # even on a date after every scheduled booking has ended.
                        overdue = next(b for b in fixture['bookings'] if b['status']=='issued' and b['product_code']=='puzzi')
                        assert datetime.datetime.fromisoformat(overdue['end_at']) < datetime.datetime.fromisoformat(fixture['fixedTime'])
                        assert not overdue.get('returned_at') and not overdue.get('completed_at')
                        expect(unbooked).to_have_attribute('data-booked','true')
                        return_day.click()
                        expect(cards.last).to_have_attribute('data-c4-card',iso(3))
                        expect(cards.last.locator('.c4-booked-note')).to_have_text('Є бронювання')
                        for window in ('morning','evening'):
                            expect(cards.last.locator(f'[data-product="puzzi"][data-window="{window}"]')).to_have_text('Залишилось 1')
                            expect(cards.last.locator(f'[data-product="abir"][data-window="{window}"]')).to_have_text('Вільно')
                        capture(page,'c4-overdue-issued-following-day')
                        check('overdue issued Puzzi occupies both future slots; unrelated returned-day ABIR is free',True)

                        # Isolate the original confirmed-ABIR calendar assertions
                        # using an explicit synthetic completion in the intercepted
                        # LIST response, without submitting a write or changing the
                        # shared fixture used by finance and booking tests.
                        returned = dict(overdue,status='completed',returned_at=fixture['fixedTime'],completed_at=fixture['fixedTime'])
                        dashboard_fixture[0] = {'bookings':[returned if b['id']==overdue['id'] else b for b in fixture['bookings']], 'expenses':[]}
                        assert page.evaluate('()=>window.VACLEANER_REFRESH_DATA()') is True
                        expect(unbooked).to_have_attribute('data-booked','false')
                        expect(cards.last.locator('.c4-booked-note')).to_have_count(0)
                        for window in ('morning','evening'):
                            expect(cards.last.locator(f'[data-product="puzzi"][data-window="{window}"]')).to_have_text('Вільно')
                        capture(page,'c4-explicitly-returned-following-day')
                        check('confirmed completion releases the previously overdue physical unit in both future slots',True)
                        today_button = page.locator('[data-c4-action=today]')
                        today_button.click()
                        expect(selected).to_have_attribute('data-c4-select',iso(0))
                        today_date = page.locator(f'[data-c4-select="{iso(0)}"]')
                        expect(today_date).to_have_attribute('aria-current','date')
                        expect(today_button).to_have_attribute('aria-pressed','true')
                        active_color = today_button.evaluate('el=>getComputedStyle(el).color')
                        tomorrow.click()
                        expect(today_button).to_have_attribute('aria-pressed','false')
                        expect(today_button).to_be_enabled()
                        expect(today_date).to_have_attribute('aria-pressed','false')
                        assert today_button.evaluate('el=>getComputedStyle(el).color') != active_color
                        expect(cards.first).to_have_attribute('data-c4-card',iso(1))
                        expect(cards.last).to_have_attribute('data-c4-card',iso(2))
                        expect(cards.first.locator('.c4-booked-note')).to_have_text('Є бронювання')
                        expect(cards.last.locator('.c4-booked-note')).to_have_text('Є бронювання')
                        # The confirmed ABIR rental ends on the return day at 10:00.
                        # Its morning interval overlaps the rental; its evening does not.
                        expect(cards.last.locator('[data-product="abir"][data-window="morning"]')).to_have_text('Залишилось 1')
                        expect(cards.last.locator('[data-product="abir"][data-window="evening"]')).to_have_text('Вільно')
                        return_day.click()
                        expect(cards.first).to_have_attribute('data-c4-card',iso(2))
                        expect(cards.last).to_have_attribute('data-c4-card',iso(3))
                        expect(cards.first.locator('.c4-booked-note')).to_have_text('Є бронювання')
                        expect(cards.last.locator('.c4-booked-note')).to_have_count(0)
                        expect(cards.last.locator('[data-product="abir"][data-window="morning"]')).to_have_text('Вільно')
                        expect(cards.last.locator('[data-product="abir"][data-window="evening"]')).to_have_text('Вільно')
                        tomorrow.click()
                        expect(cards.first).to_have_attribute('data-c4-card',iso(1))
                        expect(cards.last).to_have_attribute('data-c4-card',iso(2))
                        check('mobile calendar marks the return morning occupied and evening free, without marking the available following day', True)
                        for w in [320,390,440]:
                            page.set_viewport_size({'width':w,'height':956})
                            g=page.locator('.c4-calendar').evaluate('''el=>{
                              const cards=[...el.querySelectorAll('.day-card')], r=x=>x.getBoundingClientRect();
                              const rows=cards.map(c=>[...c.querySelectorAll('.day-row')]);
                              const correct=rows.every(set=>set.every((row,i)=>{
                                const [a,b]=[...row.querySelectorAll('.slot')].map(r);
                                const data=[...row.querySelectorAll('.slot')];
                                const text=data.every(x=>{const rg=document.createRange();rg.selectNodeContents(x);const z=rg.getBoundingClientRect(),p=r(x),badge=getComputedStyle(x,'::before');
                                  const ins=[badge.top,badge.right,badge.bottom,badge.left].map(parseFloat);
                                  return badge.content==='""'&&ins[0]===5&&ins[1]===7&&ins[2]===5&&ins[3]===7&&z.left>=p.left+ins[3]&&z.right<=p.right-ins[1]&&z.top>=p.top+ins[0]&&z.bottom<=p.bottom-ins[2];});
                                return a.height>=44&&b.height>=44&&a.right+5<=b.left&&text&&(!i||r(set[i-1].querySelector('.slot')).bottom+0.5<=a.top);
                              }));
                              return {correct,cards:r(cards[0]).bottom+5<=r(cards[1]).top,width:innerWidth,scroll:document.documentElement.scrollWidth};
                            }''')
                            check(f'C4 {w}px: status labels stay inside separate 44px tap targets and cards do not touch',g['correct'] and g['cards'] and g['width']==w and g['scroll']<=w,geometry=g)
                            fonts=page.locator('.c4-calendar').evaluate("el=>['.day-row .slot','.day-row small','.day-labels>span','.c4-legend'].map(s=>{const n=el.querySelector(s);return n?parseFloat(getComputedStyle(n).fontSize):null})")
                            check(f'C4 {w}px: mobile calendar fonts retain their increased size',fonts[0]==12 and fonts[2]==10.5 and fonts[3]==10 and fonts[1] in (None,10),sizes=fonts)
                        def assert_calendar_page(offset,page_index):
                            expect(page.locator('.c4-calendar')).to_have_attribute('data-c4-page',str(page_index))
                            dates=page.locator('[data-c4-select]').evaluate_all('els=>els.map(e=>e.dataset.c4Select)')
                            assert dates==[iso(d) for d in range(offset,offset+7)], dates
                        today_button.click()
                        assert_calendar_page(0,0)
                        expect(selected).to_have_attribute('data-c4-select',iso(0))
                        def swipe_days(dx,dy,surface='.c4-days',end_cancelable=True):
                            return page.locator(surface).evaluate("""(el,[dx,dy,endCancelable])=>{
                                const tile=el.querySelector('[data-c4-select],.day-card header')||el;
                                const emit=(name,touches,changedTouches=[])=>tile.dispatchEvent(
                                    Object.assign(new Event(name,{bubbles:true,cancelable:name!=='touchend'||endCancelable}),{touches,changedTouches}));
                                const t=(clientX,clientY)=>({identifier:1,clientX,clientY});
                                emit('touchstart',[t(160,100)]);
                                emit('touchmove',[t(160+dx,100+dy)]);
                                return !emit('touchend',[],[t(160+dx,100+dy)]);
                            }""",[dx,dy,end_cancelable])
                        assert swipe_days(-95,8)
                        assert_calendar_page(0,0)
                        expect(selected).to_have_attribute('data-c4-select',iso(1))
                        expect(cards.first).to_have_attribute('data-c4-card',iso(1))
                        assert not swipe_days(8,100)
                        expect(selected).to_have_attribute('data-c4-select',iso(1))
                        assert not swipe_days(95,-8,surface='.c4-calendar .calendar-grid',end_cancelable=False)
                        expect(selected).to_have_attribute('data-c4-select',iso(0))
                        swipe_days(95,8)
                        expect(selected).to_have_attribute('data-c4-select',iso(0))
                        page.locator(f'[data-c4-select="{iso(6)}"]').click()
                        swipe_days(-95,8)
                        assert_calendar_page(7,1)
                        expect(selected).to_have_attribute('data-c4-select',iso(7))
                        swipe_days(95,-8,surface='.c4-calendar .calendar-grid',end_cancelable=False)
                        assert_calendar_page(0,0)
                        expect(selected).to_have_attribute('data-c4-select',iso(6))
                        page.locator('[data-c4-action=today]').click()
                        check('mobile swipe moves one selected day and crosses seven-day pages only at the boundary',True)
                        expect(page.locator('[data-c4-action=prev]')).to_be_disabled()
                        expect(page.locator(f'[data-c4-select="{iso(-1)}"],[data-c4-select="{iso(7)}"]')).to_have_count(0)
                        page.locator(f'[data-c4-select="{iso(6)}"]').click()
                        expect(cards).to_have_count(1)
                        expect(cards.first).to_have_attribute('data-c4-card',iso(6))
                        page.locator('[data-c4-action=next]').click()
                        assert_calendar_page(7,1)
                        expect(today_button).to_have_attribute('aria-pressed','false')
                        expect(cards.first).to_have_attribute('data-c4-card',iso(7))
                        expect(cards.last).to_have_attribute('data-c4-card',iso(8))
                        expect(page.locator('[data-c4-action=next]')).to_be_disabled()
                        expect(page.locator(f'[data-c4-select="{iso(14)}"]')).to_have_count(0)
                        page.locator(f'[data-c4-select="{iso(13)}"]').click()
                        expect(cards).to_have_count(1)
                        expect(cards.first).to_have_attribute('data-c4-card',iso(13))
                        swipe_days(-95,8,surface='.c4-calendar .calendar-grid')
                        expect(selected).to_have_attribute('data-c4-select',iso(13))
                        page.locator('[data-c4-action=prev]').click()
                        assert_calendar_page(0,0)
                        page.locator('[data-c4-action=next]').click()
                        today_button.click()
                        expect(today_button).to_have_attribute('aria-pressed','true')
                        assert today_button.evaluate('el=>getComputedStyle(el).color') == active_color
                        check('Today is visually selected only when the Kyiv date is selected', True)
                        expect(selected).to_have_attribute('data-c4-select',iso(0))
                        expect(cards).to_have_count(2)
                        fixed = datetime.datetime.fromisoformat(fixture['fixedTime'])
                        for offset in [1,0]:
                            page.clock.set_fixed_time(fixed+datetime.timedelta(days=offset))
                            page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                            expect(page.locator('.c4-calendar')).to_have_attribute('data-c4-start',iso(offset))
                            assert_calendar_page(offset,0)
                            if offset==1:
                                page.locator('[data-c4-action=next]').click()
                                assert_calendar_page(8,1)
                                expect(page.locator(f'[data-c4-select="{iso(14)}"]')).to_be_enabled()
                        check('rolling 14-day range refreshes day 14 on resume and displays seven dates per page',True)
                        search = page.locator('#globalSearch')
                        expect(search).to_be_hidden()
                        page.locator('.c4-search').click()
                        expect(search).to_be_focused()
                        search.press('Escape')
                        expect(search).to_be_hidden()
                        tomorrow.click()
                        slot=cards.first.locator('[data-product=abir][data-window=morning]')
                        expect(slot).to_be_enabled()
                        slot.click(position={'x':2,'y':18})  # Outside the badge, inside the unchanged hit target.
                        form=page.locator('#bookingForm')
                        expect(form.locator('[name=startDate]')).to_have_value(iso(1))
                        expect(form.locator('[name=productCode]')).to_have_value('abir')
                        expect(form.locator('[name=pickupWindow]:checked')).to_have_value('morning')
                        form.locator('header [data-close]').click()
                        expect(form).to_have_count(0)
                        check('two rolling seven-day pages; today, search and slot prefill work', True)
                        capture(page,'c4-today-and-next')
                        page.set_viewport_size({'width':1440,'height':956})
                        expect(cards).to_have_count(14)
                        expect(page.locator('.c4-calendar')).to_have_count(0)
                        page.set_viewport_size({'width':440,'height':956})
                        expect(cards).to_have_count(2)
                        check('calendar restores all 14 desktop cards on resize and returns to two on mobile', True)
                        # Restore the shared original fixture for all remaining Operations
                        # checks. A fresh read must restore the overdue occupied marker,
                        # so the test cannot pass by caching the completed replacement.
                        dashboard_fixture[0] = None
                        assert page.evaluate('()=>window.VACLEANER_REFRESH_DATA()') is True
                        expect(unbooked).to_have_attribute('data-booked','true')
                        check('restored original issued fixture again reserves the future day',True)
                    else:
                        expect(page.locator('.calendar-grid .day-card')).to_have_count(14)
                        expect(page.locator('.c4-calendar')).to_have_count(0)
                        check('fresh desktop calendar preserves the original 14-card list',True)
                if name == 'campaigns':
                    items = page.locator('.campaign-panel > .campaign-list > .campaign-item')
                    expect(items).to_have_count(4)
                    product, weekday, custom = items.nth(0), items.nth(1), items.nth(2)
                    archive = page.locator('.campaign-archive')
                    expect(page.locator('.campaign-summary b').first).to_have_text('2')
                    expect(items.nth(3).locator('.campaign-status')).to_have_text('Запланована')
                    expect(custom.locator('.campaign-status')).to_have_text('На паузі')
                    expect(archive.locator('.campaign-item').first).not_to_be_visible()
                    archive.locator(':scope > summary').click()
                    for campaign_id, label in [('expired-issue','Видачу завершено'),('expired-end','Завершилась'),('ended','Архівована')]:
                        archived = archive.locator(f'[data-campaign-id="{campaign_id}"]')
                        expect(archived.locator('.campaign-status')).to_have_text(label)
                        expect(archived.locator('[data-campaign-sms], [data-campaign-archive], [data-campaign-delete], [data-campaign-status]')).to_have_count(0)
                    archive.locator('[data-campaign-codes="expired-issue"]').click()
                    expect(page.locator('.campaign-codes-modal code')).to_have_text('FIXTURE-CODE')
                    page.locator('.campaign-codes-modal header [data-close],.campaign-codes-modal header .admin-screen-back').first.click()
                    expect(page.locator('.campaign-codes-modal')).not_to_be_attached()
                    capture(page, 'c8-campaign-archive')
                    archive.locator(':scope > summary').click()
                    for mode in ('inactive','offline','empty','available'):
                        sms_audience_mode[0] = mode
                        product.locator('[data-campaign-sms]').click()
                        if mode == 'inactive':
                            expect(page.locator('#smsAudienceList')).to_contain_text('Кампанія не активна')
                            expect(page.locator('#smsAudienceRetry')).to_have_count(0)
                            expect(page.locator('#smsPrimary')).to_be_disabled()
                            for order in ('rentals-desc', 'rentals-asc', 'dormant-desc'):
                                page.locator('#smsAudienceSort').select_option(order)
                                expect(page.locator('#smsAudienceList')).to_contain_text('Кампанія не активна')
                                expect(page.locator('#smsBackToCampaigns')).to_be_visible()
                                expect(page.locator('#smsAudienceRetry')).to_have_count(0)
                                expect(page.locator('#smsPrimary')).to_be_disabled()
                            capture(page, 'c8-campaign-inactive')
                            page.locator('#smsBackToCampaigns').click()
                        elif mode == 'available':
                            names = page.locator('#smsAudienceList .sms-client-name')
                            expect(names).to_have_text(['Тест A', 'Тест B'])
                            page.locator('#smsAudienceSort').select_option('rentals-desc')
                            expect(names).to_have_text(['Тест B', 'Тест A'])
                            page.locator('.sms-campaign-modal header [data-close],.sms-campaign-modal header .admin-screen-back').first.click()
                        else:
                            text = 'Не вдалося завантажити клієнтів' if mode == 'offline' else 'немає доступних одержувачів'
                            expect(page.locator('#smsAudienceList')).to_contain_text(text)
                            expect(page.locator('#smsAudienceRetry')).to_have_count(1 if mode == 'offline' else 0)
                            page.locator('.sms-campaign-modal header [data-close],.sms-campaign-modal header .admin-screen-back').first.click()
                        expect(page.locator('.sms-campaign-modal')).not_to_be_attached()
                    check('campaign archive is read-only and inactive audience is distinct from outage and empty',True)
                    campaign_results = page.locator('[data-search-campaign]')
                    aliases = (
                        ('Кампанія для ABIR', 'PRODUCT · abir', 'c8-product'),
                        ('Бонус на оренду в будні', 'WEEKDAY', 'c8-weekday'),
                    )
                    def check_campaign_query(query, expected_id, title=None):
                        search.fill(query)
                        expect(campaign_results).to_have_count(1 if expected_id else 0)
                        if expected_id:
                            expect(campaign_results).to_have_attribute('data-search-campaign', expected_id)
                            if title:
                                expect(campaign_results.locator('b')).to_have_text(title)
                    expect(product.locator('.campaign-metrics b').nth(0)).to_have_text('18.2%')
                    expect(custom.locator('.campaign-metrics b').nth(0)).to_have_text('—')
                    expect(custom.locator('.campaign-metrics-note')).to_be_visible()
                    expect(custom.locator('.campaign-main>strong')).to_have_text('Тестова назва власника')
                    search = page.locator('#globalSearch')
                    if args.width == 440:
                        for width in (320, 390, 440):
                            page.set_viewport_size({'width':width,'height':956})
                            toggle = page.locator('.c8-camp-search')
                            expect(toggle).to_have_attribute('aria-expanded','false')
                            expect(search).not_to_be_visible()
                            expect(product.locator('.c8-camp-friendly-name')).to_have_text(aliases[0][0])
                            expect(weekday.locator('.c8-camp-friendly-name')).to_have_text(aliases[1][0])
                            expect(product.locator('.campaign-metrics-note')).not_to_be_visible()
                            check(f'{width}: compact Campaigns keeps 44px controls and no overflow', page.evaluate('''()=>{
                              const sels=['.c8-camp-search','#smsCampaign','#newCampaign','.campaign-more summary','[data-campaign-codes]'];
                              const fits=sel=>{const b=document.querySelector(sel).getBoundingClientRect();return b.height>=44&&b.left>=0&&b.right<=innerWidth+1};
                              const first=document.querySelector('.campaign-item').getBoundingClientRect();
                              return sels.every(fits)&&document.documentElement.scrollWidth<=innerWidth+1&&first.top<330;
                            }'''))
                            trigger=product.locator('.campaign-more>summary')
                            trigger.click()
                            panel=page.locator('.booking-more-sheet[data-action-scope="campaign"]')
                            expect(panel).to_be_visible()
                            expect(panel.get_by_role('button',name='Архівувати',exact=True)).to_be_visible()
                            check(f'{width}: campaign actions dock to their own trigger with 44px tap targets',trigger.evaluate("""el=>{
                              const a=el.getBoundingClientRect(),m=document.querySelector('[data-action-scope=campaign]'),b=m.getBoundingClientRect();
                              const nav=document.querySelector('.mobile-nav').getBoundingClientRect();
                              return Math.abs((m.dataset.placement==='above'?a.top-b.bottom:b.top-a.bottom)-6)<2&&
                                b.left>=7&&b.right<=innerWidth-7&&b.bottom<=nav.top&&
                                [...m.querySelectorAll('button')].every(n=>n.getBoundingClientRect().height>=44);
                            }"""))
                            page.keyboard.press('Escape')
                            expect(panel).not_to_be_attached()
                            expect(trigger).to_be_focused()
                            if width==390:
                                trigger.click()
                                panel.get_by_role('button',name='Архівувати',exact=True).click()
                                confirm=page.locator('.campaign-confirm')
                                expect(confirm).to_contain_text('Архівувати кампанію?')
                                confirm.locator('header [data-close]').click()
                                expect(confirm).not_to_be_attached()
                                expect(product).to_be_visible()
                        product.locator('.c8-camp-note summary').click()
                        expect(product.locator('.c8-camp-copy').first).to_contain_text('не підтверджує доставку')
                        product.locator('.c8-camp-note summary').click()
                        page.locator('.c8-camp-search').click()
                        expect(search).to_be_focused()
                        for alias, original, expected_id in aliases:
                            check_campaign_query(alias, expected_id, alias)
                            check_campaign_query(original, expected_id, alias)
                        check_campaign_query('Тестова назва власника', 'c8-custom', 'Тестова назва власника')
                        check_campaign_query(aliases[1][0], aliases[1][2], aliases[1][0])
                        page.set_viewport_size({'width':1440,'height':956})
                        expect(campaign_results).to_have_count(0)
                        expect(search).to_have_value(aliases[1][0])
                        page.set_viewport_size({'width':440,'height':956})
                        expect(campaign_results).to_have_count(1)
                        expect(campaign_results).to_have_attribute('data-search-campaign', aliases[1][2])
                        check('Mobile Campaigns finds both visible aliases and originals, including across resize', True)
                        page.locator('#clearSearch').click()
                        expect(items).to_have_count(4)
                        search.focus()
                        search.press('Escape')
                        expect(search).not_to_be_visible()
                        product.locator('[data-campaign-codes]').click()
                        expect(page.locator('.campaign-codes-modal')).to_be_visible()
                        page.locator('.campaign-codes-modal header [data-close],.campaign-codes-modal header .admin-screen-back').first.click()
                        expect(page.locator('.campaign-codes-modal')).not_to_be_attached()
                        capture(page,'c8-campaign-mobile')
                        page.set_viewport_size({'width':1440,'height':956})
                        expect(page.locator('.c8-camp-search')).not_to_be_visible()
                        expect(search).to_be_visible()
                        expect(product.locator('.c8-camp-original-name')).to_be_visible()
                        expect(product.locator('.campaign-metrics-note')).to_be_visible()
                        page.set_viewport_size({'width':440,'height':956})
                        expect(search).not_to_be_visible()
                        check('Campaigns search, conversion disclosure, codes and desktop resize use the existing flows', True)
                    else:
                        expect(page.locator('.c8-camp-search')).to_have_count(0)
                        expect(search).to_be_visible()
                        expect(product.locator('.campaign-main>strong')).to_have_text('PRODUCT · abir')
                        expect(product.locator('.campaign-metrics-note')).to_be_visible()
                        for alias, original, expected_id in aliases:
                            check_campaign_query(alias, None)
                            check_campaign_query(original, expected_id, original)
                        check_campaign_query('Тестова назва власника', 'c8-custom', 'Тестова назва власника')
                        page.locator('#clearSearch').click()
                        expect(items).to_have_count(4)
                        check('fresh desktop Campaigns preserves original title, search results and explanation', True)
                    if args.width==440:
                        page.locator('.c8-camp-search').click()
                    check_campaign_query('Закрита видача', 'expired-issue')
                    campaign_results.first.click()
                    expect(page.locator('.campaign-archive')).to_have_attribute('open', '')
                    expect(page.locator('.campaign-archive [data-campaign-id="expired-issue"]')).to_be_visible()
                if name in ('finances', 'analytics'):
                    verify_dashboard(page, name, args.width, check)
                    reports=page.locator('.ux01-finance-details,.ux01-analytics-details')
                    original_count=5 if name=='finances' else 13
                    expect(reports.locator('.ux01-detail')).to_have_count(original_count)
                    if args.width==440:
                        labels=['Витрати','Техніка й доставка'] if name=='finances' else ['Гроші','Техніка','Клієнти й попит']
                        expect(reports.locator('.ux01-report-label')).to_have_text(labels)
                        if name=='finances':
                            delivery_group=reports.locator('.ux01-report-group').filter(has=page.locator('.ux01-report-label',has_text='Техніка й доставка'))
                            expect(delivery_group.locator('.ux01-detail-title h3')).to_have_text(['Окупність техніки','Економіка доставки'])
                        assert reports.locator('summary').evaluate_all('nodes=>nodes.every(node=>node.getBoundingClientRect().height>=44)')
                        first=reports.locator('.ux01-detail').first
                        if first.get_attribute('open') is not None:first.locator('summary').click()
                        first.locator('summary').click()
                        expect(first).to_have_attribute('open','')
                        key=first.get_attribute('data-disclosure-key')
                        if name=='analytics':
                            comparison=first.locator('[data-revenue-period-comparison]')
                            expect(comparison).to_contain_text('Виручка:')
                            expect(comparison).to_contain_text('Завершені оренди:')
                            reports.locator('.ux01-detail:has(.utilization-panel) summary').click()
                            expect(reports.locator('[data-utilization-slots]')).to_contain_text(re.compile(r'Зайнято .+ із .+ доступних слотів'))
                        first.locator('summary').focus()
                        page.set_viewport_size({'width':1440,'height':956})
                        expect(reports.locator('.ux01-report-group')).to_have_count(0)
                        expect(reports.locator(':scope > .ux01-detail')).to_have_count(original_count)
                        expect(reports.locator(f'[data-disclosure-key="{key}"]')).to_have_attribute('open','')
                        page.set_viewport_size({'width':440,'height':956})
                        expect(reports.locator('.ux01-report-label')).to_have_text(labels)
                        if name=='finances':
                            delivery_group=reports.locator('.ux01-report-group').filter(has=page.locator('.ux01-report-label',has_text='Техніка й доставка'))
                            expect(delivery_group.locator('.ux01-detail-title h3')).to_have_text(['Окупність техніки','Економіка доставки'])
                        expect(reports.locator(f'[data-disclosure-key="{key}"] summary')).to_be_focused()
                        check(f'{name}: grouped reports remain present, directly expandable and retain state across resize',True)
                    else:
                        expect(reports.locator('.ux01-report-group')).to_have_count(0)
                        expect(reports.locator(':scope > .ux01-detail')).to_have_count(original_count)
                        check(f'{name}: desktop report layout is unchanged',True)
            if args.width==440:
                base_booking=next(booking for booking in fixture['bookings'] if booking['status']=='issued')
                def completed_report_booking(index,days_ago,amount):
                    day=(first_day-datetime.timedelta(days=days_ago)).isoformat()
                    return dict(base_booking,id=f'00000000-0000-4000-8000-{900+index:012d}',booking_code=f'VAC-C8-REPORT-{index}',
                                status='completed',completed_at=day+'T12:00:00Z',start_date=day,return_date=day,
                                pickup_window='morning',return_window='evening',total_amount=amount)
                dashboard_fixture[0]={'bookings':[completed_report_booking(1,2,700),completed_report_booking(2,5,500),completed_report_booking(3,33,500)],'expenses':[]}
                page.reload(wait_until='networkidle')
                navigate(page,'analytics')
                page.locator('#dashboardPeriod').select_option('30')
                revenue=page.locator('.ux01-detail:has(.revenue-structure-panel)')
                revenue.locator('summary').click()
                expect(revenue.locator('[data-revenue-period-comparison]')).to_contain_text('Виручка: 500 грн → 1 200 грн')
                expect(revenue.locator('[data-revenue-period-comparison]')).to_contain_text('Завершені оренди: 1 → 2')
                utilization=page.locator('.ux01-detail:has(.utilization-panel)')
                utilization.locator('summary').click()
                expect(utilization.locator('[data-utilization-slots]')).to_contain_text('Зайнято 2 із')
                expect(utilization.locator('.utilization-row').first).to_contain_text('2 із 120 слотів')
                for detail in (revenue,utilization):detail.locator('summary').click()
                dashboard_fixture[0]=None
                page.reload(wait_until='networkidle')
                check('comparison matches separate 30-day intervals, utilization exposes canonical slot counts', True)
            verify_purchase_comment(page, fixture['bookings'], first_day.isoformat(), capture)
            check('Linked purchase comment survives reload, lost reply, stale draft and clearing', True)
            def dashboard_state(expenses, no_revenue):
                # The base Operations fixture is active work, not completed revenue.
                # Supply one explicit recorded completion only inside these read fixtures.
                bookings = [dict(b) for b in fixture['bookings'] if b['status'] != 'completed']
                if not no_revenue:
                    completed = dict(fixture['bookings'][0])
                    completed.update(id='00000000-0000-4000-8000-000000000090', booking_code='VAC-UX01-COMPLETED',
                        status='completed', customer_name='Синтетичний клієнт', customer_phone='+380950000099',
                        start_date=(first_day-datetime.timedelta(days=2)).isoformat(), return_date=first_day.isoformat(),
                        completed_at=first_day.isoformat()+'T08:00:00Z', returned_at=first_day.isoformat()+'T08:00:00Z',
                        total_amount=1500, base_amount=1500, delivery_amount=0, extras_amount=0,
                        deposit_amount=0, deposit_paid=False, extras={})
                    bookings.append(completed)
                dashboard_fixture[0] = {'expenses': expenses, 'bookings': bookings}
            def restore_dashboard_chrome_fixture():
                if args.width == 440:
                    page.evaluate("()=>{document.documentElement.style.setProperty('--pwa-safe-top','59px');document.documentElement.style.setProperty('--pwa-safe-bottom','34px')}")
            verify_financial_states(page, args.width, check, dashboard_state, lambda: dashboard_fixture.__setitem__(0, None), first_day.isoformat(), restore_dashboard_chrome_fixture, lambda name: capture(page, 'ux01-' + name))
            if args.width == 440:
                for section in ['bookings','calendar','clients','equipment','campaigns','finances','analytics','chemistry','settings','upcoming']:
                    navigate(page, section)
                    centered_without_overlap = page.evaluate('''()=>{
                      const title=document.querySelector('#pageTitle'), t=title.getBoundingClientRect(),
                        logo=document.querySelector('.admin-c2-heading-line .admin-c2-wordmark').getBoundingClientRect();
                      const bell=document.querySelector('.native-alert-button');
                      return Math.abs((t.left+t.right)/2-innerWidth/2)<=1 && t.left-logo.right>=2 &&
                        t.top>=59 && title.scrollWidth<=title.clientWidth+1 &&
                        (!bell?.getClientRects().length || t.right+2<=bell.getBoundingClientRect().left);
                    }''')
                    check(f'{section}: mobile title centered with room for logo and actionable bell', centered_without_overlap)
                bar = page.locator('.c3-bar')
                expect(bar).to_be_visible()
                centered = page.evaluate('''()=>{
                  const box=s=>document.querySelector(s).getBoundingClientRect();
                  const title=box('#pageTitle'),logo=box('.admin-c2-heading-line .admin-c2-wordmark'),
                    bell=box('.native-alert-button');
                  return title.left>=logo.right && title.right<=bell.left && title.top>=59 &&
                    Math.abs((title.left+title.right)/2-innerWidth/2)<=1;
                }''')
                check('upcoming title is viewport-centered below the safe area without touching the logo or bell', centered)
                search = page.locator('#globalSearch')
                expect(search).to_be_hidden()
                bar.get_by_role('button', name='Пошук', exact=True).click()
                expect(search).to_be_focused()
                search.fill('VAC-C3-FIXTURE-NO-MATCH')
                search.press('Escape')
                expect(search).to_have_value('VAC-C3-FIXTURE-NO-MATCH')
                search.fill('')
                search.press('Escape')
                expect(search).to_be_hidden()
                capture(page, 'c3-upcoming-compact')
            navigate(page, 'bookings')
            desktop_keys = ['all','pending','waiting_payment','confirmed','issued','completed','finished','cancelled']
            def assert_desktop_booking_filters():
                visible = page.locator('#view .booking-toolbar [data-filter]:visible')
                expect(visible).to_have_count(8)
                assert visible.evaluate_all('buttons=>buttons.map(b=>b.dataset.filter)') == desktop_keys
                expect(visible.first.locator('span')).to_have_text('Активні')
                expect(page.locator('.c3-bar')).to_be_hidden()
            if args.width == 1440:
                assert_desktop_booking_filters()
                check('desktop shows the eight original booking filters in a fresh session', True)
            if args.width == 440:
                expect(page.locator('#labListMode')).to_be_visible()
                bar = page.locator('.c3-bar')
                for width in [390, 320, 440]:
                    page.set_viewport_size({'width': width, 'height': 852})
                    expect(bar.locator('#labListMode')).to_be_visible()
                    # The toolbar settles in a scheduled layout pass after resizing.
                    # Wait for the required state, then test the actual bounds below.
                    if width <= 375:
                        expect(bar).not_to_have_attribute('data-c3-mode-inline', '')
                    else:
                        expect(bar).to_have_attribute('data-c3-mode-inline', '')
                    fits = bar.evaluate('''el=>{
                        const rect=s=>el.querySelector(s).getBoundingClientRect(),m=rect('#labListMode'),
                          n=rect('.c3-scopes button:last-child'),q=rect('.c3-search-toggle'),
                          b=el.getBoundingClientRect();
                        return m.right<=b.right+1 && m.left>=b.left &&
                          (innerWidth<=375 ? m.top>=q.bottom : Math.abs(m.top-q.top)<1 && m.left>=n.right && m.right<=q.left);
                    }''')
                    check(f'booking list mode visible without collision at {width}px', fits)
                expect(bar.locator('.c3-count')).to_have_count(0)
                pending = next(b for b in fixture['bookings'] if b['status'] == 'pending')
                confirmed = next(b for b in fixture['bookings'] if b['status'] == 'confirmed')
                online = dict(pending, source='vacleaner_website')
                manual = dict(pending, id='00000000-0000-4000-8000-000000000091',
                    booking_code='VAC-C3-MANUAL-WEBSITE-LABEL', source='website')
                completed, cancelled = (
                    dict(confirmed, id=f'00000000-0000-4000-8000-{i:012d}', booking_code=f'VAC-ARCHIVED-{i}', status=status)
                    for i, status in [(780, 'completed'), (781, 'cancelled')]
                )
                dashboard_fixture[0] = {'bookings': [online, manual, confirmed, completed, cancelled], 'expenses': []}
                page.reload(wait_until='networkidle')
                navigate(page, 'bookings')
                new_site = bar.get_by_role('button', name='Нові 1, заявки з сайту', exact=True)
                expect(new_site.locator('.c3-count')).to_have_text('1')
                bell = page.locator('.native-alert-button:visible')
                expect(bell.locator('b')).to_have_text('2')
                new_site.click()
                expect(new_site).to_have_attribute('aria-pressed','true')
                cards = page.locator('.booking-list .booking-card')
                expect(cards).to_have_count(1)
                expect(cards.first).to_have_attribute('data-id', online['id'])
                bar.get_by_role('button',name=re.compile(r'^Активні(?: \d+)?$')).click()
                expect(cards).to_have_count(3)
                assert set(cards.evaluate_all('rows=>rows.map(row=>row.dataset.id)')) == {
                    online['id'], manual['id'], confirmed['id']}
                check('Active contains only ongoing rows, website and manual alike', True)
                capture(page, 'c3-bookings-new-site')
                new_site.click()
                expect(cards).to_have_count(1)
                page.set_viewport_size({'width':1440,'height':956})
                assert_desktop_booking_filters()
                expect(page.locator('#view .booking-toolbar [data-filter="all"]')).to_have_class('chip active')
                expect(cards).to_have_count(3)
                page.set_viewport_size({'width':440,'height':956})
                expect(new_site).to_be_visible()
                expect(new_site).to_have_attribute('aria-pressed','false')
                check('resizing to desktop restores the original eight filters and unfiltered rows', True)

                for count in (1, 12):
                    incoming = [dict(online, id=f'00000000-0000-4000-8000-{550+i:012d}',
                        booking_code=f'VAC-C3-WEBSITE-{i:02d}') for i in range(count)]
                    dashboard_fixture[0] = {'bookings': [*incoming, manual, dict(confirmed, source='vacleaner_website')], 'expenses': []}
                    page.reload(wait_until='networkidle')
                    navigate(page, 'bookings')
                    target = bar.get_by_role('button', name=f'Нові {count}, заявки з сайту', exact=True)
                    badge = target.locator('.c3-count')
                    expect(badge).to_have_text(str(count))
                    for width in (320, 376, 390, 402, 440):
                        page.set_viewport_size({'width': width, 'height': 852})
                        expect(bar.locator('#labListMode')).to_be_visible()
                        full = bar.get_by_role('button', name='Повністю', exact=True)
                        full.click()
                        expect(full).to_have_attribute('aria-pressed','true')
                        compact_mode = bar.get_by_role('button', name='Стисло', exact=True)
                        expect(compact_mode).to_have_attribute('aria-pressed','false')
                        independent_buttons = bar.locator('#labListMode').evaluate('''node=>{
                          const [a,b]=[...node.querySelectorAll('button')],ar=a.getBoundingClientRect(),br=b.getBoundingClientRect(),
                            aStyle=getComputedStyle(a),bStyle=getComputedStyle(b);
                          return br.left-ar.right>=3.9 && Math.abs(br.top-ar.top)<1 &&
                            [ar,br].every(r=>r.width>=44&&r.height>=44) &&
                            [aStyle,bStyle].every(s=>s.borderLeftWidth==='1px' && s.borderRightWidth==='1px' &&
                              [s.borderTopLeftRadius,s.borderTopRightRadius,s.borderBottomLeftRadius,s.borderBottomRightRadius].every(r=>parseFloat(r)>=12)) &&
                            aStyle.borderColor!==bStyle.borderColor;
                        }''')
                        check(f'{width}px: booking modes are separate outlined targets with one active accent, badge {count}',independent_buttons)
                        rect = badge.bounding_box()
                        geometry = target.evaluate('''button=>{
                          const bar=button.closest('.c3-bar'), m=bar.querySelector('#labListMode').getBoundingClientRect(),
                            n=button.getBoundingClientRect(), b=button.querySelector('.c3-count').getBoundingClientRect(),
                            q=bar.querySelector('.c3-search-toggle').getBoundingClientRect(),
                            bounds=bar.getBoundingClientRect();
                          const x=b.right-2,y=b.top+b.height/2;
                          return m.left>=bounds.left-1 && m.right<=bounds.right+1 && b.right<=n.right &&
                            (m.top>=n.bottom || (m.left>=n.right && m.right<=q.left)) &&
                            document.elementFromPoint(x,y)?.closest('button')===button;
                        }''')
                        check(f'{width}px: badge {count} fits and its right edge hits New, not list mode', geometry)
                        page.mouse.click(rect['x']+rect['width']-2, rect['y']+rect['height']/2)
                        expect(target).to_have_attribute('aria-pressed','true')
                        expect(full).to_have_attribute('aria-pressed','true')
                        expect(cards).to_have_count(count)
                        capture(page, f'c3-website-badge-{count}-{width}')
                        bar.get_by_role('button',name=re.compile(r'^Активні(?: \d+)?$')).click()
                        expect(target).to_have_attribute('aria-pressed','false')
                    bar.get_by_role('button',name='Стисло',exact=True).click()
                page.set_viewport_size({'width':440,'height':956})
                dashboard_fixture[0] = {'bookings': [confirmed], 'expenses': []}
                page.reload(wait_until='networkidle')
                navigate(page, 'bookings')
                expect(page.locator('#mobileNavBadge')).to_have_text('0')
                expect(bell).to_be_visible()
                expect(bell.locator('b')).to_have_count(0)
                capture(page, 'c3-bell-without-zero')
                check('no badge when there are zero pending requests', True)
                dashboard_fixture[0] = None
                page.reload(wait_until='networkidle')
                restore_dashboard_chrome_fixture()
                navigate(page, 'bookings')
                expect(bar.locator('.c3-count')).to_have_count(0)
                check('new website count and filter include only pending public-form applications', True)
                filter_toggle = page.locator('.c3-bar').get_by_role('button',name='Фільтри',exact=True)
                capture(page, 'c3-bookings-compact')
                filter_toggle.click()
                statuses = page.locator('#view .booking-toolbar [data-filter]')
                expect(statuses).to_have_count(9)
                for status in statuses.all():
                    expect(status).to_be_visible()
                returned = page.locator('#view .booking-toolbar [data-filter="completed"]')
                returned.click()
                expect(returned).to_have_class('chip active')
                expect(filter_toggle).to_have_class(re.compile(r"\bc3-filter-active\b"))
                bar.get_by_role('button',name=re.compile(r'^Активні(?: \d+)?$')).click()
                expect(filter_toggle).not_to_have_class(re.compile(r"\bc3-filter-active\b"))
                check('opened C3 filters keep all canonical statuses selectable', True)
            expect(page.locator('#labListMode')).to_be_visible()
            expect(page.locator('.booking-list')).to_have_class('booking-list lab-compact')
            for booking in fixture['bookings']:
                card = page.locator(f'.booking-card[data-id="{booking["id"]}"]')
                compact = card.locator('.lab-booking-money')
                amount = lambda n: f'{int(n):,}'.replace(',', ' ') + ' грн'
                received = (booking['prepayment_amount'] if booking['prepayment_paid'] else 0) + (booking['deposit_amount'] if booking['deposit_paid'] else 0)
                expect(compact.locator('.lab-service-total strong')).to_have_text(amount(booking['total_amount']))
                expect(compact.locator('.lab-received-total strong')).to_have_text(amount(received))
                expect(compact.locator('.lab-deposit-total strong')).to_have_text(amount(booking['deposit_amount']))
                expect(compact.locator('.lab-service-total')).to_be_visible()
                if booking['status'] == 'issued':
                    expect(compact.locator('.lab-balance strong')).to_have_text(amount(received - booking['total_amount']))
                else:
                    expect(compact.locator('.lab-balance')).to_have_count(0)
                check(f'compact {booking["status"]} separates service cost, received funds and deposit',
                      compact.locator('.lab-service-total strong').inner_text() == card.locator('.booking-finance-expenses b').inner_text())
            capture(page, 'normal-compact-finance')
            if args.width == 440:
                if filter_toggle.get_attribute('aria-expanded') == 'true':
                    filter_toggle.click()
                expect(filter_toggle).to_have_attribute('aria-expanded','false')
            page.locator('#labListMode [data-compact=false]').click()
            expect(page.locator('.booking-list')).not_to_have_class('booking-list lab-compact')
            page.locator('#labListMode [data-compact=true]').click()
            if args.width == 440:
                expect(filter_toggle).to_have_attribute('aria-expanded','false')
                expect(page.locator('#labListMode')).to_be_visible()
            first = page.locator('.booking-card').first
            first.locator('.lab-open-detail').click()
            expect(page.locator('.detail')).to_be_visible()
            if args.width == 440:
                # Shared presentation attaches its dock/layout on the next frame.
                # Require the actual completed component before measuring it;
                # the geometry and application-error assertions remain unchanged.
                expect(page.locator('.detail.operations-detail-layout .lab-action-dock')).to_be_visible()
                boxes = page.evaluate('''()=>{
                  const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();
                  return {detail:rect('.detail'),head:rect('.detail-top'),back:rect('.detail-top .back'),
                    scroll:rect('.detail-shell'),dock:rect('.lab-action-dock')};}''')
                check('normal detail header owns safe top once and content excludes its action dock', boxes['detail']['top'] == 0 and boxes['back']['top'] >= 59 and boxes['scroll']['top'] >= boxes['head']['bottom'] - 1 and boxes['scroll']['bottom'] <= boxes['dock']['top'] + 1, geometry=boxes)
            if args.width == 440:
                expect(page.locator('.lab-ledger')).to_be_visible()
                expect(page.locator('.lab-ledger>summary')).to_have_text('Склад розрахунку')
                check('mobile detail retains its financial ledger disclosure', True)
                history = page.locator('.detail .audit-panel')
                head = history.locator('.audit-panel-head')
                content = history.locator('#auditContent')
                for width in (320, 440):
                    page.set_viewport_size({'width': width, 'height': 956})
                    expect(history).to_be_visible()
                    expect(page.locator('.detail .v4321-history-row')).to_have_count(0)
                    expect(page.locator('.detail').get_by_text('Історія бронювання', exact=True)).to_have_count(1)
                    expect(head).to_have_attribute('aria-expanded', 'false')
                    expect(content).to_be_hidden()
                    if width == 320:
                        head.tap()
                    else:
                        head.focus()
                        head.press('Enter')
                    expect(head).to_have_attribute('aria-expanded', 'true')
                    expect(content.get_by_text('Бронювання створено', exact=True)).to_be_visible()
                    reload_audit = history.locator('#auditReload')
                    for action in ('tap', 'Enter', 'Space'):
                        audit_count = sum(call['action'] == 'audit_log' for call in calls)
                        if action == 'tap':
                            reload_audit.tap()
                        else:
                            reload_audit.focus()
                            reload_audit.press(action)
                            expect(reload_audit).to_be_focused()
                        expect(content.get_by_text('Бронювання створено', exact=True)).to_be_visible()
                        expect(head).to_have_attribute('aria-expanded', 'true')
                        check(f'{width}: {action} on Refresh makes one audit request without collapsing history',
                              sum(call['action'] == 'audit_log' for call in calls) == audit_count + 1)
                    head.press('Space')
                    expect(content).to_be_hidden()

            else:
                # The canonical desktop detail has an expanded finance panel;
                # the v4321 card/disclosure is a mobile presentation component.
                finance = page.locator('.detail .finance-panel')
                expect(finance).to_be_visible()
                for label in ['Передоплата за бронювання', 'Залог', 'Отримано разом', 'Оренда',
                              'Доставка', 'Разом витрати', 'Фінальний розрахунок']:
                    expect(finance).to_contain_text(label)
                selected = next(row for row in fixture['bookings'] if row['id'] == first.get_attribute('data-id'))
                expected_received = (selected.get('prepayment_amount', 0) if selected.get('prepayment_paid') else 0) + (
                    selected.get('deposit_amount', 0) if selected.get('deposit_paid') else 0)
                clean = lambda value: ''.join(char for char in value if char.isdigit() or char == '-')
                received = finance.locator('.money-row.received-total>strong').inner_text()
                total = finance.locator('.money-row.expenses-total>strong').inner_text()
                check('desktop retains expanded canonical finance rows and exact fixture totals',
                      clean(received) == str(expected_received) and clean(total) == str(selected['total_amount']),
                      received=received, total=total, expectedReceived=expected_received,
                      expectedTotal=selected['total_amount'])
            capture(page, 'normal-detail')
            page.locator('.detail .back').click()
            expect(page.locator('.detail')).to_have_count(0)
            if args.width == 440:
                seed = next(b for b in fixture['bookings'] if b['status'] == 'confirmed')
                parity = dict(seed, source='vacleaner_website', base_amount=630,
                    fulfillment='delivery', fulfillment_address='Полтава, вул. Синтетична довга назва для тестової адреси, 42А',
                    fulfillment_address_detail='1',
                    admin_note='Нотатка менеджера <b>буквально</b>\nДругий рядок',
                    customer_comment='Коментар клієнта <img src=x onerror=alert(1)>',
                    extras={
                        'discount': {'source': 'promo', 'type': 'percent', 'percent': 10,
                                     'amount': 70, 'base_before_discount': 700},
                        'promo': {'campaign_type': 'quiz'},
                        'manual_charge': {'amount': 25, 'reason': 'Тестова причина'}},
                    booking_code='VAC-QA-DETAIL-PARITY')
                try:
                    dashboard_fixture[0] = {'bookings': [parity], 'expenses': []}
                    page.reload(wait_until='networkidle')
                    navigate(page, 'bookings')
                    page.evaluate("""() => {
                        window.__compactRouteCalls=0;
                        window.__VAC_ROUTE_FOR_ADDRESS__=async()=>{window.__compactRouteCalls++;return null;};
                    }""")
                    page.locator('.booking-card .lab-open-detail').click()
                    native = page.locator('.detail .native-detail-card')
                    for label, value in [
                        ('Джерело заявки', 'Сайт'),
                        ('Джерело заявки', 'Підбір за 30 сек'),
                        ('Джерело заявки', 'Знижка −10%'),
                        ('Коментар клієнта', '<img src=x onerror=alert(1)>'),
                        ('Примітка менеджера', '<b>буквально</b>'),
                        ('Примітка менеджера', 'Другий рядок'),
                    ]:
                        entry = native.locator('.native-detail-info-row').filter(has_text=label)
                        expect(entry).to_contain_text(value)
                    expect(native.locator('.native-detail-info-row').filter(has_text='Коментар клієнта').locator('img')).to_have_count(0)
                    expect(native.locator('[data-native-detail-discount]')).to_have_count(1)
                    assert native.inner_text().count('−10%') == 1
                    delivery_row = native.locator('[data-v4321-row=delivery]')
                    expect(delivery_row).to_contain_text('Уточнення адреси: 1')
                    expect(delivery_row.locator('.detail-route-link')).to_contain_text('Синтетична довга назва')
                    route_status = delivery_row.locator('[data-native-detail-distance] b')
                    expect(route_status).to_have_text('Не знайдено')
                    retry = delivery_row.locator('[data-detail-route-retry]')
                    expect(retry).to_be_enabled()
                    assert page.evaluate('window.__compactRouteCalls') == 1
                    retry.click()
                    expect(retry).to_be_enabled()
                    assert page.evaluate('window.__compactRouteCalls') == 2
                    expect(native).to_be_visible()
                    expect(page.locator('#clientEditor')).not_to_be_visible()
                    original_viewport = page.viewport_size
                    for width, height in ((320,956),(390,956),(440,956),(667,375)):
                        page.set_viewport_size({'width':width, 'height':height})
                        retry.scroll_into_view_if_needed()
                        geometry = delivery_row.evaluate("""el=>{
                          const b=el.querySelector('[data-detail-route-retry]'), r=b.getBoundingClientRect();
                          const status=el.querySelector('.native-detail-route-status').getBoundingClientRect();
                          const x=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
                          const native=el.closest('.native-detail-card');
                          return {target:r.height,hit:b.contains(x),sameRow:Math.abs((r.y+r.height/2)-(status.y+status.height/2))<=3,
                            width:r.width, fits:el.scrollWidth<=el.clientWidth+1&&native.scrollWidth<=native.clientWidth+1};
                        }""")
                        check(f'Compact delivery {width}x{height}: retry shares status row and remains accessible',
                              geometry['target']>=44 and geometry['width']>=44 and geometry['hit']
                              and geometry['sameRow'] and geometry['fits'], geometry=geometry)
                        expect(page.locator('.detail .lab-action-dock button')).to_be_visible()
                        capture(page, f'normal-detail-compact-delivery-{width}x{height}')
                    page.set_viewport_size(original_viewport)
                    ledger = page.locator('.detail .lab-ledger')
                    ledger.locator('summary').click()
                    for label, value in [
                        ('Оренда до знижки', '700'),
                        ('Знижка', '−70'),
                        ('Оренда після знижки', '630'),
                        ('Донарахування', '+25'),
                        ('Донарахування', 'Тестова причина'),
                    ]:
                        expect(ledger.locator('.v4321-finance-line').filter(has_text=label)).to_contain_text(value)
                    expect(ledger.locator('.v4321-finance-line.discount')).to_contain_text('за проходження підбору')
                    check('mobile Details projects source, both notes and canonical discount and charges as safe text',True)
                    capture(page, 'normal-detail-parity')
                finally:
                    dashboard_fixture[0] = None
                    page.reload(wait_until='networkidle')
                    restore_dashboard_chrome_fixture()
                    navigate(page, 'bookings')
            page.locator('#mobileNewBooking' if args.width == 440 else '#newBooking').click()
            form = page.locator('#bookingForm')
            expect(form).to_be_visible()
            pickup = form.locator('[name=pickupTime]')
            trigger = pickup.locator('..').locator('.admin-v4315-time-trigger')
            trigger.click()
            overlay = page.locator('.admin-v4315-time-overlay')
            if args.width == 440:
                check('mobile time sheet uses a soft backdrop without blur', overlay.locator('.admin-v4315-time-backdrop').evaluate("el=>getComputedStyle(el).backdropFilter==='none'"))
                page.emulate_media(reduced_motion='reduce')
                check('mobile time sheet honors reduced motion',overlay.locator('.admin-v4315-time-sheet').evaluate("el=>getComputedStyle(el).animationName==='none'"))
                page.emulate_media(reduced_motion='no-preference')
            values = []
            for period in ['morning', 'day', 'evening']:
                overlay.locator(f'[data-time-period={period}]').click()
                values += overlay.locator('.admin-v4315-time-option:not([hidden])').evaluate_all('els=>els.map(el=>el.dataset.time)')
            check('all29 canonical time choices survive normal production presentation', len(values) == len(set(values)) == 29 and values[0] == '07:00' and values[-1] == '21:00')
            overlay.locator('[data-time="21:00"]').click()
            expect(pickup).to_have_value('21:00')
            capture(page, 'normal-booking-form')
            form.locator('header [data-close]').click()
            expect(page.locator('#labLeaveDialog')).to_be_visible()
            page.locator('#labLeaveDialog [data-lab-keep]').click()
            expect(pickup).to_have_value('21:00')
            form.locator('header [data-close]').click()
            page.locator('#labLeaveDialog [data-lab-discard]').click()
            expect(form).to_have_count(0)
            check('normal candidate preserves and explicitly discards a real unsaved form', True)
            navigate(page, 'equipment')
            geometry = verify_equipment_tabs(page, [320,375,390,430,768,1024,1440,1648] if args.width == 440 else [1440], out, 'normal')
            check('normal equipment tabs stay aligned across contexts and preserve pricing actions', True, tabGeometry=geometry)
            page.locator('[data-eq-tab="overview"]').click()
            overview = page.locator('#equipmentOverviewHost')
            expect(overview.locator('.equipment-overview-costs')).to_be_visible()
            old_cost = overview.locator('.equipment-overview-costs').inner_text()
            check('canonical physical acquisitions show the approved historical and active totals',
                  '82150' in ''.join(old_cost.split()) and '77650' in ''.join(old_cost.split()))
            expect(page.locator('#equipmentBaselineForm')).to_have_count(0)
            baseline_before = page.evaluate("localStorage.getItem('vacleaner_equipment_baselines')")
            page.locator('[data-eq-tab="fleet"]').click()
            expect(page.locator('.equipment-fleet-unit:visible')).to_have_count(8)
            expect(page.locator('#equipmentArchive')).to_be_visible()
            expect(page.locator('[data-eq-details="old-jimmy"]')).to_be_hidden()
            page.locator('#equipmentArchive summary').click()
            expect(page.locator('[data-eq-details="old-jimmy"]')).to_be_visible()
            page.locator('#equipmentArchive summary').click()
            check('no duplicate editor or baseline writes; retired equipment is archived',
                  len(baseline_saves)==0 and page.evaluate("localStorage.getItem('vacleaner_equipment_baselines')")==baseline_before)
            page.reload()
            page.wait_for_selector('.booking-card,.upcoming-row')
            navigate(page, 'equipment')
            page.locator('[data-eq-tab="overview"]').click()
            expect(page.locator('.equipment-overview-costs')).to_have_text(old_cost, use_inner_text=True)
            check('physical acquisition cost survives reload unchanged', True)
            capture(page, 'equipment-verified-overview')
            page.locator('[data-eq-tab="pricing"]').click()
            expect(page.locator('#equipmentPricingHost')).to_be_visible()
            page.get_by_role('button', name='Редагувати ціни', exact=True).click()
            catalog = page.locator('#catalogForm')
            before = page.evaluate("localStorage.getItem('vacleaner_catalog')")
            catalog.locator('[name=puzzi_weekday]').fill('1000')
            catalog.locator('[type=submit]').click()
            expect(catalog.locator('[type=submit]')).to_be_enabled()
            expect(catalog.locator('[name=puzzi_weekday]')).to_have_value('1000')
            expect(page.locator('.toast').last).to_contain_text('Не вдалося зберегти налаштування')
            check('rejected canonical save retains its draft and last acknowledged cache', page.evaluate("localStorage.getItem('vacleaner_catalog')") == before)
            capture(page, 'normal-rejected-save')
            page.locator('#catalogForm header [data-close]').click()
            if page.locator('#labLeaveDialog').is_visible():
                page.locator('#labLeaveDialog [data-lab-discard]').click()
            expect(catalog).to_have_count(0)
            # Use the actual directory, client card and booking screen on synthetic read-only data.
            client_phone = '+380501230001'
            customer = 'Клієнт C5'
            original = fixture['bookings'][0]
            client_rows = []
            for i, (status, price, days_ago) in enumerate((('completed', 700, 1), ('completed', 500, 8),
                                                           ('confirmed', 950, 0)), 1):
                start = (first_day - datetime.timedelta(days=days_ago)).isoformat()
                client_rows.append(dict(original, id=f'00000000-0000-4000-8000-00000000009{i}',
                                        booking_code=f'C5-{i}', customer_name=customer, customer_phone=client_phone,
                                        status=status, product_code='puzzi', product_label='Kärcher Puzzi 8/1',
                                        start_date=start, return_date=start, total_amount=price, base_amount=price,
                                        deposit_amount=1000, deposit_paid=status == 'completed',
                                        deposit_returned=status == 'completed', fulfillment='pickup',
                                        fulfillment_address='', fulfillment_address_detail=''))
            dashboard_fixture[0] = {'bookings':client_rows, 'expenses':[]}
            page.set_viewport_size({'width':args.width,'height':956})
            page.reload()
            page.wait_for_selector('.booking-card,.upcoming-row')
            if args.width == 440:
                page.locator('.mobile-nav .more-nav').click()
                page.locator('[data-more-view=clients]').click()
            else:
                page.locator('.nav [data-view=clients]').click()
            row = page.locator('[data-client-open]').filter(has_text=customer)
            expect(row).to_have_count(1)
            expect(page.locator('.clients-toolbar > div')).to_have_text('1 клієнт')
            expect(page.locator('.clients-toolbar select')).to_have_count(2)
            if args.width == 440:
                expect(page.locator('.native-search-row .native-search-options')).to_be_hidden()
                page.locator('.native-search-row .native-search-options').evaluate('el=>el.click()')
                expect(page.locator('.v43-filter-sheet')).to_have_count(0)
            expect(row.locator('a[href^="tel:"]')).to_be_visible()
            if args.width == 440:
                expect(row.locator('.client-mobile-stats')).to_contain_text('2 оренди')
                expect(row.locator('.c5-date')).to_have_text((first_day-datetime.timedelta(days=1)).strftime('%d.%m.%Y'))
                for width in (320,390,440):
                    page.set_viewport_size({'width':width,'height':956})
                    assert row.evaluate('''el=>el.scrollWidth<=el.clientWidth+1 &&
                        el.querySelector('a').getBoundingClientRect().height>=44 &&
                        document.documentElement.scrollWidth<=innerWidth+1'''), width
            else:
                expect(row.locator('.client-last-date')).to_be_visible()
                expect(row.locator('.c5-date')).to_be_hidden()
            capture(page,'c5-client-directory')
            row.locator('.client-name').click()
            client = page.locator('#clientEditor')
            expect(client.locator('h2')).to_have_text(customer)
            expect(client.locator('.client-editor-summary')).to_contain_text(re.compile(r'1\s200 грн'))
            expect(client.locator('.c5-no-deposit')).to_be_visible()
            expect(client.locator('.client-history-section .client-section-head')).to_contain_text('3 записи')
            expect(client.locator('.client-rental-history article')).to_have_count(3)
            expect(client.locator('.client-rental-history')).to_contain_text('950 грн')
            assert client.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
            capture(page,'c5-client-card')
            client.locator('[data-client-booking]').first.click()
            expect(page.locator('.detail')).to_be_visible()
            page.locator('.detail .back').click()
            expect(client.locator('h2')).to_have_text(customer)
            if args.width == 440:
                # A completed booking is the reported case. Open the exact
                # synthetic row, not whichever rental happens to sort first.
                client.locator(f'[data-client-booking="{client_rows[0]["id"]}"]').click()
                detail = page.locator('.detail.v4321-detail-ready')
                expect(detail).to_be_visible()
                history = detail.locator('.audit-panel')
                head = history.locator('.audit-panel-head')
                content = history.locator('#auditContent')
                action = detail.locator('.v4322-details-action')
                expect(action).to_be_visible()
                for width in (320, 390, 440):
                    page.set_viewport_size({'width':width,'height':956})
                    for state in ('collapsed','expanded'):
                        expect(head).to_have_attribute('aria-expanded', 'false' if state == 'collapsed' else 'true')
                        if state == 'expanded':
                            expect(content.get_by_text('Бронювання створено', exact=True)).to_be_visible()
                        action.scroll_into_view_if_needed()
                        # Both cards remain in the shared scroll container;
                        # measure the actual border-to-border gap and touch target.
                        geometry = detail.evaluate('''el=>{
                          const a=el.querySelector('.audit-panel');
                          const grid=el.querySelector('.audit-panel + .native-detail-actions.v4321-actions');
                          const button=grid?.querySelector('.v4322-details-action');
                          if(!a||!grid||!button)return null;
                          const ar=a.getBoundingClientRect(), gr=grid.getBoundingClientRect(), br=button.getBoundingClientRect();
                          const hit=document.elementFromPoint(br.left+br.width/2,br.top+br.height/2);
                          return {gap:gr.top-ar.bottom,height:br.height,hit:button.contains(hit),
                            overflow:document.documentElement.scrollWidth>innerWidth+1};
                        }''')
                        check(f'{width}px completed booking {state} history has separate actionable details',
                              bool(geometry and 8 <= geometry['gap'] <= 12 and geometry['height'] >= 44
                                   and geometry['hit'] and not geometry['overflow']), geometry=geometry)
                        capture(page, f'completed-history-gap-{width}-{state}')
                        head.tap()
                    expect(content).to_be_hidden()
                page.locator('.detail .back').click()
            expect(client.locator('h2')).to_have_text(customer)
            client.locator('header [data-close]').click()
            expect(row).to_be_visible()
            page.locator('#globalSearch').fill(customer)
            found = page.locator('[data-search-client]').filter(has_text=customer)
            expect(found).to_contain_text('2 оренди')
            found.click()
            expect(client.locator('.client-editor-summary')).to_contain_text(re.compile(r'1\s200 грн'))
            check('C5 clients preserve rental spend excluding deposits, localised counts, contact and return paths', True)
            verify_payment_confirmation(browser, base, args.width, capture)
            check('Payment-only confirmation, reconciliation and explicit edit intent', True)
        except Exception as error:
            traceback.print_exc()
            check('candidate acceptance completed', False, error=str(error), trace=traceback.format_exc())
            try:
                capture(page, 'failure')
            except Exception:
                pass
        finally:
            check('no uncaught application error', not errors, errors=errors)
            check('no remote request was forwarded or unexpectedly requested', not unexpected, unexpected=unexpected)
            context.tracing.stop(path=str(out / 'trace.zip'))
            context.close()
            browser.close()
    summary = {'browser': args.browser, 'width': args.width, 'passed': sum(r['passed'] for r in results),
               'failed': sum(not r['passed'] for r in results), 'checks': results, 'requests': calls,
               'network': 'All remote requests intercepted; no production/stage forwarding',
               'productionWrites': 0, 'physicalDevice': False, 'serviceWorkers': 'blocked in fixture browser',
               'supplementaryLocalRun': args.local_fixtures}
    (out / 'result.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({k: summary[k] for k in ['browser', 'width', 'passed', 'failed']}), flush=True)
    return int(bool(summary['failed']))


if __name__ == '__main__':
    raise SystemExit(main())
