"""Read-only mobile admin regression for the new three-resource internal package."""
from pathlib import Path
import json
import os
import re
import argparse
from datetime import date, timedelta
from playwright.sync_api import sync_playwright, expect
import e2e_smoke as smoke
from admin_entrypoint_finance_qa import pages_server
from mobile_forms_qa import readonly_api

root=Path(__file__).resolve().parents[1]
config=json.loads((root/'config/vacleaner.json').read_text())
parser=argparse.ArgumentParser()
parser.add_argument('--root',default=str(root))
parser.add_argument('--browser',choices=['chromium','webkit'],default='chromium')
parser.add_argument('--artifacts',default=os.environ.get('VA_COMBO_QA_ARTIFACTS','admin-combo-test-results'))
args=parser.parse_args()
code='puzzi_sc2_abir'
label='Puzzi + SC 2 + робот'
stored_label='Premium Clean'
artifacts=Path(args.artifacts)
artifacts.mkdir(parents=True,exist_ok=True)
forbidden=[]
opts={'headless':True}
if args.browser=='chromium':opts['args']=['--no-sandbox']
if args.browser=='chromium' and os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):
    opts['executable_path']=os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']

with pages_server(Path(args.root).resolve()) as base, sync_playwright() as p:
    browser=getattr(p,args.browser).launch(**opts)
    n=0
    # Future Tuesday and Saturday: no dependence on current real booking date.
    for weekday,price,ret in [(1,'1 700','09:00'),(5,'1 800','09:00'),(5,'2 900','18:00')]:
        d=date.today()+timedelta(days=(weekday-date.today().weekday())%7+7)
        start,end=d.isoformat(),(d+timedelta(days=1)).isoformat()
        context=browser.new_context(**{**{k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'},'viewport':{'width':440,'height':956},'device_scale_factor':1,'service_workers':'block'})
        context.add_init_script(smoke.session_script())
        context.add_init_script("Object.defineProperty(navigator,'standalone',{get:()=>true})")
        smoke.install_routes(context,base,readonly_api(config,forbidden))
        page=context.new_page()
        page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
        page.locator('#mobileNewBooking:visible,#newBooking:visible').first.click()
        form=page.locator('#bookingForm')
        expect(form).to_be_visible()
        select=form.locator('[name=productCode]')
        expect(select.locator(f'option[value="{code}"]')).to_have_text(label)
        select.select_option(code)
        expect(select).to_have_value(code)
        form.locator('[name=startDate]').fill(start)
        form.locator('[name=returnDate]').fill(end)
        for kind in ['pickup','return']:
            form.locator(f'[data-time-picker={kind}Time] .admin-v4315-time-trigger').click()
            selected=ret if kind=='return' else '09:00'
            if selected=='18:00' and page.locator('[data-time-period=evening]').count():
                page.locator('[data-time-period=evening]').click()
            page.locator(f'.admin-v4315-time-option[data-time="{selected}"]').click()
            expect(form.locator(f'[name={kind}Time]')).to_have_value(selected)
        next_step=form.locator('.mobile-booking-next')
        next_step.click()
        form.locator('[name=customerName]').fill('Тестовий клієнт')
        form.locator('[name=customerPhone]').fill('+380501111111')
        next_step.click()
        expect(form.locator('label:has(input[name=selectedExtras][value=premium_sc2])')).to_be_visible()
        expect(form.locator('[name=selectedExtras][value=carp_deta]')).to_have_count(0)
        next_step.click()
        # Payment screen renders the real calculated base amount, not a fixture price.
        print('PAYMENT',start,smoke.normalized_text(form.locator('[data-mobile-step="4"]').inner_text()))
        assert price in smoke.normalized_text(form.locator('[data-mobile-step="4"]').inner_text()),form.inner_text()
        assert not forbidden,forbidden
        assert smoke.no_horizontal_overflow(page)
        page.screenshot(path=str(artifacts/f'{start}-{ret.replace(":","")}.png'))
        print('PASS mobile',start,'option resources price extras; no mutation')
        n+=1
        context.close()
    # Read-only fixtures of actual confirmed/completed records for both viewports.
    active_id='00000000-0000-4000-8000-0000000000a1'
    done_id='00000000-0000-4000-8000-0000000000a2'
    rows=[smoke.booking(active_id,'VAC-TRIPLE-ACTIVE','confirmed',1,2,code,stored_label),
          smoke.booking(done_id,'VAC-TRIPLE-HISTORY','completed',-3,-2,code,stored_label)]
    for row in rows:
        row.update(source='instagram',base_amount=1700,total_amount=1700,deposit_amount=2000,
                   vacleaner_booking_resources=[{'resource_code':r,'quantity':1} for r in ('puzzi','sc2','abir')])
    rows[1]['completed_at']=f'{smoke.iso(-2)}T10:00:00Z'
    # Legacy paid item and a saved active nozzle, both retained in the edit UI.
    rows[0]['extras'].pop('selected_items',None)
    rows[0]['extras']['items']=[{'code':'carp_deta','label':'Carp-Deta · збережено','amount':100,'quantity':2,'unitPrice':50},
                               {'code':'premium_sc2','label':'Насадки · збережено','amount':200,'quantity':1}]
    rows[0]['extras_amount']=300
    rows[0]['total_amount']=2000
    edit_payloads=[]

    fallback=readonly_api(config,forbidden)
    settings_saved=[]
    def fixture(route):
        r=route.request
        payload=r.post_data_json if r.post_data else {}
        action=(payload or {}).get('action')
        if ('/vacleaner-booking-promo-v1' in r.url and action=='status') or ('/vacleaner-admin-bookings-v4' in r.url and action=='referral_analytics'):
            route.fulfill(status=200,content_type='application/json',body='{}')
        elif '/vacleaner-settings' in r.url and r.method=='POST':
            assert r.headers.get('authorization','').startswith('Bearer ')
            settings_saved.append(payload['catalog'])
            route.fulfill(status=200,content_type='application/json',body=json.dumps({'catalog':settings_saved[-1]}))
        elif '/vacleaner-settings' in r.url and settings_saved:
            route.fulfill(status=200,content_type='application/json',body=json.dumps({'catalog':settings_saved[-1], 'settingsScope':'admin','slots':config['slots'],'depositRules':config['depositRules'],'deliveryPricing':config['deliveryPricing']}))
        elif '/vacleaner-admin-bookings-v4' in r.url and action=='edit':
            assert payload['bookingId']==active_id
            edit_payloads.append(payload)
            # Synthetic acknowledgement only; actual TS+deploy checks verify persistence.
            route.fulfill(status=200,content_type='application/json',body=json.dumps({'booking':{**rows[0],'admin_note':payload.get('adminNote')}}))
        elif ('/vacleaner-admin-bookings-v4' in r.url or '/vacleaner-admin-data-v1' in r.url) and action=='list':
            route.fulfill(status=200,content_type='application/json',body=json.dumps({'bookings':rows}))
        else:
            fallback(route)
    for width in [440,1440]:
        context=browser.new_context(viewport={'width':width,'height':956},is_mobile=width==440,service_workers='block')
        context.add_init_script(smoke.session_script())
        smoke.install_routes(context,base,fixture)
        page=context.new_page()
        page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
        def nav(view):
            if width==440:
                page.locator(f'.mobile-nav [data-mobile-view="{view}"]:visible').click()
            else:
                page.locator(f'.nav [data-view="{view}"]:visible').click()
        nav('upcoming')
        upcoming=page.locator(f'.upcoming-row[data-id="{active_id}"]')
        expect(upcoming).to_contain_text(label)
        nav('bookings')
        card=page.locator(f'.booking-card[data-id="{active_id}"]')
        expect(card).to_contain_text(label)
        card.locator('.booking-row-head').click()
        expect(page.locator('.detail')).to_contain_text(label)
        page.screenshot(path=str(artifacts/f'detail-{width}.png'))
        print('PASS',width,'active, Upcoming, detail')
        # Existing booking detail can be reopened, with correct edit preset.
        page.locator('.detail').get_by_text('Редагувати',exact=True).first.click()
        expect(page.locator('#bookingForm [name=productCode]')).to_have_value(code)
        page.screenshot(path=str(artifacts/f'edit-{width}.png'))
        print('PASS',width,'edit preset')
        context.close()
    # Desktop history/archive, customer history, analytics and pricing editor.
    context=browser.new_context(viewport={'width':1440,'height':956},service_workers='block')
    context.add_init_script(smoke.session_script())
    smoke.install_routes(context,base,fixture)
    page=context.new_page(); page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
    page.locator('.nav [data-view="bookings"]:visible').click()
    page.locator('.booking-toolbar [data-filter="completed"]').click()
    history=page.locator(f'.booking-card[data-id="{done_id}"]')
    expect(history).to_contain_text(label)
    if page.locator('#labListMode [data-compact=false]').count():
        page.locator('#labListMode [data-compact=false]').click()
    history.locator('[data-client-card]').first.click()
    expect(page.locator('#clientEditor .client-rental-history')).to_contain_text(label)
    print('PASS desktop completed/history, client history')
    page.screenshot(path=str(artifacts/'client-history.png'))
    page.close()
    page=context.new_page();page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
    page.locator('.nav [data-view="analytics"]:visible').click()
    expect(page.locator('#view')).to_contain_text(label)
    expect(page.locator('.kpi-revenue strong')).to_have_text(re.compile(r'1\s700\sгрн'))
    page.locator('.nav [data-view="finances"]:visible').click()
    expect(page.locator('.finance-kpis .kpi:has(> span:text-is("Виручка")) strong')).to_have_text(re.compile(r'1\s700\sгрн'))
    page.screenshot(path=str(artifacts/'finance.png'))
    print('PASS desktop analytics and Finance record only completed rental 1700')
    # The existing return form must offer exactly the same two story gift choices
    # for the new SKU, and choosing either is mutually exclusive.
    story_id='00000000-0000-4000-8000-0000000000a3'
    story=smoke.booking(story_id,'VAC-TRIPLE-STORY','issued',-1,1,code,stored_label)
    story.update(source='instagram',base_amount=1700,total_amount=1700,deposit_amount=2000,deposit_paid=True,
                 vacleaner_booking_resources=[{'resource_code':r,'quantity':1} for r in ('puzzi','sc2','abir')])
    rows.append(story)
    page.reload(wait_until='networkidle')
    page.locator('.nav [data-view="bookings"]:visible').click()
    card=page.locator(f'.booking-card[data-id="{story_id}"]')
    card.locator('.booking-row-head').click()
    page.get_by_role('button',name='Прийняти повернення',exact=True).filter(visible=True).last.click()
    finance_form=page.locator('#financeForm')
    expect(finance_form).to_be_visible()
    expect(finance_form.locator('[name=storyMention]')).to_be_visible()
    finance_form.locator('[name=storyMention]').check()
    gifts=finance_form.locator('[name=storyGiftChoice]')
    expect(gifts).to_have_count(2)
    finance_form.locator('[name=storyGiftChoice][value=chemistry2]').check()
    expect(finance_form.locator('[name=storyGiftChoice][value=diffuser50]')).not_to_be_checked()
    finance_form.locator('[name=storyGiftChoice][value=diffuser50]').check()
    expect(finance_form.locator('[name=storyGiftChoice][value=chemistry2]')).not_to_be_checked()
    page.screenshot(path=str(artifacts/'stories.png'))
    print('PASS actual return form offers mutually exclusive story gift choice')
    page.close();page=context.new_page();page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
    page.locator('.nav [data-view="equipment"]:visible').click()
    page.locator('[data-eq-tab="pricing"]').click()
    expect(page.locator('#view')).to_contain_text(label)
    page.locator('#editPrices').click()
    weekday=page.locator(f'#catalogForm [name="{code}_weekday"]')
    weekend=page.locator(f'#catalogForm [name="{code}_weekend"]')
    expect(weekday).to_have_value('1700');expect(weekend).to_have_value('1800')
    expect(weekday).to_be_editable(); expect(weekend).to_be_editable()
    full_weekend=page.locator(f'#catalogForm [name="{code}_ss"]')
    expect(full_weekend).to_have_value('2900'); expect(full_weekend).to_be_editable()
    expect(page.locator('#catalogForm [name="combo_weekday"]')).to_be_editable()
    page.screenshot(path=str(artifacts/'catalog.png'))
    print('PASS desktop catalog new editable amounts and ordinary catalog editor still editable')
    weekday.fill('1750');weekend.fill('1850');full_weekend.fill('2950')
    page.locator('#catalogForm [name=extra_premium_nozzles]').fill('250')
    page.locator('#catalogForm button[type=submit]').click()
    expect(page.locator('#catalogForm')).to_have_count(0)
    assert len(settings_saved)==1,settings_saved
    saved=settings_saved[0]['products'][code]
    assert [saved['weekday'],saved['weekend'],saved['saturdaySunday']]==[1750,1850,2950],saved
    page.reload(wait_until='networkidle')
    page.locator('.nav [data-view="equipment"]:visible').click()
    page.locator('[data-eq-tab="pricing"]').click()
    page.locator('#editPrices').click()
    for key,value in [('weekday','1750'),('weekend','1850'),('ss','2950')]:
        expect(page.locator(f'#catalogForm [name="{code}_{key}"]')).to_have_value(value)
    print('PASS editable price save and reload through synthetic settings API; zero external writes')
    # Existing booking's preview follows its frozen price after catalog update.
    page.locator('#catalogForm button[data-close]').first.click()
    page.locator('.nav [data-view="bookings"]:visible').click()
    card=page.locator(f'.booking-card[data-id="{active_id}"]')
    card.locator('.booking-row-head').click()
    page.locator('.detail').get_by_text('Редагувати',exact=True).first.click()
    preview=page.locator('#bookingForm [data-discount-preview] strong')
    expect(preview).to_have_text(re.compile(r'1\s700\sгрн'))
    hidden=page.locator('#bookingForm [name=selectedExtras][value=carp_deta]')
    nozzle=page.locator('#bookingForm [name=selectedExtras][value=premium_sc2]')
    expect(hidden).to_be_checked()
    expect(hidden.locator('..')).to_be_visible()
    expect(hidden.locator('..')).to_contain_text('100 грн')
    expect(hidden.locator('..')).to_contain_text('×2')
    expect(hidden.locator('..')).to_contain_text('Збережено раніше')
    expect(nozzle.locator('..')).to_contain_text('200 грн')
    page.locator('#bookingForm [name=adminNote]').fill('Тільки примітка')
    expect(preview).to_have_text(re.compile(r'1\s700\sгрн'))
    page.screenshot(path=str(artifacts/'frozen-price-edit.png'))
    print('PASS active booking edit preview remains 1700 after raising catalog tariffs; no write')
    page.locator('#bookingForm button.booking-submit').click()
    expect(page.locator('#bookingForm')).to_have_count(0)
    assert len(edit_payloads)==1,edit_payloads
    assert set(edit_payloads[0]['selectedExtras'])=={'carp_deta','premium_sc2'},edit_payloads
    assert edit_payloads[0]['removedSavedExtraCodes']==[],edit_payloads
    print('PASS note-only actual UI submits saved historical code and active nozzle without removal')
    page.locator('.booking-card[data-id="'+active_id+'"] .booking-row-head').click()
    page.locator('.detail').get_by_text('Редагувати',exact=True).first.click()
    page.locator('#bookingForm [name=selectedExtras][value=odour_zero]').check()
    expect(page.locator('#bookingForm [name=selectedExtras][value=premium_sc2]').locator('..')).to_contain_text('200 грн')
    expect(page.locator('#bookingForm [name=selectedExtras][value=carp_deta]')).to_be_checked()
    page.locator('#bookingForm button.booking-submit').click()
    expect(page.locator('#bookingForm')).to_have_count(0)
    assert len(edit_payloads)==2,edit_payloads
    assert set(edit_payloads[1]['selectedExtras'])=={'carp_deta','premium_sc2','odour_zero'},edit_payloads
    assert edit_payloads[1]['removedSavedExtraCodes']==[],edit_payloads
    print('PASS actual UI mixed add retains inactive and paid nozzle before explicit removal')
    page.locator('.booking-card[data-id="'+active_id+'"] .booking-row-head').click()
    page.locator('.detail').get_by_text('Редагувати',exact=True).first.click()
    page.locator('#bookingForm [name=selectedExtras][value=carp_deta]').uncheck()
    page.locator('#bookingForm [name=selectedExtras][value=odour_zero]').check()
    expect(page.locator('#bookingForm [name=selectedExtras][value=premium_sc2]').locator('..')).to_contain_text('200 грн')
    page.locator('#bookingForm button.booking-submit').click()
    expect(page.locator('#bookingForm')).to_have_count(0)
    assert len(edit_payloads)==3,edit_payloads
    assert set(edit_payloads[2]['selectedExtras'])=={'premium_sc2','odour_zero'},edit_payloads
    assert edit_payloads[2]['removedSavedExtraCodes']==['carp_deta'],edit_payloads
    print('PASS actual UI explicit removal marker, one new item and retained saved nozzle')

    page.close()
    context.close()
    browser.close()
assert not forbidden,forbidden
print('PASS',n,'mobile form scenarios plus persisted surfaces; browser='+args.browser+'; no writes')
