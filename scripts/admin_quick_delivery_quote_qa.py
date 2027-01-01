#!/usr/bin/env python3
"""Real normal admin modal/More entry, canonical address and read-only quote with isolated I/O."""
import argparse,json,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server,readonly_api
from modal_keyboard_qa import KEYBOARD_FIXTURE
ROOT=Path(__file__).resolve().parents[1]

def exercise(browser,p,base,engine,width,args):
 mobile=width<=900
 options=({**{k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'},'device_scale_factor':1} if mobile else {})
 c=browser.new_context(**{**options,'viewport':{'width':width,'height':874 if mobile else 960},'service_workers':'block'})
 config=json.loads((ROOT/'config/vacleaner.json').read_text());forbidden=[];quote_calls=[];hold=[];fallback=readonly_api(config,forbidden)
 def api(r):
  req=r.request;headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}
  if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
  payload=req.post_data_json if req.post_data else {};action=(payload or {}).get('action');q=(payload or {}).get('q','')
  if 'vacleaner-settings' in req.url and req.method=='GET':return r.fulfill(json={'deliveryPolicy':config['deliveryZonesV2'],'deliveryPricing':config['deliveryPricing'],'settingsScope':'admin','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
  if 'vacleaner-address-v1' in req.url and action!='quote':
   if 'Розсошенці' in q:return r.fulfill(json={'suggestions':[{'label':'Полтавська вулиця, 2','address':q,'street':'Полтавська вулиця','houseNumber':'2','settlement':'Розсошенці','manualAddress':True,'approximateCoordinates':True}]},headers=headers)
   if '45' in q:return r.fulfill(json={'suggestions':[{'label':'Соборності, 45','address':q,'street':'Соборності','houseNumber':'45','settlement':'','manualAddress':True,'approximateCoordinates':True}]},headers=headers)
   house=re.search(r'\b(1|2|3[аА]|3-А)\s*$',q);number='3-А' if house and '3' in house.group(1) else house.group(1) if house else '';street='вулиця Кузьми Скрябіна' if 'скр' in q.lower() else 'вулиця Соборності'
   return r.fulfill(json={'suggestions':[{'label':street+(', '+number if number else ' · Полтава'),'address':'Полтава, '+street+(', '+number if number else ' '),'meta':'Полтава · точний будинок' if number else 'Вулиця · додайте номер будинку','street':street,'houseNumber':number,'settlement':'Полтава','lat':49.5 if number else None,'lon':34.5 if number else None,'provider':'osm_local_index' if number else 'osm_local_street_index'}]},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':
   quote_calls.append(payload.copy());addr=payload.get('deliveryAddress','')
   assert set(payload)=={'action','deliveryAddress'}
   if addr.endswith(', 2'):return r.fulfill(json={'deliveryQuote':{'zone':'agreement','amount':None,'fullCycleAmount':None,'routeKm':None,'quoteRequired':True}},headers=headers)
   if addr.endswith(', 1') and hold:return hold.append(r)
   return r.fulfill(json={'deliveryQuote':{'routeKm':6.3,'amount':350,'fullCycleAmount':350,'zone':'yellow','quoteRequired':False}},headers=headers)
  return fallback(r)
 smoke.install_routes(c,base,api)
 if args.source_overlay:
  for fn in ('address-autocomplete.js','address-autocomplete.css','admin-v250.js','admin-v250.css'):
   c.route(re.compile(r'/assets/'+re.escape(fn)+r'(?:\?.*)?$'),lambda r,req,fn=fn:r.fulfill(content_type='application/javascript' if fn.endswith('.js') else 'text/css',body=(ROOT/'assets'/fn).read_bytes()))
 c.add_init_script(smoke.session_script());c.add_init_script(KEYBOARD_FIXTURE);c.add_init_script("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__qaClipboard=text}}})")
 page=c.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
 if mobile:
  trigger=page.locator('.mobile-nav .more-nav');trigger.click();expect(page.locator('[data-quick-delivery]')).to_be_visible();page.screenshot(path=args.artifacts/f'{engine}-{width}-more.png');page.locator('[data-quick-delivery]').click()
 else:
  expect(page.locator('#adminQuickDelivery')).to_be_visible();page.screenshot(path=args.artifacts/f'{engine}-{width}-topbar.png');page.locator('#adminQuickDelivery').click()
 f=page.locator('#delivery-check.admin-delivery-quick-form');a=f.locator('#delivery-check-address');submit=f.locator('[type=submit]');copy=f.locator('#adminQuickDeliveryCopy');status=f.locator('.vac-address-status');result=f.locator('#adminQuickDeliveryResult');o=page.locator('.vac-address-list [role=option]');expect(f).to_be_visible();assert not f.locator('input[name=customerPhone],input[name=customerName]').count();expect(copy).to_be_hidden();a.focus()
 if mobile:
  # Exact iPhone follow-up: empty address focus, a panned reduced viewport,
  # and native keyboard dismissal with no focusout or resize dispatched.
  page.evaluate("resizeKeyboard(437,35,'resize')");expect(page.locator('html')).to_have_class(re.compile('keyboard-open'))
  page.evaluate("resizeKeyboard(437,70,'scroll')");page.wait_for_timeout(120)
  background=page.locator('#adminMount').evaluate('el=>{const s=getComputedStyle(el);return [s.visibility,s.opacity]}')
  focus=a.evaluate('el=>{const s=getComputedStyle(el);return [s.outlineStyle,s.outlineColor,s.outlineWidth]}')
  frame=lambda: f.evaluate('''el=>{const m=el.closest('.modal').getBoundingClientRect(),c=el.closest('.modal-card').getBoundingClientRect(),r=el.getBoundingClientRect(),b=el.querySelector('footer').getBoundingClientRect();return {modal:m.toJSON(),card:c.toJSON(),form:r.toJSON(),footer:b.toJSON(),keyboard:document.documentElement.classList.contains('keyboard-open'),active:document.activeElement===el.elements.address}}''')
  geom=frame();page.screenshot(path=args.artifacts/f'{engine}-{width}-empty-keyboard.png')
  if args.expect_baseline:assert background!=['hidden','0'],background
  else:
   assert background==['hidden','0'],background
   assert focus==['solid','rgb(230, 186, 106)','2px'],focus
   assert abs(geom['modal']['top']-70)<=1 and abs(geom['modal']['bottom']-507)<=1,geom
   assert abs(geom['form']['bottom']-geom['modal']['bottom'])<=1 and abs(geom['footer']['bottom']-geom['modal']['bottom'])<=1,geom
  # Simulate both viewport metrics staying short during the accessory-only
  # frame and Safari not delivering focusout to app listeners.
  page.evaluate("()=>{window.__qaOldHeight=Object.getOwnPropertyDescriptor(window,'innerHeight');window.__qaOldClientHeight=Object.getOwnPropertyDescriptor(document.documentElement,'clientHeight');Object.defineProperty(window,'innerHeight',{configurable:true,value:437});Object.defineProperty(document.documentElement,'clientHeight',{configurable:true,value:437});window.resizeKeyboard(0,35,'resize');window.addEventListener('focusout',e=>e.stopImmediatePropagation(),{capture:true,once:true})}")
  a.blur();page.wait_for_timeout(1100);geom=frame();page.screenshot(path=args.artifacts/f'{engine}-{width}-empty-dismiss-stale.png')
  if args.expect_baseline:
   assert geom['keyboard'] and geom['footer']['bottom']<700,geom
   print('EXPECTED BASELINE FAIL',engine,width,'background visible and stale keyboard/CTA',flush=True);c.close();return
  assert not geom['keyboard'] and not geom['active'] and abs(geom['modal']['bottom']-874)<=1 and abs(geom['footer']['bottom']-874)<=1,geom
  assert page.locator('#adminMount').evaluate('el=>getComputedStyle(el).opacity')=='0'
  page.evaluate("()=>{if(window.__qaOldHeight)Object.defineProperty(window,'innerHeight',window.__qaOldHeight);else delete window.innerHeight;if(window.__qaOldClientHeight)Object.defineProperty(document.documentElement,'clientHeight',window.__qaOldClientHeight);else delete document.documentElement.clientHeight;window.resizeKeyboard(0,0,'resize')}")
  # Keyboard's real Enter/Done on empty input must not submit a quote or reopen
  # search. Recovery must survive a stale viewport before its true resize.
  a.focus();page.evaluate("resizeKeyboard(437,58,'resize')");a.press('Enter');page.wait_for_timeout(850);geom=frame();assert not geom['keyboard'] and not geom['active'] and abs(geom['footer']['bottom']-874)<=1 and not quote_calls,geom
  page.evaluate("resizeKeyboard(0,0,'resize')");a.focus();page.evaluate("resizeKeyboard(437,35,'resize')")
 a.fill('Кузьми Скряб');expect(o).to_contain_text('Кузьми Скрябіна');assert page.locator('.vac-address-list').evaluate('el=>getComputedStyle(el).backgroundColor')=='rgb(16, 24, 28)';
 if mobile:
  assert page.locator('.vac-address-list').evaluate('el=>el.classList.contains("vac-address-list-modal")');page.screenshot(path=args.artifacts/f'{engine}-{width}-keyboard.png')
 o.tap() if mobile else o.click();expect(a).to_have_value('Полтава, вулиця Кузьми Скрябіна ');a.fill('Полтава, вулиця Кузьми Скрябіна 3а');expect(o).to_contain_text('3-А');o.tap() if mobile else o.click();expect(a).to_have_value('Полтава, вулиця Кузьми Скрябіна, 3-А');expect(status).to_contain_text('Адресу підтверджено');assert not quote_calls
 if mobile:
  page.wait_for_timeout(850);expect(page.locator('html')).not_to_have_class(re.compile('keyboard-open'));page.evaluate("resizeKeyboard(0,0,'resize')")
 submit.click();expect(result).to_have_attribute('data-state','confirmed');expect(result).to_contain_text('350 грн');expect(result).to_contain_text('175 грн');expect(result).to_contain_text('Маршрут підтверджено');expect(copy).to_be_visible();summary=result.locator('.delivery-quick-confirmed-address span');expect(summary).to_have_text('Полтава, вулиця Кузьми Скрябіна, 3-А');assert summary.evaluate('el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().height>=16');assert len(quote_calls)==1 and quote_calls[-1]['deliveryAddress']=='Полтава, вулиця Кузьми Скрябіна, 3-А';copy.click();assert page.evaluate('window.__qaClipboard')=='Доставка за адресою Полтава, вулиця Кузьми Скрябіна, 3-А: привезти й забрати — 350 грн; привезти або забрати — 175 грн.'
 page.screenshot(path=args.artifacts/f'{engine}-{width}-confirmed.png');
 if mobile:assert submit.evaluate('el=>el.getBoundingClientRect().width>=el.parentElement.getBoundingClientRect().width-40'),submit.bounding_box()
 assert result.evaluate('el=>[...el.querySelectorAll("strong")].every(x=>x.scrollWidth<=x.clientWidth+1)');
 a.fill('Соборності 45');assert status.evaluate("el=>el.classList.contains('manager-address-unconfirmed')&&!el.classList.contains('manager-address-confirmed')");expect(status).to_contain_text('Адресу не підтверджено');submit.click();expect(result).to_have_attribute('data-state','pending');expect(copy).to_be_hidden();assert len(quote_calls)==1;assert '350 грн' not in result.inner_text();expect(result.locator('.delivery-quick-confirmed-address')).to_have_count(0);page.screenshot(path=args.artifacts/f'{engine}-{width}-pending.png')
 a.fill('Соборності 2');expect(o).to_contain_text(', 2');o.tap() if mobile else o.click();expect(status).to_contain_text('Адресу підтверджено');submit.click();expect(result).to_have_attribute('data-state','pending');expect(copy).to_be_hidden();assert len(quote_calls)==2
 # Verified address edited invalidates an in-flight quote (late response is never shown).
 a.fill('Соборності 1');expect(o).to_contain_text(', 1');o.tap() if mobile else o.click();hold.append('hold');submit.click();expect(result).to_have_attribute('data-state','loading');page.wait_for_timeout(150);assert len(hold)==2 and len(quote_calls)==3,(hold,quote_calls);a.fill('Соборності 45');expect(result).to_have_attribute('data-state','idle');assert not copy.is_visible();
 for delayed in hold[1:]:
  try:delayed.fulfill(json={'deliveryQuote':{'zone':'yellow','amount':350,'fullCycleAmount':350,'routeKm':6.3,'quoteRequired':False}})
  except Exception:pass
 page.wait_for_timeout(200);assert result.get_attribute('data-state')!='confirmed';f.locator('[data-close]').click();expect(f).not_to_be_attached()
 # Actual booking wizard itself: precisely the user screenshot manual wording.
 if mobile:
  page.locator('#mobileNewBooking:visible').click();bf=page.locator('#bookingForm');expect(bf).to_be_visible();bf.locator('input[name=startDate]').fill(smoke.iso(0));bf.locator('input[name=returnDate]').fill(smoke.iso(1));bf.locator('.mobile-booking-next').click();ba=bf.locator('[name=deliveryAddress]');ba.fill('Розсошенці, Полтавська вулиця 2');expect(o).to_contain_text('Полтавська');o.tap();bs=bf.locator('.vac-address-status');expect(bs).to_contain_text('Адресу не підтверджено');expect(bs).to_contain_text('Перевірте адресу або погодьте вартість доставки вручну.');assert 'Менеджер перевірить' not in bs.inner_text();page.screenshot(path=args.artifacts/f'{engine}-{width}-admin-copy.png');ba.fill('Полтава, вулиця Кузьми Скрябіна 3а');expect(o).to_contain_text('3-А');o.tap();expect(bs).to_contain_text('Адресу підтверджено');page.screenshot(path=args.artifacts/f'{engine}-{width}-admin-confirmed.png');ba.fill('Полтава, Соборності 45');assert bs.evaluate("el=>el.classList.contains('manager-address-unconfirmed')&&!el.classList.contains('manager-address-confirmed')")
 assert not forbidden and not errors,(forbidden,errors);c.close();print('PASS',engine,width,'real manager quote, verified amount, manual/route failure, stale abort, copy, no writes',flush=True)
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--browser',required=True,choices=['chromium','webkit']);a.add_argument('--root',required=True);a.add_argument('--artifacts',type=Path,required=True);a.add_argument('--widths',default='320,402,1440');a.add_argument('--source-overlay',action='store_true');a.add_argument('--expect-baseline',action='store_true');args=a.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 with pages_server(Path(args.root).resolve()) as base,sync_playwright() as p:
  b=getattr(p,args.browser).launch(**({'args':['--no-sandbox']} if args.browser=='chromium' else {}))
  for w in map(int,args.widths.split(',')):exercise(b,p,base,args.browser,w,args)
  b.close()
