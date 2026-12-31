"""Payment-only confirmation through the real normal admin entrypoint; isolated fixtures."""
import argparse
import copy
import datetime
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
import e2e_smoke as smoke
import admin_idle_qa as idle
from admin_entrypoint_finance_qa import pages_server


def verify_payment_confirmation(browser, base, width, capture=lambda p, n: None, scenarios=None):
    config = json.loads((smoke.PROJECT_ROOT / 'config/vacleaner.json').read_text())
    for scenario in (scenarios if scenarios is not None else ('direct', 'list', 'detail', 'conflict', 'lost', 'edit', 'ordinary', 'ordinary-active', 'ordinary-crossed', 'edit-conflict', 'edit-lost', 'edit-unknown')):
        context = browser.new_context(viewport={'width': width, 'height': 956 if width <= 900 else 900},
                                      timezone_id='Europe/Kyiv', service_workers='block')
        context.add_init_script(smoke.session_script())
        if width <= 900:
            context.add_init_script("Object.defineProperty(navigator,'standalone',{value:true})")
        forbidden, outside, page_errors, writes = [], [], [], []
        api = idle.fixtures(config, 1, 1, forbidden)
        row = api.bookings[0]
        target = smoke.booking(row['id'], 'VAC-QA-PAYMENT', 'waiting_payment', 2, 3)
        target.update(customer_name='Тест оплати', fulfillment='pickup', prepayment_paid=False,
                      prepayment_paid_at=None, confirmed_at=None, hold_expires_at='2020-01-01T00:00:00Z')
        if scenario in ('ordinary-active','ordinary-crossed'):
            target['hold_expires_at']=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(hours=2)).isoformat()
        if scenario in ('direct', 'list', 'detail', 'conflict', 'lost'):
            target.update(fulfillment='delivery', delivery_amount=250, total_amount=950,
                          fulfillment_address='Полтава, Тестова, 7',
                          extras={**target['extras'], 'delivery': {'route_km': 6.5, 'distance_source': 'road_city', 'quote_required': False}})
        if scenario=='direct':
            target['extras']['processing']={**target['extras'].get('processing',{}),'contacted':True,'confirmation_sent':True}
        api.bookings[:] = [target]
        original = copy.deepcopy(target)
        mode = {'outcome': scenario}
        headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
        def respond(route, body, status=200):
            route.fulfill(status=status, content_type='application/json', headers=headers, body=json.dumps(body))
        def handle(route):
            req = route.request
            url = urlsplit(req.url)
            if req.url.startswith(base + '/'):
                return route.continue_()
            if url.scheme + '://' + url.netloc != smoke.SUPABASE_HOST:
                outside.append(url.path)
                return route.abort()
            if req.method == 'OPTIONS':
                return route.fulfill(status=204, headers=headers)
            if url.path.startswith('/auth/v1/'):
                return respond(route, {'id':'00000000-0000-4000-8000-000000000099'})
            body = req.post_data_json if req.post_data else {}
            if url.path.endswith('/vacleaner-booking-promo-v1') and body.get('action')=='status':
                return respond(route, {'attachedPromo':None,'availablePromo':None})
            if url.path.endswith('/vacleaner-admin-data-v1') and body.get('action')=='list' and mode.get('fail_read'):
                mode['fail_read']=False
                mode['read_failed']=True
                return respond(route, {'error':'service_error'},503)
            if url.path.endswith('/vacleaner-admin-bookings-v4') and body.get('action') in ('edit','update'):
                writes.append(copy.deepcopy(body))
                assert body['bookingId'] == target['id']
                if body['action'] == 'edit':
                    # Production edit preserves existing reservation status and paid fields.
                    if scenario=='ordinary-crossed':
                        target['hold_expires_at']='2020-01-01T00:00:00Z'
                    return respond(route, {'booking':target})
                assert body['status']=='confirmed' and body.get('prepaymentPaid') is True
                if mode['outcome'] in ('conflict','edit-conflict'):
                    mode['outcome']='direct'
                    return respond(route, {'error':'inventory_conflict'},409)
                if mode['outcome'] in ('edit-lost','edit-unknown'):
                    if mode['outcome']=='edit-unknown':mode['fail_read']=True
                    return route.abort('failed')
                target.update(status='confirmed',prepayment_paid=True,prepayment_amount=200,
                              prepayment_paid_at='2026-12-14T08:37:15Z',confirmed_at='2026-12-14T08:37:15Z',hold_expires_at=None)
                if mode['outcome']=='lost':
                    mode['outcome']='direct'
                    return route.abort('failed')
                return respond(route, {'booking':target})
            return api(route)
        context.route('**/*', handle)
        page = context.new_page()
        page.on('pageerror', lambda e: page_errors.append(str(e)))
        try:
            page.goto(base + '/admin/bronuvannia/')
            page.wait_for_selector('#view .booking-card,#view .upcoming-row')
            idle.navigate(page,'upcoming')
            page.wait_for_selector('#view .upcoming-row')
            if scenario in ('direct','list','detail','conflict','lost'):
                def open_payment():
                    if scenario in ('list','detail'):
                        idle.navigate(page,'bookings')
                        card=page.locator(f'.booking-card[data-id="{target["id"]}"]')
                        if scenario=='detail':
                            card.click()
                            page.locator('.detail .lab-action-dock button').click()
                        else:
                            card.locator('[data-action="confirm"]').click()
                    else:
                        page.locator(f'.upcoming-row[data-id="{target["id"]}"] [data-up="confirm"]').click()
                open_payment()
                form = page.locator('#paymentConfirmForm')
                expect(form).to_be_visible()
                expect(form.locator('input[type=checkbox]')).to_have_count(0)
                expect(page.locator('#processForm')).to_have_count(0)
                expect(form).to_contain_text('200 грн')
                if width <= 900:
                    card = page.locator('.modal-card')
                    assert card.evaluate('el=>{const r=el.getBoundingClientRect();return r.width<=innerWidth&&r.height>=180&&r.height<Math.min(460,innerHeight)&&r.left>=0&&r.right<=innerWidth+1}')
                geometry=form.evaluate('el=>{const body=el.querySelector(".payment-confirm-body").getBoundingClientRect(),footer=el.querySelector("footer").getBoundingClientRect(),head=el.querySelector("header"),back=head.querySelector(".admin-screen-back").getBoundingClientRect(),label=head.querySelector("small").getBoundingClientRect();return {bodyBottom:body.bottom,footerTop:footer.top,scroll:el.scrollHeight,client:el.clientHeight,backRight:back.right,labelLeft:label.left}}');assert geometry['bodyBottom']<=geometry['footerTop']+1 and geometry['scroll']<=geometry['client']+1 and geometry['backRight']<=geometry['labelLeft']+1,geometry
                capture(page, f'payment-{scenario}-{width}')
                if scenario=='direct':
                    form.locator('#paymentWaiverProcess').click()
                    process=page.locator('#processForm')
                    waiver=process.locator('input[name="prepaymentWaived"]')
                    expect(waiver).to_be_focused()
                    expect(waiver).not_to_be_checked()
                    expect(process.locator('[name="prepaymentPaid"]')).not_to_be_checked()
                    expect(process.locator('[name="contacted"]')).to_be_checked()
                    expect(process.locator('[name="confirmationSent"]')).to_be_checked()
                    label=process.locator('.prepayment-waiver-switch')
                    geometry=label.evaluate('el=>{const r=el.getBoundingClientRect(),g=el.closest(".process-grid").getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,viewport:innerHeight,gridTop:g.top,gridBottom:g.bottom}}')
                    assert geometry['top']>=max(0,geometry['gridTop'])-2 and geometry['bottom']<=min(geometry['viewport'],geometry['gridBottom'])+2,geometry
                    assert not writes and target['prepayment_paid'] is False
                    capture(page, f'payment-waiver-focus-{width}')
                    process.locator('footer [data-close]').click()
                else:
                    form.locator('footer [data-close]').click()
                assert not writes
                if scenario=="detail":
                    expect(page.locator(".detail")).to_be_visible()
                    page.locator(".detail .lab-action-dock button").click()
                else:
                    open_payment()
                form.locator('[type=submit]').click()
                if scenario=='conflict':
                    expect(form.locator('#paymentConfirmStatus')).to_contain_text('слот уже зайнятий')
                    assert target['status']=='waiting_payment' and not target['prepayment_paid']
                    assert len(writes)==1
                    form.locator('[type=submit]').click()
                expect(form).to_have_count(0)
                assert [c['action'] for c in writes]==(['update','update'] if scenario=='conflict' else ['update'])
                assert target['extras']==original['extras'], 'Payment-only confirmation must not edit route or processing metadata'
            else:
                idle.navigate(page, 'bookings')
                card=page.locator(f'.booking-card[data-id="{target["id"]}"]')
                card.locator('[data-action=edit]').click()
                form=page.locator('#bookingForm')
                expect(form).to_be_visible()
                if width <=900:
                    for _ in range(3):
                        form.locator('.mobile-booking-next').click()
                    expect(form).to_have_attribute('data-mobile-step','4')
                if scenario not in ('ordinary-active','ordinary-crossed'):
                    expect(form.locator('label.switch').filter(has=page.locator('[name=prepaymentPaid]'))).to_contain_text('Строк резерву минув')
                if scenario in ('edit','edit-conflict','edit-lost','edit-unknown'):
                    form.locator('[name=prepaymentPaid]').check()
                    expect(form.locator('[type=submit]')).to_have_text('Зберегти й підтвердити')
                form.locator('[type=submit]').click()
                expect(form).to_have_count(0)
                notice=page.locator('.toast.show').last
                if scenario in ('ordinary','ordinary-active','ordinary-crossed'):
                    expect(notice).to_have_class('toast warning show')
                    expect(notice).to_contain_text('підтвердьте оплату в «Найближчих»')
                    expect(notice).to_contain_text('Строк резерву минув' if scenario in ('ordinary','ordinary-crossed') else 'Передплата ще не підтверджена')
                    if scenario=='ordinary-active':
                        expect(notice).not_to_contain_text('Строк резерву минув')
                elif scenario in ('edit-conflict','edit-lost','edit-unknown'):
                    expect(notice).to_have_class('toast warning show')
                    expect(notice).to_contain_text('Передплату не підтверджено' if scenario=='edit-conflict' else 'Не вдалося перевірити передплату')
                    expect(notice).to_contain_text('Перевірте стан у «Найближчих»')
                    if scenario=='edit-conflict':
                        expect(notice).to_contain_text('слот уже зайнятий')
                    if scenario=='edit-unknown':
                        assert mode.get('read_failed') is True, 'The readback failure must actually occur'
                else:
                    expect(notice).to_contain_text('передплату 200 грн підтверджено')
                expect(notice).to_have_css('opacity','1')
                assert notice.evaluate('el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1}')
                capture(page, f'payment-{scenario}-{width}')
                assert [c['action'] for c in writes]==(['edit','update'] if scenario in ('edit','edit-conflict','edit-lost','edit-unknown') else ['edit'])
                assert writes[0]['prepaymentPaid'] is False
            expected = 'waiting_payment' if scenario in ('ordinary','ordinary-active','ordinary-crossed','edit-conflict','edit-lost','edit-unknown') else 'confirmed'
            assert target['status']==expected and target['prepayment_paid']==(expected=='confirmed')
            page.reload()
            page.wait_for_selector('#view .upcoming-row,#view .booking-card')
            if expected=='confirmed':
                idle.navigate(page,'bookings')
                expect(page.locator(f'.booking-card[data-id="{target["id"]}"] .status')).to_contain_text('Підтверджена')
                assert target['prepayment_paid_at'] and target['confirmed_at'] and target['hold_expires_at'] is None
            assert not forbidden and not outside and not page_errors,(forbidden,outside,page_errors)
            print(f'PASS {width} payment {scenario}',flush=True)
        finally:
            context.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',required=True)
    parser.add_argument('--browser',choices=['chromium','webkit'],default='chromium')
    parser.add_argument('--widths',default='320,390,440,1440')
    parser.add_argument('--executable')
    parser.add_argument('--artifacts',required=True)
    args=parser.parse_args()
    out=Path(args.artifacts);out.mkdir(parents=True,exist_ok=True)
    with pages_server(Path(args.root).resolve()) as base,sync_playwright() as pw:
        opts={'headless':True}
        if args.executable:opts['executable_path']=args.executable
        if args.browser=='chromium':opts['args']=['--no-sandbox']
        b=getattr(pw,args.browser).launch(**opts)
        for width in map(int,args.widths.split(',')):
            verify_payment_confirmation(b,base,width,lambda page,name:page.screenshot(path=str(out/f'{name}.png')))
        b.close()
