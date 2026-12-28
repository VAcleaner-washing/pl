from pathlib import Path
import json
import os
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
ASSETS = ROOT / 'assets' if os.environ.get('VA_WAIVER_LOCAL_SOURCE') == '1' else (DIST / 'assets' if (DIST / 'assets' / 'admin-v4319-prepayment-waiver.js').exists() else ROOT / 'assets')
OUT = ROOT / 'pwa-test-results'
OUT.mkdir(exist_ok=True)
css = (ASSETS / 'admin-v250.css').read_text(encoding='utf-8')
js = (ASSETS / 'admin-v4319-prepayment-waiver.js').read_text(encoding='utf-8')

markup = '''
<form class="modal-form process-form" id="processForm" data-documents-required="0">
  <header><div><small>VA-4319-QA</small><h2>Опрацювати заявку</h2><p>QA</p></div></header>
  <div class="process-grid">
    <section class="modal-section"><div class="process-section-head"><span>01</span><div><h3>Контакт</h3></div></div>
      <label class="switch wide"><input name="contacted" type="checkbox"><span><b>З клієнтом зв’язались</b></span></label>
    </section>
    <section class="modal-section"><div class="process-section-head"><span>02</span><div><h3>Дані</h3></div></div>
      <label class="field"><span>ПІБ</span><input name="customerName" value="Тест Клієнт"></label>
      <label class="field"><span>Телефон</span><input name="customerPhone" value="0501234567"></label>
      <label class="field"><span>Адреса</span><input name="customerAddress" value="Полтава"></label>
      <label class="field"><span>Тип документа</span><select name="documentType"><option>Паспорт</option></select></label>
      <label class="field"><span>Документ</span><input name="documentNumber" value=""></label>
      <label class="switch wide"><input name="identityVerified" type="checkbox"><span><b>Документ перевірено</b></span></label>
    </section>
    <section class="modal-section"><div class="process-section-head"><span>03</span><div><h3>Очікування передплати</h3><p>Збережіть опрацювання, дочекайтеся 200 грн.</p></div></div>
      <label class="switch wide"><input name="confirmationSent" type="checkbox"><span><b>Умови клієнту надіслано</b></span></label>
      <label class="switch wide"><input name="prepaymentPaid" type="checkbox"><span><b>Передплата 200 грн отримана</b><small>Після цієї галочки бронювання можна підтвердити.</small></span></label>
      <div class="confirm-preview" id="confirmPreview"></div>
    </section>
  </div>
  <footer><button class="btn primary" type="button" id="saveProcess">Зберегти зміни</button><button class="btn green" id="confirmProcess" type="submit">Підтвердити бронювання</button></footer>
</form>
'''

html = f'''<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>{css}\nbody{{background:#070b0e;color:#eef2f3;padding:16px}}.process-form{{max-width:760px;margin:auto}}</style></head><body>{markup}</body></html>'''

