"""Exercise audit fixes on the shipped artifact with isolated API fixtures."""
import re
import argparse
import json
import os
import time
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import e2e_smoke as smoke
import admin_idle_qa as idle
from admin_entrypoint_finance_qa import pages_server


def resource_snapshot():
    result = {}
    for name in ['memory.current', 'memory.peak', 'memory.max', 'memory.events']:
        try:
            result[name] = (Path('/sys/fs/cgroup') / name).read_text().strip()
        except OSError:
            result[name] = 'unavailable'
    return result


def dom_snapshot(page):
    if page is None or page.is_closed():
        return {'available': False, 'reason': 'page absent or closed'}
    try:
        handle = page.wait_for_function('''()=>({
          url:location.pathname,view:document.documentElement.dataset.adminView,
          ready:document.readyState,visibility:document.visibilityState,
          viewport:{width:innerWidth,height:innerHeight},
          activeElement:document.activeElement?.tagName,
          nodeCount:document.querySelectorAll('*').length,
          title:document.querySelector('#pageTitle')?.textContent,
          nav:[...document.querySelectorAll('.nav [data-view]')].map(el=>{
            const r=el.getBoundingClientRect(),s=getComputedStyle(el);return{
              view:el.dataset.view,display:s.display,visibility:s.visibility,
              disabled:el.disabled,rect:{x:r.x,y:r.y,width:r.width,height:r.height}}}),
          layerChildren:document.querySelector('#layer')?.children.length
        })''', timeout=2000)
        try:
            return {'available': True, **handle.json_value()}
        finally:
            handle.dispose()
    except Exception as error:
        return {'available': False, 'reason': str(error)[:1200]}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',choices=['chromium','webkit'],default='chromium')
    parser.add_argument('--artifacts',default='pwa-test-results/audit-r1')
    args=parser.parse_args()
    checks=smoke.Checks(Path(args.artifacts).resolve())
    checks.artifacts.mkdir(parents=True,exist_ok=True)
    config=json.loads((smoke.PROJECT_ROOT/'config/vacleaner.json').read_text())
    with pages_server(smoke.PROJECT_ROOT/'dist') as base,sync_playwright() as pw:
        options={'headless':True}
        if args.browser=='chromium':options['args']=['--no-sandbox']
        if exe:=os.environ.get('PLAYWRIGHT_'+args.browser.upper()+'_EXECUTABLE'):options['executable_path']=exe
        cases=[]
        for width in [390,1440]:
            # These are independent logical device cases, not a shared-session
            # stress test. A fresh process avoids reusing MiniBrowser's native
            # context pool; it does not establish the prior TargetClosed cause.
            browser=None;context=None;page=None;phase='browser-startup';closing=False
            lifecycle=[];last_dom=None;case_error=None
            passed_before=checks.passed;failed_before=len(checks.failed)
            def record_event(kind):
                row={'event':kind,'atMonotonic':time.monotonic(),'phase':phase,
                     'expectedCleanup':closing,'resources':resource_snapshot()}
                lifecycle.append(row)
                if len(lifecycle)>64:del lifecycle[:-64]
                print('AUDIT_LIFECYCLE '+json.dumps({'width':width,**row}),flush=True)
            record_event('case-start')
            try:
                browser=getattr(pw,args.browser).launch(**options)
                browser.on('disconnected',lambda:record_event('browser-disconnected'))
                context=browser.new_context(viewport={'width':width,'height':900},service_workers='block')
                context.on('close',lambda:record_event('context-close'))
                context.tracing.start(screenshots=True,snapshots=True,sources=True)
                context.add_init_script(smoke.session_script())
                context.add_init_script('''window.__auditListeners=[];const auditAdd=EventTarget.prototype.addEventListener;
              EventTarget.prototype.addEventListener=function(type,listener,options){
                if((this===document&&type==='vacleaner:address-selected')||(typeof MediaQueryList!=='undefined'&&this instanceof MediaQueryList&&type==='change'))window.__auditListeners.push({signal:options?.signal});
                return auditAdd.call(this,type,listener,options)
              };''')
                forbidden=[]
                api=idle.fixtures(config,21,7,forbidden)
                flags={'read_fail':False,'campaign_fail':True,'settings_fail':True,'creates':0,'settings_writes':0,'settlements':0,'finance':0}
                extra=[]
                def handle(route):
                    request=route.request
                    payload=request.post_data_json if request.post_data else {}
                    action=(payload or {}).get('action')
                    body=None;status=200
                    if '/vacleaner-settings' in request.url and request.method=='POST':
                        flags['settings_writes']+=1
                        if flags['settings_fail']:body={'error':'service_error'};status=500
                        else:body=payload
                    elif '/vacleaner-equipment-admin-v1' in request.url and action=='list':
                        body={'inventory':[{'resource_code':'puzzi','capacity':1}], 'units':[{'id':'00000000-0000-4000-8000-000000000101','resource_code':'puzzi','unit_number':1,'physical_model':'Kärcher Puzzi 8/1','status':'ready','purchase_cost':24000,'purchase_source':'legacy_baseline'}], 'issued':{}}
                    elif '/vacleaner-equipment-admin-v1' in request.url and action=='unit_history':
                        body={'events':[],'nextOffset':None}
                    elif action=='campaigns' and flags['campaign_fail']:body={'error':'service_error'};status=503
                    elif action=='list' and flags['read_fail']:body={'error':'service_error'};status=503
                    elif action=='list' and extra:body={'bookings':api.bookings+extra,'expenses':[]}
                    elif action=='create':
                        flags['creates']+=1
                        row=smoke.booking('00000000-0000-4000-8000-000000000099','VAC-SAVED','pending',2,3)
                        row.update(customer_name=payload['customerName'],customer_phone=payload['customerPhone'])
                        extra.append(row);flags['read_fail']=True;body={'booking':row}
                    elif action=='save_finance':
                        flags['finance']+=1
                        row=next(row for row in api.bookings if row['id']==payload['bookingId'])
                        assert payload.get('expectedBookingUpdatedAt')==row.get('updated_at')
                        assert payload.get('actualDeliveryOutbound') is False and payload.get('actualDeliveryReturn') is False
                        row['updated_at']=str(row['updated_at']).split('.')[0]+f'.{flags["finance"]:03d}Z' if '.' in str(row['updated_at']) else f'2026-12-25T00:00:0{flags["finance"]}.000Z'
                        row.setdefault('extras',{})['delivery']={'actual':{'outbound':False,'return':False,'amount':0,'full_amount':None,'planned':{'outbound':False,'return':False,'amount':0,'fulfillment':'pickup','zone':'pickup'}},'amount':0,'outbound_method':'pickup','return_method':'return_to_location','legs':0}
                        row['extras']['settlement']={'received_amount':1200,'expenses_amount':700,'refund_amount':500,'due_amount':0,'completed':False}
                        body={'booking':row,'finance':{'refundAmount':500,'dueAmount':0}}
                    elif action=='save_deposit_return':
                        flags['settlements']+=1
                        row=next(row for row in api.bookings if row['id']==payload['bookingId'])
                        assert payload.get('expectedFinanceUpdatedAt')==row.get('updated_at')
                        assert payload.get('expectedRefundAmount')==500 and payload.get('expectedDueAmount')==0
                        if flags['settlements']==1:body={'error':'service_error'};status=503
                        else:
                            row.update(status='completed',deposit_returned=True)
                            row['extras']['settlement'].update(completed=True,refund_paid=True,due_paid=False)
                            flags['read_fail']=True
                            body={'booking':row,'finance':{'refundAmount':500,'dueAmount':0}}
                    elif action=='status':body={'attachedPromo':None,'availablePromo':None}
                    elif action=='pending_bonus':body={'pendingPromo':None}
                    if body is None:api(route)
                    else:route.fulfill(status=status,content_type='application/json',body=json.dumps(body))
                smoke.install_routes(context,base,handle)
                page=context.new_page();errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
                page.on('crash',lambda:record_event('page-crash'))
                page.on('close',lambda:record_event('page-close'))
                page.goto(base+'/admin/bronuvannia/');page.wait_for_selector('#view .booking-card,#view .upcoming-row')
                phase='campaign-read-recovery'
                idle.navigate(page,'campaigns')
                expect(page.locator('[data-retry-module="campaigns"]')).to_be_visible()
                expect(page.locator('[data-campaigns-unavailable]')).to_be_visible()
                expect(page.locator('.campaign-summary')).to_have_count(0)
                expect(page.locator('#view')).not_to_contain_text('Кампаній ще немає')
                checks.screenshot(page,f'{width}-campaign-read-error.png')
                flags['campaign_fail']=False;page.locator('[data-retry-module="campaigns"]').click()
                expect(page.locator('[data-retry-module="campaigns"]')).not_to_be_attached()
                checks.check(True,f'{width}: failed optional read is distinct from successful empty and can retry')

                last_dom=dom_snapshot(page);phase='equipment-canonical-cost-read-only'
                idle.navigate(page,'equipment');page.locator('[data-eq-tab="overview"]').click()
                overview=page.locator('#equipmentOverviewHost')
                # Verify business totals by their semantic labels, not the number of bold nodes.
                active_count=overview.locator('.equipment-metric').filter(has_text='Чинний парк').locator('strong')
                active_cost=overview.locator('.equipment-metric').filter(has_text='Вартість парку').locator('strong')
                historical_cost=overview.locator('.equipment-overview-historical strong')
                expect(active_count).to_have_text('1 од.')
                for total in [active_cost,historical_cost]:
                    expect(total).to_have_count(1)
                    expect(total).to_be_visible()
                    assert '24000' in ''.join(total.inner_text().split())
                expect(page.locator('#equipmentBaselineForm')).to_have_count(0)
                prior=page.evaluate("localStorage.getItem('vacleaner_equipment_baselines')")
                page.locator('[data-eq-tab="fleet"]').click()
                page.locator('[data-eq-details]').click()
                expect(page.locator('.equipment-detail-facts')).to_be_visible()
                expect(page.locator('#equipmentReconcile')).to_be_visible()
                page.locator('#equipmentReconcile').click()
                form=page.locator('#equipmentAcquisitionForm')
                expect(form.locator('[name="cost"]')).not_to_be_editable()
                expect(form.locator('[name="cost"]')).to_have_value('24000')
                expect(form.locator('[name="date"]')).to_have_value('')
                form.locator('footer [data-close]').click()
                expect(page.locator('#equipmentAcquisitionForm')).to_have_count(0)
                # Returning to the parent uses requestAnimationFrame, so the
                # absence of its history node immediately after click is not final.
                expect(page.locator('#equipmentUnitHistory')).to_be_visible()
                page.locator('#layer .modal-form footer [data-close]').click()
                expect(page.locator('#layer .modal')).to_have_count(0)
                expect(page.locator('body')).not_to_have_class(re.compile(r'\bmodal-open\b'))
                checks.check(page.evaluate("localStorage.getItem('vacleaner_equipment_baselines')")==prior and flags['settings_writes']==0,f'{width}: canonical cost cannot be overwritten; reconciliation requires actual date and preserves baseline cache')
                checks.screenshot(page,f'{width}-canonical-cost-read-only.png')

                phase='customer-lookup-race'
                page.evaluate(r'''()=>{const original=window.fetch;window.__auditLookups=[];window.fetch=async(url,options={})=>{
              let payload={};try{payload=JSON.parse(options.body||'{}')}catch{}
              if(payload.action==='lookup_customer'){
                const phone=payload.phone;window.__auditLookups.push(phone);
                await new Promise(resolve=>setTimeout(resolve,phone.endsWith('1111111')?900:40));
                return new Response(JSON.stringify({customer:{phone,name:phone.endsWith('1111111')?'Клієнт A':'Клієнт Б',completedOrders:0,loyalty:{level:'Start',percent:0},documentNumber:'',hasDocumentPhoto:true}}),{status:200,headers:{'content-type':'application/json'}})
              }return original(url,options)
            }}''')
                phase='booking-save-and-read-recovery'
                new_button=page.locator('#mobileNewBooking' if width<901 else '#newBooking')
                new_button.click();form=page.locator('#bookingForm')
                form.locator('[name="startDate"]').fill(smoke.iso(2));form.locator('[name="returnDate"]').fill(smoke.iso(3))
                if width<901:form.locator('.mobile-booking-next').click()
                form.locator('[name="customerPhone"]').fill('+380951111111')
                page.wait_for_function("()=>window.__auditLookups.includes('+380951111111')")
                form.locator('[name="customerPhone"]').fill('+380952222222')
                page.wait_for_function("()=>window.__auditLookups.includes('+380952222222')")
                expect(form.locator('[name="customerName"]')).to_have_value('Клієнт Б')
                page.wait_for_timeout(950)
                expect(form.locator('[name="customerName"]')).to_have_value('Клієнт Б')
                checks.check(True,f'{width}: late lookup A never overwrites current client B')
                if width<901:
                    form.locator('.mobile-booking-next').click();form.locator('.mobile-booking-next').click()
                form.locator('[type="submit"]').click()
                expect(page.locator('#bookingForm')).not_to_be_attached()
                expect(page.locator('#mutationReadNotice')).to_be_visible()
                checks.screenshot(page,f'{width}-saved-read-recovery.png')
                checks.check(flags['creates']==1,f'{width}: committed booking is not replayed after refresh failure')
                idle.navigate(page,'bookings')
                expect(page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000099"]')).to_contain_text('Клієнт Б')
                page.locator('#mutationReadNotice button').click()
                expect(page.locator('#mutationReadNotice button')).to_be_enabled()
                checks.check(True,f'{width}: a failed read retry remains usable')
                flags['read_fail']=False;page.locator('#mutationReadNotice button').click()
                expect(page.locator('#mutationReadNotice')).not_to_be_attached()
                checks.check(flags['creates']==1,f'{width}: recovery retries reads only')
                phase='referral-draft-preservation'
                # A separate immediate referral action must not discard unrelated edits.
                card=page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000004"]')
                card.locator('[data-action="edit"]').click();form=page.locator('#bookingForm')
                if width<901:form.locator('.mobile-booking-next').click()
                form.locator('[name="customerName"]').fill('Незбережене ім’я')
                form.locator('[name="referralCode"]').fill('VA-AUDIT001')
                form.locator('#applyBookingReferral').click()
                expect(page.locator('.toast').last).to_contain_text('Спочатку збережіть інші зміни')
                expect(form.locator('[name="customerName"]')).to_have_value('Незбережене ім’я')
                checks.check(True,f'{width}: immediate referral action preserves unrelated draft')
                form.locator('[data-close]:visible').first.click()
                phase='partial-settlement-recovery'
                # First settlement write commits; second fails. No automatic write replay.
                issued=page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000005"]')
                issued.locator('[data-action="complete"]').click();form=page.locator('#financeForm')
                form.locator('[name="settlementCompleted"]').check()
                form.locator('[type="submit"]').click()
                expect(form.locator('[data-settlement-recovery]')).to_be_visible()
                checks.screenshot(page,f'{width}-partial-settlement.png')
                checks.check(flags['finance']==1 and flags['settlements']==1,f'{width}: partial settlement remains explicit without automatic replay')
                expect(form.locator('[name="settlementCompleted"]')).not_to_be_checked()
                form.locator('[type="submit"]').click()
                expect(form.locator('[data-settlement-recovery]')).to_be_visible()
                checks.check(flags['finance']==1 and flags['settlements']==1,f'{width}: unconfirmed retry sends no writes')
                form.locator('[name="settlementCompleted"]').check()
                form.locator('[type="submit"]').click()
                expect(page.locator('#financeForm')).not_to_be_attached()
                expect(page.locator('#mutationReadNotice')).to_be_visible()
                checks.check(flags['settlements']==2,f'{width}: settlement retries only after an explicit second confirmation')
                # Completed is the authoritative response even if the refresh now fails.
                if width<901:
                    page.locator('.native-search-options').click()
                    page.locator('.native-v2-sheet-action').filter(has_text='Повернені').click()
                else:page.locator('.booking-toolbar [data-filter="completed"]').click()
                closed_card=page.locator('.booking-card[data-id="00000000-0000-4000-8000-000000000005"]')
                expect(closed_card).to_contain_text('Повернена')
                flags['read_fail']=False;page.locator('#mutationReadNotice button').click()
                expect(page.locator('#mutationReadNotice')).not_to_be_attached()
                closed_card.locator('[data-action="finance"]').click()
                receipt=page.locator('#financeForm[data-finance-readonly="true"]')
                expect(receipt).to_be_visible()
                expect(receipt.locator('[type="submit"],input')).to_have_count(0)
                expect(receipt).to_contain_text('500 грн')
                receipt.locator('footer [data-close]').click()
                checks.check(flags['finance']==2 and flags['settlements']==2,f'{width}: completed actual receipt is read-only')
                phase='repeated-modal-listener-disposal'
                active_listeners=lambda:page.evaluate('window.__auditListeners.filter(row=>!row.signal?.aborted).length')
                before=active_listeners()
                for _ in range(10):
                    new_button.click();page.locator('#bookingForm [data-close]:visible').first.click()
                checks.check(active_listeners()==before,f'{width}: repeated form open/close disposes address and media listeners')
                checks.check(not errors and not forbidden,f'{width}: no runtime errors or unintended writes {errors} {forbidden}')
                checks.screenshot(page,f'audit-r1-{width}.png')
            except Exception as error:
                case_error={'type':type(error).__name__,'message':str(error),
                            'traceback':traceback.format_exc()}
                checks.check(False,f'{width}: complete audit case without browser/driver exception')
                record_event('case-exception')
                if not any(row['event']=='page-crash' for row in lifecycle):
                    latest=dom_snapshot(page)
                    if latest.get('available'):last_dom=latest
                    if page is not None and not page.is_closed():
                        try:page.screenshot(path=str(checks.artifacts/f'{width}-failure.png'),timeout=3000)
                        except Exception as capture_error:
                            lifecycle.append({'event':'failure-screenshot-unavailable',
                                              'message':str(capture_error)[:1200]})
            finally:
                closing=True
                if context is not None:
                    try:context.tracing.stop(path=str(checks.artifacts/f'{width}-trace.zip'))
                    except Exception as trace_error:
                        checks.check(False,f'{width}: audit trace recording completes')
                        lifecycle.append({'event':'trace-unavailable','message':str(trace_error)[:1200]})
                    try:context.close()
                    except Exception as close_error:
                        checks.check(False,f'{width}: audit context cleanup completes')
                        lifecycle.append({'event':'context-close-failed','message':str(close_error)[:1200]})
                if browser is not None:
                    try:browser.close()
                    except Exception as close_error:
                        checks.check(False,f'{width}: audit browser cleanup completes')
                        lifecycle.append({'event':'browser-close-failed','message':str(close_error)[:1200]})
                record_event('case-end')
                case={'width':width,'phase':phase,'passed':checks.passed-passed_before,
                      'failed':checks.failed[failed_before:],'exception':case_error,
                      'lastKnownDOM':last_dom,'lifecycle':lifecycle,
                      'resources':resource_snapshot()}
                cases.append(case)
                (checks.artifacts/f'{width}-diagnostics.json').write_text(json.dumps(case,ensure_ascii=False,indent=2)+'\n')
    result={'passed':checks.passed,'failed':checks.failed,'browser':args.browser,
            'browserLifecycle':'fresh process per independent390/1440 viewport',
            'historicalTargetClosedCause':'unresolved','cases':cases}
    checks.artifacts.mkdir(parents=True,exist_ok=True)
    (checks.artifacts/'result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
    print(json.dumps(result,ensure_ascii=False));return int(bool(checks.failed))


if __name__=='__main__':raise SystemExit(main())
