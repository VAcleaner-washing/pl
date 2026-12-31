#!/usr/bin/env python3
"""Exercise the real shared autocomplete with a reduced visual viewport, no network."""
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
MODES={
 "calculator":'<form id="delivery-check"><label>Адреса доставки<input id="delivery-check-address" name="address"></label></form>',
 "admin":'<form><select name="fulfillment"><option selected value="delivery">Доставка</option></select><label class="delivery-address-field">Адреса доставки<input name="deliveryAddress"></label></form>',
 "public":'<form><label class="booking-delivery-address">Адреса доставки<input type="text"></label></form>',
}
SELECTORS={"calculator":"#delivery-check-address","admin":"input[name=deliveryAddress]","public":".booking-delivery-address input[type=text]:not([data-vac-address-detail])"}

def exercise(browser, width, modes=None):
 for mode,markup in MODES.items():
  if modes is not None and mode not in modes:continue
  page=browser.new_page(viewport={"width":width,"height":844},is_mobile=True,has_touch=True)
  errors=[];page.on("pageerror",lambda error:errors.append(str(error)))
  page.set_content(f'<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div class="clip">{markup}</div><div class="mobile-booking"><a href="/bronuvannia/">Забронювати</a><a href="#">Instagram</a></div></body></html>')
  page.add_style_tag(content='html,body{margin:0} .clip{position:absolute;top:210px;left:16px;right:16px;height:150px;overflow:auto} label{display:block} input{display:block;min-height:48px;box-sizing:border-box;font-size:16px}')
  page.add_style_tag(path=str(ROOT/'assets/address-autocomplete.css'))
  page.add_style_tag(path=str(ROOT/'assets/site-v400.css'))
  page.add_style_tag(content='.mobile-booking{position:fixed;display:grid;bottom:0;height:52px}')
  page.evaluate("""()=>{const v=new EventTarget();Object.assign(v,{offsetTop:20,offsetLeft:0,height:380,width:innerWidth,scale:1});Object.defineProperty(window,'visualViewport',{configurable:true,value:v});window.__qaVV=v;window.fetch=async(_url,options={})=>{const q=JSON.parse(options.body||'{}').q||'',alias=q.includes('5a');return new Response(JSON.stringify({suggestions:[alias?{label:'Перспективна вулиця, 5-А',address:'Розсошенці, Перспективна вулиця, 5-А',meta:'Розсошенці · точний будинок',street:'Перспективна вулиця',settlement:'Розсошенці',houseNumber:'5-А',lat:49.5,lon:34.5,provider:'osm_local_index'}:{label:'Перспективна вулиця · Розсошенці',address:'Розсошенці, Перспективна вулиця ',meta:'Вулиця · додайте номер будинку',street:'Перспективна вулиця',settlement:'Розсошенці',houseNumber:'',lat:null,lon:null,provider:'osm_local_street_index'}]}),{status:200,headers:{'content-type':'application/json'}})}}""")
  page.add_script_tag(path=str(ROOT/'assets/address-autocomplete.js'))
  if mode!='admin':page.add_script_tag(path=str(ROOT/'assets/site-v400.js'))
  address=page.locator(SELECTORS[mode]);expect(address).to_have_attribute('role','combobox',timeout=3000);address.fill('Персп')
  option=page.locator('.vac-address-list [role=option]');expect(option).to_be_visible(timeout=5000)
  box=page.evaluate("""selector=>{const r=document.querySelector(selector).getBoundingClientRect(),l=document.querySelector('.vac-address-list').getBoundingClientRect();return {input:r.toJSON(),list:l.toJSON(),top:visualViewport.offsetTop,bottom:visualViewport.offsetTop+visualViewport.height,portal:document.querySelector('.vac-address-list').parentElement===document.body}}""",SELECTORS[mode])
  assert abs(box['input']['top']-box['list']['bottom']-6)<=2 and box['list']['height']<100,(width,mode,box)
  expected='rgb(16, 24, 28)' if mode=='admin' else 'rgb(244, 239, 232)'
  assert page.locator('.vac-address-list').evaluate('el=>getComputedStyle(el).backgroundColor')==expected
  if mode!='admin':
   assert page.locator('.mobile-booking').evaluate('el=>getComputedStyle(el).visibility')=='hidden'
  assert box['portal'] and box['list']['top']>=box['top'] and box['list']['bottom']<=min(box['bottom'],box['input']['top']) and box['list']['height']>=44, (width,mode,box)
  # Reviewer reproduction: visual viewport 20–400, anchor scrolled entirely offscreen.
  page.evaluate("()=>{document.querySelector('.clip').style.top='480px';__qaVV.dispatchEvent(new Event('scroll'))}")
  expect(page.locator('.vac-address-list')).to_be_hidden()
  expect(address).to_have_attribute('aria-expanded','false')
  assert page.locator('.vac-address-list-viewport').count()==0
  assert address.evaluate("el=>el===document.activeElement")
  page.evaluate("()=>{document.querySelector('.clip').style.top='210px';__qaVV.dispatchEvent(new Event('scroll'))}")
  expect(option).to_be_visible()
  expect(address).to_have_attribute('aria-expanded','true')
  assert page.locator('.vac-address-list').evaluate("el=>{const r=el.getBoundingClientRect(),i=document.activeElement.getBoundingClientRect();return Math.abs(i.top-r.bottom-6)<=2}")
  page.evaluate("()=>{__qaVV.offsetTop=35;__qaVV.height=330;__qaVV.dispatchEvent(new Event('scroll'));__qaVV.dispatchEvent(new Event('resize'))}")
  page.wait_for_timeout(80)
  assert page.locator('.vac-address-list').evaluate('el=>{const r=el.getBoundingClientRect();return r.top>=visualViewport.offsetTop&&r.bottom<=visualViewport.offsetTop+visualViewport.height}')
  option.click();expect(address).to_have_value('Розсошенці, Перспективна вулиця ')
  expect(page.locator('.vac-address-list')).to_be_hidden()
  assert page.locator('.vac-address-input-wrap .vac-address-list').count()==1
  address.fill('Персп');expect(option).to_be_visible(timeout=5000)
  page.evaluate("()=>{__qaVV.offsetTop=0;__qaVV.height=innerHeight;__qaVV.dispatchEvent(new Event('resize'))}")
  page.wait_for_timeout(80)
  assert page.locator('.vac-address-input-wrap .vac-address-list').count()==1
  assert page.locator('.vac-address-list').evaluate('el=>getComputedStyle(el).position')=='absolute'
  if mode!='admin':assert page.locator('.mobile-booking').evaluate('el=>getComputedStyle(el).visibility')=='visible'
  if mode=='calculator':
   page.evaluate("""()=>{const orig=window.fetch;window.fetch=async(...args)=>{const res=await orig(...args),data=await res.json();if(JSON.parse(args[1].body||'{}').q==='Перспективна')data.suggestions=Array.from({length:6},(_,i)=>({...data.suggestions[0],label:'Вулиця '+i}));return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}})}}""")
   address.fill('Перспективна');expect(option).to_have_count(6)
   page.evaluate("()=>{__qaVV.offsetTop=20;__qaVV.height=380;document.querySelector('.clip').style.top='55px';__qaVV.dispatchEvent(new Event('resize'))}")
   page.wait_for_timeout(100)
   assert page.locator('.vac-address-list').evaluate("el=>{const r=el.getBoundingClientRect(),i=document.querySelector('#delivery-check-address').getBoundingClientRect();return Math.abs(r.top-i.bottom-6)<2&&r.bottom<=visualViewport.offsetTop+visualViewport.height&&el.scrollHeight>r.height}")
   address.fill('Розсошенці, Перспективна вулиця 5a')
   expect(option).to_contain_text('5-А');option.click()
   expect(address).to_have_value('Розсошенці, Перспективна вулиця, 5-А')
   assert page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__().verified')
  assert not errors,errors
  print(f'PASS {width} {mode}: keyboard above, viewport bounds, reflow, tap, close and desktop-style restore',flush=True)
  page.close()

if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--browser',choices=['webkit','chromium'],required=True);parser.add_argument('--executable');a=parser.parse_args()
 with sync_playwright() as p:
  opts={'headless':True}
  if a.browser=='chromium':opts['args']=['--no-sandbox']
  if a.executable:opts['executable_path']=a.executable
  browser=getattr(p,a.browser).launch(**opts)
  for w in (320,390,440):exercise(browser,w)
  browser.close()
