"""Render the normal Operations artifact through user-visible UI with synthetic,
blocked-network fixtures. Produce a coverage manifest, not an approval verdict.
Review actual PNGs separately; missing selectors or geometry failures are HOLD."""
import argparse,json,os,re
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect
from admin_entrypoint_finance_qa import pages_server
from admin_idle_qa import navigate,fixtures
import e2e_smoke as smoke

VIEWS=('upcoming','bookings','calendar','equipment','clients','campaigns','finances','analytics','chemistry','settings')
WIDTHS={320:568,390:664,440:894,1440:900}
def main():
    p=argparse.ArgumentParser();p.add_argument('--root',required=True);p.add_argument('--artifacts',required=True);p.add_argument('--widths',default='320,390,440,1440');p.add_argument('--browser',default='chromium',choices=['chromium','webkit']);p.add_argument('--only',help='Comma-separated named states (rerun exact changed screens)');a=p.parse_args()
    selected=set(a.only.split(',')) if a.only else None
    out=Path(a.artifacts);out.mkdir(parents=True,exist_ok=True)
    config=json.loads((smoke.PROJECT_ROOT/'config/vacleaner.json').read_text())
    summary=[]
    with pages_server(Path(a.root).resolve()) as base,sync_playwright() as pw:
        opts={'headless':True}
        if a.browser=='chromium':opts['args']=['--no-sandbox']
        if exe:=os.environ.get('PLAYWRIGHT_'+a.browser.upper()+'_EXECUTABLE'):opts['executable_path']=exe
        browser=getattr(pw,a.browser).launch(**opts)
        for width in map(int,a.widths.split(',')):
            rows=[];err=[];forbidden=[];height=WIDTHS[width]
            ctx=browser.new_context(viewport={'width':width,'height':height},service_workers='block',device_scale_factor=1,timezone_id='Europe/Kyiv')
            ctx.add_init_script(smoke.session_script()+("Object.defineProperty(navigator,'standalone',{value:true});" if width<900 else ''))
            api=fixtures(config,21,7,forbidden)
            # Additional synthetic data to exercise genuinely populated modals.
            booking=api.bookings
            booking[6].update(source='vacleaner_website')
            booking[0].update(deposit_returned=True)
            booking[0]['extras'].update(base_before_discount=700,discount={'amount':0},chemistry={'used_packets':4,'paid_packets':4,'price_per_packet':50,'amount':200},selected_items=[],selected_items_amount=0,settlement={'prepayment_amount':200,'deposit_amount':1000,'received_amount':1200,'expenses_amount':900,'refund_amount':300,'due_amount':0,'refund_paid':True,'due_paid':False,'completed':True})
            booking[0].update(base_amount=700,extras_amount=200,total_amount=900)
            fleet=[dict(id='synthetic-unit',resource_code='puzzi',unit_number=1,physical_model='Kärcher Puzzi 8/1',status='ready',purchase_cost=24000,purchased_on='2026-10-01',purchase_source='recorded_purchase')]
            camps=[dict(id='qa-quiz',name='QUIZ · Підбір рішення',campaign_type='quiz',status='active',discount_type='percent',discount_value=5,codes=[{'code':'PIDBIR5','active':True}]),
                   dict(id='qa-return',name='Тестова кампанія',campaign_type='return',status='active',discount_type='fixed',discount_value=100,codes=[]),
                   dict(id='qa-archive',name='Архівна кампанія',campaign_type='product',status='ended',discount_type='percent',discount_value=10,codes=[])]
            def http(route):
                req=route.request;data=req.post_data_json if req.post_data else {};action=(data or {}).get('action')
                body=None
                if '/vacleaner-equipment-admin-v1' in req.url:
                    if action=='list':body={'inventory':[{'resource_code':'puzzi','capacity':1,'active':True}], 'units':fleet,'issued':{}}
                    elif action=='unit_history':body={'events':[],'nextOffset':None}
                elif action=='campaigns':body={'campaigns':camps}
                elif action=='sms_status':body={'configured':False}
                elif action=='sms_dispatches':body={'dispatches':[]}
                elif action=='sms_audience':body={'customers':[],'eligibleCount':0,'eligible':[]}
                elif action=='status' and 'booking-promo' in req.url:body={'attachedPromo':None,'availablePromo':None}
                if body is not None:
                    route.fulfill(status=200,content_type='application/json',body=json.dumps(body))
                else:api(route)
            smoke.install_routes(ctx,base,http)
            page=ctx.new_page();page.set_default_timeout(4000);page.on('pageerror',lambda e:err.append(str(e)))
            page.goto(base+'/admin/bronuvannia/');page.wait_for_selector('#view .booking-card,#view .upcoming-row')
            expect(page.locator('html')).to_have_attribute('data-admin-ui','operations')
            def wait():
                page.evaluate('async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})))}')
            def shot(name, selector='#view', bottom=False):
                wait()
                el=page.locator(selector).first
                expect(el).to_be_visible(timeout=3000)
                geometry=el.evaluate('''el=>({root:document.documentElement.scrollWidth,viewport:innerWidth,content:el.scrollWidth,client:el.clientWidth,rect:el.getBoundingClientRect().toJSON(),heading:el.querySelector('h1,h2,h3')?.textContent||document.querySelector('#pageTitle')?.textContent})''')
                filename=f'{width}-{name}.png';page.screenshot(path=str(out/filename),timeout=6000)
                row={'width':width,'name':name,'file':filename,'geometry':geometry,'status':'captured' if geometry['root']<=width+1 and geometry['content']<=geometry['client']+2 else 'horizontal-overflow'}
                if width==320 and name in ('screen-finances','screen-analytics','screen-clients'):
                    narrow=page.evaluate('''name=>{const sel=name==='screen-finances'?'.ux01-finance-profit>strong,.ux01-finance-components>.kpi>strong':name==='screen-analytics'?'.ux01-mini-kpi>strong,.ux01-profit-hero>strong':'.client-mobile-stats span:nth-child(2) b';const amounts=[...document.querySelectorAll(sel)].filter(e=>e.innerText.includes('грн')).map(e=>{const r=document.createRange();r.selectNodeContents(e);const boxes=[...r.getClientRects()];return {text:e.innerText,lines:new Set(boxes.map(b=>Math.round(b.top))).size,overflow:e.scrollWidth-e.clientWidth}});const sorts=[...document.querySelectorAll('#clientSort,#clientSegment')].filter(e=>e.id==='clientSort').map(e=>{const cs=getComputedStyle(e),cv=document.createElement('canvas').getContext('2d');cv.font=cs.font;return {label:e.options[e.selectedIndex].text,available:e.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),needed:cv.measureText(e.options[e.selectedIndex].text).width}});return {amounts,sorts}}''',name)
                    row['narrow']=narrow
                    if any(x['lines']!=1 or x['overflow']>2 for x in narrow['amounts']) or any(x['needed']>x['available']+1 for x in narrow['sorts']):
                        row['status']='narrow-label-failure'
                if width==320 and name=='campaign-create':
                    check=page.locator('[name=campaignType]').evaluate('''e=>{const cs=getComputedStyle(e),cv=document.createElement('canvas').getContext('2d');cv.font=cs.font;return {label:e.options[e.selectedIndex].text,available:e.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),needed:cv.measureText(e.options[e.selectedIndex].text).width}}''')
                    row['campaign_label']=check
                    if check['needed']>check['available']+1:row['status']='narrow-label-failure'
                if width==320 and name=='campaign-sms':
                    check=page.locator('.sms-stepper b').evaluate_all('''nodes=>nodes.map(e=>({font:getComputedStyle(e).fontSize,after:getComputedStyle(e,'::after').content,width:e.scrollWidth,client:e.clientWidth}))''')
                    row['sms_step_labels']=check
                    if any(x['font']!='0px' or x['width']>x['client'] for x in check):row['status']='narrow-label-failure'
                if width<=440 and name=='campaign-sms':
                    check=page.locator('#smsAudienceSort').evaluate("""e=>{const cs=getComputedStyle(e),cv=document.createElement('canvas').getContext('2d');cv.font=cs.font;return {labels:[...e.options].map(o=>({label:o.text,needed:cv.measureText(o.text).width})),available:e.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight)}}""")
                    row['sms_sort_labels']=check
                    if any(x['needed']>check['available']+1 for x in check['labels']):row['status']='narrow-label-failure'
                if width==320 and name=='booking-new':
                    check=page.locator('.date-display-value:visible').evaluate_all("""nodes=>nodes.map(e=>({text:e.textContent,width:e.scrollWidth,client:e.clientWidth}))""")
                    row['booking_date_labels']=check
                    if any(x['width']>x['client']+1 for x in check):row['status']='narrow-label-failure'
                rows.append(row);print(row['status'],width,name,flush=True)
                if bottom:
                    scrollers=el.evaluate('''e=>[e,...e.querySelectorAll('*'),e.closest('.main')].filter(a=>a&&a.getBoundingClientRect().height>120&&a.scrollHeight>a.clientHeight+25&&/(?:auto|scroll)/.test(getComputedStyle(a).overflowY)).sort((a,b)=>b.getBoundingClientRect().height-a.getBoundingClientRect().height).slice(0,1).map(a=>({cls:a.className,id:a.id}))''')
                    if scrollers:
                        el.evaluate('''e=>{const a=[e,...e.querySelectorAll('*'),e.closest('.main')].filter(a=>a&&a.getBoundingClientRect().height>120&&a.scrollHeight>a.clientHeight+25&&/(?:auto|scroll)/.test(getComputedStyle(a).overflowY)).sort((a,b)=>b.getBoundingClientRect().height-a.getBoundingClientRect().height)[0];if(a)a.scrollTop=a.scrollHeight}''')
                        wait();path=f'{width}-{name}-bottom.png';page.screenshot(path=str(out/path),timeout=6000);row['bottom']=path
                        el.evaluate('''e=>{for(const a of [e,...e.querySelectorAll('*'),e.closest('.main')])if(a&&/(?:auto|scroll)/.test(getComputedStyle(a).overflowY))a.scrollTop=0}''')
            def close():
                for _ in range(4):
                    dirty=page.locator('#labLeaveDialog [data-lab-discard]:visible')
                    if dirty.count():
                        dirty.click();page.wait_for_timeout(100);continue
                    if not page.locator('#layer > *').count():return
                    for sel in ['#layer .modal-form footer [data-close]:visible','#layer .modal-form header [data-close]:visible','#layer .detail [data-detail-back]:visible','#layer .detail-back:visible','#layer [data-close]:visible']:
                        q=page.locator(sel)
                        if q.count():
                            q.last.click(timeout=2500);break
                    else:page.keyboard.press('Escape')
                    page.wait_for_timeout(100)
            def go(view):
                close();navigate(page,view);page.locator('.main').evaluate('a=>a.scrollTop=0');wait()
            def action(name, fn, selector='#layer .modal-form:visible', bottom=True):
                if selected is not None and name not in selected:return
                try:
                    fn();shot(name,selector,bottom)
                except Exception as ex:
                    rows.append({'width':width,'name':name,'status':'not-covered','reason':str(ex).splitlines()[0][:240]})
                    print('NOT_COVERED',width,name,str(ex).splitlines()[0][:240],flush=True)
                    try:page.screenshot(path=str(out/f'{width}-{name}-failure.png'),timeout=1500)
                    except:pass
                finally:close()
            def click(sel):
                page.locator(sel).first.click(timeout=3000)
            def tab(view,sel,name, bottom=True):
                def run():go(view);click(sel)
                action(name,run,'#view',bottom)
            def card_action(index,kind):
                go('bookings')
                b=booking[index]
                filter_name='completed' if b['status']=='completed' else 'all'
                filter_=page.locator('#view .booking-toolbar [data-filter='+filter_name+']')
                if not filter_.is_visible():page.get_by_role('button',name='Фільтри',exact=True).click()
                filter_.click()
                card=page.locator('.booking-card[data-id="'+b['id']+'"]')
                expect(card).to_be_visible(timeout=4000)
                if kind=='detail':card.locator('.booking-row-head').click();expect(page.locator('.detail')).to_be_visible();return
                act=card.locator('[data-action="'+kind+'"]')
                if not act.is_visible() and kind=='status':
                    card.locator('.booking-action-more>summary').click()
                    sheet=page.get_by_role('dialog',name='Інші дії',exact=True)
                    if sheet.is_visible():act=sheet.get_by_role('button',name='Виправити статус',exact=True)
                    else:act=page.locator('.booking-action-more-items [data-action="'+kind+'"]:visible')
                elif not act.is_visible():
                    card.locator('.booking-row-head').click()
                    act=page.locator('.detail [data-action="'+kind+'"]:visible')
                act.first.click(timeout=3000)
            # Capture all ten real main screens, all tabs, and visible read-only dialogs.
            for view in VIEWS:action('screen-'+view,lambda v=view:go(v),'#view',True)
            for key in ('rental','delivery','notifications','system'):tab('settings',f'[data-settings-tab={key}]','settings-'+key)
            for key in ('overview','fleet','pricing','analytics'):tab('equipment',f'[data-eq-tab={key}]','equipment-'+key)
            for idx,kind in [(6,'process'),(5,'confirm'),(3,'issue'),(4,'finance'),(4,'complete'),(4,'extend'),(0,'finance'),(4,'detail'),(0,'detail'),(6,'edit'),(4,'status')]:
                action(f'booking-{booking[idx]["status"]}-{kind}',lambda i=idx,k=kind:card_action(i,k),'.detail:visible' if kind=='detail' else '#layer .modal-form:visible',True)
            def new_booking():
                go('bookings');click('#mobileNewBooking' if width<900 else '#newBooking')
            action('booking-new',new_booking,'#bookingForm',True)
            def stage_booking(step):
                new_booking();form=page.locator('#bookingForm')
                form.locator('[name=startDate]').fill(smoke.iso(8));form.locator('[name=returnDate]').fill(smoke.iso(9))
                if step>=1:
                    click('#bookingForm .mobile-booking-next');expect(form.locator('[name=customerName]')).to_be_visible()
                if step>=2:
                    form.locator('[name=customerName]').fill('Синтетичний клієнт R6');form.locator('[name=customerPhone]').fill('+380000000001')
                    click('#bookingForm .mobile-booking-next')
                    expect(form.locator('[data-mobile-step="3"]')).to_be_visible()
                if step>=3:
                    click('#bookingForm .mobile-booking-next')
                    expect(form.locator('[data-mobile-step="4"]')).to_be_visible()
                    expect(form.locator('[data-logistics-kind=outbound]:visible').first).to_be_visible()
            if width<900:
                action('booking-new-step2',lambda:stage_booking(1),'#bookingForm',True)
                action('booking-new-step3',lambda:stage_booking(2),'#bookingForm',True)
                action('booking-new-step4',lambda:stage_booking(3),'#bookingForm',True)
            action('client-card',lambda:(go('clients'),click('[data-client-open] .client-name')),'#clientEditor',True)
            action('finance-expense',lambda:(go('finances'),click('#dashboardAddExpense:visible,#addExpense:visible')),'#expenseForm',True)
            action('campaign-create',lambda:(go('campaigns'),click('#newCampaign')),'#campaignForm',True)
            action('campaign-sms',lambda:(go('campaigns'),click('#smsCampaign')),'#layer .sms-campaign-modal',True)
            def campaign_codes():
                go('campaigns')
                q=page.locator('[data-campaign-codes="qa-quiz"]')
                if not q.is_visible():
                    page.locator('[data-campaign-id="qa-quiz"] summary').first.click()
                q.click()
            action('campaign-quiz-codes',campaign_codes,'#layer .campaign-codes-modal',True)
            def equipment_modal(sel=None):
                go('equipment');click('[data-eq-tab=fleet]');expect(page.locator('[data-eq-details]').first).to_be_visible();click('[data-eq-details]')
                if sel:click(sel)
            action('equipment-unit',equipment_modal,'#layer .equipment-unit-detail',True)
            for key,sel in [('metadata','#equipmentEditMetadata'),('notes','#equipmentEditNote')]:
                action('equipment-'+key,lambda s=sel:equipment_modal(s),'#layer .modal-form',True)
            def repair(paid=False):
                equipment_modal('#equipmentRepair')
                form=page.locator('#equipmentRepairForm')
                field=form.locator('[name=date]');value=form.locator('.expense-date-display')
                expect(field).to_have_attribute('lang','uk-UA');expect(field).to_be_disabled();expect(value).to_have_text('—')
                if paid:
                    form.locator('[name=cost]').fill('100')
                    expect(field).to_be_enabled();expect(field).to_have_attribute('required','')
                    field.fill('2026-11-10');expect(value).to_have_text('10.11.2026')
                    form.locator('[name=cost]').fill('');expect(field).to_be_disabled();expect(value).to_have_text('—')
                    form.locator('[name=cost]').fill('100');field.fill('2026-11-10');expect(value).to_have_text('10.11.2026')
            action('equipment-repair',repair,'#equipmentRepairForm',True)
            action('equipment-repair-paid',lambda:repair(True),'#equipmentRepairForm',True)
            action('equipment-acquisition',lambda:(go('equipment'),click('[data-eq-tab=overview]'),click('#equipmentAcquire')),'#equipmentAcquisitionForm',True)
            action('equipment-price-editor',lambda:(go('equipment'),click('[data-eq-tab=pricing]'),click('#editPrices')),'#catalogForm',True)
            if width<900:
                action('more-menu',lambda:(go('bookings'),click('.mobile-nav .more-nav')),'#mobileMoreMenu',False)
            # Provider-specific actions are displayed using clearly synthetic
            # fixtures; do not dispatch SMS, push, documents or financial writes.
            summary.extend(rows);summary.append({'width':width,'errors':err,'blocked_requests':forbidden})
            ctx.close()
            (out/'coverage.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2))
        browser.close()
    print(json.dumps({'captured':sum(x.get('status')=='captured' for x in summary),'uncovered':sum(x.get('status')=='not-covered' for x in summary),'overflow':sum(x.get('status')=='horizontal-overflow' for x in summary),'narrow_label_failures':sum(x.get('status')=='narrow-label-failure' for x in summary)},ensure_ascii=False))
if __name__=='__main__':main()
