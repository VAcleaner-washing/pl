#!/usr/bin/env python3
"""Actual built Pages calculator→booking one-tab handoff; no external writes."""
import argparse,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server
ROOT=Path(__file__).resolve().parents[1]
def main():
 a=argparse.ArgumentParser();a.add_argument('--root',required=True,type=Path);a.add_argument('--browser',choices=['chromium','webkit'],required=True);a.add_argument('--artifacts',required=True,type=Path);a.add_argument('--widths',type=int,nargs='+',default=[320,390,440,1440]);args=a.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 cfg=json.loads((ROOT/'config/vacleaner.json').read_text());policy={**cfg['deliveryZonesV2'],'revision':'fixture'}
 address='Полтава, вулиця Тестова, 123';headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
 with pages_server(args.root.resolve()) as base,sync_playwright() as p:
  browser=getattr(p,args.browser).launch(**({'executable_path':os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']} if args.browser=='chromium' and os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE') else {}))
  for w in args.widths:
   calls=[];errors=[];forbidden=[];fallback=smoke.make_api_handler(cfg)
   c=browser.new_context(viewport={'width':w,'height':894 if w<600 else 960},service_workers='block',has_touch=w<600,is_mobile=w<600)
   def api(r):
    req=r.request
    if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
    body=req.post_data_json if req.post_data else {};action=body.get('action')
    if 'vacleaner-settings' in req.url:return r.fulfill(json={'deliveryPolicy':policy,'deliveryPricing':cfg['deliveryPricing'],'catalog':cfg['catalog'],'depositRules':cfg['depositRules'],'slots':cfg['slots'],'settingsScope':'public'},headers=headers)
    if 'vacleaner-address-v1' in req.url:return r.fulfill(json={'suggestions':[{'label':'Тестова, 123','address':address,'street':'вулиця Тестова','settlement':'Полтава','houseNumber':'123','lat':49.55,'lon':34.55,'meta':'Полтава'}]},headers=headers)
    if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':
     assert set(body)=={'action','deliveryAddress'};calls.append(body['deliveryAddress'])
     return r.fulfill(json={'deliveryQuote':{'zone':'yellow','amount':350,'routeKm':6.4,'quoteRequired':False}},headers=headers)
    if 'vacleaner-booking-v5' in req.url and action=='availability':
     is_delivery=body.get('fulfillment')=='delivery'
     return r.fulfill(json={'available':True,'remaining':{'puzzi':2},'estimate':{'rentalDays':1,'baseAmount':700,'extrasAmount':0,'deliveryPolicyVersion':2,'subtotalAmount':700,'deliveryTariffRevision':'fixture','deliveryAmount':350 if is_delivery else 0,'deliveryZone':'yellow','deliveryDistanceKm':6.4,'deliveryQuotePending':False,'deliveryQuoteRequired':False,'totalAmount':1050 if is_delivery else 700,'prepaymentAmount':200}},headers=headers)
    if 'vacleaner-booking-v5' in req.url and action=='create':forbidden.append('create');return r.abort()
    return fallback(r)
   smoke.install_routes(c,base,api);page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
   page.goto(base+'/dostavka/',wait_until='networkidle')
   search=page.locator('#delivery-check-address');search.fill('Тестова 123')
   # The calculator owns the sole listbox on this page; it may be portalled
   # during focused mobile editing. Require one visible exact result.
   listbox=page.locator('.vac-address-list[role="listbox"]');expect(listbox).to_have_count(1);option=listbox.locator('[role=option]');expect(option).to_have_count(1);expect(option).to_be_visible()
   if w<600:option.tap()
   else:option.click()
   page.locator('#delivery-check button[type=submit]').click();expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','confirmed')
   expect(page.locator('#delivery-check-status')).to_contain_text('175 грн');page.locator('.delivery-book-address').click()
   page.wait_for_url(base+'/bronuvannia/');assert '?' not in page.url
   if w<600:
    expect(page.locator('.booking-form')).to_have_class(re.compile('vx-mobile-stepper'),timeout=10000)
   else:
    page.wait_for_selector('html[data-vacleaner-hydrated="1"]',state='attached',timeout=15000)
   # Calculator handoff transfers only the address, not a product. Wait for
   # the actual task selector: raw React product buttons can briefly be visible
   # before the smart entry initializes and hides them during hydration.
   task=page.locator('[data-vx-task="mattress"]');expect(task).to_be_visible(timeout=15000);task.click()
   product=page.locator('.booking-products button[data-product-code="puzzi_jimmy"]')
   expect(product).to_be_visible(timeout=10000);product.click()
   if w<600:page.locator('.booking-mobile-summary button').click()
   dates=page.locator('#booking-dates input[type=date]');dates.nth(0).fill(smoke.iso(2));smoke.choose_booking_slot(page,0,'morning','#booking-dates');dates.nth(1).fill(smoke.iso(3));smoke.choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change')
   if w<600:
    # Availability is asynchronous: the CTA still targets the date step
    # until its confirmed response makes the date progress step complete.
    cta=page.locator('.booking-mobile-summary button')
    expect(dates.nth(0)).to_have_value(smoke.iso(2));expect(dates.nth(1)).to_have_value(smoke.iso(3))
    expect(page.locator('.booking-progress button').nth(1)).to_have_class(re.compile(r'\bis-complete\b'),timeout=10000)
    expect(cta).to_contain_text('До отримання',timeout=10000)
    cta.click()
    expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','2')
   page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').click()
   field=page.locator('.booking-delivery-address input:not([data-vac-address-detail])');expect(field).to_have_value(address,timeout=10000)
   page.wait_for_function("window.__VAC_DELIVERY_META__?.().verified===true",timeout=10000)
   page.wait_for_function("window.dataLayer?.some(e=>e.event==='booking_delivery_zone'&&e.delivery_zone==='yellow'&&e.delivery_amount===350&&e.delivery_distance_km===6.4)",timeout=10000)
   assert calls==[address,address],calls
   assert page.evaluate("sessionStorage.getItem('vacleaner_delivery_handoff_v1')") is None
   field.scroll_into_view_if_needed();page.screenshot(path=str(args.artifacts/f'{args.browser}-{w}-handoff.png'))
   field.fill('Інша 42');assert not page.evaluate("window.__VAC_DELIVERY_META__?.().verified")
   assert not forbidden and not errors,(forbidden,errors)
   print('PASS',args.browser,w,'calculator transfer without URL/coordinates, fresh server quote, one-use storage, edit invalidation',flush=True);c.close()
  browser.close()
if __name__=='__main__':main()
