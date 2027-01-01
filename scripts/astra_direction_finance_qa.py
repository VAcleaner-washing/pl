#!/usr/bin/env python3
"""Read-only finance regression on actual shipped Operations assets.

Three synthetic directions (zero, one, unknown), plus unknown-only data;
verify modeled versus recorded mileage and inner grid clipping at both widths.
All backend traffic is intercepted; no actual bookings or writes.
"""
from pathlib import Path
import argparse,sys,os,json
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'scripts'))
import e2e_smoke as smoke
import mobile_forms_qa as forms
from admin_entrypoint_finance_qa import pages_server
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--root',type=Path,default=ROOT/'release-candidate-test-results/dist')
parser.add_argument('--artifacts',type=Path,default=ROOT/'astra-integration-test-results/direction-finance')
parser.add_argument('--browser',choices=['chromium','webkit'],default='chromium')
args=parser.parse_args()
dist=args.root.resolve();out=args.artifacts.resolve();out.mkdir(parents=True,exist_ok=True)
config=json.loads((ROOT/'config/vacleaner.json').read_text())
config['deliveryPricing']['fuel']={'petrolPerL':80,'lpgPerL':55,'consumptionL100':7.5,'tripMultiplier':4,'cityCars':[{'id':'vadym','label':'Passat CC','fuelType':'petrol','consumptionL100':12},{'id':'anna','label':'Fiesta','fuelType':'lpg','consumptionL100':10}]}
def booking(n,legs,multiplier,actual=None):
 b=smoke.booking(f'00000000-0000-4000-8000-00000000009{n}',f'VAC-DIRECTION-{n}','completed',-1,0)
 b.update(customer_name='Синтетичний клієнт',customer_phone=f'+38000000009{n}',customer_telegram='',customer_comment='',fulfillment_address='Полтава, вулиця Тестова, 10',fulfillment='delivery',delivery_amount=250 if legs!=0 else 0,total_amount=950 if legs!=0 else 700,completed_at=b['end_at'])
 d={'tariff_version':2,'zone':'orange','route_km':10,'distance_source':'road_city','legs':legs,'trip_multiplier':multiplier,'amount':b['delivery_amount']}
 if actual:d['actual']=actual
 b['extras']={'delivery':d}
 return b
