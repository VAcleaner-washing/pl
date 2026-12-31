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
   q=(route.request.post_data_json or {}).get('q','');house='3а' in q.lower() or '3-а' in q.lower()
   data={'suggestions':[{'label':'вулиця Кузьми Скрябіна, 3-А' if house else 'вулиця Кузьми Скрябіна · Полтава','address':'Полтава, вулиця Кузьми Скрябіна, 3-А' if house else 'Полтава, вулиця Кузьми Скрябіна ','meta':'Полтава · точний будинок' if house else 'Вулиця · додайте номер будинку','street':'вулиця Кузьми Скрябіна','houseNumber':'3-А' if house else '', 'settlement':'Полтава','lat':49.5838373 if house else None,'lon':34.4839961 if house else None,'provider':'osm_local_index' if house else 'osm_local_street_index'}]}
   route.fulfill(status=200,content_type='application/json',body=json.dumps(data),headers={'Access-Control-Allow-Origin':'*'});return
  handler(route)
 smoke.install_routes(context,base,api)
 if args.source_overlay:
  for filename in ('address-autocomplete.js','address-autocomplete.css'):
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
 address.fill('Полтава, вулиця Кузьми Скрябіна 3а');expect(option).to_contain_text('3-А');option.tap();expect(address).to_have_value('Полтава, вулиця Кузьми Скрябіна, 3-А');expect(page.locator('.vac-address-list')).to_be_hidden()
 assert not forbidden,forbidden;assert not errors,errors
 context.close();print('PASS',engine,width,'actual modal, panned viewport, nested scroll, street and house selection; no writes',flush=True)

if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--browser',choices=['webkit','chromium'],required=True);parser.add_argument('--executable');parser.add_argument('--source-overlay',action='store_true',help='Local development only; default tests exact built artifact');parser.add_argument('--widths',default='402');parser.add_argument('--root',default='release-candidate-test-results/dist');parser.add_argument('--artifacts',type=Path,required=True);args=parser.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 with pages_server(Path(args.root).resolve()) as base,sync_playwright() as p:
  opts={'headless':True};
  if args.browser=='chromium':opts['args']=['--no-sandbox']
  if args.executable:opts['executable_path']=args.executable
  browser=getattr(p,args.browser).launch(**opts)
  for w in map(int,args.widths.split(',')):exercise(browser,p,args.browser,base,args,w)
  browser.close()
