#!/usr/bin/env python3
"""Actual shipped admin wizard; synthetic address I/O and emulated iPhone keyboard/pan.
The offset fixture models a body-fixed popup whose rendered origin shifts on iOS.
It is not a physical iPhone keyboard or claim of reproducing the WebKit bug natively.
"""
import argparse,json,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server,readonly_api
from modal_keyboard_qa import KEYBOARD_FIXTURE
ROOT=Path(__file__).resolve().parents[1]
GEOMETRY='''el=>{const l=document.querySelector('.vac-address-list'),r=el.getBoundingClientRect(),b=l.getBoundingClientRect(),s=el.closest('.booking-form-scroll').getBoundingClientRect(),h=el.form.querySelector('header').getBoundingClientRect(),f=el.form.querySelector('footer').getBoundingClientRect(),p=l.parentElement;const hit=document.elementFromPoint(b.left+b.width/2,b.top+Math.min(25,b.height/2));return {input:r.toJSON(),list:b.toJSON(),scroll:s.toJSON(),header:h.toJSON(),footer:f.toJSON(),parent:p.className,hidden:l.hidden,expanded:el.getAttribute('aria-expanded'),hit:!!hit&&l.contains(hit),focus:document.activeElement===el,viewport:[visualViewport.offsetTop,visualViewport.height]}}'''
def assert_near(g,side):
 r,l,s=g['input'],g['list'],g['scroll'];gap=(r['top']-l['bottom']) if side=='above' else (l['top']-r['bottom']);assert abs(gap-6)<2 and not g['hidden'] and g['expanded']=='true' and g['hit'] and g['focus'] and l['top']>=s['top']-1 and l['bottom']<=s['bottom']+1, g
 assert l['top']>=g['header']['bottom']-1 and (not g['footer']['height'] or l['bottom']<=g['footer']['top']+1), g

