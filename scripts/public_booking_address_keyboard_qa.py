#!/usr/bin/env python3
"""Real mobile public booking address flow with isolated mock providers. No booking submit."""
import argparse,json,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server
from modal_keyboard_qa import KEYBOARD_FIXTURE
ROOT=Path(__file__).resolve().parents[1]

def exercise(browser,p,base,engine,width,args):
 c=browser.new_context(**{**{k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'},'viewport':{'width':width,'height':874},'device_scale_factor':1,'service_workers':'block'})
 config=json.loads((ROOT/'config/vacleaner.json').read_text());fallback=smoke.make_api_handler(config);forbidden=[]
 def api(r):
  req=r.request;headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}
  if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
  payload=req.post_data_json if req.post_data else {};action=(payload or {}).get('action')
  if 'vacleaner-settings' in req.url and req.method=='GET':return r.fulfill(json={'deliveryPolicy':config['deliveryZonesV2'],'deliveryPricing':config['deliveryPricing'],'settingsScope':'public','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
  if 'vacleaner-address-v1' in req.url:
   q=(payload or {}).get('q','');
   if '45' in q:
    if 'Полтава' in q:return r.fulfill(json={'suggestions':[],'providerUnavailable':True},headers=headers)
    return r.fulfill(json={'suggestions':[{'label':'Соборності, 45','address':q,'street':'Соборності','houseNumber':'45','settlement':'','manualAddress':True,'approximateCoordinates':True}]},headers=headers)
   house=re.search(r'\b(1|45)\s*$',q);number=house.group(1) if house else ''
   return r.fulfill(json={'suggestions':[{'label':'вулиця Соборності'+(', '+number if number else ' · Полтава'),'address':'Полтава, вулиця Соборності'+(', '+number if number else ' '),'meta':'Полтава · точний будинок' if number else 'Вулиця · додайте номер будинку','street':'вулиця Соборності','houseNumber':number,'settlement':'Полтава','lat':49.5 if number else None,'lon':34.5 if number else None,'provider':'osm_local_index' if number else 'osm_local_street_index'}]},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':return r.fulfill(json={'deliveryQuote':{'routeKm':5.5,'amount':300,'zone':'green'}},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action in ('availability','loyalty_lookup'):return fallback(r)
  if 'vacleaner-settings' in req.url:return fallback(r)
  forbidden.append((req.url,action));return r.abort()
 smoke.install_routes(c,base,api)
 if args.source_overlay:
  for fn in ('address-autocomplete.js','address-autocomplete.css'):
   c.route(re.compile(r'/assets/'+re.escape(fn)+r'(?:\?.*)?$'),lambda r,req,fn=fn:r.fulfill(content_type='application/javascript' if fn.endswith('.js') else 'text/css',body=(ROOT/'assets'/fn).read_bytes()))
 c.add_init_script(KEYBOARD_FIXTURE);page=c.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base+'/bronuvannia/',wait_until='networkidle');expect(page.locator('.booking-form')).to_have_class(re.compile('vx-mobile-stepper'),timeout=10000);expect(page.locator('#booking-products')).to_have_attribute('data-vx-smart-bound','1',timeout=10000);cta=page.locator('.booking-mobile-summary button');product=page.locator('.booking-products button[data-product-code="puzzi_jimmy"]')
 if not product.is_visible():page.locator('[data-vx-task="mattress"]:visible').click()
 expect(product).to_be_visible(timeout=10000)
 product.click();cta.click();dates=page.locator('#booking-dates input[type=date]');dates.nth(0).fill(smoke.iso(2));smoke.choose_booking_slot(page,0,'morning','#booking-dates');dates.nth(1).fill(smoke.iso(3));smoke.choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change');expect(cta).to_contain_text('До отримання',timeout=5000);cta.click();page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').click();a=page.locator('#booking-extras .booking-delivery-address input:not([data-vac-address-detail])');expect(a).to_be_visible();a.focus();
 # Recreate the panned iOS coordinates: a body-fixed popup is visually displaced
 # while the input remains visible; absolute document placement should stay hit-testable.
 page.add_style_tag(content='body > .vac-address-list-viewport:not(.vac-address-list-page){transform:translateY(-210px)}')
 def pan():
  a.evaluate('el=>window.scrollBy(0,el.getBoundingClientRect().top-225)');page.evaluate("resizeKeyboard(437,46,'resize')");page.wait_for_timeout(150)
 pan();o=page.locator('.vac-address-list [role=option]');a.fill('Соборності');expect(o).to_contain_text('Соборності',timeout=5000)
 def geom():return a.evaluate('''el=>{const l=document.querySelector('.vac-address-list'),r=el.getBoundingClientRect(),b=l.getBoundingClientRect(),v=visualViewport;return {input:r.toJSON(),list:b.toJSON(),hit:l.contains(document.elementFromPoint(b.left+b.width/2,b.top+25)),position:getComputedStyle(l).position,top:v.offsetTop,bottom:v.offsetTop+v.height,summary:getComputedStyle(document.querySelector('.booking-mobile-summary')).visibility}}''')
 g=geom();print(engine,width,'street',g,flush=True);assert g['hit'] and g['position']=='absolute' and g['summary']=='hidden' and abs(g['input']['top']-g['list']['bottom']-6)<2,g;page.screenshot(path=args.artifacts/f'{engine}-{width}-booking-street.png');o.tap();expect(a).to_have_value('Полтава, вулиця Соборності ')
 for house in ('1',):
  a.focus();pan();a.fill('Соборності '+house);expect(o).to_contain_text(', '+house);g=geom();assert g['hit'] and g['position']=='absolute' and abs(g['input']['top']-g['list']['bottom']-6)<2,g;page.screenshot(path=args.artifacts/f'{engine}-{width}-booking-{house}.png');o.tap();expect(a).to_have_value('Полтава, вулиця Соборності, '+house);expect(page.locator('.vac-address-status')).to_contain_text('Дорожній маршрут підтверджено.');page.evaluate("resizeKeyboard(0,0,'resize')");expect(page.locator('.booking-mobile-summary')).to_be_visible();assert page.evaluate('document.activeElement?.hasAttribute("data-vac-address-detail")') is False
 a.focus();pan();a.fill('Соборності 45');expect(o).to_contain_text('45');expect(o).to_contain_text('менеджер перевірить');o.tap();expect(a).to_have_value('Соборності 45');expect(page.locator('.vac-address-status')).to_contain_text('Адресу прийнято вручну');assert a.evaluate("el=>el.dataset.vacAddressSelected!=='1'");a.focus();a.fill('Полтава, вулиця Соборності 45');expect(page.locator('.vac-address-status')).to_contain_text('Пошук адрес тимчасово недоступний');expect(o).not_to_be_visible();page.evaluate("resizeKeyboard(0,0,'resize')");d=page.locator('[data-vac-address-detail]');d.fill('Тест');page.evaluate("resizeKeyboard(437,35,'resize')");expect(page.locator('.booking-mobile-summary')).to_be_hidden();d.blur();page.evaluate("resizeKeyboard(0,0,'resize')");expect(page.locator('.booking-mobile-summary')).to_be_visible();expect(a).to_have_value('Полтава, вулиця Соборності 45');assert not forbidden and not errors,(forbidden,errors);c.close();print('PASS',engine,width,'actual booking street, exact 1, ambiguous 45 manual, provider failure, keyboard summary, quote, manual detail',flush=True)
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--browser',required=True,choices=['chromium','webkit']);a.add_argument('--root',required=True);a.add_argument('--artifacts',required=True,type=Path);a.add_argument('--source-overlay',action='store_true');args=a.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 with pages_server(Path(args.root).resolve()) as base,sync_playwright() as p:
  b=getattr(p,args.browser).launch(**({'args':['--no-sandbox']} if args.browser=='chromium' else {}));exercise(b,p,base,args.browser,402,args);b.close()
