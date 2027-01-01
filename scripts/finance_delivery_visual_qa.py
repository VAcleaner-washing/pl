#!/usr/bin/env python3
from __future__ import annotations
import json, os, sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
import pwa_visual_qa as pwa  # noqa: E402

passed=0
failed=[]

def check(cond,label):
    global passed
    if cond:
        passed+=1; print('PASS:',label)
    else:
        failed.append(label); print('FAIL:',label)

def run(browser,width,height,confirmed=True):
    # This legacy PWA fixture has neither persisted directions nor authenticated
    # fuel provenance. Supply explicit synthetic evidence only in this test.
    original_init=pwa.init_script
    def finance_init(*args,**kwargs):
        return original_init(*args,**kwargs)+"""
        ;(()=>{
          const b=window.__bookings.find(b=>b.booking_code==='HIST-PWA-001');
          b.extras.delivery={tariff_version:2,legs:2,trip_multiplier:4,zone:'yellow',route_km:6.4,distance_source:'road_city',amount:b.delivery_amount,
            actual:{vehicle:'anna',mileage:{km:26,source:'manager_reported'},economics:{vehicle:'anna',estimated:true,fuelCost:99}}};
          window.__config.deliveryPricing.fuel={petrolPerL:80,lpgPerL:55,consumptionL100:7.5,tripMultiplier:4,
            cityCars:[{id:'vadym',label:'Passat CC',fuelType:'petrol',consumptionL100:12},{id:'anna',label:'Fiesta',fuelType:'lpg',consumptionL100:10}]};
          const previous=window.fetch;
          window.fetch=async(url,options={})=>{
            const response=await previous(url,options);
            if(String(url).includes('vacleaner-settings')&&String(url).includes('scope=admin')&&(!options.method||options.method==='GET')){
              const body=await response.json();
              return {...response,json:async()=>({...body,deliveryFuelConfirmed:CONFIRMED})};
            }
            return response;
          };
        })();
        """.replace('CONFIRMED',json.dumps(confirmed))
    pwa.init_script=finance_init
    try:
        page=pwa.render_page(browser,width,height)
    finally:
        pwa.init_script=original_init
    label=f'{width}x{height}' + ('' if confirmed else ' unconfirmed')
    try:
        page.locator('.pwa-update-later').click(); page.wait_for_timeout(40)
        page.locator('.nav button[data-view="finances"]').click(); page.wait_for_timeout(120)
        model=page.locator('[data-delivery-fuel-model]')
        cars=model.locator('.delivery-car-cost')
        recorded=page.locator('[aria-label="Зафіксовані дані доставки"]')
        expect(recorded).to_contain_text('26,0 км')
        expect(recorded).to_contain_text('99 грн')
        check(recorded.is_visible(),f'{label}: recorded mileage and saved estimate remain separately visible')
        if not confirmed:
            expect(page.locator('[data-delivery-fuel-status]')).to_contain_text('Налаштування пального не підтверджено або застаріли')
            expect(cars).to_have_count(0)
            check(not page.evaluate('document.documentElement.scrollWidth>document.documentElement.clientWidth'),f'{label}: no invented model or horizontal document overflow')
            return
        expect(cars).to_have_count(2)
        check(cars.count()==2,f'{label}: Passat CC and Fiesta render as two vehicle rows')
        check(cars.nth(0).inner_text().startswith('Passat CC'),f'{label}: Passat CC identity stays visible')
        check(cars.nth(1).inner_text().startswith('Fiesta'),f'{label}: Fiesta identity stays visible')
        check(cars.first.locator('.delivery-car-metric').count()==2,f'{label}: vehicle row has two separate finance metrics')
        check('Залишається після пального' in cars.first.inner_text(),f'{label}: net metric has explicit human label')
        check('Середня відстань до клієнта' in page.locator('.delivery-map-card').inner_text(),f'{label}: Finance leads with km to client')
        text=page.locator('.finance-toolbar').inner_text()+page.locator('.delivery-map-card').inner_text()
        check('completed_at' not in text and 'route distance' not in text.lower(),f'{label}: no technical field names leak into Finance copy')
        first=cars.nth(0).bounding_box(); second=cars.nth(1).bounding_box()
        check(first and second and abs(first['x']-second['x'])<2 and abs(first['width']-second['width'])<2 and second['y']>first['y']+first['height'],f'{label}: vehicle cards are stacked full-width, never squeezed side by side')
        check(not page.evaluate('document.documentElement.scrollWidth>document.documentElement.clientWidth'),f'{label}: Finance has no horizontal document overflow')
        metrics=cars.first.locator('.delivery-car-metric')
        if metrics.count()==2:
            a=metrics.nth(0).bounding_box(); b=metrics.nth(1).bounding_box()
            check(a and b and a['width']>=150 and b['width']>=190,f'{label}: vehicle finance metrics keep readable width')
    finally:
        page.close()

def main():
    global passed
    with sync_playwright() as p:
        opts={'headless':True,'args':['--no-sandbox']}
        executable=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
        if executable: opts['executable_path']=executable
        elif Path('/usr/bin/chromium').exists(): opts['executable_path']='/usr/bin/chromium'
        browser=p.chromium.launch(**opts)
        try:
            for dims in [(1650,900),(1280,800),(1024,768)]:
                run(browser,*dims)
                run(browser,*dims,confirmed=False)
        finally:
            browser.close()
    result={'passed':passed,'failed':failed,'status':'passed' if not failed else 'failed'}
    print(json.dumps(result,ensure_ascii=False))
    return 0 if not failed else 1

if __name__=='__main__': raise SystemExit(main())