def exercise(browser,p,engine,base,args,width):
 context=browser.new_context(**{**{k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'},'viewport':{'width':width,'height':874},'device_scale_factor':1,'service_workers':'block'})
 forbidden=[];config=json.loads((ROOT/'config/vacleaner.json').read_text());handler=readonly_api(config,forbidden)
 def api(route):
  if 'vacleaner-address-v1' in route.request.url:
   payload=route.request.post_data_json or {};q=payload.get('q','');house='3а' in q.lower() or '3-а' in q.lower()
   if payload.get('action')=='quote':route.fulfill(status=200,content_type='application/json',body=json.dumps({'pricingDistanceKm':0,'routeKm':6.3,'distanceSource':'road_city'}),headers={'Access-Control-Allow-Origin':'*'});return
   data={'suggestions':[{'label':'вулиця Кузьми Скрябіна, 3-А' if house else 'вулиця Кузьми Скрябіна · Полтава','address':'Полтава, вулиця Кузьми Скрябіна, 3-А' if house else 'Полтава, вулиця Кузьми Скрябіна ','meta':'Полтава · точний будинок' if house else 'Вулиця · додайте номер будинку','street':'вулиця Кузьми Скрябіна','houseNumber':'3-А' if house else '', 'settlement':'Полтава','lat':49.5838373 if house else None,'lon':34.4839961 if house else None,'provider':'osm_local_index' if house else 'osm_local_street_index'}]}
   route.fulfill(status=200,content_type='application/json',body=json.dumps(data),headers={'Access-Control-Allow-Origin':'*'});return
  handler(route)
 smoke.install_routes(context,base,api)
 if args.source_overlay:
  for filename in ('address-autocomplete.js','address-autocomplete.css','admin-v250.js','admin-v250.css'):
   context.route(re.compile(r'/assets/'+re.escape(filename)+r'(?:\?.*)?$'),lambda route,request,filename=filename:route.fulfill(status=200,content_type='application/javascript' if filename.endswith('.js') else 'text/css',body=(ROOT/'assets'/filename).read_bytes()))
 context.add_init_script(smoke.session_script());context.add_init_script(KEYBOARD_FIXTURE)
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
 page.locator('#mobileNewBooking:visible').click();form=page.locator('#bookingForm');expect(form).to_be_visible()
 form.locator('input[name=startDate]').fill(smoke.iso(0));form.locator('input[name=returnDate]').fill(smoke.iso(1));form.locator('.mobile-booking-next').click();expect(form).to_have_attribute('data-mobile-step','2')
 address=form.locator('input[name=deliveryAddress]');expect(address).to_be_visible();address.focus();page.evaluate("resizeKeyboard(437,58,'resize')");expect(page.locator('html')).to_have_class(re.compile('keyboard-open'))
 # Reproduce a shifted body-fixed origin as seen in the reported first screenshot.
 # List in a positioned modal must not be affected; no compatibility markup is inserted.
 page.add_style_tag(content='body > .vac-address-list-viewport { transform: translateY(-210px) }')
 def shift(side):
  address.evaluate('''(el,side)=>{const s=el.closest('.booking-form-scroll'),r=el.getBoundingClientRect(),b=s.getBoundingClientRect(),y=side==='above'?b.bottom-r.height-12:b.top+18;s.scrollTop+=r.top-y;}''',side)
  page.wait_for_timeout(100)
 shift('above');address.fill('Кузьми скр');option=page.locator('.vac-address-list [role=option]');expect(option).to_be_attached(timeout=5000)
 page.wait_for_timeout(100);g=address.evaluate(GEOMETRY);print(engine,width,'first',json.dumps(g,ensure_ascii=False),flush=True)
 page.screenshot(path=args.artifacts/f'{engine}-{width}-first.png')
 assert_near(g,'above')
 # Scroll the actual modal, then pan the visual viewport again while continuing typing.
 shift('below');page.evaluate("resizeKeyboard(437,110,'scroll')");page.wait_for_timeout(100);shift('below');address.fill('Кузьми Скряб');expect(option).to_be_visible(timeout=5000)
 g=address.evaluate(GEOMETRY);print(engine,width,'second',json.dumps(g,ensure_ascii=False),flush=True);page.screenshot(path=args.artifacts/f'{engine}-{width}-second.png');assert_near(g,'below')
 option.tap();expect(address).to_have_value('Полтава, вулиця Кузьми Скрябіна ');expect(page.locator('.vac-address-list')).to_be_hidden()
 # Full reported lifecycle: actual tap on verified house, delayed accessory-only
 # viewport, and late stale pan before a genuine full viewport event.
 shift('above');address.fill('Полтава, вулиця Кузьми Скрябіна 3а');expect(option).to_contain_text('3-А');before=address.evaluate('el=>el.closest(".booking-form-scroll").scrollTop');option.tap();expect(address).to_have_value('Полтава, вулиця Кузьми Скрябіна, 3-А');expect(page.locator('.vac-address-list')).to_be_hidden()
 focus=page.evaluate('()=>({name:document.activeElement?.name||"",detail:document.activeElement?.hasAttribute("data-vac-address-detail"),scroll:document.querySelector(".booking-form-scroll").scrollTop})');print(engine,width,'selected',focus,flush=True);page.screenshot(path=args.artifacts/f'{engine}-{width}-after-select.png');
 if args.expect_baseline:
  assert focus['detail'] and focus['scroll']>before+100,focus
  form.locator('[data-vac-address-detail]').blur();page.wait_for_timeout(850)
  assert page.locator('html').evaluate('el=>el.classList.contains("keyboard-open")')
  modal=address.evaluate('el=>el.closest(".modal").getBoundingClientRect().bottom');assert modal<600,modal
  page.screenshot(path=args.artifacts/f'{engine}-{width}-stale-baseline.png');context.close();print('EXPECTED BASELINE FAIL: auto-focus and short modal remain',flush=True);return
 assert not focus['detail'] and focus['name'] not in ('documentNumber','documentType'),focus
 # Simulate Safari failing to emit resize at keyboard dismissal; the address
 # selection explicitly blurred it, so accessory-only stale measurements must
 # not hold the form at a half-height indefinitely.
 page.wait_for_timeout(850);expect(page.locator('html')).not_to_have_class(re.compile('keyboard-open'),timeout=2000)
 def restored():
  return address.evaluate('''el=>{const r=el.getBoundingClientRect(),s=el.closest('.booking-form-scroll').getBoundingClientRect(),m=el.closest('.modal').getBoundingClientRect(),f=el.form.querySelector('footer').getBoundingClientRect();return {r:r.toJSON(),s:s.toJSON(),m:m.toJSON(),f:f.toJSON(),height:innerHeight,step:el.form.dataset.mobileStep,active:document.activeElement?.name||'',keyboard:document.documentElement.classList.contains('keyboard-open')}}''')
 def assert_restored(g):
  assert not g['keyboard'] and g['step']=='2' and abs(g['m']['bottom']-g['height'])<=1 and abs(g['f']['bottom']-g['height'])<=1 and g['f']['height']>=44 and g['r']['top']>=g['s']['top']-1 and g['r']['bottom']<=g['s']['bottom']+1,g
 g=restored();assert_restored(g);page.screenshot(path=args.artifacts/f'{engine}-{width}-stale-recovered.png')
 page.evaluate("resizeKeyboard(437,160,'scroll')");page.wait_for_timeout(150);assert_restored(restored())
 page.evaluate("resizeKeyboard(0,0,'resize')");page.wait_for_timeout(100);assert_restored(restored())
 # Explicit optional detail and manual address are still ordinary inputs; no
 # automatic passport focus. Continue to the next step and back unsaved.
 details=form.locator('[data-vac-address-detail]');details.fill('ДЕМО');page.evaluate("resizeKeyboard(437,35,'resize')");expect(page.locator('html')).to_have_class(re.compile('keyboard-open'));details.blur();page.wait_for_timeout(850);expect(page.locator('html')).not_to_have_class(re.compile('keyboard-open'));page.evaluate("resizeKeyboard(0,0,'resize')")
 address.fill('Полтава, Тестова 99999');page.evaluate("resizeKeyboard(437,35,'resize')");expect(page.locator('html')).to_have_class(re.compile('keyboard-open'))
 # Reproduce layout AND visual viewport both shrinking; browser still reports
 # short dimensions at blur, then its real viewport resumes. Recovery uses the
 # earlier full-height measurement rather than trusting equal short heights.
 page.evaluate("()=>{window.__qaOldHeight=Object.getOwnPropertyDescriptor(window,'innerHeight');window.__qaOldClientHeight=Object.getOwnPropertyDescriptor(document.documentElement,'clientHeight');Object.defineProperty(window,'innerHeight',{configurable:true,value:437});Object.defineProperty(document.documentElement,'clientHeight',{configurable:true,value:437});window.resizeKeyboard(0,35,'resize')}")
 expect(page.locator('html')).to_have_class(re.compile('keyboard-open'));address.blur();page.wait_for_timeout(850);expect(page.locator('html')).not_to_have_class(re.compile('keyboard-open'))
 assert address.evaluate('el=>el.closest(".modal").getBoundingClientRect().height')>=873
 page.evaluate("()=>{if(window.__qaOldHeight)Object.defineProperty(window,'innerHeight',window.__qaOldHeight);else delete window.innerHeight;if(window.__qaOldClientHeight)Object.defineProperty(document.documentElement,'clientHeight',window.__qaOldClientHeight);else delete document.documentElement.clientHeight;window.resizeKeyboard(0,0,'resize')}");page.wait_for_timeout(100);assert_restored(restored())
 assert page.evaluate('()=>document.activeElement?.name')!='documentNumber'
 form.locator('input[name=customerName]').fill('Тестовий клієнт');form.locator('input[name=customerPhone]').fill('+380500000001');form.locator('input[name=customerPhone]').blur();form.locator('.mobile-booking-next').click();expect(form).to_have_attribute('data-mobile-step','3');form.locator('.mobile-booking-back').click();expect(form).to_have_attribute('data-mobile-step','2');expect(address).to_have_value('Полтава, Тестова 99999');expect(details).to_have_value('ДЕМО')
 assert not forbidden,forbidden;assert not errors,errors
 context.close();print('PASS',engine,width,'actual modal, panned viewport, nested scroll, street and house selection; no writes',flush=True)

if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--browser',choices=['webkit','chromium'],required=True);parser.add_argument('--executable');parser.add_argument('--source-overlay',action='store_true',help='Local development only; default tests exact built artifact');parser.add_argument('--expect-baseline',action='store_true');parser.add_argument('--widths',default='402');parser.add_argument('--root',default='release-candidate-test-results/dist');parser.add_argument('--artifacts',type=Path,required=True);args=parser.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 with pages_server(Path(args.root).resolve()) as base,sync_playwright() as p:
  opts={'headless':True};
  if args.browser=='chromium':opts['args']=['--no-sandbox']
  if args.executable:opts['executable_path']=args.executable
  browser=getattr(p,args.browser).launch(**opts)
  for w in map(int,args.widths.split(',')):exercise(browser,p,args.browser,base,args,w)
  browser.close()
