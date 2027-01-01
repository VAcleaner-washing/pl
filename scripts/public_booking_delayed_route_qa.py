#!/usr/bin/env python3
"""Actual built booking UI, delayed route/availability and stale address protection."""
import argparse,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server
ROOT=Path(__file__).resolve().parents[1]
def handoff(browser,base,cfg,policy,args,success):
 c=browser.new_context(viewport={'width':402,'height':874},has_touch=True,is_mobile=True,service_workers='block')
 address='Полтава, вулиця Тестова, 123';route_calls=[];held=[];estimates=[];forbidden=[];errors=[]
 headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
 fallback=smoke.make_api_handler(cfg)
 def api(r):
  req=r.request
  if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
  body=req.post_data_json if req.post_data else {};action=body.get('action')
  if 'vacleaner-settings' in req.url:return r.fulfill(json={'deliveryPolicy':policy,'deliveryPricing':cfg['deliveryPricing'],'catalog':cfg['catalog'],'depositRules':cfg['depositRules'],'slots':cfg['slots'],'settingsScope':'public'},headers=headers)
  if 'vacleaner-address-v1' in req.url:return r.fulfill(json={'suggestions':[{'label':'Тестова, 123','address':address,'street':'вулиця Тестова','settlement':'Полтава','houseNumber':'123','lat':49.55,'lon':34.55,'meta':'Полтава'}]},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':
   route_calls.append(body['deliveryAddress'])
   if len(route_calls)>1:held.append(r);return
   return r.fulfill(json={'deliveryQuote':{'routeKm':4.7,'amount':300,'zone':'lime','quoteRequired':False}},headers=headers)
  if 'vacleaner-booking-v5' in req.url and action=='availability':
   if body.get('fulfillment')=='delivery' and body.get('deliveryAddress')==address:estimates.append(body)
   delivery=body.get('fulfillment')=='delivery';ready=body.get('deliveryAddressVerified') and body.get('deliveryRouteKm')==4.7
   fee=300 if delivery and ready else None if delivery else 0
   return r.fulfill(json={'available':True,'remaining':{'puzzi':2},'estimate':{'baseAmount':700,'baseBeforeDiscount':700,'extrasAmount':0,'deliveryAmount':fee,'totalAmount':None if fee is None else 700+fee,'rentalDays':1,'prepaymentAmount':200,'depositAmount':1000,'storyGiftEligible':True,'deliveryPolicyVersion':2,'deliveryTariffRevision':'route-test','deliveryQuoteRequired':delivery and not ready,'deliveryQuotePending':delivery and not ready,'deliveryDistanceKm':4.7 if ready else None,'deliveryZone':'lime' if ready else None}},headers=headers)
  if action=='create':forbidden.append(action);return r.abort()
  return fallback(r)
 smoke.install_routes(c,base,api);page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base+'/dostavka/',wait_until='networkidle');field=page.locator('#delivery-check-address');field.fill('Тестова 123')
 option=page.locator('.vac-address-list[role="listbox"] [role=option]');expect(option).to_have_count(1);expect(option).to_be_visible();option.tap()
 page.locator('#delivery-check button[type=submit]').click();expect(page.locator('#delivery-check-status')).to_have_attribute('data-state','confirmed')
 page.locator('.delivery-book-address').click();page.wait_for_url(base+'/bronuvannia/')
 task=page.locator('[data-vx-task="mattress"]');expect(task).to_be_visible(timeout=12000);task.click()
 prod=page.locator('.booking-products button[data-product-code="puzzi_jimmy"]');expect(prod).to_be_visible();prod.click()
 cta=page.locator('.booking-mobile-summary > button');cta.click();expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','1')
 dates=page.locator('#booking-dates input[type=date]');dates.nth(0).fill(smoke.iso(2));smoke.choose_booking_slot(page,0,'morning','#booking-dates');dates.nth(1).fill(smoke.iso(3));smoke.choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change')
 expect(cta).to_contain_text('До отримання',timeout=12000);cta.click();expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','2')
 page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').click()
 expect(page.locator('.booking-delivery-address input:not([data-vac-address-detail])')).to_have_value(address)
 for _ in range(80):
  if held:break
  page.wait_for_timeout(50)
 assert len(held)==1;page.wait_for_timeout(1200)
 meta=page.evaluate('window.__VAC_DELIVERY_META__()');assert meta['pending'] and not meta['verified'],meta
 assert not estimates,estimates
 held[0].fulfill(status=200 if success else 503,json={'deliveryQuote':{'routeKm':4.7,'amount':300,'zone':'lime','quoteRequired':False}} if success else {'error':'route_unavailable'},headers=headers)
 expect(page.locator('.booking-mobile-summary')).to_be_visible(timeout=12000)
 if success:
  expect(page.locator('.vx-address-price')).to_contain_text('300 грн',timeout=12000)
  expect(page.locator('.vx-total-trigger strong')).to_have_text(re.compile(r'1\s000\sгрн'),timeout=12000)
 else:
  expect(page.locator('.vx-address-price')).to_contain_text('Менеджер погодить тариф',timeout=12000)
  expect(page.locator('.vx-total-trigger strong')).to_have_text('—')
 for _ in range(80):
  if estimates:break
  page.wait_for_timeout(50)
 assert len(estimates)==1 and bool(estimates[0]['deliveryAddressVerified'])==success and (estimates[0].get('deliveryRouteKm')==4.7)==success,estimates
 assert route_calls==[address,address] and not forbidden and not errors,(route_calls,forbidden,errors)
 assert page.evaluate("sessionStorage.getItem('vacleaner_delivery_handoff_v1')") is None
 print('HANDOFF',args.browser,'SUCCESS' if success else 'MANUAL',estimates[0]['deliveryAddressVerified'],page.locator('.booking-mobile-summary').inner_text(),flush=True)
 page.screenshot(path=args.artifacts/f'{args.browser}-handoff-{"ok" if success else "manual"}.png')
 c.close()

