#!/usr/bin/env python3
from pathlib import Path
import json, os, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0,str(Path(__file__).resolve().parent))
import pwa_visual_qa as base

ART=Path('gift-persistence-test-results').resolve(); ART.mkdir(parents=True,exist_ok=True)
failed=[]; passed=0
def check(cond,label):
 global passed
 if cond: passed+=1; print('PASS:',label)
 else: failed.append(label); print('FAIL:',label)

# A still-issued rental may edit the preliminary settlement. A completed
# rental must expose only its frozen receipt, never editable finance.
closed=base.BOOKINGS[4]
b=base.BOOKINGS[3]
b.update({
  'booking_code':'VAC-GIFT-PERSIST-001','product_code':'combo','product_label':'Puzzi + SC 2',
  'base_amount':1200,'delivery_amount':250,'extras_amount':0,'total_amount':1450,
  'deposit_amount':1500,'deposit_paid':True,'deposit_returned':False,'status':'issued',
  'fulfillment':'delivery','fulfillment_address':'Полтава, Бульвар Богдана Хмельницького 12а',
  'extras':{'selected_items':[],'base_before_discount':1200,'discount':{'percent':0,'amount':0,'source':'none'},'chemistry':{'used_packets':2,'story_mention':True,'free_packets':2,'paid_packets':0,'price_per_packet':50,'amount':0},'settlement':{'refund_amount':250,'due_amount':0,'completed':False}}
})

