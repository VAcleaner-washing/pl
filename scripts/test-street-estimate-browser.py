#!/usr/bin/env python3
"""Street-wide display-only hint on real public pages; synthetic I/O only."""
import argparse,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server
ROOT=Path(__file__).resolve().parents[1]
def exercise(browser,p,base,engine,width,out):
 mobile=width<=620
 options={k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'} if mobile else {}
 c=browser.new_context(**{**options,'viewport':{'width':width,'height':894 if mobile else 960},'device_scale_factor':1,'service_workers':'block'})
 config=json.loads((ROOT/'config/vacleaner.json').read_text());fallback=smoke.make_api_handler(config)
 searches=[];hints=[];creates=[];forbidden=[];held=[];errors=[]
 policy={**config['deliveryZonesV2'],'revision':'fixture-r3'}
 baseaddress='Полтава, пров. Тестовий, 123'
 headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}
 def api(r):
  req=r.request
  if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
  body=req.post_data_json if req.post_data else {};action=(body or {}).get('action')
  if 'vacleaner-settings' in req.url:return r.fulfill(json={'deliveryPolicy':policy,'deliveryPricing':config['deliveryPricing'],'settingsScope':'public','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
  if 'vacleaner-address-v1' in req.url:
   if action=='neighbor_estimate':
    assert set(body)=={'action','q','publicLookup'} and body['publicLookup'] is True
    hints.append(body.copy())
    if body['q'].endswith('125'):
     held.append(r);return
    span=(13.1,15.1) if body['q'].endswith('124') else (6.2,7.7) if body['q'].endswith('123') else None
    return r.fulfill(json={'estimate':{'kind':'street_estimate_only','distanceMinKm':span[0],'distanceMaxKm':span[1]} if span else None},headers=headers)
   assert set(body)=={'q','publicLookup'} and body['publicLookup'] is True
   searches.append(body.copy())
   return r.fulfill(json={'suggestions':[],'streetEstimateAvailable':True},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':
   forbidden.append('exact quote for unverified estimate');return r.abort()
  if 'vacleaner-booking-v5' in req.url and action=='create':
   creates.append(body.copy())
   return r.fulfill(json={'success':True,'bookingCode':'VAC-QA-SYNTHETIC','status':'pending'},headers=headers)
  return fallback(r)
 smoke.install_routes(c,base,api);page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 page.goto(base+('/bronuvannia/' if mobile else '/bronuvannia/?product=puzzi_jimmy'),wait_until='networkidle')
 if mobile:
  expect(page.locator('.booking-form')).to_have_class(re.compile('vx-mobile-stepper'),timeout=10000)
  expect(page.locator('#booking-products')).to_have_attribute('data-vx-smart-bound','1',timeout=10000)
  cta=page.locator('.booking-mobile-summary button');product=page.locator('.booking-products button[data-product-code="puzzi_jimmy"]')
  if not product.is_visible():page.locator('[data-vx-task="mattress"]:visible').click()
  expect(product).to_be_visible();product.click();cta.click()
 else:
  page.wait_for_selector('html[data-vacleaner-hydrated="1"]',state='attached',timeout=15000)
 dates=page.locator('#booking-dates input[type=date]');dates.nth(0).fill(smoke.iso(2));smoke.choose_booking_slot(page,0,'morning','#booking-dates');dates.nth(1).fill(smoke.iso(3));smoke.choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change')
 if mobile:
  expect(cta).to_contain_text('До отримання');cta.click()
 delivery=page.locator('#booking-extras .booking-choice-row button',has_text='Доставка');delivery.click()
 field=page.locator('.booking-delivery-address');address=field.locator('input:not([data-vac-address-detail])');detail=field.locator('input[data-vac-address-detail]')
 box=field.locator('.vx-neighbor-estimate');button=box.locator('button');status=box.locator('[role=status]')
 def put(addr):
  address.fill(addr);address.blur();expect(address).to_have_value(addr)
 def tap_estimate():
  if mobile:button.tap()
  else:button.click()
 def assert_unoccluded():
  # Do not scroll or focus any result element: the user action alone must
  # expose every text line, including its edges, above/below fixed panels.
  if mobile:
   # A native keyboard dismissal has a short settling period. Verify the
   # restored CTA is hit-testable, then measure result and panels together.
   expect(page.locator('html')).not_to_have_class(re.compile(r'\bvac-public-address-keyboard\b'),timeout=2500)
   expect(cta).to_be_visible()
   if width>360:
    page.wait_for_function('''()=>{
     const el=document.querySelector('.booking-mobile-summary button');
     const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
     return r.top>=0&&r.bottom<=window.innerHeight&&el.contains(hit);
    }''',timeout=1500)
   # 320 uses the normal-flow CTA; later the genuine user step still clicks
   # it. Its being below the viewport here is intentional (PUBVIS-005).
  page.wait_for_function('''()=> {
    const status=document.querySelector('.vx-neighbor-estimate [role=status]');
    if(!status||status.hidden)return false;
    // The explicit reveal is scheduled through RAF and can complete after
    // all text children fit. Require the same whole-card geometry and edge
    // hit targets within the original 2s readiness deadline as well.
    const card=status.closest('.vx-neighbor-estimate');
    if(!card)return false;
    const r=card.getBoundingClientRect();
    if(r.top<0||r.bottom>window.innerHeight||!r.width||!r.height)return false;
    const edgePoints=[[r.left+r.width/2,r.top+3],[r.left+r.width/2,r.bottom-3],
      [r.left+3,r.top+r.height/2],[r.right-3,r.top+r.height/2]];
    if(!edgePoints.every(([x,y])=>card.contains(document.elementFromPoint(x,y))))return false;
    return [...status.children].filter(el=>el.textContent.trim()).every(el=>{
      const rect=el.getBoundingClientRect();
      if(!rect.width||!rect.height||rect.top<0||rect.bottom>window.innerHeight)return false;
      const points=[[rect.left+2,rect.top+2],[rect.left+2,rect.bottom-2],
        [rect.right-2,rect.top+2],[rect.right-2,rect.bottom-2],[rect.left+rect.width/2,rect.top+rect.height/2]];
      return points.every(([x,y])=>el.contains(document.elementFromPoint(x,y)));
    });
  }''',timeout=2000)
  # Verify the entire visible result card, not just a title at one point.
  geometry=status.evaluate('''el=>{
    const card=el.closest('.vx-neighbor-estimate'),r=card.getBoundingClientRect();
    // Mid-edge points are inside the 12px rounded border. Corners at 3px
    // are outside its hit area by design and would falsely report overlap.
    const edgeHits=[[r.left+r.width/2,r.top+3],[r.left+r.width/2,r.bottom-3],
      [r.left+3,r.top+r.height/2],[r.right-3,r.top+r.height/2]]
      .map(([x,y])=>card.contains(document.elementFromPoint(x,y)));
    return {top:r.top,bottom:r.bottom,height:window.innerHeight,edgeHits};
  }''')
  assert geometry['top']>=0 and geometry['bottom']<=geometry['height'] and all(geometry['edgeHits']),geometry
 def assert_pending():
  meta=page.evaluate('window.__VAC_DELIVERY_META__()');assert meta['verified'] is False and all(meta.get(k) is None for k in ('routeKm','lat','lon')),meta
  quote=page.evaluate('window.__VAC_DELIVERY_ZONE_PREVIEW__()');assert quote['quoteRequired'] is True and quote['amount'] is None,quote
  expect(page.locator('.booking-summary-total strong')).to_have_text('—')
  expect(delivery).to_contain_text('за погодженням')
 put('пров. Тестовий 123');expect(box).to_have_count(0);assert not hints
 if mobile:
  address.fill(baseaddress);expect(address).to_be_focused()
 else:put(baseaddress)
 expect(button).to_be_visible()
 if mobile:page.wait_for_function('()=>window.__VAC_STREET_ESTIMATE_AVAILABLE__()')
 assert not hints;tap_estimate()
 expect(status).to_contain_text('ОРІЄНТИР ЗА ВУЛИЦЕЮ');expect(status).to_contain_text('будинок не підтверджено');expect(status).to_contain_text('6,2–7,7 км');expect(status).to_contain_text('350 грн');expect(status).to_contain_text('175 грн');expect(status).to_contain_text('менеджер підтвердить');assert_pending();assert_unoccluded()
 page.screenshot(path=str(out/f'{engine}-{width}-booking-estimate.png'))
 assert len(hints)==1 and hints[0]['q']==baseaddress
 put('Полтава, пров. Тестовий, 124');expect(button).to_be_visible();expect(status).to_be_hidden();tap_estimate();expect(status).to_contain_text('За погодженням');expect(status).not_to_contain_text('грн');expect(status).to_contain_text('Межі тарифу перевищено');assert_pending();assert_unoccluded()
 put('Полтава, пров. Тестовий, 125');tap_estimate();expect(button).to_be_disabled();page.wait_for_timeout(100);assert len(held)==1
 put('Полтава, пров. Тестовий, 126')
 try:held.pop().fulfill(json={'estimate':{'kind':'street_estimate_only','distanceMinKm':6.2,'distanceMaxKm':7.7}},headers=headers)
 except Exception:pass
 expect(status).to_be_hidden();tap_estimate();expect(status).to_have_text(re.compile('Орієнтовна вартість недоступна'));assert_pending();assert_unoccluded()
 # Return to the useful estimate and complete real form with separate detail.
 put(baseaddress);tap_estimate();expect(status).to_contain_text('350 грн');assert_pending();assert_unoccluded()
 if not mobile:
  assert not creates and not forbidden and not errors and len(hints)==5,(creates,forbidden,errors,hints)
  print('PASS',engine,width,'unoccluded one-click result, range, explicit call, stale/null, verified false, no writes',flush=True);c.close();return
 detail.fill('Тестовий під’їзд');detail.press('Enter');expect(detail).not_to_be_focused()
 expect(cta).to_contain_text('До контактів');cta.click();expect(page.locator('#booking-contact')).to_have_class(re.compile(r'\bis-vx-active\b'))
 inputs=page.locator('#booking-contact .booking-contact-grid input');inputs.nth(0).fill('Тестовий клієнт');inputs.nth(1).fill('+380951111111');inputs.nth(1).press('Enter')
 page.locator('#booking-contact .booking-consent:not(.vx-marketing-consent) > input').check()
 expect(cta).to_be_enabled();expect(cta).to_have_attribute('type','submit');cta.click()
 page.wait_for_timeout(500);assert len(creates)==1,creates
 sent=creates[0];assert sent['deliveryAddress']==baseaddress and sent['deliveryAddressVerified'] is False and sent['deliveryAddressDetail']=='Тестовий під’їзд'
 assert sent['deliveryQuoteAcceptance']=={'policyVersion':2,'address':baseaddress,'amount':None,'revision':'fixture-r3'},sent['deliveryQuoteAcceptance']
 assert all(k not in sent or sent[k] is None for k in ('deliveryRouteKm','deliveryLat','deliveryLon','quote_id','quoteId','deliveryQuoteId','estimate'))
 assert not forbidden and not errors,(forbidden,errors)
 assert len(hints)==5,len(hints);print('PASS',engine,width,'booking hint only, range, explicit call, stale/null, verified false, actual create payload pending',flush=True);c.close()

def exercise_delivery(browser,p,base,engine,width,out):
 mobile=width<=620
 options={k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'} if mobile else {}
 c=browser.new_context(**{**options,'viewport':{'width':width,'height':894 if mobile else 960},'device_scale_factor':1,'service_workers':'block'})
 config=json.loads((ROOT/'config/vacleaner.json').read_text());fallback=smoke.make_api_handler(config)
 policy={**config['deliveryZonesV2'],'revision':'fixture-street'}
 estimates=[];forbidden=[];errors=[]
 headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}
 def api(r):
  req=r.request
  if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
  body=req.post_data_json if req.post_data else {};action=(body or {}).get('action')
  if 'vacleaner-settings' in req.url:return r.fulfill(json={'deliveryPolicy':policy,'deliveryPricing':config['deliveryPricing'],'settingsScope':'public','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
  if 'vacleaner-address-v1' in req.url:
   if action=='neighbor_estimate':
    assert set(body)=={'action','q','publicLookup'} and body['publicLookup'] is True
    estimates.append(body.copy())
    low,high=(13.1,15.1) if body['q'].endswith('124') else (4.4,6.5)
    return r.fulfill(json={'estimate':{'kind':'street_estimate_only','distanceMinKm':low,'distanceMaxKm':high}},headers=headers)
   return r.fulfill(json={'suggestions':[],'streetEstimateAvailable':True},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action in ('delivery_quote','create'):
   forbidden.append(action);return r.abort()
  return fallback(r)
 smoke.install_routes(c,base,api);page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base+'/dostavka/',wait_until='networkidle')
 address=page.locator('#delivery-check-address');calculate=page.locator('#delivery-check button[type=submit]');status=page.locator('#delivery-check-status')
 expect(address).to_be_visible()
 address.fill('Полтава, Театральна 123')
 page.wait_for_function('()=>window.__VAC_STREET_ESTIMATE_AVAILABLE__()')
 address.blur()
 assert not estimates
 calculate.click()
 expect(status).to_have_attribute('data-state','estimate_only')
 expect(status).to_contain_text('ОРІЄНТИР ЗА ВУЛИЦЕЮ')
 expect(status).to_contain_text('будинок не підтверджено')
 expect(status).to_contain_text('300–350 грн');expect(status).to_contain_text('150–175 грн')
 assert status.get_attribute('data-zone') is None
 assert not page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().verified')
 status.screenshot(path=str(out/f'{engine}-{width}-delivery-street-estimate.png'))
 address.fill('Полтава, Хрестовоздвиженська 124');address.blur()
 calculate.click()
 expect(status).to_have_attribute('data-state','estimate_only')
 expect(status).to_contain_text('За погодженням');expect(status).not_to_contain_text('грн');expect(status).to_contain_text('Межі тарифу перевищено')
 assert status.get_attribute('data-zone') is None
 assert not page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().verified')
 assert len(estimates)==2 and not forbidden and not errors,(estimates,forbidden,errors)
 print('PASS',engine,width,'calculator explicit street-range/over-boundary, no verified quote or write',flush=True)
 c.close()

if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--browser',choices=['chromium','webkit'],required=True);a.add_argument('--root',required=True);a.add_argument('--artifacts',type=Path,required=True);a.add_argument('--widths',default='320,402,440,1440');args=a.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 with pages_server(Path(args.root).resolve()) as base,sync_playwright() as p:
  opts={'headless':True}
  if args.browser=='chromium':opts.update(args=['--no-sandbox'])
  executable=os.environ.get('PLAYWRIGHT_'+args.browser.upper()+'_EXECUTABLE')
  if executable:opts['executable_path']=executable
  b=getattr(p,args.browser).launch(**opts)
  for width in map(int,args.widths.split(',')):
   exercise_delivery(b,p,base,args.browser,width,args.artifacts)
   exercise(b,p,base,args.browser,width,args.artifacts)
  b.close()