fixtures=[booking(1,0,0),booking(2,1,None,{'vehicle':'anna','mileage':{'km':17,'source':'manager_reported'},'economics':{'vehicle':'anna','estimated':True,'fuelCost':99}}),booking(3,None,None)]
with pages_server(dist) as base,sync_playwright() as p:
 launch_options={}
 if args.browser=='chromium':
  launch_options['args']=['--no-sandbox']
  executable=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
  if executable:launch_options['executable_path']=executable
 browser=getattr(p,args.browser).launch(**launch_options)
 for w in (390,1440):
  for case,rows in [('mixed',fixtures),('unknown-only',[fixtures[-1]]),('fuel-settings-fail',fixtures),('fuel-unconfirmed',fixtures)]:
   forms.fixtures=lambda **kwargs:rows
   forbidden=[];errors=[]
   profile={'viewport':{'width':w,'height':844 if w==390 else 960},'service_workers':'block'}
   if w==390:
    profile.update({k:v for k,v in p.devices['iPhone 13'].items() if k not in ('default_browser_type','viewport')});profile['device_scale_factor']=1
   ctx=browser.new_context(**profile);ctx.add_init_script(smoke.session_script())
   ctx.add_init_script("const realTimeout=window.setTimeout;window.setTimeout=function(fn,ms,...a){if(ms===900000)window.__qaFuelExpiry=fn;return realTimeout.call(window,fn,ms,...a)}")
   if w==390:ctx.add_init_script("Object.defineProperty(navigator,'standalone',{get:()=>true})")
   fixture_api=forms.readonly_api(config,forbidden,include_actual_delivery=True)
   def api(route):
    req=route.request
    if req.method=='OPTIONS':return route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'})
    if '/vacleaner-settings' in req.url and 'scope=admin' in req.url and req.method=='GET' and case in ('fuel-settings-fail','fuel-unconfirmed'):
     if case=='fuel-settings-fail':return route.fulfill(status=503,json={'error':'synthetic_settings_failure'},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'})
     return route.fulfill(json={'settingsScope':'admin','deliveryFuelConfirmed':False,'catalog':smoke.admin_catalog_fixture(config['catalog']),'slots':config['slots'],'depositRules':config['depositRules'],'deliveryPricing':config['deliveryPricing']},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'})
    if req.post_data:
     try: body=req.post_data_json
     except: body={}
     if body.get('action')=='list' and '/functions/v1/vacleaner-admin-' in req.url:
      return route.fulfill(json={'bookings':rows,'expenses':[]},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'})
    return fixture_api(route)
   smoke.install_routes(ctx,base,api)
   page=ctx.new_page();page.on('pageerror',lambda err:errors.append(str(err)))
   page.goto(base+'/admin/bronuvannia/#finances',wait_until='networkidle')
   expect(page.locator('html')).to_have_attribute('data-admin-ui','operations')
   if w==390:
    page.locator('.mobile-nav .more-nav:visible').click();page.locator('[data-more-view=finances]:visible').click()
   else: page.locator('.nav [data-view=finances]:visible').click()
   disclosure=page.locator('details.ux01-detail[data-disclosure-key="finances:Економіка доставки"]');expect(disclosure).to_be_attached(timeout=10000)
   if not disclosure.evaluate('e=>e.open'):disclosure.locator(':scope>summary').click()
   card=page.locator('.delivery-map-card');expect(card).to_be_visible(timeout=10000)
   card.scroll_into_view_if_needed()
   expect(card).to_contain_text('напрямки не підтверджено')
   expect(card).to_contain_text('не враховано в моделі пробігу й пального')
   distance=card.locator('.delivery-distance-kpi')
   expect(distance).to_contain_text('10,0 км')
   if case=='mixed':
    expect(distance.locator('em')).to_have_text('оцінка пробігу 10,0 км · з урахуванням напрямків')
    expect(card).to_contain_text('3 із 3')
    expect(card).to_contain_text('середнє по 2 дорожніх маршрутах')
    expect(card).to_contain_text('17,0 км')
    expect(card).to_contain_text('99 грн')
    expect(card.locator('.delivery-average-line')).to_be_visible()
    expect(card).to_contain_text('За підтвердженими параметрами пального')
    # Full model includes zero and one direction, averages 96 UAH CC and 55 UAH Fiesta.
    costs=card.locator('[data-delivery-fuel-model] .delivery-car-cost')
    expect(costs.nth(0)).to_contain_text('96 грн')
    expect(costs.nth(1)).to_contain_text('55 грн')
    # Check the actual confirmed model before expiry removes its metric grids.
    # The prior clipping regression must cover BOTH saved and modeled columns.
    confirmed_layout=card.locator('.delivery-car-cost,.delivery-car-metric,.delivery-map-card').evaluate_all('els=>els.map(e=>({cls:e.className,client:e.clientWidth,scroll:e.scrollWidth,overflow:getComputedStyle(e).overflowX})).filter(x=>x.scroll>x.client+2)')
    assert not confirmed_layout,(w,case,'confirmed-model inner clipping',confirmed_layout)
    costs.first.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest'})")
    page.wait_for_timeout(150)
    page.screenshot(path=str(out/f'{w}-{case}-confirmed-model.png'))
    print('CONFIRMED MODEL INNER OVERFLOW',w,confirmed_layout,flush=True)
    # Force local expiry without waiting fifteen minutes, then check saved metrics remain.
    page.evaluate("()=>{if(typeof window.__qaFuelExpiry!=='function')throw Error('no fuel expiry timer');window.__qaFuelExpiry()}")
    card=page.locator('.delivery-map-card')
    disclosure=page.locator('details.ux01-detail[data-disclosure-key="finances:Економіка доставки"]')
    if not disclosure.evaluate('e=>e.open'):disclosure.locator(':scope>summary').click()
    expect(card).to_contain_text('Налаштування пального не підтверджено або застаріли')
    expect(card.locator('.delivery-average-line')).to_have_count(0)
    expect(card).to_contain_text('17,0 км')
    expect(card).to_contain_text('99 грн')
   elif case in ('fuel-settings-fail','fuel-unconfirmed'):
    expect(card).to_contain_text('Налаштування пального не підтверджено або застаріли')
    expect(card.locator('.delivery-average-line')).to_have_count(0)
    expect(card).to_contain_text('17,0 км')
    expect(card).to_contain_text('99 грн')
   else:
    expect(distance.locator('em')).to_have_text('напрямки не підтверджено')
    expect(card.locator('.delivery-average-line')).to_have_count(0)
    expect(card.locator('.delivery-route-missing')).to_have_count(0)
   assert smoke.no_horizontal_overflow(page),(w,case,'horizontal overflow')
   assert not forbidden and not errors,(w,case,forbidden,errors)
   for section,selector in [('summary','.delivery-fact-summary'),('direction-note','.ops-data-note')]:
    target=card.locator(selector).filter(has_text='напрямки не підтверджено').first if section=='direction-note' else card.locator(selector)
    target.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest'})")
    page.wait_for_timeout(150)
    page.screenshot(path=str(out/f'{w}-{case}-{section}.png'))
   if case=='mixed':
    target=card.locator('section[aria-label="Зафіксовані дані доставки"] .delivery-car-cost').first
    target.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest'})")
    page.wait_for_timeout(150);page.screenshot(path=str(out/f'{w}-{case}-recorded.png'))
   layout=card.locator('.delivery-car-cost,.delivery-car-metric,.delivery-map-card').evaluate_all('els=>els.map(e=>({cls:e.className,client:e.clientWidth,scroll:e.scrollWidth,overflow:getComputedStyle(e).overflowX})).filter(x=>x.scroll>x.client+2)')
   assert not layout,(w,case,'finance inner clipping',layout)
   print('INNER OVERFLOW',w,case,layout,flush=True)
   print('PASS',w,case,'actual Operations finance view, explicit zero/one, unknown route directions, mileage snapshot unchanged, no horizontal overflow/writes/errors',flush=True)
   ctx.close()
 browser.close()