# Separate immutable legacy settlement; the totals are saved facts, not a preview.
closed.update({**b,'id':closed['id'],'booking_code':'VAC-GIFT-CLOSED-001','status':'completed','deposit_returned':True})
closed['extras']=json.loads(json.dumps(b['extras']))
closed['extras']['settlement'].update(completed=True,received_amount=1700,expenses_amount=1450,prepayment_amount=200,deposit_amount=1500,refund_paid=True,due_paid=False)
with sync_playwright() as p:
 engine=os.environ.get('PLAYWRIGHT_BROWSER','chromium')
 opts={'headless':True}
 if engine=='chromium':
  opts['args']=['--no-sandbox']
  if Path('/usr/bin/chromium').exists(): opts.update(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-gpu'])
 browser=getattr(p,engine).launch(**opts)
 page=base.render_page(browser,390,844,authenticated=True,standalone=True)
 try:
  if page.locator('.pwa-update-prompt').count(): page.locator('.pwa-update-later').click()
  base.open_mobile_view(page,'bookings')
  page.wait_for_timeout(80)
  returned=page.locator('.booking-toolbar button').filter(has_text='Повернені')
  if returned.count(): returned.click(); page.wait_for_timeout(80)
  card=page.locator(f'.booking-card[data-id="{closed["id"]}"]')
  check(card.count()==1,'completed booking fixture is visible')
  # Exact delivery alignment from the user's screenshot.
  align=card.locator('.booking-delivery').evaluate('''el=>{const h=el.querySelector('.booking-delivery-head').getBoundingClientRect(),a=el.querySelector('.booking-delivery-amount').getBoundingClientRect(),addr=el.querySelector('.booking-delivery-address').getBoundingClientRect();return {headRight:h.right,amountRight:a.right,amountLeft:a.left,addressTop:addr.top,headBottom:h.bottom}}''')
  check(abs(align['headRight']-align['amountRight'])<2,'delivery 250 грн is physically right-aligned in admin card')
  check(align['addressTop']>=align['headBottom']-1,'delivery address is a separate row below amount')
  page.screenshot(path=str(ART/'mobile-390-delivery-aligned.png'),full_page=True)

  # Closed receipt must not offer Story controls or settlement writes.
  page.evaluate('''(()=>{const prior=window.fetch;window.__closedFinanceWrites=0;window.fetch=async(url,options={})=>{let body={};try{body=JSON.parse(options.body||'{}')}catch{};if(String(url).includes('vacleaner-admin-bookings-v4')&&['save_finance','save_deposit_return'].includes(body.action))window.__closedFinanceWrites++;return prior(url,options)}})()''')
  card.locator('[data-action="finance"]').click()
  page.wait_for_selector('#financeForm[data-finance-readonly="true"]')
  receipt=page.locator('#financeForm')
  receipt_snapshot=receipt.inner_text()
  check('1 450' in receipt_snapshot.replace('\u00a0',' ').replace('\u202f',' ') and '250 грн' in receipt_snapshot,'closed receipt preserves saved total and refund')
  check(receipt.locator('input,select,textarea,button[type="submit"]').count()==0,'closed settlement has no editable Story or finance controls')
  receipt.locator('footer [data-close]').click()
  card.locator('[data-action="finance"]').click()
  page.wait_for_selector('#financeForm[data-finance-readonly="true"]')
  check(page.locator('#financeForm').inner_text()==receipt_snapshot,'reopened closed receipt remains unchanged')
  check(page.evaluate('window.__closedFinanceWrites')==0,'closed receipt opening and reopening make zero finance writes')
  page.screenshot(path=str(ART/'mobile-390-closed-receipt.png'),full_page=True)
  page.locator('#financeForm footer [data-close]').click()

  page.locator('.booking-toolbar [data-filter="issued"]').click()
  card=page.locator(f'.booking-card[data-id="{b["id"]}"]')
  check(card.count()==1,'issued booking fixture is visible')
  # Wrap mock backend so save_finance mutates the fixture exactly like v8 production source.
  page.evaluate('''(()=>{const prior=window.fetch;window.__lastStoryFinancePayload=null;window.fetch=async(url,options={})=>{let p={};try{p=options.body?JSON.parse(options.body):{}}catch{};if(String(url).includes('vacleaner-admin-bookings-v4')&&p.action==='save_finance'){window.__lastStoryFinancePayload=p;const x=window.__bookings.find(v=>v.id===p.bookingId);if(x){const choice=p.storyMention?p.storyGiftChoice:'';x.extras=x.extras||{};x.extras.gifts={...(x.extras.gifts||{}),story:p.storyMention?{mention:true,eligible:true,choice,scent:null}:null};x.extras.chemistry={...(x.extras.chemistry||{}),used_packets:Number(p.usedPackets||0),story_mention:choice==='chemistry2'};const used=Number(p.usedPackets||0),free=choice==='chemistry2'?Math.min(2,used):0,chem=(used-free)*50;x.extras.chemistry.free_packets=free;x.extras.chemistry.paid_packets=used-free;x.extras.chemistry.amount=chem;x.extras.manual_charge={amount:Number(p.manualChargeAmount||0),reason:String(p.manualChargeReason||'')};x.extras_amount=chem+x.extras.manual_charge.amount;x.total_amount=Number(x.base_amount||0)+Number(x.delivery_amount||0)+x.extras_amount;const received=Number(x.prepayment_amount||200)+Number(x.deposit_amount||0);const refund=Math.max(0,received-x.total_amount),due=Math.max(0,x.total_amount-received);x.extras.settlement={...x.extras.settlement,completed:false,refund_amount:refund,due_amount:due};x.updated_at=new Date().toISOString();return {ok:true,status:200,json:async()=>({booking:x,finance:{refundAmount:refund,dueAmount:due,totalAmount:x.total_amount,receivedAmount:received}})};} }return prior(url,options);};})()''')

  card.locator('[data-action="finance"]').click()
  page.wait_for_selector('#financeForm')
  check(page.locator('input[name="storyGiftChoice"][value="chemistry2"]').is_checked(),'legacy chemistry state is initially represented honestly')
  page.locator('input[name="storyGiftChoice"][value="diffuser50"]').check()
  check(page.locator('input[name="storyGiftChoice"][value="diffuser50"]').is_checked(),'manager can select VA HOME diffuser')
  page.locator('#financeForm button[type="submit"]').click()
  page.wait_for_selector('#financeForm',state='detached')
  payload=page.evaluate('window.__lastStoryFinancePayload')
  check(payload and payload.get('storyMention') is True and payload.get('storyGiftChoice')=='diffuser50','save_finance payload carries explicit diffuser choice')

  # Reload happened after save; reopen and prove persisted server state rehydrates UI.
  page.wait_for_timeout(100)
  card=page.locator(f'.booking-card[data-id="{b["id"]}"]')
  card.locator('[data-action="finance"]').click(); page.wait_for_selector('#financeForm')
  check(page.locator('input[name="storyGiftChoice"][value="diffuser50"]').is_checked(),'saved diffuser reopens as selected')
  check(not page.locator('input[name="storyGiftChoice"][value="chemistry2"]').is_checked(),'chemistry option does not steal selection back')
  live=page.locator('#live').inner_text()
  check('100 грн' in live and '2 − 0 бонус' in live,'diffuser selection charges used chemistry instead of granting two free portions')
  page.screenshot(path=str(ART/'mobile-390-diffuser-persisted.png'),full_page=True)
  # New contract: count all actually used packets; allow a justified +UAH fee.
  page.locator('#financeForm [name="used"]').fill('10')
  page.locator('#financeForm [name="manualChargeAmount"]').fill('150')
  check('500 грн' in page.locator('#live').inner_text(),'10 paid portions are 500 UAH without story chemistry gift')
  check('150 грн' in page.locator('#live').inner_text(),'manual +150 updates finance preview')
  page.locator('#financeForm button[type="submit"]').click()
  check(page.locator('#financeForm').count()==1,'positive extra fee requires an explanation')
  page.locator('#financeForm [name="manualChargeReason"]').fill('Продовження на 2 години')
  page.locator('#financeForm button[type="submit"]').click()
  page.wait_for_selector('#financeForm',state='detached')
  payload=page.evaluate('window.__lastStoryFinancePayload')
  check(payload and payload.get('usedPackets')==10 and payload.get('manualChargeAmount')==150 and payload.get('manualChargeReason')=='Продовження на 2 години','finance payload stores quantity, positive amount and reason')
  page.wait_for_timeout(100)
  card=page.locator(f'.booking-card[data-id="{b["id"]}"]')
  card.locator('[data-action="finance"]').click(); page.wait_for_selector('#financeForm')
  check(page.locator('#financeForm [name="used"]').input_value()=='10','chemistry quantity survives save and reopening')
  check(page.locator('#financeForm [name="manualChargeAmount"]').input_value()=='150','manual charge survives save and reopening')
  check(page.locator('#financeForm [name="manualChargeReason"]').input_value()=='Продовження на 2 години','charge reason survives reopening')
  live=page.locator('#live').inner_text()
  check('500 грн' in live and '150 грн' in live and '400 грн' in live,'settlement is 1200 rent + 250 delivery + 500 chemistry + 150 fee, less 1700 received = 400 due')
  page.screenshot(path=str(ART/'mobile-390-manual-charge-persisted.png'),full_page=True)

 finally:
  browser.close()

result={'passed':passed,'failed':failed,'status':'passed' if not failed else 'failed'}
(ART/'result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result,ensure_ascii=False))
raise SystemExit(1 if failed else 0)
