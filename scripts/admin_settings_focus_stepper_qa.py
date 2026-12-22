"""Check the shipped composite field focus and booking steps, with no real APIs."""
import argparse
import json
import os
import traceback
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect
import e2e_smoke as smoke
import admin_idle_qa as idle
from admin_entrypoint_finance_qa import pages_server


def assert_push_badge_visible(page, badge, label, output, state):
    original = page.viewport_size
    try:
        for width in (320, 390, 440):
            page.set_viewport_size({**original, 'width': width})
            expect(badge).to_have_text(label)
            geometry = badge.evaluate("""el=>{
              const box=el.getBoundingClientRect(), css=getComputedStyle(el),
                header=el.parentElement.getBoundingClientRect(), range=document.createRange();
              range.selectNodeContents(el);
              const text=[...range.getClientRects()];
              return {lines:text.length, noClip:text.length>0&&text.every(r=>r.width>0&&
                r.left>=box.left+parseFloat(css.paddingLeft)-1&&r.right<=box.right-parseFloat(css.paddingRight)+1&&
                r.top>=box.top-1&&r.bottom<=box.bottom+1),
                insideHeader:box.left>=header.left-1&&box.right<=header.right+1,
                pageFits:document.documentElement.scrollWidth<=innerWidth+1};
            }""")
            assert geometry['noClip'] and geometry['insideHeader'] and geometry['pageFits'], (state, width, geometry)
            if width == 320:
                badge.locator('..').screenshot(path=str(output / f'notifications-{state}-320.png'))
    finally:
        page.set_viewport_size(original)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', required=True)
    parser.add_argument('--browser', choices=['chromium', 'webkit'], required=True)
    parser.add_argument('--artifacts', required=True)
    args = parser.parse_args()
    output = Path(args.artifacts).resolve()
    output.mkdir(parents=True, exist_ok=True)
    config = json.loads((smoke.PROJECT_ROOT / 'config/vacleaner.json').read_text())
    forbidden, external, errors, fields, checks = [], [], [], [], []
    result = {'browser': args.browser, 'productionWrites': 0, 'physicalIphoneTested': False,
              'scope': 'Exact supplied normal artifact, intercepted APIs, emulated standalone/safe areas'}
    with pages_server(Path(args.root).resolve()) as base, sync_playwright() as pw:
        options = {'headless': True}
        if args.browser == 'chromium':
            options['args'] = ['--no-sandbox']
            if os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):
                options['executable_path'] = os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']
        browser = getattr(pw, args.browser).launch(**options)
        device = {k: v for k, v in pw.devices['iPhone 17 Pro Max'].items() if k != 'default_browser_type'}
        device.update(viewport={'width': 440, 'height': 956}, timezone_id='Europe/Kyiv', service_workers='block')
        context = browser.new_context(**device)
        context.add_init_script(smoke.session_script() + "Object.defineProperty(navigator,'standalone',{value:true});")
        context.add_init_script("""(()=>{
          localStorage.setItem('vac_notifications','1');
          Object.defineProperty(window,'Notification',{configurable:true,value:{permission:'granted'}});
          Object.defineProperty(window,'PushManager',{configurable:true,value:function(){}});
          const endpoint='https://example.invalid/fixture-push';
          const subscription={endpoint,toJSON:()=>({endpoint,keys:{p256dh:'fixture',auth:'fixture'}})};
          Object.defineProperty(navigator.serviceWorker,'ready',{configurable:true,value:Promise.resolve({
            pushManager:{getSubscription:async()=>subscription}
          })});
        })()""")
        api = idle.fixtures(config, 21, 7, forbidden)
        push_actions, delivery_writes = [], []

        def route_request(route):
            request, url = route.request, urlsplit(route.request.url)
            if request.url.startswith(base + '/'):
                return route.continue_()
            if url.scheme + '://' + url.netloc != smoke.SUPABASE_HOST:
                external.append({'host': url.hostname, 'path': url.path})
                return route.abort()
            if request.method == 'OPTIONS':
                return route.fulfill(status=204, headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'})
            if url.path.startswith('/auth/v1/'):
                return route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"id":"00000000-0000-4000-8000-000000000099"}')
            payload = request.post_data_json if request.method == 'POST' and request.post_data else {}
            headers = {'Access-Control-Allow-Origin': '*'}
            def respond(body, status=200):
                return route.fulfill(status=status, content_type='application/json', headers=headers, body=json.dumps(body))
            if url.path.endswith('/vacleaner-push'):
                action = payload.get('action')
                push_actions.append(action)
                if action == 'devices':
                    return respond({'devices': []})
                if action in ('config','subscribe','unsubscribe'):
                    return respond({'ok': True})
                forbidden.append({'action': action})
                return route.abort()
            if '/vacleaner-settings' in url.path and 'deliveryPricing' in payload:
                value = payload['deliveryPricing']
                delivery_writes.append(value)
                if len(delivery_writes)==1:
                    return respond({'error':'qa_fixture_rejected'}, 409)
                return respond({'deliveryPricing':{**value, 'local': 325, 'maxRouteKm':45, 'originLabel':'Підтверджена тестова база'}})
            return api(route)

        context.route('**/*', route_request)
        context.tracing.start(screenshots=True, snapshots=True, sources=True)
        page = context.new_page()
        page.set_default_timeout(10000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        try:
            page.goto(base + '/admin/bronuvannia/')
            page.wait_for_selector('#view .booking-card,#view .upcoming-row')
            page.evaluate("()=>{document.documentElement.style.setProperty('--pwa-safe-top','59px');document.documentElement.style.setProperty('--pwa-safe-bottom','34px')}")
            idle.navigate(page, 'settings')
            page.locator('[data-settings-tab=notifications]').click()
            push = page.locator('[data-settings-panel=notifications]')
            expect(push.locator('#notificationToggle')).to_have_text('Вимкнути сповіщення')
            assert_push_badge_visible(page, push.locator('header .status'), 'Увімкнено на цьому пристрої', output, 'enabled')
            push.locator('#notificationToggle').click()
            expect(push.locator('#notificationToggle')).to_have_text('Увімкнути сповіщення')
            assert_push_badge_visible(page, push.locator('header .status'), 'Вимкнено на цьому пристрої', output, 'disabled')
            checks.append('both push status labels fit at 320, 390 and 440 without clipping or horizontal overflow')
            expect(push.locator('#notificationTest')).to_be_disabled()
            assert push_actions.count('unsubscribe') == 1 and 'test' not in push_actions, push_actions
            checks.append('push status describes local enablement and the disable action matches its label')
            page.locator('[data-settings-tab=system]').click()
            expect(page.locator('#operationalHealth')).to_contain_text('Hard-block')
            page.locator('[data-settings-tab=rental]').click()
            draft = page.locator('[name=oneUnitDay]')
            before_draft = draft.input_value()
            draft.fill('2345')
            page.locator('[data-settings-tab=delivery]').click()
            fee = page.locator('#deliveryFeeForm')
            summary = fee.locator('.settings-summary-strip')
            before_summary = summary.inner_text()
            fee.locator('[name=deliveryLocal]').fill('310')
            fee.locator('[name=deliveryOrigin]').fill('Тестова адреса із форми')
            save = fee.locator('[type=submit]')
            save.click()
            expect(save).to_be_enabled()
            assert len(delivery_writes) == 1 and summary.inner_text() == before_summary
            # The error notice must remain visible yet be hit-test transparent.
            # Capture the actual touch on the button, not a programmatic click
            # or a second attempt delayed until the notice disappears.
            notice = page.locator('.toast[role=status][aria-live=polite].show').filter(has_text='Не вдалося зберегти налаштування')
            expect(notice).to_be_visible()
            save.scroll_into_view_if_needed()
            hit = save.evaluate("""el=>{
              const toast=[...document.querySelectorAll('.toast[role=status].show')].find(n=>n.textContent.includes('Не вдалося зберегти налаштування'));
              if(!toast)return {visible:false};
              // Browser viewport restoration can place the same button at a
              // different height. Scroll the real settings panel to reproduce
              // the overlap seen in WebKit; do not alter either element's CSS.
              const t=toast.getBoundingClientRect(), before=el.getBoundingClientRect();
              const main=el.closest('.main');
              if(main&&(before.bottom<=t.top||before.top>=t.bottom))main.scrollTop+=(before.top+before.height/2)-(t.top+t.height/2);
              const b=el.getBoundingClientRect(), x=(Math.max(b.left,t.left)+Math.min(b.right,t.right))/2, y=(Math.max(b.top,t.top)+Math.min(b.bottom,t.bottom))/2;
              const overlap=Math.min(b.right,t.right)>Math.max(b.left,t.left)&&Math.min(b.bottom,t.bottom)>Math.max(b.top,t.top);
              const computed=getComputedStyle(toast);
              const hitX=overlap?x:b.left+b.width/2, hitY=overlap?y:b.top+b.height/2;
              window.__retryTouch=null;
              el.addEventListener('click',event=>{window.__retryTouch={trusted:event.isTrusted,noticeVisible:toast.isConnected&&toast.classList.contains('show'),target:el.contains(event.target)}},{once:true});
              return {visible:toast.classList.contains('show'),overlap,x:hitX,y:hitY,pointerEvents:computed.pointerEvents,children:toast.children.length,buttonHit:el.contains(document.elementFromPoint(hitX,hitY))};
            }""")
            assert hit['visible'] and hit['children']==0 and hit['overlap'], hit
            result['retryToastHit']=hit
            # Tap once in the overlapping region.
            page.touchscreen.tap(hit['x'], hit['y'])
            assert hit['pointerEvents']=='none' and hit['buttonHit'], hit
            expect(summary).to_contain_text('325 грн')
            expect(summary).to_contain_text('45 км')
            expect(summary).to_contain_text('Підтверджена тестова база')
            assert len(delivery_writes) == 2 and delivery_writes[1]['local'] == 310
            touch=page.evaluate('window.__retryTouch')
            assert touch=={'trusted':True,'noticeVisible':True,'target':True},(hit,touch)
            result['retryToastHit']=hit
            checks.append('a visible text-only rejection notice does not intercept the single real retry tap')
            page.locator('[data-settings-tab=rental]').click()
            expect(draft).to_have_value('2345')
            draft.fill(before_draft)
            checks.append('delivery summary reflects acknowledged values, rejects false success and preserves the rental draft')
            # Equipment settings moved to the dedicated Equipment workspace.
            # Cover only Settings tabs that still own composite inputs.
            expected_fields = 0
            for tab in ['rental', 'delivery']:
                page.locator(f'[data-settings-tab="{tab}"]').click()
                names = page.locator('.settings-section input:visible').evaluate_all('els=>els.filter(el=>el.parentElement.querySelector(":scope>em")).map(el=>el.name).filter(Boolean)')
                expected_fields += len(names)
                for name in names:
                    control = page.locator(f'.settings-section input[name="{name}"]:visible').first
                    before = control.input_value()
                    control.scroll_into_view_if_needed()
                    control.focus()
                    sample = control.evaluate('''el=>{const i=getComputedStyle(el),w=getComputedStyle(el.parentElement);return{
                      name:el.name,value:el.value,inputOutline:i.outlineStyle,inputOutlineWidth:i.outlineWidth,
                      wrapperOutline:w.outlineStyle,wrapperOutlineWidth:w.outlineWidth,
                      caretColor:i.caretColor,fontSize:parseFloat(i.fontSize),inputmode:el.inputMode}}''')
                    assert sample['inputOutline'] == 'none' and sample['inputOutlineWidth'] == '0px', sample
                    assert sample['wrapperOutline'] == 'solid' and sample['wrapperOutlineWidth'] == '2px', sample
                    assert sample['caretColor'] not in ['transparent', 'rgba(0, 0, 0, 0)'] and sample['fontSize'] >= 16, sample
                    assert sample['value'] == before, 'Focusing must not change a setting'
                    fields.append(sample)
                if tab == 'delivery':
                    fuel = page.locator('[name=fuelPetrol]')
                    fuel.scroll_into_view_if_needed()
                    fuel.fill('8,5')
                    assert fuel.input_value() == '8,5'
                    selection = fuel.evaluate('el=>({start:el.selectionStart,end:el.selectionEnd})')
                    assert selection == {'start': 3, 'end': 3}, selection
                    page.screenshot(path=str(output / 'fuel-focus.png'), caret='initial')
            assert expected_fields > 0 and len(fields) == expected_fields, (len(fields), expected_fields)
            checks.append(f'all {expected_fields} current Settings composite inputs retain value and caret, with a visible wrapper focus ring')
            # Navigation uses the existing dirty-form prompt; discard only this fixture draft.
            page.locator('#mobileNewBooking').click()
            leave = page.locator('.lab-leave-dialog[open]')
            if leave.count():
                leave.locator('[data-lab-discard]').click()
            form = page.locator('#bookingForm')
            expect(form).to_be_visible()
            progress = form.locator('.mobile-booking-progress').evaluate('''el=>{const s=getComputedStyle(el);return{
              labels:[...el.querySelectorAll('[data-booking-progress]')].map(n=>n.textContent.trim()),
              active:el.querySelector('.active')?.textContent.trim(),border:s.borderBottomWidth,padding:s.padding,
              before:getComputedStyle(el,'::before').content,after:getComputedStyle(el,'::after').content}}''')
            assert progress['labels'] == ['1', '2', '3', '4'] and progress['active'] == '1', progress
            assert progress['border'] == '0px' and progress['padding'] == '0px', progress
            assert progress['before'] == progress['after'] == 'none', progress
            page.screenshot(path=str(output / 'booking-steps.png'))
            checks.append('four numbered steps keep the active state without connector or underline decoration')
            assert not errors and not forbidden and not external
            result.update(passed=len(checks), failed=0, checks=checks, fields=fields, progress=progress)
        except Exception as error:
            result.update(passed=len(checks), failed=1, checks=checks, fields=fields,
                          error=str(error), traceback=traceback.format_exc()[-3500:])
            page.screenshot(path=str(output / 'failure.png'))
        finally:
            result.update(runtimeErrors=errors, forbiddenActions=forbidden, externalRequests=external)
            context.tracing.stop(path=str(output / 'trace.zip'))
            context.close()
            browser.close()
    (output / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({key: result[key] for key in ['browser', 'passed', 'failed', 'productionWrites']}, ensure_ascii=False))
    return int(bool(result['failed']))


if __name__ == '__main__':
    raise SystemExit(main())
