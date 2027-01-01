#!/usr/bin/env python3
"""Actual public delivery calculator / isolated address fixture; no network writes."""
import argparse,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server
ROOT=Path(__file__).resolve().parents[1]

def exercise(browser,p,base,engine,width,args):
 context=browser.new_context(**{**{k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'},'viewport':{'width':width,'height':844},'device_scale_factor':1,'service_workers':'block'})
 config=json.loads((ROOT/'config/vacleaner.json').read_text());unexpected=[]
 def api(route):
  request=route.request;headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}
  if request.method=='OPTIONS':return route.fulfill(status=204,headers=headers)
  if 'vacleaner-settings' in request.url and request.method=='GET':return route.fulfill(json={'deliveryPolicy':config['deliveryZonesV2'],'deliveryPricing':config['deliveryPricing'],'settingsScope':'public','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
  if 'vacleaner-address-v1' in request.url and (request.post_data_json or {}).get('action')!='quote':
   q=(request.post_data_json or {}).get('q','')
   if q=='Тестова':
    rows=[{'label':'вулиця Тестова · Полтава','address':'Полтава, вулиця Тестова ','street':'вулиця Тестова','houseNumber':'','settlement':'Полтава','meta':'Вулиця · додайте номер будинку','provider':'osm_local_street_index'},
          {'label':'Тестова вулиця · Розсошенці','address':'Розсошенці, Тестова вулиця ','street':'Тестова вулиця','houseNumber':'','settlement':'Розсошенці','meta':'Вулиця · додайте номер будинку','provider':'osm_local_street_index'}]
   elif q=='Тестова 123':
    rows=[{'label':'вулиця Тестова, 123','address':'Полтава, вулиця Тестова, 123','street':'вулиця Тестова','houseNumber':'123','settlement':'Полтава','lat':49.55,'lon':34.55,'meta':'Полтава · synthetic fixture','provider':'osm_local_index'}]
   elif q=='Тестової немає':rows=[]
   else:rows=[{'label':'Миру, 10','address':'Полтава, проспект Миру, 10','meta':'ГІС Містобудівного кадастру Полтавської міської ради','street':'проспект Миру','houseNumber':'10','settlement':'Полтава','lat':49.5,'lon':34.5,'provider':'poltava_municipal_registry'}]
   return route.fulfill(json={'suggestions':rows},headers=headers)
  unexpected.append(request.url);return route.abort()
 smoke.install_routes(context,base,api)
 if args.source_overlay:
  for filename in ('address-autocomplete.js','address-autocomplete.css'):
   context.route(re.compile(r'/assets/'+re.escape(filename)+r'(?:\?.*)?$'),lambda route,request,filename=filename:route.fulfill(content_type='application/javascript' if filename.endswith('.js') else 'text/css',body=(ROOT/'assets'/filename).read_bytes()))
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base+'/dostavka/',wait_until='networkidle');address=page.locator('#delivery-check-address');expect(address).to_be_visible();address.scroll_into_view_if_needed();address.focus()
 page.evaluate("""()=>{const i=document.querySelector('#delivery-check-address');window.scrollBy(0,i.getBoundingClientRect().top-250);const v=new EventTarget();Object.assign(v,{offsetTop:20,offsetLeft:0,height:380,width:innerWidth,scale:1});Object.defineProperty(window,'visualViewport',{configurable:true,value:v});window.__qaVV=v;}""")
 address.fill('Миру 10');option=page.locator('.vac-address-list [role=option]');expect(option).to_be_visible(timeout=5000);expect(option).to_contain_text('Миру, 10')
 g=option.evaluate('''el=>{const l=el.parentElement,r=l.getBoundingClientRect(),i=document.querySelector('#delivery-check-address').getBoundingClientRect(),s=getComputedStyle(l),row=getComputedStyle(el);return {list:r.toJSON(),input:i.toJSON(),background:s.backgroundColor,border:s.borderTopColor,shadow:s.boxShadow,text:row.color,secondary:getComputedStyle(el.querySelector('small')).color,row:el.getBoundingClientRect().toJSON()}}''')
 assert g['background']=='rgb(233, 223, 206)' and g['border']=='rgb(139, 107, 56)' and g['text']=='rgb(36, 32, 27)' and g['secondary']=='rgb(85, 75, 64)' and g['shadow']!='none',g
 assert g['list']['left']>=0 and g['list']['right']<=width+1 and g['list']['top']>=20 and g['list']['bottom']<=400 and g['row']['height']>=44 and abs(g['input']['top']-g['list']['bottom']-6)<2,g
 page.screenshot(path=args.artifacts/f'{engine}-{width}-public-suggestion.png')
 address.press('ArrowDown');expect(option).to_have_class(re.compile('active'));assert option.evaluate('el=>getComputedStyle(el).backgroundColor')=='rgb(218, 200, 169)'
 page.screenshot(path=args.artifacts/f'{engine}-{width}-public-active.png');option.tap();expect(address).to_have_value('Полтава, проспект Миру, 10');expect(page.locator('.vac-address-list')).to_be_hidden()
 # Real iPhone report: same no-locality queries, options existed in DOM
 # while stale visualViewport origins suppressed visible suggestions.
 def viewport(rtop,offset,origin,height,left=0,vwidth=None):
  page.evaluate("""([rtop,offset,origin,height,left,vwidth])=>{const i=document.querySelector('#delivery-check-address');window.scrollBy({top:i.getBoundingClientRect().top-rtop,behavior:'instant'});const v=window.__qaVV;Object.assign(v,{offsetTop:offset,pageTop:scrollY+origin,height,offsetLeft:left,width:vwidth||innerWidth});v.dispatchEvent(new Event('resize'));v.dispatchEvent(new Event('scroll'))}""",[rtop,offset,origin,height,left,vwidth])
  page.wait_for_timeout(100)
 def geometry():
  return address.evaluate("""i=>{const l=document.querySelector('.vac-address-list'),o=l.querySelector('[role=option]'),b=l.getBoundingClientRect(),r=o?.getBoundingClientRect(),hit=r&&document.elementFromPoint(r.left+r.width/2,r.top+22);return {hidden:l.hidden,expanded:i.getAttribute('aria-expanded'),count:l.querySelectorAll('[role=option]').length,focused:document.activeElement===i,input:i.getBoundingClientRect().toJSON(),list:b.toJSON(),row:r?.toJSON(),hit:!!hit&&o.contains(hit)}}""")
 for label,rtop,offset,origin,height,expectedTop in [
  ('offset-stale',482,0,200,350,200),
  ('opposite-stale',250,310,0,380,0),
  ('both-origins-stale',250,310,310,380,0),
  ('near-edge-stale',282,0,0,270,0),
 ]:
  address.focus();address.fill('');viewport(rtop,offset,origin,height)
  for q,count,hint in [('Тестова',2,'Оберіть вулицю зі списку'),('Тестова 123',1,'Оберіть адресу зі списку')]:
   address.fill(q);expect(option).to_have_count(count,timeout=5000)
   expect(page.locator('#delivery-check .vac-address-status')).to_contain_text(hint)
   expect(option.first).to_be_visible(timeout=5000)
   state=geometry();assert state['focused'] and state['expanded']=='true' and state['hit'] and state['row']['height']>=44,(engine,width,label,q,state)
   assert state['list']['top']>=expectedTop-1 and state['list']['bottom']<=expectedTop+height+1 and state['row']['bottom']<=state['list']['bottom']+1,(engine,width,label,q,state)
   assert 0<state['input']['top']-state['list']['bottom']<=35,(engine,width,label,q,state)
   page.screenshot(path=args.artifacts/f'{engine}-{width}-{label}-{count}.png')
  print('PASS',engine,width,label,'street+exact synthetic suggestions visible, tappable and in viewport',flush=True)
 # Trustworthy distant offscreen and tiny viewport remain suppressed;
 # restoring geometry restores the retained list without a new lookup.
 viewport(568,0,0,380);expect(page.locator('.vac-address-list')).to_be_hidden();assert geometry()['expanded']=='false'
 viewport(25,0,0,95);expect(page.locator('.vac-address-list')).to_be_hidden();assert geometry()['expanded']=='false'
 # A coherent far-above field and a horizontally disjoint reported viewport
 # must also remain suppressed, even if layout DOM hit testing can see them.
 viewport(178,350,350,380);expect(page.locator('.vac-address-list')).to_be_hidden();assert geometry()['expanded']=='false'
 viewport(282,0,0,270,width-12,100);expect(page.locator('.vac-address-list')).to_be_hidden();assert geometry()['expanded']=='false'
 viewport(250,20,20,380);expect(option.first).to_be_visible();assert geometry()['hit']
 # Edits invalidate options; a miss or blur must not resurrect earlier exact
 # options. Actual touch selection remains verified.
 address.fill('Тестової немає');expect(page.locator('.vac-address-list')).to_be_hidden()
 expect(page.locator('#delivery-check .vac-address-status')).to_contain_text('Точного збігу немає.',timeout=5000)
 address.fill('Тестова 123');expect(option.first).to_be_visible(timeout=5000);address.blur();expect(page.locator('.vac-address-list')).to_be_hidden()
 address.focus();expect(option.first).to_be_visible(timeout=5000);option.first.tap()
 expect(address).to_have_value('Полтава, вулиця Тестова, 123');expect(page.locator('.vac-address-list')).to_be_hidden()
 assert page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().verified')
 assert not errors and not unexpected,(errors,unexpected);context.close();print('PASS',engine,width,'actual public calculator, contrast, keyboard placement, stale/real-offscreen recovery, selection',flush=True)

if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--browser',required=True,choices=['chromium','webkit']);a.add_argument('--root',required=True);a.add_argument('--artifacts',required=True,type=Path);a.add_argument('--source-overlay',action='store_true');args=a.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
 with pages_server(Path(args.root).resolve()) as base,sync_playwright() as p:
  opts={'args':['--no-sandbox']} if args.browser=='chromium' else {}
  executable=os.environ.get(f'PLAYWRIGHT_{args.browser.upper()}_EXECUTABLE')
  if executable:opts['executable_path']=executable
  browser=getattr(p,args.browser).launch(**opts)
  for w in (390,402):exercise(browser,p,base,args.browser,w,args)
  browser.close()
