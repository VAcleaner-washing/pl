#!/usr/bin/env python3
"""R7 public request identity: actual rendered form and isolated transport.

A synthetic commit holds the same request UUID as the real DB's unique
idempotency key. A dropped response, reload and re-entry must not create a
second logical booking. Real SQL same-key behavior is tested separately by
test-public-create-atomic-sql.mjs. No live API or PII is used.
"""
from __future__ import annotations
import argparse,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from e2e_smoke import static_server,install_routes,make_api_handler,choose_booking_slot,next_weekend

API='https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5'
KEY='vacleaner.public.booking.pending.v1'
UUID=re.compile(r'^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$',re.I)
DIGEST=re.compile(r'^[0-9a-f]{64}$')

def run_idempotency_cases(browser,base,config,artifacts=None,expect_baseline_duplicate=False):
    attempts=[];bookings={};held=[];response_mode='lost';dialogs=[]
    fallback=make_api_handler(config)
    def api(route):
        nonlocal response_mode
        try: body=route.request.post_data_json or {}
        except Exception: body={}
        if route.request.url==API and body.get('action')=='create':
            attempts.append(body)
            key=body.get('clientRequestId')
            assert isinstance(key,str) and UUID.fullmatch(key),'Public create requires a UUID before network I/O'
            duplicate=key in bookings
            if response_mode=='reprice':
                return route.fulfill(status=409,content_type='application/json',body=json.dumps({'error':'delivery_quote_changed','estimate':{'deliveryAmount':350,'deliveryTariffRevision':'qa-new'}}),headers={
                    'Access-Control-Allow-Origin':route.request.headers.get('origin','*'),'Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info'})
            code=bookings.setdefault(key,'VAC-R7-SYNTHETIC-'+str(len(bookings)+1))
            if response_mode=='held':
                held.append((route,code))
                return
            if response_mode=='lost':
                response_mode='normal'
                route.abort('failed') # The synthetic server already committed.
                return
            result={'success':True} if response_mode=='malformed' else {'success':True,'bookingCode':code,'status':'pending','idempotent':duplicate}
            return route.fulfill(status=200 if duplicate else 201,content_type='application/json',body=json.dumps(result),headers={
                'Access-Control-Allow-Origin':route.request.headers.get('origin','*'),
                'Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info'})
        return fallback(route)

    context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block')
    install_routes(context,base,api)
    page=context.new_page();page.set_default_timeout(12000)
    def dialog_default(d):
        dialogs.append(d.message)
        d.dismiss()
    page.on('dialog',dialog_default)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    start,finish=next_weekend()
    route=base+'/bronuvannia/?product=puzzi'
    def configure_form():
        expect(page.locator('html')).to_have_attribute('data-vacleaner-hydrated','1')
        expect(page.locator('.booking-products button[data-product-code="puzzi"]')).to_have_attribute('aria-pressed','true')
        cta=page.locator('.booking-mobile-summary button')
        if not page.locator('#booking-dates.is-vx-active').count():
            expect(cta).to_contain_text('Обрати дату');cta.click()
        expect(page.locator('#booking-dates.is-vx-active')).to_be_visible()
        dates=page.locator('.booking-date-grid input[type="date"]')
        def pick(index,value):
            page.locator('.vx-date-trigger').nth(index).click()
            day=page.locator(f'.vx-calendar-day:not(.is-outside)[data-date="{value}"]')
            if not day.count():
                nxt=page.locator('.vx-calendar-next');expect(nxt).to_be_enabled();nxt.click()
            expect(day).to_be_enabled();day.click();expect(dates.nth(index)).to_have_value(value)
        pick(0,start);choose_booking_slot(page,0,'morning')
        pick(1,finish);choose_booking_slot(page,1,'morning')
        expect(page.locator('.availability-card')).to_have_class(re.compile(r'\bavailable\b'))
        cta.click()
        expect(page.locator('#booking-extras.is-vx-active')).to_be_visible()
        page.locator('.booking-choice-row button',has_text='Самовивіз').click()
        cta.click()
        expect(page.locator('#booking-contact.is-vx-active')).to_be_visible()
        inputs=page.locator('#booking-contact .booking-contact-grid input')
        inputs.nth(0).fill('Тест R7 Synthetic');inputs.nth(1).fill('+380500000066')
        legal=page.locator('#booking-contact .booking-consent:not(.vx-marketing-consent) > input')
        # Keep the actual consent control clear of the fixed mobile summary,
        # especially during WebKit's scroll/viewport restore after reload.
        legal.locator('..').evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        expect(legal).to_be_visible()
        if not legal.is_checked():legal.locator('..').click(position={'x':12,'y':12})
        expect(legal).to_be_checked()
        expect(cta).to_be_enabled()
        return cta
    def storage():
        return page.evaluate('(key)=>JSON.parse(localStorage.getItem(key))',KEY)
    def direct(body):
        return page.evaluate('''async ([url,body])=>{
          try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
          return {status:r.status,result:await r.json()};}catch{return {networkFailed:true};}
        }''',[API,body])
    try:
        page.goto(route,wait_until='networkidle')
        submit=configure_form()
        submit.click()
        expect(page.locator('.booking-error')).to_contain_text('Не вдалося створити заявку.')
        expect(submit).to_be_enabled()
        assert len(attempts)==1 and len(bookings)==1,'Synthetic commit must be recorded before response loss'
        first_id=attempts[0]['clientRequestId']
        first=storage()
        if expect_baseline_duplicate:
            assert first is None,'R6 baseline should not have a persisted ID'
            page.reload(wait_until='networkidle')
            configure_form().click()
            expect(page.locator('.booking-success')).to_contain_text('VAC-R7-SYNTHETIC-2')
            assert len(attempts)==2 and len(bookings)==2 and attempts[1]['clientRequestId']!=first_id
            print('REPRODUCED R6 defect: lost committed response + reload generates a different UUID and two bookings',flush=True)
            return
        assert first and first.get('id')==first_id and set(first)=={'id','digest'} and DIGEST.fullmatch(first['digest']),'Committed-but-lost request UUID/digest must persist across reload'
        assert not any(value in json.dumps(first,ensure_ascii=False) for value in ['Тест R7 Synthetic','+380500000066',start,'puzzi']),'No raw booking/contact fields in durable record'
        assert any('Підтвердження заявки не отримано' in message and 'Заявка могла бути збережена' in message for message in dialogs),'Uncertain commit must display a customer-visible alert while retaining the key'
        dialogs.clear()
        if artifacts:
            Path(artifacts).mkdir(parents=True,exist_ok=True)
            page.screenshot(path=str(Path(artifacts)/'r7-create-response-lost.png'))

        # A changed contact/booking may be an intentional new order, but must
        # not reuse the old UUID or be sent until explicit new intent.
        rejected=direct({**attempts[0],'customerName':'Інше ім’я'})
        assert rejected['status']==409 and rejected['result']['error']=='booking_new_intent_cancelled',rejected
        assert len(attempts)==1 and storage()==first and any('Попередня заявка' in d for d in dialogs)
        dialogs.clear()
        print('PASS public unresolved request blocks changed payload without explicit new intent',flush=True)

        page.reload(wait_until='networkidle')
        assert storage()==first,'Full browser reload must retain pending record'
        submit=configure_form();submit.click()
        expect(page.locator('.booking-success')).to_contain_text(bookings[first_id])
        assert len(attempts)==2 and attempts[1]['clientRequestId']==first_id and len(bookings)==1,'Lost response + reload must return the same committed booking, not duplicate it'
        assert storage() is None,'A verified committed success may clear its exact pending record'
        assert not dialogs,dialogs
        if artifacts:page.screenshot(path=str(Path(artifacts)/'r7-create-same-booking-success.png'))
        print('PASS actual form lost committed response + full reload + re-entry yields one booking and one UUID',flush=True)

        # No record or network submission if durable storage cannot commit.
        page.evaluate('''key=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===key)throw new DOMException('QA blocked','QuotaExceededError');return original.call(this,k,v)};window.__restoreIdStorage=()=>{Storage.prototype.setItem=original}}''',KEY)
        refused=direct(attempts[0])
        assert refused['status']==503 and refused['result']['error']=='booking_request_storage_unavailable',refused
        assert len(attempts)==2 and storage() is None
        page.evaluate('window.__restoreIdStorage()')

        # 2xx by itself is not proof of commit. Retain ID if receipt is missing.
        response_mode='malformed'
        r=direct(attempts[0])
        malformed=storage()
        assert r['status']==201 and malformed and malformed['id']==attempts[2]['clientRequestId'] and malformed['id']!=first_id
        r=direct(attempts[0])
        assert storage()==malformed and attempts[3]['clientRequestId']==malformed['id']
        response_mode='normal'
        r=direct(attempts[0])
        assert r['status']==200 and r['result']['bookingCode']==bookings[malformed['id']] and storage() is None
        print('PASS storage failure blocks POST; incomplete 2xx retains UUID; confirmed receipt clears it',flush=True)

        # Explicit different-intent approval gets a new UUID rather than
        # accidentally asking the server to return the old phone/order.
        response_mode='malformed'
        direct(attempts[0]);previous=storage()
        page.remove_listener('dialog',dialog_default)
        accepted=[]
        def accept_new(d):
            accepted.append(d.message);d.accept()
        page.on('dialog',accept_new)
        response_mode='normal'
        changed=direct({**attempts[0],'customerComment':'Новий намір QA'})
        assert changed['status']==201 and len(accepted)==1 and 'Попередня заявка' in accepted[0]
        assert attempts[-1]['clientRequestId']!=previous['id'] and storage() is None
        print('PASS explicit changed-intent approval generates a distinct UUID',flush=True)

        # Two identical clicks while the network request is held must make
        # one POST; a late response to that submission cannot clear the
        # unresolved record for a later, explicitly approved new intent.
        count_before=len(attempts)
        response_mode='held'
        page.evaluate('''([url,body])=>{
          const send=()=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());
          window.__qaConcurrent=Promise.all([send(),send()]);
        }''',[API,attempts[0]])
        for _ in range(60):
            if held:break
            page.wait_for_timeout(50)
        assert len(held)==1 and len(attempts)==count_before+1
        first_hold=storage();assert first_hold and first_hold['id']==attempts[-1]['clientRequestId']
        response_mode='malformed'
        direct({**attempts[0],'customerComment':'Ще один явний намір QA'})
        next_hold=storage()
        assert next_hold and next_hold['id']!=first_hold['id']
        pending,code=held.pop()
        pending.fulfill(status=201,content_type='application/json',body=json.dumps({'success':True,'bookingCode':code,'status':'pending'}),headers={
            'Access-Control-Allow-Origin':pending.request.headers.get('origin','*'),'Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info'})
        shared=page.evaluate('window.__qaConcurrent')
        assert len(shared)==2 and all(r.get('bookingCode')==code for r in shared)
        assert storage()==next_hold and len(attempts)==count_before+2,'Late success must not erase a different pending request'
        response_mode='normal'
        direct({**attempts[0],'customerComment':'Ще один явний намір QA'})
        assert storage() is None and attempts[-1]['clientRequestId']==next_hold['id']
        print('PASS same-tab concurrent duplicate POST coalesces; late success leaves the newer unresolved entry intact',flush=True)

        # A delivery quote revision is separate from logical booking intent.
        # Server rejects the obsolete quote before commit; the accepted fresh
        # amount must go back with the same UUID.
        page.evaluate("()=>{window.__VAC_DELIVERY_ZONE_PREVIEW__=()=>({amount:250,revision:'qa-old'});window.__VAC_DELIVERY_ADDRESS_PARTS__=value=>({address:value,detail:'QA'})}")
        delivery={**attempts[0],'fulfillment':'delivery','deliveryAddress':'Полтава, тестова адреса 99'}
        response_mode='reprice'
        r=direct(delivery)
        repriced=storage();assert r['status']==409 and repriced and attempts[-1]['deliveryQuoteAcceptance']['revision']=='qa-old'
        response_mode='normal'
        r=direct(delivery)
        assert r['status']==201 and attempts[-1]['clientRequestId']==repriced['id'] and attempts[-1]['deliveryQuoteAcceptance']['amount']==350 and attempts[-1]['deliveryQuoteAcceptance']['revision']=='qa-new'
        assert storage() is None
        print('PASS rejected stale delivery quote retries accepted new amount under the same logical booking UUID',flush=True)
        assert not errors,errors
    finally:
        context.close()

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',default='dist')
    parser.add_argument('--browser',choices=['chromium','webkit'],default='chromium')
    parser.add_argument('--artifacts')
    parser.add_argument('--expect-baseline-duplicate',action='store_true',help='Negative-control reproduction on exact unpatched R6 artifact')
    args=parser.parse_args()
    config=json.load(open('config/vacleaner.json'))
    with static_server(Path(args.root).resolve()) as base,sync_playwright() as p:
        opts={'headless':True}
        if args.browser=='chromium':
            opts['args']=['--no-sandbox','--disable-dev-shm-usage']
            if os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):opts['executable_path']=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
        browser=getattr(p,args.browser).launch(**opts)
        run_idempotency_cases(browser,base,config,args.artifacts,args.expect_baseline_duplicate)
        browser.close()

if __name__=='__main__':main()