def main():
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);p.add_argument('--browser',choices=['chromium','webkit'],required=True);p.add_argument('--artifacts',type=Path,required=True);p.add_argument('--baseline',action='store_true');args=p.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 cfg=json.loads((ROOT/'config/vacleaner.json').read_text());policy={**cfg['deliveryZonesV2'],'revision':'route-test'}
 with pages_server(args.root.resolve()) as base,sync_playwright() as pw:
  browser=getattr(pw,args.browser).launch(**({'executable_path':os.environ['PLAYWRIGHT_CHROMIUM_EXECUTABLE']} if args.browser=='chromium' and os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE') else {}))
  c=browser.new_context(viewport={'width':402,'height':874},has_touch=True,is_mobile=True,service_workers='block')
  route_replies=[];requests=[];errors=[];forbidden=[];fallback=smoke.make_api_handler(cfg)
  headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
  def api(r):
   req=r.request
   if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
   body=req.post_data_json if req.post_data else {};action=body.get('action')
   if 'vacleaner-settings' in req.url:return r.fulfill(json={'deliveryPolicy':policy,'deliveryPricing':cfg['deliveryPricing'],'catalog':cfg['catalog'],'depositRules':cfg['depositRules'],'slots':cfg['slots'],'settingsScope':'public'},headers=headers)
   if 'vacleaner-address-v1' in req.url:
    q=body.get('q','');house=next((x for x in ('123','124','125','126','127','128','129','130','131','132') if q.endswith(x)),'')
    suggestions=[{'label':'Тестова, '+house,'address':'Полтава, вулиця Тестова, '+house,'street':'вулиця Тестова','settlement':'Полтава','houseNumber':house,'lat':49.55,'lon':34.55,'meta':'Полтава'}] if house else []
    return r.fulfill(json={'suggestions':suggestions},headers=headers)
   if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':
    route_replies.append((r,body['deliveryAddress']));return
   if 'vacleaner-booking-v5' in req.url and action=='availability':
    requests.append(body)
    delivery=body.get('fulfillment')=='delivery';ready=body.get('deliveryAddressVerified') and body.get('deliveryRouteKm')==4.7
    fee=300 if delivery and ready else None if delivery else 0
    days=(2 if body.get('returnDate')==smoke.iso(4) else 1)+(1 if body.get('returnWindow')=='evening' else 0);base=(700 if body.get('productCode')=='puzzi_jimmy' else 500)*days;discount=base//10 if body.get('promoCode')=='TEST10' else 0;promo={'valid':True,'applied':True,'code':'TEST10'} if discount else None;extras_amount=100*len(body.get('extras',[]))
    return r.fulfill(json={'available':True,'remaining':{'puzzi':2,'jimmy':2},'estimate':{'baseAmount':base-discount,'baseBeforeDiscount':base,'promo':promo,'promoDiscountAmount':discount,'discountAmount':discount,'loyaltyDiscountAmount':0,'extrasAmount':extras_amount,'deliveryAmount':fee,'totalAmount':None if fee is None else base-discount+fee+extras_amount,'rentalDays':days,'prepaymentAmount':200,'depositAmount':1000,'storyGiftEligible':True,'deliveryPolicyVersion':2,'deliveryTariffRevision':'route-test','deliveryQuoteRequired':delivery and not ready,'deliveryQuotePending':delivery and not ready,'deliveryDistanceKm':4.7 if ready else None,'deliveryZone':'lime' if ready else None}},headers=headers)
   if 'vacleaner-booking-v5' in req.url and action=='create':forbidden.append(action);return r.abort()
   return fallback(r)
  smoke.install_routes(c,base,api);page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
  page.goto(base+'/bronuvannia/',wait_until='networkidle')
  expect(page.locator('#booking-products')).to_have_attribute('data-vx-smart-bound','1',timeout=12000)
  task=page.locator('[data-vx-task="mattress"]');expect(task).to_be_visible();task.click()
  prod=page.locator('.booking-products button[data-product-code="puzzi_jimmy"]');expect(prod).to_be_visible();prod.click()
  cta=page.locator('.booking-mobile-summary > button');cta.tap()
  expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','1')
  dates=page.locator('#booking-dates input[type=date]');dates.nth(0).fill(smoke.iso(2));smoke.choose_booking_slot(page,0,'morning','#booking-dates');dates.nth(1).fill(smoke.iso(3));smoke.choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change')
  expect(cta).to_contain_text('До отримання',timeout=12000);cta.tap();expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','2')
  page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').tap()
  field=page.locator('.booking-delivery-address input:not([data-vac-address-detail])');expect(field).to_be_visible()
  def choose(house):
   field.scroll_into_view_if_needed();field.fill('Тестова '+house);opt=page.locator('.vac-address-list [role=option]');expect(opt).to_have_count(1);expect(opt).to_be_visible();opt.tap()
   expect(field).to_have_value('Полтава, вулиця Тестова, '+house)
   for _ in range(80):
    if route_replies and route_replies[-1][1].endswith(house):break
    page.wait_for_timeout(50)
   assert route_replies[-1][1].endswith(house)
  def matching(house):return [p for p in requests if p.get('fulfillment')=='delivery' and p.get('deliveryAddress','')=='Полтава, вулиця Тестова, '+house]
  def release(house,success=True,stale=False):
   r,_=next((r,a) for r,a in route_replies if a.endswith(house))
   try:r.fulfill(status=200 if success else 503,json={'deliveryQuote':{'routeKm':4.7,'amount':300,'zone':'lime','quoteRequired':False}} if success else {'error':'route_unavailable'},headers=headers)
   except Exception:
    if success and not stale:raise
  def snapshot():
   return page.evaluate("""()=>({meta:window.__VAC_DELIVERY_META__?.(),label:document.querySelector('.vx-address-price')?.innerText,summary:document.querySelector('.booking-mobile-summary')?.innerText,analytics:window.__VAC_DELIVERY_ANALYTICS_QUOTE__?.()})""")
  choose('123');page.wait_for_timeout(1200)
  if not args.baseline:
   # Entrance details are a separate injected field, not price identity.
   # Typing must not cancel the already-held canonical request.
   detail=page.locator('[data-vac-address-detail]');expect(detail).to_be_visible();detail.fill('2 під’їзд');detail.blur();dates.nth(1).dispatch_event('change') # unchanged price input must keep sole held request
   stale_body={**requests[-1],'action':'availability','fulfillment':'delivery','deliveryAddress':'Полтава, вулиця Тестова, 999'}
   stale_status=page.evaluate("async body=>(await fetch('https://yweluzclearwrazdkahu.supabase.co/functions/v1/vacleaner-booking-v5',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).status",stale_body)
   assert stale_status==409 and not matching('999')
  print('HELD',args.browser,matching('123'),snapshot(),flush=True)
  if args.baseline:assert len(matching('123'))>=1 and not matching('123')[-1].get('deliveryRouteKm')
  else:assert not matching('123'),'availability sent before route verification'
  expect(page.locator('.vx-total-trigger strong')).to_have_text('—')
  release('123');expect(page.locator('.vx-address-price')).to_contain_text('300 грн',timeout=10000)
  expect(page.locator('.booking-mobile-summary')).to_be_visible(timeout=10000)
  if args.baseline:
   page.wait_for_timeout(1200);print('BASELINE REPRO',matching('123'),snapshot(),flush=True)
   expect(page.locator('.vx-total-trigger strong')).to_have_text('—');assert not any(r.get('deliveryRouteKm')==4.7 for r in matching('123'))
   page.screenshot(path=args.artifacts/f'{args.browser}-baseline-stuck.png');c.close();browser.close();return
  expect(page.locator('.vx-total-trigger strong')).to_have_text(re.compile(r'1\s000\sгрн'),timeout=12000)
  assert len(matching('123'))==1 and matching('123')[0]['deliveryRouteKm']==4.7 and matching('123')[0]['deliveryAddressDetail']=='2 під’їзд'
  print('RECOVERED',args.browser,snapshot(),flush=True)
  page.screenshot(path=args.artifacts/f'{args.browser}-confirmed.png')
  choose('124');page.wait_for_timeout(700);assert not matching('124')
  choose('125');page.wait_for_timeout(700);assert not matching('125')
  release('124',True,stale=True);assert not matching('124')
  release('125',False)
  expect(page.locator('.vx-total-trigger strong')).to_have_text('—')
  expect(page.locator('.vx-address-price')).to_contain_text('Менеджер погодить тариф',timeout=12000)
  for _ in range(80):
   if matching('125'):break
   page.wait_for_timeout(50)
  assert len(matching('125'))==1 and not matching('125')[0].get('deliveryRouteKm')
  assert not matching('124')
  print('FAILED/STALE SAFE',args.browser,snapshot(),flush=True)
  # Promo update while selected house is still calculating. Only the latest
  # React request may use the resulting route, with the actual server discount.
  choose('126');page.wait_for_timeout(700);assert not matching('126')
  page.evaluate('''()=>{window.qaAccepted=[];document.addEventListener('vacleaner:delivery-estimate',()=>window.qaAccepted.push(document.querySelector('.booking-summary-total strong')?.textContent))}''')
  expect(cta).to_contain_text('До контактів');cta.tap()
  expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','3')
  toggle=page.locator('.vx-promo-toggle');expect(toggle).to_be_visible()
  toggle.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
  page.wait_for_function("el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}",arg=toggle.element_handle(),timeout=5000)
  toggle.click();expect(toggle).to_have_attribute('aria-expanded','true')
  promo=page.locator('.vx-promo-body input');expect(promo).to_be_visible();promo.fill('TEST10');promo.blur()
  assert not matching('126')
  release('126');expect(page.locator('.vx-total-trigger strong')).to_have_text('930 грн',timeout=12000)
  assert len(matching('126'))==1 and matching('126')[0]['promoCode']=='TEST10' and matching('126')[0]['deliveryRouteKm']==4.7,matching('126')
  assert all(str(x).replace('\u00a0','').replace(' ','') in ('930грн','—') for x in page.evaluate('window.qaAccepted')),page.evaluate('window.qaAccepted')
  print('LATEST PROMO',args.browser,snapshot(),flush=True)
  # Dates and basket amount change before the route settles: no current
  # approval from the old stay, no duplicate availability request.
  page.locator('.booking-progress button').nth(2).tap()
  expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','2')
  choose('127');page.wait_for_timeout(700);assert not matching('127')
  page.evaluate('window.qaAccepted=[]')
  page.locator('.booking-progress button').nth(1).tap()
  expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','1')
  dates.nth(1).fill(smoke.iso(4));dates.nth(1).dispatch_event('change')
  assert not matching('127')
  release('127');expect(page.locator('.booking-progress button').nth(1)).to_have_class(re.compile(r'\bis-complete\b'),timeout=12000);page.locator('.booking-progress button').nth(2).tap()
  expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','2')
  expect(page.locator('.vx-total-trigger strong')).to_have_text(re.compile(r'1\s560\sгрн'),timeout=12000)
  assert len(matching('127'))==1 and matching('127')[0]['returnDate']==smoke.iso(4) and matching('127')[0]['promoCode']=='TEST10' and matching('127')[0]['deliveryRouteKm']==4.7,matching('127')
  assert all(str(x).replace('\u00a0','').replace(' ','') in ('1560грн','—') for x in page.evaluate('window.qaAccepted')),page.evaluate('window.qaAccepted')
  print('LATEST DATES',args.browser,snapshot(),flush=True)
  # Underlying route request reaches its real 16s abort deadline. No price
  # fabricated and the pending availability resolves to a manual quote.
  choose('128')
  page.wait_for_function("window.__VAC_DELIVERY_META__?.().pending===false",timeout=22000)
  for _ in range(80):
   if matching('128'):break
   page.wait_for_timeout(50)
  assert len(matching('128'))==1 and not matching('128')[0].get('deliveryRouteKm'),matching('128')
  expect(page.locator('.vx-total-trigger strong')).to_have_text('—')
  expect(page.locator('.vx-address-price')).to_contain_text('Менеджер погодить тариф')
  print('ROUTE TIMEOUT SAFE',args.browser,snapshot(),flush=True)
  release('128',False,stale=True) # drain aborted intercept after real deadline
  # The same immediate-release race applies to an actual extra, return slot,
  # and product choice. Only the latest price-affecting control state may send.
  choose('129');page.wait_for_timeout(600);assert not matching('129')
  extra=page.locator('#booking-extras label[data-extra-code] input[type="checkbox"]:visible').first;expect(extra).to_be_visible()
  extra_code=extra.evaluate('e=>e.closest("label").dataset.extraCode')
  extra.check();page.wait_for_timeout(450);assert not matching('129');extra.uncheck();page.wait_for_timeout(450);assert not matching('129');extra.check();release('129')
  expect(page.locator('.vx-total-trigger strong')).to_have_text(re.compile(r'1\s660\sгрн'),timeout=12000)
  assert len(matching('129'))==1 and {'code':extra_code,'quantity':1} in matching('129')[0]['extras'],matching('129')
  print('LATEST EXTRAS',args.browser,extra_code,flush=True)
  extra.uncheck();expect(page.locator('.vx-total-trigger strong')).to_have_text(re.compile(r'1\s560\sгрн'),timeout=12000)
  extra.check();expect(page.locator('.vx-total-trigger strong')).to_have_text(re.compile(r'1\s660\sгрн'),timeout=12000)
  assert len(matching('129'))==3 and matching('129')[1]['extras']==[] and {'code':extra_code,'quantity':1} in matching('129')[2]['extras']
  choose('130');page.wait_for_timeout(600);assert not matching('130')
  page.locator('.booking-progress button').nth(1).click()
  expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','1')
  smoke.choose_booking_slot(page,1,'evening','#booking-dates');release('130')
  expect(page.locator('.booking-progress button').nth(1)).to_have_class(re.compile(r'\bis-complete\b'),timeout=12000);page.locator('.booking-progress button').nth(2).click()
  expect(page.locator('.vx-total-trigger strong')).to_have_text(re.compile(r'2\s290\sгрн'),timeout=12000)
  assert len(matching('130'))==1 and matching('130')[0]['returnWindow']=='evening',matching('130')
  print('LATEST SLOT',args.browser,flush=True)
  # Direct fulfillment change while a confirmed period is already selected.
  choose('132');page.wait_for_timeout(600);assert not matching('132')
  page.locator('#booking-extras .booking-choice-row button',has_text='Самовивіз').click();release('132',True,stale=True)
  expect(page.locator('.booking-delivery-address')).not_to_be_visible();page.wait_for_timeout(600);assert not matching('132')
  expect(page.locator('#booking-extras .booking-choice-row button.is-selected')).to_contain_text('Самовивіз')
  assert requests[-1]['fulfillment']=='pickup' and not requests[-1].get('deliveryRouteKm'),requests[-1]
  print('PICKUP SUPERSESSION',args.browser,flush=True)
  page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').click();expect(field).to_be_visible()
  choose('131');page.wait_for_timeout(600);assert not matching('131')
  page.locator('.booking-progress button').nth(0).click()
  expect(page.locator('.booking-form')).to_have_attribute('data-vx-active-step','0')
  other=page.locator('.booking-products button[data-product-code]:not([data-product-code="puzzi_jimmy"]):visible').first
  expect(other).to_be_visible();other_code=other.get_attribute('data-product-code');other.click();release('131',True,stale=True)
  # Product change can filter selected extras or reset dates; allow the UI's
  # actual new basket only, never the previous product's request.
  for _ in range(100):
   if matching('131'):break
   page.wait_for_timeout(50)
  assert len(matching('131'))==1 and matching('131')[0]['productCode']==other_code,matching('131')
  print('LATEST PRODUCT',args.browser,other_code,matching('131'),flush=True)
  assert not errors and not forbidden,(errors,forbidden)
  c.close()
  for success in (True,False):handoff(browser,base,cfg,policy,args,success)
  browser.close()
if __name__=='__main__':main()
