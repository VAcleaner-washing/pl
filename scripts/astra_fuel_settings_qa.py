"""Synthetic actual Operations delivery settings: tariff-only saves vs explicit fuel confirmation."""
import argparse,json,os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright
import admin_idle_qa as idle
import e2e_smoke as smoke
from admin_entrypoint_finance_qa import pages_server

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--root',type=Path,required=True)
parser.add_argument('--artifacts',type=Path,required=True)
args=parser.parse_args();args.artifacts.mkdir(parents=True,exist_ok=True)
config=json.loads((smoke.PROJECT_ROOT/'config/vacleaner.json').read_text())
config['deliveryPricing']['fuel']={'petrolPerL':80,'lpgPerL':55,'consumptionL100':7.5,'tripMultiplier':4,'cityCars':[{'id':'anna','label':'Fiesta','fuelType':'lpg','consumptionL100':10},{'id':'vadym','label':'Passat CC','fuelType':'petrol','consumptionL100':12}]}
with pages_server(args.root.resolve()) as base,sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),args=['--no-sandbox'])
 for mode,width,height in [(mode,w,h) for mode in ('zone','legacy') for w,h in [(320,760),(390,844),(440,894),(1440,960)]]:
  forbidden=[];submissions=[];errors=[]
  fixture=idle.fixtures(config,21,7,forbidden)
  ctx=browser.new_context(viewport={'width':width,'height':height},has_touch=width<=440,service_workers='block')
  ctx.add_init_script(smoke.session_script())
  def route_handler(route):
   req=route.request;url=urlsplit(req.url)
   if req.url.startswith(base+'/'):return route.continue_()
   if url.scheme+'://'+url.netloc!=smoke.SUPABASE_HOST:return route.abort()
   headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
   if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers)
   if url.path.endswith('/vacleaner-settings'):
    if req.method=='GET':
     return route.fulfill(json={**({'deliveryPolicy':{**config['deliveryZonesV2'],'revision':'fixture'}} if mode=='zone' else {}),'deliveryPricing':config['deliveryPricing'],'settingsScope':'admin','deliveryFuelConfirmed':False,'slots':config['slots'],'catalog':smoke.admin_catalog_fixture(config['catalog']),'depositRules':config['depositRules']},headers=headers)
    payload=req.post_data_json;submissions.append(payload)
    if mode=='zone':
     result={'deliveryPolicy':payload['deliveryZonesV2'],'deliveryPricing':{**config['deliveryPricing'],**({'fuel':payload['deliveryOperations']['fuel']} if 'deliveryOperations' in payload else {})}}
    else:
     changed={k:v for k,v in payload['deliveryPricing'].items() if k!='fuelConfirmed'}
     result={'deliveryPricing':{**config['deliveryPricing'],**changed}}
    return route.fulfill(json=result,headers=headers)
   return fixture(route)
  ctx.route('**/*',route_handler)
  page=ctx.new_page();page.on('pageerror',lambda err:errors.append(str(err)))
  page.goto(base+'/admin/bronuvannia/')
  page.wait_for_selector('#view .booking-card,#view .upcoming-row')
  idle.navigate(page,'settings');page.locator('[data-settings-tab=delivery]').click()
  rows=page.locator('.delivery-zone-settings .delivery-tariff-row')
  expect(rows).to_have_count(5 if mode=='zone' else 0)
  form=page.locator('#deliveryFeeForm');fuel=form.locator('[name=fuelPetrol]');confirm=form.locator('[name=confirmDeliveryFuel]');save=form.locator('button[type=submit]')
  expect(confirm).not_to_be_checked()
  expect(form.locator('[name=fuelCityVadym]')).to_have_value('12')
  expect(form.locator('[name=fuelCityAnna]')).to_have_value('10')
  (rows.nth(0).locator('[name=zoneAmount0]') if mode=='zone' else form.locator('[name=deliveryLocal]')).fill('302')
  save.click();expect(page.locator('body')).to_contain_text('Тарифи збережено')
  def tariff_only(payload):
   return set(payload)=={'deliveryZonesV2'} if mode=='zone' else 'fuel' not in payload['deliveryPricing'] and 'fuelConfirmed' not in payload['deliveryPricing']
  assert len(submissions)==1 and tariff_only(submissions[-1])
  fuel.fill('81');save.click();expect(page.locator('body')).to_contain_text('Щоб зберегти зміни пального, підтвердьте всі параметри пального.')
  assert len(submissions)==1
  confirm.check()
  for invalid in ('-80','8x1','0','1e2'):
   fuel.fill(invalid);save.click();expect(page.locator('body')).to_contain_text('Перевірте всі параметри пального.')
   assert len(submissions)==1
  fuel.fill('81');confirm.locator('..').scroll_into_view_if_needed()
  assert smoke.no_horizontal_overflow(page)
  confirm.locator('..').screenshot(path=str(args.artifacts/f'{mode}-{width}-confirmation.png'))
  save.click();expect(page.locator('body')).to_contain_text('Тарифи й пальне збережено' if mode=='zone' else 'Тарифи доставки та пальне збережено')
  assert len(submissions)==2
  submitted=submissions[-1]['deliveryOperations' if mode=='zone' else 'deliveryPricing']
  assert submitted['fuelConfirmed'] is True and submitted['fuel']['petrolPerL']==81
  assert [(c['id'],c['fuelType'],c['consumptionL100']) for c in submitted['fuel']['cityCars']]==[('vadym','petrol',12),('anna','lpg',10)]
  expect(confirm).not_to_be_checked()
  save.click();expect(page.locator('body')).to_contain_text('Тарифи збережено')
  assert len(submissions)==3 and tariff_only(submissions[-1])
  assert not forbidden and not errors,(mode,width,forbidden,errors)
  print('PASS',mode,width,'reversed profiles correctly rendered/saved, strict invalid input rejected, tariff-only no fuel, explicit confirmation only, no overflow/errors/unexpected writes',flush=True)
  ctx.close()
 browser.close()
