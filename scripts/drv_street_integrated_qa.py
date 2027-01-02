#!/usr/bin/env python3
"""Source-overlaid 4441 asset exercised on actual calculator and public booking, isolated."""
import json,re,sys,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server
ROOT=Path(__file__).resolve().parents[1]
config=json.loads((ROOT/'config/vacleaner.json').read_text());fixture=json.loads((ROOT/'scripts/fixtures/drv-label-ui-fixture.json').read_text())
assert len(fixture)==1
def exercise(browser,p,base,engine):
 ctx=browser.new_context(**{**{k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'},'viewport':{'width':402,'height':874},'device_scale_factor':1,'service_workers':'block'})
 fallback=smoke.make_api_handler(config);requests=[];forbidden=[]
 def api(r):
  req=r.request;headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}
  if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
  payload=req.post_data_json if req.post_data else {};action=(payload or {}).get('action')
  if 'vacleaner-settings' in req.url and req.method=='GET':return r.fulfill(json={'deliveryPolicy':{**config['deliveryZonesV2'],'revision':'fixture-r3'},'deliveryPricing':config['deliveryPricing'],'settingsScope':'public','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
  if 'vacleaner-address-v1' in req.url and action=='neighbor_estimate':
   assert payload.get('q')=='Полтава, вулиця Театральна, 1' and payload.get('publicLookup') is True,payload
   return r.fulfill(json={'estimate':{'kind':'street_estimate_only','distanceMinKm':4.4,'distanceMaxKm':6.5}},headers=headers)
  if 'vacleaner-address-v1' in req.url and action in (None,'search'):return r.fulfill(json={'suggestions':fixture if (payload or {}).get('q','').strip()=='Театральна 1' else [],'streetEstimateAvailable':True},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':requests.append(payload.copy());return r.fulfill(json={'deliveryQuote':{'quoteRequired':True}},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action in ('availability','loyalty_lookup'):return fallback(r)
  if 'vacleaner-settings' in req.url:return fallback(r)
  forbidden.append((req.url,action));return r.abort()
 smoke.install_routes(ctx,base,api)
 ctx.route(re.compile(r'/assets/address-autocomplete\.js(?:\?.*)?$'),lambda r,req:r.fulfill(content_type='application/javascript',body=(ROOT/'assets/address-autocomplete.js').read_bytes()))
 page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 def check(input,global_name,status):
  input.scroll_into_view_if_needed();input.focus();input.fill('Театральна 1')
  option=page.locator('.vac-address-list [role=option]');expect(option).to_be_visible(timeout=5000)
  expect(option).to_contain_text('Полтава');expect(option).to_contain_text('Адреса є в реєстрі')
  # Before explicit tap, no inferred city or quote.
  expect(input).to_have_value('Театральна 1');assert not page.evaluate(f'window.{global_name}().verified')
  option.tap();expect(input).to_have_value('Полтава, вулиця Театральна, 1')
  expect(status).to_contain_text('Адреса є в реєстрі');expect(status.locator('a[href*="data.gov.ua/dataset/"]')).to_be_visible()
  meta=page.evaluate(f'window.{global_name}()')
  assert meta['verified'] is False and meta['routeKm'] is None and meta['lat'] is None and meta['lon'] is None,meta
  assert input.evaluate("i=>!i.dataset.vacAddressSelected&&!i.dataset.vacAddressRouteKm")
  assert not requests,requests
  if global_name=='__VAC_DELIVERY_CALCULATOR_META__':
   page.locator('#delivery-check button[type=submit]').click()
   estimate=page.locator('#delivery-check-status')
  else:
   page.locator('.vx-neighbor-estimate-action').tap()
   estimate=page.locator('.vx-neighbor-estimate-status')
  expect(estimate).to_contain_text('будинок не підтверджено',timeout=10000)
  expect(estimate).to_contain_text('300–350 грн')
  expect(estimate.locator('a[href*="openstreetmap.org/copyright"]')).to_be_visible()
  assert not page.evaluate(f'window.{global_name}().verified')
  assert not requests,requests
  out=Path(os.environ.get('VA_COMBINED_QA_OUTPUT','../va4442-combined-results'));out.mkdir(parents=True,exist_ok=True)
  estimate.screenshot(path=str(out/(engine+'-'+global_name+'-drv-street.png')))
  input.focus();input.fill('Театральна 99999');expect(option).not_to_be_visible(timeout=5000)
  assert not page.evaluate(f'window.{global_name}().verified')
  print('PASS',engine,global_name,'explicit locality selection, official attribution, OSM street estimate, no authoritative quote, edit resets')
 page.goto(base+'/dostavka/',wait_until='networkidle');address=page.locator('#delivery-check-address');expect(address).to_be_visible()
 check(address,'__VAC_DELIVERY_CALCULATOR_META__',page.locator('#delivery-check .vac-address-status'))
 page.goto(base+'/bronuvannia/',wait_until='networkidle')
 expect(page.locator('.booking-form')).to_have_class(re.compile('vx-mobile-stepper'),timeout=10000);expect(page.locator('#booking-products')).to_have_attribute('data-vx-smart-bound','1',timeout=10000)
 cta=page.locator('.booking-mobile-summary button');product=page.locator('.booking-products button[data-product-code="puzzi_jimmy"]')
 if not product.is_visible():page.locator('[data-vx-task="mattress"]:visible').click()
 expect(product).to_be_visible(timeout=10000);product.click();cta.click();dates=page.locator('#booking-dates input[type=date]');dates.nth(0).fill(smoke.iso(2));smoke.choose_booking_slot(page,0,'morning','#booking-dates');dates.nth(1).fill(smoke.iso(3));smoke.choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change');expect(cta).to_contain_text('До отримання',timeout=5000);cta.click()
 page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').click();a=page.locator('#booking-extras .booking-delivery-address input:not([data-vac-address-detail])');expect(a).to_be_visible()
 check(a,'__VAC_DELIVERY_META__',page.locator('#booking-extras .vac-address-status'))
 assert not errors and not forbidden,(errors,forbidden);ctx.close()
if __name__=='__main__':
 engine=sys.argv[1] if len(sys.argv)>1 else 'chromium'
 with pages_server(ROOT/'dist') as base,sync_playwright() as p:
  opts={'args':['--no-sandbox'],'executable_path':os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE','/usr/bin/chromium')} if engine=='chromium' else {'executable_path':os.environ['PLAYWRIGHT_WEBKIT_EXECUTABLE']} if os.environ.get('PLAYWRIGHT_WEBKIT_EXECUTABLE') else {}
  b=getattr(p,engine).launch(**opts);exercise(b,p,base,engine);b.close()
