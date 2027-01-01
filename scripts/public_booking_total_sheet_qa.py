"""Actual isolated public booking path, no real submits. Covers address quote,
mobile itemized summary and controls, responsive desktop parity, and typing."""
import argparse,json,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server
from modal_keyboard_qa import KEYBOARD_FIXTURE
ROOT=Path(__file__).resolve().parents[1]
def main():
 p=argparse.ArgumentParser();p.add_argument('--browser',required=True,choices=['chromium','webkit']);p.add_argument('--root',default='dist');p.add_argument('--artifacts',required=True,type=Path);p.add_argument('--widths',default='320,390,402,440,1440');p.add_argument('--tariff-race',action='store_true');p.add_argument('--embedded-keyboard',action='store_true');p.add_argument('--contacts-promo',action='store_true');args=p.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 config=json.loads((ROOT/'config/vacleaner.json').read_text());street='Кузьми Скрябіна' if args.embedded_keyboard else 'Зіньківська'
 with pages_server(Path(args.root).resolve()) as base,sync_playwright() as pw:
  browser=getattr(pw,args.browser).launch()
  for width in map(int,args.widths.split(',')):
   mobile=width<=620
   c=browser.new_context(viewport={'width':width,'height':874 if mobile else 1000},service_workers='block',is_mobile=mobile,has_touch=mobile,device_scale_factor=1)
   c.add_init_script(KEYBOARD_FIXTURE)
   requests=[];errors=[];forbidden=[];held=[];promo_held=[];promo_hold=[False];phase=['missing' if args.tariff_race else 'normal'];fresh=[False]
   fallback=smoke.make_api_handler(config)
   def api(r):
    req=r.request;headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}
    if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
    try:payload=req.post_data_json or {}
    except:payload={}
    action=payload.get('action');requests.append((req.url,payload))
    if 'vacleaner-settings' in req.url:
     zones=[{**z,'amount':400} if fresh[0] and z['id']=='yellow' else z for z in config['deliveryZonesV2']['zones']]
     return r.fulfill(json={'deliveryPolicy':{**config['deliveryZonesV2'],'zones':zones,'revision':'test-2' if fresh[0] else 'test'},'deliveryPricing':config['deliveryPricing'],'settingsScope':'public','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
    if 'vacleaner-address-v1' in req.url:
     q=payload.get('q','')
     if 'Невідома' in q:return r.fulfill(json={'suggestions':[],'providerUnavailable':True},headers=headers)
     house='8' if re.search(r'\b8\s*$',q) else ''
     return r.fulfill(json={'suggestions':[{'label':street+' вулиця'+(', '+house if house else ' · Полтава'),'address':'Полтава, '+street+' вулиця'+(', '+house if house else ' '),'meta':'Полтава · точний будинок' if house else 'Вулиця · додайте номер будинку','street':street+' вулиця','houseNumber':house,'settlement':'Полтава','lat':49.5 if house else None,'lon':34.5 if house else None,'provider':'osm_local_index' if house else 'osm_local_street_index'}]},headers=headers)
    if 'vacleaner-booking-v5' in req.url:
     if action=='delivery_quote':return r.fulfill(json={'deliveryQuote':{'routeKm':6.4,'amount':350,'zone':'yellow','quoteRequired':False}},headers=headers)
     if action=='availability':
      code=payload.get('promoCode','');amount=720 if args.contacts_promo and code=='TEST10' else 800;promo=({'valid':True,'applied':True,'code':'TEST10'} if code=='TEST10' else {'valid':False,'applied':False,'code':code} if code=='INVALID' else None) if args.contacts_promo else None;delivery=payload.get('fulfillment')=='delivery';ready=payload.get('deliveryAddressVerified') and payload.get('deliveryRouteKm')==6.4
      if delivery and ready and phase[0]=='hold':held.append(r);return
      missing=delivery and (not ready or phase[0]=='missing');fee=None if missing else (400 if phase[0]=='race' else 350) if delivery else 0
      result={'available':True,'remaining':{'puzzi':2,'jimmy':2},'estimate':{'baseAmount':amount,'baseBeforeDiscount':800,'promo':promo,'promoDiscountAmount':80 if promo and promo['valid'] else 0,'loyaltyDiscountAmount':0,'discountAmount':80 if promo and promo['valid'] else 0,'extrasAmount':0,'deliveryAmount':fee,'totalAmount':None if missing else amount+fee,'rentalDays':1,'prepaymentAmount':200,'depositAmount':1000,'storyGiftEligible':True,'deliveryPolicyVersion':2,'deliveryTariffRevision':'test-2' if phase[0]=='race' else 'test','deliveryQuoteRequired':missing}}
      if args.contacts_promo and promo_hold[0] and code in ('TEST10','INVALID'):
       promo_held.append((r,result,headers));return
      return r.fulfill(json=result,headers=headers)
     if action=='loyalty_lookup':return fallback(r)
     forbidden.append(('booking',action));return r.abort()
    return r.abort()
   smoke.install_routes(c,base,api)
   page=c.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
   page.goto(base+'/bronuvannia/',wait_until='networkidle');expect(page.locator('html')).to_have_attribute('data-vacleaner-hydrated','1')
   expect(page.locator('#booking-products')).to_have_attribute('data-vx-smart-bound','1',timeout=12000)
   if mobile and args.contacts_promo:
    for scheme in ('light','dark'):
     page.emulate_media(color_scheme=scheme)
     page.evaluate('scrollTo(0,0)')
     expect(page.locator('html')).to_have_class(re.compile('vx-booking-standalone-mobile'))
     ratios=page.evaluate(r"""()=>{const hero=document.querySelector('.booking-hero');const get=el=>getComputedStyle(el);const rgb=c=>c.match(/[\d.]+/g).slice(0,3).map(Number);const lum=c=>rgb(c).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);const bg=lum(get(hero).backgroundColor);return [hero.querySelector('h1'),hero.querySelector('h1 em'),hero.querySelector('.eyebrow'),hero.querySelector(':scope > p')].map(el=>{const fg=lum(get(el).color);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)})}""")
     assert min(ratios)>=4.5,(scheme,ratios)
     page.screenshot(path=args.artifacts/f'{args.browser}-{width}-hero-{scheme}.png')
    page.emulate_media(color_scheme='light')

   cta=page.locator('.booking-mobile-summary > button')
   def progress(step):
    if not mobile:return
    try:page.wait_for_function("""step=>{const f=document.querySelector('.booking-form'),p=f.querySelector('.booking-progress'),b=p.querySelectorAll('button')[step],h=document.querySelector('.site-header').getBoundingClientRect(),r=p.getBoundingClientRect(),q=b.getBoundingClientRect(),hit=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);return Number(f.dataset.vxActiveStep)===step&&r.top>=h.bottom-1&&r.top<=h.bottom+40&&r.bottom<innerHeight-10&&b.contains(hit)&&document.documentElement.scrollWidth<=innerWidth+1&&[...p.querySelectorAll('button:not(.is-vx-active):not(.is-complete) span')].every(x=>getComputedStyle(x).backgroundColor==='rgba(0, 0, 0, 0)')}""",arg=step,timeout=6500)
    except Exception:
     print('PROGRESS',step,page.evaluate("""()=>{const p=document.querySelector('.booking-progress'),b=p.querySelector('[aria-current=step]'),h=document.querySelector('.site-header'),g=b?.getBoundingClientRect();return {scrollY,innerHeight,hero:document.querySelector('.booking-form').getBoundingClientRect().toJSON(),progress:p.getBoundingClientRect().toJSON(),header:h.getBoundingClientRect().toJSON(),hit:g?document.elementFromPoint(g.left+g.width/2,g.top+g.height/2)?.outerHTML.slice(0,200):null,ancestors:[p,p.parentElement,p.parentElement.parentElement,document.body,document.documentElement].map(el=>[el.tagName,el.className,getComputedStyle(el).position,getComputedStyle(el).overflowX,getComputedStyle(el).overflowY,getComputedStyle(el).top])}}"""),flush=True);raise
   product=page.locator('.booking-products button[data-product-code="puzzi_jimmy"]')
   if not product.is_visible():page.locator('[data-vx-task="mattress"]:visible').click()
   expect(product).to_be_visible();product.scroll_into_view_if_needed();page.screenshot(path=args.artifacts/f'{args.browser}-{width}-01-equipment.png')
   product.click()
   if mobile:cta.click();progress(1)
   dates=page.locator('#booking-dates input[type=date]');dates.nth(0).fill(smoke.iso(2));smoke.choose_booking_slot(page,0,'morning','#booking-dates');dates.nth(1).fill(smoke.iso(3));smoke.choose_booking_slot(page,1,'morning','#booking-dates');dates.nth(1).dispatch_event('change')
   expect(page.locator('.availability-card')).to_have_class(re.compile('available'),timeout=12000)
   if mobile:progress(1)
   page.wait_for_timeout(120);page.screenshot(path=args.artifacts/f'{args.browser}-{width}-02-dates.png')
   if mobile:expect(cta).to_contain_text('До отримання');cta.click();progress(2)
   page.locator('#booking-extras .booking-choice-row button',has_text='Доставка').click()
   a=page.locator('#booking-extras .booking-delivery-address input:not([data-vac-address-detail])');expect(a).to_be_visible()
   a.focus()
   if mobile:
    a.evaluate('el=>window.scrollBy(0,el.getBoundingClientRect().top-225)');page.evaluate("resizeKeyboard(437,46,'resize')")
   o=page.locator('.vac-address-list [role=option]');a.fill(street[:5]);a.fill(street[:8]);a.fill(street);expect(o).to_contain_text(street)
   if mobile:
    a.evaluate('el=>window.scrollBy(0,el.getBoundingClientRect().top-225)');page.evaluate("resizeKeyboard(437,46,'scroll')")
    expect(o).to_be_visible();page.wait_for_timeout(100)
    g=a.evaluate("""el=>{const l=document.querySelector('.vac-address-list'),r=el.getBoundingClientRect(),b=l.getBoundingClientRect();return {top:b.top,bottom:b.bottom,anchor:r.top,hit:l.contains(document.elementFromPoint(b.left+b.width/2,b.top+25))}}""")
    assert g['hit'] and abs(g['anchor']-g['bottom']-6)<3,g
    for _ in range(3):page.evaluate("resizeKeyboard(437,46,'resize')");page.wait_for_timeout(32)
    h=a.evaluate("""el=>{const l=document.querySelector('.vac-address-list'),b=l.getBoundingClientRect(),r=el.getBoundingClientRect();return {top:b.top,bottom:b.bottom,anchor:r.top,hit:l.contains(document.elementFromPoint(b.left+b.width/2,b.top+25))}}""")
    # Safari may finish panning the focused input during viewport events; the
    # suggestion must track the same movement without jumping relative to it.
    assert h['hit'] and abs((g['top']-g['anchor'])-(h['top']-h['anchor']))<2 and abs((g['bottom']-g['anchor'])-(h['bottom']-h['anchor']))<2,(g,h)
    page.screenshot(path=args.artifacts/f'{args.browser}-{width}-03-keyboard.png')
    if args.embedded_keyboard:
     # Physical embedded iPhone: WK may report conflicting offsetTop/pageTop,
     # then report a full height while the focused native accessory is still up.
     # The response already exists; never hide or reparent the options.
     local_list=page.locator('.vac-address-list');dock=page.locator('.booking-mobile-summary')
     def physical_geometry():
      return a.evaluate("""el=>{const l=el.parentElement.querySelector('.vac-address-list'),r=el.getBoundingClientRect(),b=l.getBoundingClientRect();return {local:l.parentElement===el.parentElement,hit:l.contains(document.elementFromPoint(b.left+b.width/2,b.top+25)),gap:Math.min(Math.abs(r.top-b.bottom),Math.abs(b.top-r.bottom)),hidden:l.hidden,count:l.querySelectorAll('[role=option]').length,top:b.top,bottom:b.bottom}}""")
     for cut,offset,label in [(394,670,'offset-conflict'),(274,540,'panned-600'),(0,0,'accessory-stale')]:
      page.evaluate("([cut,offset])=>{Object.defineProperty(visualViewport,'pageTop',{configurable:true,get:()=>scrollY+offset+40});resizeKeyboard(cut,offset,'resize')}",[cut,offset]);page.wait_for_timeout(150)
      expect(o).to_be_visible();expect(dock).to_be_hidden();g2=physical_geometry();assert g2['local'] and g2['hit'] and not g2['hidden'] and g2['count']>=1 and abs(g2['gap']-6)<3,g2
      page.screenshot(path=args.artifacts/f'{args.browser}-{width}-embedded-{label}.png')
     # Simulate no room above: menu may move below but stays anchored and visible.
     a.evaluate("el=>window.scrollBy({top:el.getBoundingClientRect().top-160,behavior:'instant'})");page.evaluate("Object.defineProperty(visualViewport,'pageTop',{configurable:true,get:()=>scrollY});resizeKeyboard(394,0,'scroll')");page.wait_for_timeout(200)
     expect(o).to_be_visible();expect(dock).to_be_hidden();g2=physical_geometry();assert g2['local'] and g2['hit'] and abs(g2['gap']-6)<3,g2
     page.screenshot(path=args.artifacts/f'{args.browser}-{width}-embedded-fallback.png')
     # Refocusing the identical street without typing must restore search results.
     a.blur();page.evaluate("resizeKeyboard(0,0,'resize')");expect(o).not_to_be_visible();expect(dock).to_be_visible()
     a.focus();a.evaluate("el=>window.scrollBy({top:el.getBoundingClientRect().top-225,behavior:'instant'})");page.evaluate("Object.defineProperty(visualViewport,'pageTop',{configurable:true,get:()=>scrollY+46});resizeKeyboard(437,46,'resize')")
     expect(o).to_be_visible();expect(dock).to_be_hidden();assert physical_geometry()['hit'];o.tap();expect(a).to_have_value('Полтава, '+street+' вулиця ');expect(a).to_be_focused();expect(dock).to_be_hidden()
   a.fill(street+' 8');expect(o).to_contain_text(', 8');o.click()
   expect(a).to_have_value('Полтава, '+street+' вулиця, 8')
   expect(page.locator('.vac-address-status')).to_contain_text('Дорожній маршрут підтверджено.')
   if mobile:page.evaluate("resizeKeyboard(0,0,'resize')");assert not page.evaluate('document.activeElement?.hasAttribute("data-vac-address-detail")')
   if args.tariff_race:
    # Server denies the route even though the local road preview exists, then
    # returns a new tariff. No guessed/exact price or stale total while they disagree.
    summary=page.locator('.booking-summary-total strong');expect(summary).to_have_text('—',timeout=10000)
    if mobile:
     price=page.locator('.vx-address-price');expect(price.locator('strong')).to_have_text('—');trigger=page.locator('.vx-total-trigger');expect(trigger.locator('strong')).to_have_text('—');trigger.click();dialog=page.locator('#vx-booking-total-sheet');expect(dialog.locator('.vx-total-breakdown')).to_contain_text('За погодженням');dialog.locator('.vx-total-close').click()
    phase[0]='race';a.fill(street+' 8');expect(o).to_contain_text(', 8');o.click();expect(a).to_have_value('Полтава, '+street+' вулиця, 8')
    expect(page.locator('.booking-choice-row button.is-selected')).to_contain_text('уточнюємо тариф',timeout=10000);expect(summary).to_have_text('—');
    if mobile:
     expect(price.locator('strong')).to_have_text('—');expect(trigger.locator('strong')).to_have_text('—');trigger.click();expect(dialog.locator('.vx-total-breakdown')).to_contain_text('Уточнюємо тариф');expect(dialog.locator('.vx-total-final strong')).to_have_text('—');page.wait_for_timeout(350);page.screenshot(path=args.artifacts/f'{args.browser}-{width}-race-unresolved.png');dialog.locator('.vx-total-close').click()
    assert sum('vacleaner-settings' in x[0] for x in requests)>=2
    # Simulate a second basket estimate while the previous price is known to
    # be disputed and the server's next response is not yet available.
    last=next(x for x in reversed(requests) if x[1].get('action')=='availability' and x[1].get('deliveryAddressVerified'))
    phase[0]='hold';page.evaluate("([url,body])=>{void fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).catch(()=>{})}",[last[0],last[1]])
    for _ in range(20):
     if held:break
     page.wait_for_timeout(50)
    assert held,'expected delayed availability request';page.wait_for_timeout(160)
    expect(summary).to_have_text('—');expect(page.locator('.booking-choice-row button.is-selected')).to_contain_text('уточнюємо тариф')
    if mobile:expect(price.locator('strong')).to_have_text('—');expect(trigger.locator('strong')).to_have_text('—')
    phase[0]='race';held[0].fulfill(json={'available':True,'remaining':{'puzzi':2},'estimate':{'baseAmount':800,'extrasAmount':0,'deliveryAmount':400,'totalAmount':1200,'rentalDays':1,'prepaymentAmount':200,'depositAmount':1000,'storyGiftEligible':True,'deliveryPolicyVersion':2,'deliveryTariffRevision':'test-2','deliveryQuoteRequired':False}},headers={'Access-Control-Allow-Origin':'*'})
    fresh[0]=True;page.evaluate("window.dispatchEvent(new Event('online'))")
    expect(summary).to_have_text(re.compile(r'1\s200\sгрн'),timeout=10000)
    if mobile:
     expect(price).to_contain_text('400 грн');trigger.click();expect(dialog.locator('.vx-total-breakdown')).to_contain_text('400 грн');expect(dialog.locator('.vx-total-final strong')).to_have_text(re.compile(r'1\s200\sгрн'));page.wait_for_timeout(350);page.screenshot(path=args.artifacts/f'{args.browser}-{width}-race-recovered.png');dialog.locator('.vx-total-close').click()
    assert not forbidden and not errors and not any(x[1].get('action')=='create' for x in requests),(forbidden,errors)
    c.close();print('PASS',args.browser,width,'server route absent, tariff mismatch unresolved, settings refresh recovered exact server amount',flush=True);continue
   if mobile:
    price=page.locator('.vx-address-price');expect(price).to_contain_text('350 грн')
    assert price.evaluate("""e=>{const detail=e.parentElement.querySelector('.vac-address-details');return e.getBoundingClientRect().bottom<=detail.getBoundingClientRect().top}""")
    a.evaluate("e=>e.scrollIntoView({block:'center'})");page.wait_for_timeout(160);page.screenshot(path=args.artifacts/f'{args.browser}-{width}-04-address-price.png')
    trigger=page.locator('.vx-total-trigger');expect(trigger).to_contain_text(re.compile(r'1\s150\sгрн'),timeout=10000);expect(trigger).not_to_contain_text('Деталі');expect(trigger).to_have_attribute('aria-label',re.compile('Деталі розрахунку'));expect(page.locator('.booking-mobile-summary')).to_be_visible();assert trigger.evaluate("""e=>{const a=e.getBoundingClientRect(),b=e.parentElement.querySelector('button').getBoundingClientRect(),d=e.parentElement.getBoundingClientRect(),p=e.parentElement.querySelector('.vx-mobile-deposit')?.getBoundingClientRect();return a.height>=44&&b.height>=44&&a.right<=b.left+1&&(!p||p.bottom<=d.bottom+1)}""");trigger.click()
    dialog=page.locator('#vx-booking-total-sheet');expect(dialog).to_be_visible();expect(dialog.locator('h2')).to_be_focused();expect(dialog.locator('.vx-total-close')).not_to_be_focused()
    expect(dialog.locator('.vx-total-final strong')).to_have_text(re.compile(r'1\s150\sгрн'))
    expect(dialog.locator('.vx-total-breakdown')).to_contain_text('800 грн')
    try:expect(dialog.locator('.vx-total-breakdown')).to_contain_text('350 грн')
    except AssertionError:
     print('DEBUG',page.evaluate("()=>({mode:window.__VAC_DELIVERY_DISPLAY_MODE__?.(),quote:window.__VAC_DELIVERY_ZONE_PREVIEW__?.(),meta:window.__VAC_DELIVERY_META__?.(),card:document.querySelector('.vx-address-price')?.textContent,address:document.querySelector('.booking-delivery-address input:not([data-vac-address-detail])')?.value,desktop:document.querySelector('.booking-summary')?.innerText})"),flush=True);raise
    expect(dialog.locator('.vx-total-finance')).to_contain_text('200 грн')
    expect(dialog.locator('.vx-total-finance')).to_contain_text(page.locator('.vx-summary-deposit strong').inner_text())
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    assert dialog.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.wait_for_timeout(350);expect(price).to_contain_text('350 грн');expect(dialog.locator('.vx-total-breakdown')).to_contain_text('350 грн');page.screenshot(path=args.artifacts/f'{args.browser}-{width}-05-sheet.png')
    page.keyboard.press('Tab');expect(dialog.locator('.vx-total-close')).to_be_focused();expect(dialog.locator('.vx-total-close')).to_have_css('outline-style','solid');page.keyboard.press('Escape');expect(dialog).not_to_be_visible();expect(trigger).to_be_focused()
    trigger.click();dialog.locator('.vx-total-close').click();expect(dialog).not_to_be_visible()
    a.fill('Невідома 23');expect(page.locator('.vx-address-price')).not_to_contain_text('350 грн');expect(page.locator('.booking-mobile-summary')).to_be_hidden();a.blur();page.evaluate("resizeKeyboard(0,0,'resize')");expect(page.locator('.booking-mobile-summary')).to_be_visible()
    expect(trigger).to_contain_text('Сума після погодження');trigger.click();expect(dialog.locator('.vx-total-final strong')).to_have_text('—');expect(dialog.locator('.vx-total-breakdown')).to_contain_text('За погодженням')
    page.wait_for_timeout(300);page.screenshot(path=args.artifacts/f'{args.browser}-{width}-06-pending.png');dialog.locator('.vx-total-close').click()
   else:
    expect(page.locator('.booking-summary-total strong')).to_have_text(re.compile(r'1\s150\sгрн'),timeout=10000)
    assert not page.locator('.vx-total-trigger').is_visible();page.screenshot(path=args.artifacts/f'{args.browser}-{width}-desktop.png')
   page.locator('#booking-extras .booking-choice-row button',has_text='Самовивіз').click()
   if mobile:
    trigger=page.locator('.vx-total-trigger');expect(trigger).to_contain_text('800 грн',timeout=10000);trigger.click();expect(dialog.locator('.vx-total-breakdown')).to_contain_text('Самовивіз');expect(dialog.locator('.vx-total-breakdown')).to_contain_text('0 грн');dialog.locator('.vx-total-close').click()
    expect(cta).to_contain_text('До контактів');cta.click();progress(3);page.wait_for_timeout(300);page.screenshot(path=args.artifacts/f'{args.browser}-{width}-07a-contacts-top.png')
   contact=page.locator('#booking-contact .booking-contact-grid input');name=contact.nth(0);phone=contact.nth(1)
   if mobile:
    expect(cta).to_have_attribute('aria-label','Оформити заявку');expect(cta).to_have_attribute('aria-disabled','true');assert cta.evaluate("e=>getComputedStyle(e,'::before').content.includes('Оформити заявку')");cta.evaluate('e=>e.click()');assert not any(x[1].get('action')=='create' for x in requests);progress(3)
   if args.contacts_promo and mobile:
    dock=page.locator('.booking-mobile-summary')
    def check_editable(field,label):
     field.focus();page.evaluate("resizeKeyboard(394,46,'resize')");expect(dock).to_be_hidden();page.evaluate("resizeKeyboard(0,0,'resize')");expect(field).to_be_focused();expect(dock).to_be_hidden();assert dock.evaluate("e=>getComputedStyle(e).position!=='fixed'")
    check_editable(name,'name');name.fill('Тестовий клієнт');name.press('Enter');expect(name).not_to_be_focused();expect(dock).to_be_visible()
    check_editable(phone,'phone');phone.fill('+380951111111');phone.blur();page.evaluate("resizeKeyboard(0,0,'resize')");expect(dock).to_be_visible()
    page.locator('.vx-contact-preference summary').click();page.locator('[data-vac-channel=instagram]').click();messenger=page.locator('[data-vac-contact-detail]');check_editable(messenger,'messenger');messenger.fill('@test_contact');messenger.blur();expect(dock).to_be_visible();expect(messenger).to_have_value('@test_contact')
    def release_promo():
     for _ in range(100):
      if promo_held:break
      page.wait_for_timeout(50)
     assert promo_held,'expected held promo request'
     promo_hold[0]=False
     while promo_held:
      route,result,headers=promo_held.pop(0);route.fulfill(json=result,headers=headers)
    toggle=page.locator('.vx-promo-toggle');promo=page.locator('.vx-promo-body input')
    def tap_disclosure_part(part,expanded):
     toggle.scroll_into_view_if_needed()
     box=toggle.locator(part).bounding_box()
     assert box and box['width']>0 and box['height']>0
     x,y=box['x']+box['width']/2,box['y']+box['height']/2
     assert page.evaluate('([x,y])=>document.elementFromPoint(x,y)===document.querySelector(".vx-promo-toggle")',[x,y]),part
     page.touchscreen.tap(x,y)
     expect(toggle).to_have_attribute('aria-expanded',str(expanded).lower())
     if expanded:expect(promo).to_be_visible();expect(promo).to_be_focused()
     else:expect(promo).not_to_be_visible()
    tap_disclosure_part('.vx-promo-toggle__action i',True)
    tap_disclosure_part('.vx-promo-toggle__action i',False)
    tap_disclosure_part('.vx-promo-toggle__copy b',True)
    tap_disclosure_part('.vx-promo-toggle__icon',False)
    tap_disclosure_part('.vx-promo-toggle__action',True)
    check_editable(promo,'promo');promo_hold[0]=True;promo.fill('TEST10')
    expect(page.locator('.vx-promo-live')).to_contain_text('Перевіряємо');expect(trigger.locator('strong')).to_have_text('—');release_promo();expect(page.locator('.booking-promo-hint')).to_contain_text('Застосовано · −80 грн',timeout=15000)
    expect(page.locator('.booking-promo-hint')).to_be_visible();assert promo.evaluate("e=>{const r=e.getBoundingClientRect(),prev=e.previousElementSibling?.getBoundingClientRect();return !prev||r.top-prev.bottom>=6}")
    page.screenshot(path=args.artifacts/f'{args.browser}-{width}-promo-focused.png');promo.press('Enter');expect(promo).not_to_be_focused();page.evaluate("resizeKeyboard(0,0,'resize')");expect(dock).to_be_visible();expect(trigger).to_contain_text('720 грн');trigger.click();expect(dialog.locator('.vx-total-final strong')).to_have_text('720 грн');dialog.locator('.vx-total-close').click()
    toggle.click();expect(promo).not_to_be_visible();expect(promo).to_have_value('TEST10');toggle.click();expect(promo).to_be_focused();promo_hold[0]=True;promo.fill('INVALID');expect(page.locator('.vx-promo-live')).to_contain_text('Перевіряємо');expect(trigger.locator('strong')).to_have_text('—');release_promo();expect(page.locator('.booking-promo-hint')).to_contain_text('не підходить',timeout=15000);expect(page.locator('.booking-promo-hint')).to_be_visible();promo.blur();expect(dock).to_be_visible();expect(trigger).to_contain_text('800 грн')
    promo.focus();promo.fill('MISSING');expect(page.locator('.vx-promo-live')).to_contain_text('Промокод не підтверджено',timeout=15000);promo.blur();expect(dock).to_be_visible();expect(trigger).to_contain_text('800 грн')
    promo.focus();promo.fill('');expect(page.locator('.booking-promo-hint')).to_be_visible(timeout=15000);promo.blur();expect(dock).to_be_visible();expect(trigger).to_contain_text('800 грн');toggle.click();expect(promo).not_to_be_visible()
    comment=page.locator('.booking-comment textarea');check_editable(comment,'comment');comment.fill('Тестовий коментар');page.evaluate("resizeKeyboard(394,46,'resize')");page.evaluate("()=>{const stop=e=>e.stopImmediatePropagation();window.addEventListener('focusout',stop,{capture:true,once:true});document.activeElement.blur()}");expect(comment).not_to_be_focused();expect(dock).to_be_visible(timeout=3000);page.evaluate("resizeKeyboard(0,0,'resize')");expect(dock).to_be_visible();assert dock.evaluate("e=>getComputedStyle(e).position==='fixed'&&e.getBoundingClientRect().bottom>=innerHeight-20");expect(cta).to_have_attribute('aria-disabled','true')
   else:name.fill('Тестовий клієнт');phone.fill('+380951111111')
   page.locator('#booking-contact .booking-consent:not(.vx-marketing-consent)>input').check()
   if mobile:progress(3)
   page.wait_for_timeout(350);page.screenshot(path=args.artifacts/f'{args.browser}-{width}-07-contacts.png')
   submit=cta if mobile else page.locator('.booking-form button[type=submit]:visible').first
   expect(submit).to_be_enabled();expect(submit).to_have_attribute('type','submit');assert not forbidden and not errors,(forbidden,errors)
   assert not any(x[1].get('action')=='create' for x in requests)
   c.close();print('PASS',args.browser,width,'wizard, quote, total details, pending/pickup, contact/ready, no create',flush=True)
  browser.close()
if __name__=='__main__':main()