checks=[]
def check(ok,label):
    checks.append((bool(ok),label)); print(('PASS' if ok else 'FAIL')+': '+label)

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True, **({'executable_path':os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']} if os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE') else {}))
    for width,height in ((390,844),(932,430)):
        page=browser.new_page(viewport={'width':width,'height':height})
        requests=[]
        page.route('https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-prepayment-waiver-v1', lambda route, request: (requests.append(json.loads(request.post_data or '{}')), route.fulfill(status=200,content_type='application/json',body='{"prepaymentWaiver":true,"booking":{}}'))[1])
        page.set_content(html,wait_until='load')
        # This QA never submits the backend action, so it must not depend on localStorage.
        # page.set_content() uses an opaque origin in Chromium where localStorage can be blocked.
        page.evaluate('''() => { const form=document.querySelector('#processForm'); window.calls=[];window.VACLEANER_CONFIRM_WITHOUT_PREPAYMENT=async payload=>{window.calls.push(payload);throw Object.assign(new Error('inventory_conflict'),{code:'inventory_conflict'})};document.querySelector('#saveProcess').onclick=()=>window.calls.push({legacySave:true});form.onsubmit=e=>{e.preventDefault();window.calls.push({legacySubmit:true})}; }''')
        page.add_script_tag(content=js)
        page.wait_for_timeout(80)

        waiver=page.locator('input[name="prepaymentWaived"]')
        paid=page.locator('input[name="prepaymentPaid"]')
        confirm=page.locator('#confirmProcess')
        save=page.locator('#saveProcess')
        label=page.locator('.prepayment-waiver-switch')
        check(waiver.count()==1,f'{width}: explicit no-prepayment switch is injected once')
        check('день у день' in label.inner_text().lower(),f'{width}: waiver reason is clear to manager')
        check(confirm.is_disabled(),f'{width}: confirm starts guarded')

        waiver.check(); page.wait_for_timeout(20)
        check(confirm.is_disabled() and save.is_disabled(),f'{width}: missing factual contact and terms block waiver')
        check('зв’язались' in page.locator('.prepayment-waiver-status').inner_text(),f'{width}: visible reason identifies missing contact')
        waiver.uncheck(); page.wait_for_timeout(20)
        page.locator('input[name="contacted"]').check()
        page.locator('input[name="confirmationSent"]').check()
        page.wait_for_timeout(20)
        check(confirm.is_disabled(),f'{width}: contact + terms alone do not bypass payment')

        paid.check(); page.wait_for_timeout(20)
        check(not confirm.is_disabled(),f'{width}: legacy paid path remains available')
        check(not waiver.is_checked(),f'{width}: paid path does not imply waiver')

        waiver.check(); page.wait_for_timeout(30)
        check(not paid.is_checked(),f'{width}: waiver explicitly clears paid checkbox')
        check(not confirm.is_disabled(),f'{width}: explicit waiver unlocks confirmation')
        check('без 200 грн' in confirm.inner_text().lower(),f'{width}: primary action names the exception')
        check(not save.is_disabled() and 'Зберегти й підтвердити без 200 грн' in save.inner_text(),f'{width}: Save explicitly confirms waiver instead of silently saving draft')
        page.evaluate('''() => {const f=document.querySelector('#processForm'); f.querySelector('#confirmProcess').disabled=true;f.dispatchEvent(new CustomEvent('vacleaner:process-state'))}''')
        check(not confirm.is_disabled(),f'{width}: asynchronous profile state cannot disable valid waiver')
        save.click();page.wait_for_timeout(40)
        calls=page.evaluate('window.calls')
        check(len(calls)==1 and calls[0]['action']=='confirm_without_prepayment' and calls[0]['contacted'] and calls[0]['confirmationSent'] and 'prepaymentPaid' not in calls[0],f'{width}: Save calls dedicated waiver once, never fake paid')
        check('техніка вже зайнята' in page.locator('.prepayment-waiver-status').inner_text() and not save.is_disabled(),f'{width}: capacity rejection remains visible and retry enabled')
        paid.check();page.wait_for_timeout(30);save.click();page.wait_for_timeout(30)
        check(page.evaluate('window.calls').count({'legacySave':True})==1,f'{width}: ordinary paid Save remains legacy route')
        waiver.check();page.wait_for_timeout(20)
        page.evaluate('''()=>{window.VACLEANER_CONFIRM_WITHOUT_PREPAYMENT=payload=>{window.calls.push(payload);return new Promise((resolve,reject)=>{window.rejectWaiver=reject})}}''')
        save.click();page.wait_for_timeout(30)
        check(waiver.is_disabled() and paid.is_disabled() and confirm.is_disabled() and save.is_disabled(),f'{width}: in-flight waiver locks both routes')
        page.evaluate('''()=>{const f=document.querySelector('#processForm');f.elements.prepaymentWaived.checked=false;f.onsubmit(new Event('submit',{cancelable:true}));document.querySelector('#saveProcess').onclick(new Event('click',{cancelable:true}));f.elements.prepaymentWaived.checked=true;window.rejectWaiver(Object.assign(new Error('inventory_conflict'),{code:'inventory_conflict'}))}''')
        page.wait_for_timeout(30)
        calls=page.evaluate('window.calls')
        check(sum(1 for c in calls if c.get('action')=='confirm_without_prepayment')==2 and sum(1 for c in calls if c.get('legacySave'))==1 and not any(c.get('legacySubmit') for c in calls),f'{width}: duplicate or route switch cannot submit legacy payment while waiver pending')
        check(not paid.is_disabled() and not waiver.is_disabled(),f'{width}: rejected waiver restores controls')
        check(label.evaluate("el => el.classList.contains('is-active')"),f'{width}: waiver has visible active state')

        # Ensure the waiver layer remains inside the modal width in portrait and iPhone landscape.
        box=label.bounding_box()
        check(box and box['x'] >= -1 and box['x']+box['width'] <= width+1,f'{width}: waiver control has no horizontal clipping')

        # Only injected synthetic endpoint and legacy handlers are invoked; no live requests.
        page.screenshot(path=str(OUT/f'admin-prepayment-waiver-v4319-{width}.png'),full_page=False)
        page.close()
    browser.close()

failed=[label for ok,label in checks if not ok]
result={'passed':len(checks)-len(failed),'failed':len(failed),'failures':failed}
(OUT/'admin-prepayment-waiver-v4319-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(result,ensure_ascii=False))
raise SystemExit(1 if failed else 0)
