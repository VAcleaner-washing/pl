#!/usr/bin/env python3
"""Admin quick-quote street range: actual app entry, synthetic estimates only."""
import argparse
import copy
import json
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import e2e_smoke as smoke
from mobile_forms_qa import pages_server, readonly_api

ROOT=Path(__file__).resolve().parents[1]
ESTIMATE={'estimate':{'kind':'street_estimate_only','distanceMinKm':6.1,'distanceMaxKm':8.2}}

def exercise(browser,p,base,engine,width,args):
    mobile=width<=900
    options=({**{k:v for k,v in p.devices['iPhone 13'].items() if k!='default_browser_type'},'device_scale_factor':1} if mobile else {})
    c=browser.new_context(**{**options,'viewport':{'width':width,'height':874 if mobile else 960},'service_workers':'block'})
    config=json.loads((ROOT/'config/vacleaner.json').read_text())
    # Deliberately differ from bundled defaults to prove current policy is used.
    policy=copy.deepcopy(config['deliveryZonesV2'])
    policy['zones'][2]['amount']=361;policy['zones'][3]['amount']=421
    forbidden=[];estimates=[];exact=[];held=[];fallback=readonly_api(config,forbidden)
    headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
    def api(route):
        req=route.request;payload=req.post_data_json if req.post_data else {};action=(payload or {}).get('action')
        if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers)
        if 'vacleaner-settings' in req.url and req.method=='GET':
            return route.fulfill(json={'deliveryPolicy':policy,'deliveryPricing':config['deliveryPricing'],'settingsScope':'admin','slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers=headers)
        if 'vacleaner-address-v1' in req.url:
            q=payload.get('q','')
            if action=='neighbor_estimate':
                assert set(payload)=={'action','q','publicLookup'} and payload['publicLookup'] is True,payload
                estimates.append(q)
                if q.endswith('91') or q.endswith('92') or q.endswith('93'):
                    held.append(route);return
                if q.endswith('44'):
                    return route.fulfill(json={'estimate':{'kind':'street_estimate_only','distanceMinKm':13.1,'distanceMaxKm':15.1}},headers=headers)
                if q.endswith('45'):
                    return route.fulfill(json={'estimate':None},headers=headers)
                if q.endswith('99'):
                    return route.fulfill(json={'estimate':{**ESTIMATE['estimate'],'routeKm':7,'verified':True}},headers=headers)
                return route.fulfill(json=ESTIMATE,headers=headers)
            assert action in (None,'suggest'),payload
            if q.endswith('12'):
                return route.fulfill(json={'suggestions':[{'label':'вулиця Синтетична, 12','address':'Полтава, вулиця Синтетична, 12','street':'вулиця Синтетична','houseNumber':'12','settlement':'Полтава','provider':'osm_local_index','lat':49.5,'lon':34.5}]},headers=headers)
            return route.fulfill(json={'suggestions':[],'streetEstimateAvailable':True},headers=headers)
        if 'vacleaner-booking-v5' in req.url and action=='delivery_quote':
            assert set(payload)=={'action','deliveryAddress'},payload
            exact.append(payload)
            return route.fulfill(json={'deliveryQuote':{'routeKm':6.3,'amount':361,'fullCycleAmount':361,'zone':'yellow','quoteRequired':False}},headers=headers)
        return fallback(route)
    smoke.install_routes(c,base,api)
    if args.source_overlay:
        for fn in ('address-autocomplete.js','address-autocomplete.css','admin-v250.js','admin-v250.css'):
            c.route(re.compile(r'/assets/'+re.escape(fn)+r'(?:\?.*)?$'),lambda r,req,fn=fn:r.fulfill(content_type='application/javascript' if fn.endswith('.js') else 'text/css',body=(ROOT/'assets'/fn).read_bytes()))
    c.add_init_script(smoke.session_script())
    c.add_init_script("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__qaClipboard=text}}})")
    page=c.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
    def open_quote():
        if mobile:
            page.locator('.mobile-nav .more-nav').click()
            page.locator('[data-quick-delivery]').click()
        else:page.locator('#adminQuickDelivery').click()
        expect(page.locator('#delivery-check.admin-delivery-quick-form')).to_be_visible()
    open_quote()
    form=page.locator('#delivery-check.admin-delivery-quick-form')
    addr=form.locator('#delivery-check-address');submit=form.locator('[type=submit]')
    result=form.locator('#adminQuickDeliveryResult');copy_button=form.locator('#adminQuickDeliveryCopy')
    def quote(number):
        addr.fill('Полтава, вулиця Синтетична '+str(number));submit.click()
    def manual_state():
        expect(result).to_have_attribute('data-state','pending');expect(copy_button).to_be_hidden()
        assert not result.locator('.delivery-quick-prices').count()
    def unverified():
        meta=page.evaluate('window.__VAC_DELIVERY_CALCULATOR_META__()')
        assert meta['verified'] is False and meta['address']=='' and meta['routeKm'] is None and meta['lat'] is None and meta['lon'] is None,meta
        assert not form.locator('[name=quote_id],[name=deliveryAmountOverride]').count()
    quote(11)
    expect(result).to_have_attribute('data-state','estimate_only')
    expect(result).to_contain_text('ОРІЄНТИР ЗА ВУЛИЦЕЮ')
    expect(result).to_contain_text('361–421 грн');expect(result).to_contain_text('181–211 грн')
    expect(result).to_contain_text('6,1–8,2 км')
    expect(result).to_contain_text('будинок не підтверджено');expect(result).to_contain_text('менеджер підтвердить')
    expect(copy_button).to_be_hidden();unverified()
    assert not exact and len(estimates)==1
    assert result.evaluate("el=>[...el.querySelectorAll('strong')].every(x=>x.scrollWidth<=x.clientWidth+1)")
    if args.artifacts:page.screenshot(path=args.artifacts/f'{engine}-{width}-estimate-only.png')
    quote(44);expect(result).to_have_attribute('data-state','estimate_only')
    expect(result).to_contain_text('За погодженням');expect(result).not_to_contain_text('грн')
    expect(result).to_contain_text('Межі тарифу перевищено');expect(copy_button).to_be_hidden();unverified()
    page.evaluate("document.dispatchEvent(new Event('vacleaner:admin-delivery-policy-changed'))")
    expect(result).to_have_attribute('data-state','idle')
    quote(45);manual_state();unverified()
    quote(99);manual_state();unverified()
    quote(91);expect(result).to_have_attribute('data-state','loading')
    page.wait_for_timeout(100);assert len(held)==1
    addr.fill('Полтава, вулиця Синтетична 45')
    expect(result).to_have_attribute('data-state','idle')
    try:held[0].fulfill(json=ESTIMATE,headers=headers)
    except Exception:pass
    page.wait_for_timeout(150);expect(result).to_have_attribute('data-state','idle')
    quote(92);expect(result).to_have_attribute('data-state','loading')
    page.wait_for_timeout(100);assert len(held)==2
    page.evaluate("document.dispatchEvent(new Event('vacleaner:admin-delivery-policy-changed'))")
    expect(result).to_have_attribute('data-state','idle')
    try:held[1].fulfill(json=ESTIMATE,headers=headers)
    except Exception:pass
    page.wait_for_timeout(150);expect(result).to_have_attribute('data-state','idle')
    quote(93);expect(result).to_have_attribute('data-state','loading')
    page.wait_for_timeout(100);assert len(held)==3
    form.locator('[data-close]').click();expect(form).not_to_be_attached()
    try:held[2].fulfill(json=ESTIMATE,headers=headers)
    except Exception:pass
    open_quote();expect(result).to_have_attribute('data-state','idle')
    addr.fill('Полтава, вулиця Синтетична 12')
    option=page.locator('.vac-address-list [role=option]')
    expect(option).to_contain_text('Синтетична')
    option.tap() if mobile else option.click()
    expect(addr).to_have_value('Полтава, вулиця Синтетична, 12')
    submit.click();expect(result).to_have_attribute('data-state','confirmed')
    expect(result).to_contain_text('361 грн');expect(result).to_contain_text('181 грн')
    expect(copy_button).to_be_visible();copy_button.click()
    assert page.evaluate('window.__qaClipboard')=='Доставка за адресою Полтава, вулиця Синтетична, 12: привезти й забрати — 361 грн; привезти або забрати — 181 грн.'
    assert len(exact)==1 and len(estimates)==7,(exact,estimates)
    assert not forbidden and not errors,(forbidden,errors)
    c.close()
    print('PASS',engine,width,'display-only current tariff range, ambiguous/unsafe manual, edit/policy/close abort, exact copy unchanged, no writes',flush=True)

if __name__=='__main__':
    a=argparse.ArgumentParser()
    a.add_argument('--browser',required=True,choices=['chromium','webkit'])
    a.add_argument('--root',default=str(ROOT/'dist'))
    a.add_argument('--widths',default='320,402,440,1440')
    a.add_argument('--source-overlay',action='store_true')
    a.add_argument('--artifacts',type=Path)
    args=a.parse_args()
    if args.artifacts:args.artifacts.mkdir(parents=True,exist_ok=True)
    with pages_server(Path(args.root).resolve()) as base,sync_playwright() as p:
        opts={'args':['--no-sandbox']} if args.browser=='chromium' else {}
        executable=os.environ.get('PLAYWRIGHT_'+args.browser.upper()+'_EXECUTABLE')
        if executable:opts['executable_path']=executable
        b=getattr(p,args.browser).launch(**opts)
        for width in map(int,args.widths.split(',')):exercise(b,p,base,args.browser,width,args)
        b.close()
