"""Read-only actual Operations receipt and discount UI, synthetic data only."""
import argparse
import json
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
import e2e_smoke as smoke
import mobile_forms_qa as forms
from admin_entrypoint_finance_qa import pages_server

def run(root, browser_name, width, out, editable_only=False):
    out.mkdir(parents=True, exist_ok=True)
    checks=smoke.Checks(out)
    config=json.loads((smoke.PROJECT_ROOT/'config/vacleaner.json').read_text())
    config['catalog']['puzziPacketPrice']=70
    b=smoke.booking('00000000-0000-4000-8000-000000000081','VAC-QA-RECEIPT','completed',-1,0)
    b.update(customer_name='Синтетичний клієнт',customer_phone='+380000000001',customer_telegram='',customer_comment='',fulfillment_address='',fulfillment='delivery',base_amount=600,extras_amount=150,delivery_amount=250,total_amount=1000,completed_at=b['end_at'])
    b['extras']={'base_before_discount':700,'discount':{'amount':100,'primary_source':'manual','reason':'<b>Тестове коригування</b>'},'delivery':{'actual':{'outbound':True,'return':False}},'selected_items_amount':50,'selected_items':[{'label':'<i>Тестова насадка</i>','price':50}],'chemistry':{'amount':50,'paid_packets':1,'price_per_packet':50},'manual_charge':{'amount':50,'reason':'Тестове донарахування'},'settlement':{'prepayment_amount':200,'deposit_amount':1000,'received_amount':1200,'expenses_amount':1000,'refund_amount':200,'due_amount':0,'refund_paid':True,'due_paid':False,'completed':True}}
    legacy=smoke.booking('00000000-0000-4000-8000-000000000083','VAC-QA-LEGACY','completed',-2,-1)
    legacy.update(customer_name='Синтетичний клієнт legacy',customer_phone='+380000000002',customer_telegram='',customer_comment='',fulfillment_address='',fulfillment='delivery',completed_at=legacy['end_at'])
    legacy['extras']={'settlement':{'due_amount':17,'due_paid':False}}
    legacy['deposit_returned']=False  # Completed status alone protects an incomplete legacy snapshot.
    i=smoke.booking('00000000-0000-4000-8000-000000000082','VAC-QA-ISSUED','issued',0,1)
    i.update(customer_name='Синтетичний клієнт',customer_phone='+380000000003',customer_telegram='',customer_comment='',fulfillment_address='')
    i['extras']['chemistry']={'used_packets':4,'paid_packets':4,'story_mention':False,'price_per_packet':50,'amount':200}
    i.update(extras_amount=200,total_amount=900)
    # A returned deposit always locks the receipt, even if an old row is still marked issued.
    returned=smoke.booking('00000000-0000-4000-8000-000000000086','VAC-QA-RETURNED','issued',0,1)
    returned.update(customer_name='Синтетичний клієнт повернення',deposit_returned=True,extras_amount=200,total_amount=900)
    returned['extras']={'chemistry':{'amount':200,'paid_packets':4,'price_per_packet':50},'settlement':{'prepayment_amount':200,'deposit_amount':1000,'received_amount':1200,'expenses_amount':900,'refund_amount':300,'due_amount':0,'refund_paid':True,'due_paid':False}}
    promo=smoke.booking('00000000-0000-4000-8000-000000000084','VAC-QA-PROMO','completed',-2,-1)
    promo.update(customer_name='',customer_phone='',customer_telegram='',customer_comment='',fulfillment_address='',fulfillment='pickup',base_amount=600,extras_amount=90,delivery_amount=0,completed_at=promo['end_at'])
    promo['extras']={'base_before_discount':700,'discount':{'source':'promo','amount':100},'promo':{'campaign_name':'Тестова акція'},'delivery':{'actual':{'outbound':False,'return':False}},'selected_items_amount':60,'selected_items':[{'label':'Тестова позиція','price':55}],'chemistry':{'amount':30},'manual_charge':None,'settlement':{'prepayment_amount':200,'deposit_amount':1000,'received_amount':1200,'expenses_amount':690,'refund_amount':510,'due_amount':0,'refund_paid':False,'due_paid':False}}
    aggregate=smoke.booking('00000000-0000-4000-8000-000000000085','VAC-QA-AGGREGATE','completed',-3,-2)
    aggregate.update(customer_name='',customer_phone='',customer_telegram='',customer_comment='',fulfillment_address='',fulfillment='pickup',base_amount=600,extras_amount=100,delivery_amount=0,completed_at=aggregate['end_at'])
    aggregate['extras']={'base_before_discount':700,'discount':{'source':'loyalty','amount':100},'delivery':{'actual':{'outbound':False,'return':False}},'selected_items_amount':60,'selected_items':[{'label':'Тестова позиція','price':60}],'chemistry':{'amount':30},'manual_charge':None,'settlement':{'prepayment_amount':200,'deposit_amount':1000,'received_amount':1200,'expenses_amount':700,'refund_amount':500,'due_amount':0,'refund_paid':True,'due_paid':False}}
    forms.fixtures=lambda **kwargs:[b,legacy,promo,aggregate,i,returned]
    sizes=[(320,568),(390,664),(440,894)] if width==440 else [(1440,900)]
    with pages_server(root) as base,sync_playwright() as p:
        opts={'headless':True}
        if browser_name=='chromium': opts['args']=['--no-sandbox']
        executable=os.environ.get(f'PLAYWRIGHT_{browser_name.upper()}_EXECUTABLE')
        if executable: opts['executable_path']=executable
        browser=getattr(p,browser_name).launch(**opts)
        for w,h in sizes:
            for kind,booking in [('receipt',b),('legacy',legacy),('promo',promo),('aggregate',aggregate),('discount',i),('discount-close',i),('returned',returned)]:
                if editable_only and not kind.startswith('discount'):continue
                label=f'{browser_name}-{w}x{h}-{kind}'
                profile={'viewport':{'width':w,'height':h},'service_workers':'block'}
                if w<=900:
                    profile.update({k:v for k,v in p.devices['iPhone 13'].items() if k not in ('default_browser_type','viewport')})
                    profile['device_scale_factor']=1
                ctx=browser.new_context(**profile)
                ctx.add_init_script(smoke.session_script())
                if w<=900:ctx.add_init_script("Object.defineProperty(navigator,'standalone',{get:()=>true})")
                forbidden=[];errors=[]
                smoke.install_routes(ctx,base,forms.readonly_api(config,forbidden,include_actual_delivery=True))
                page=ctx.new_page();page.on('pageerror',lambda err:errors.append(str(err)))
                try:
                    page.goto(base+'/admin/bronuvannia/#bookings',wait_until='networkidle')
                    expect(page.locator('html')).to_have_attribute('data-admin-ui','operations')
                    if w==440:page.evaluate("document.documentElement.style.setProperty('--pwa-safe-top','0px');document.documentElement.style.setProperty('--pwa-safe-bottom','34px')")
                    nav=page.locator('.mobile-nav button[data-mobile-view="bookings"]')
                    if nav.is_visible():nav.click()
                    if booking['status']=='completed':
                        completed=page.locator('#view .booking-toolbar [data-filter="completed"]')
                        if not completed.is_visible():page.get_by_role('button',name='Фільтри',exact=True).click()
                        completed.click()
                    card=page.locator('.booking-card[data-id="'+booking['id']+'"]')
                    expect(card).to_be_visible()
                    action='complete' if kind in ['discount-close','returned'] else 'finance'
                    btn=card.locator(f'[data-action="{action}"]')
                    if not btn.is_visible():card.locator('.booking-row-head').click();btn=page.locator(f'.detail [data-action="{action}"]')
                    btn.click()
                    form=page.locator('#financeForm');expect(form).to_be_visible()
                    if kind.startswith('discount'):
                        expect(form.locator('h2')).to_have_text('Закриття оренди' if kind=='discount-close' else 'Попередній розрахунок')
                        expect(form.locator('#live .finance-flow-expenses')).to_contain_text('200 грн')
                        expect(form.locator('#live .finance-flow-expenses')).not_to_contain_text('280 грн')
                        expect(form.locator('.packet-field .field-help')).to_contain_text('Вартість — 50 грн за платну порцію.')
                        form.locator('[data-discount-choice=fixed]').click()
                        inp=form.locator('[data-discount-fixed]');inp.fill('200');inp.focus();inp.scroll_into_view_if_needed()
                        expect(inp).to_be_focused()
                        expect(form.locator('.discount-fixed-row em')).to_have_text('грн')
                        expect(form.locator('.discount-fixed-row i')).to_have_count(0)
                        expect(form.locator('[name=manualDiscountValue]')).to_have_value('200')
                        style=inp.evaluate("""el=>{const s=getComputedStyle(el),w=getComputedStyle(el.parentElement);return {shadow:s.boxShadow,outline:s.outlineStyle,border:parseFloat(s.borderWidth),wrapper:w.boxShadow,overflow:el.parentElement.scrollWidth-el.parentElement.clientWidth}}""")
                        checks.check(style['shadow']=='none' and style['outline']=='none' and style['border']==0 and style['wrapper']!='none' and style['overflow']<=1,label+': wrapper focus only, no blue bars or clipping '+repr(style))
                        checks.screenshot(page,label+'.png')
                        # The booking header and action footer are outside the actual
                        # scroll viewport. Prove every money row is reachable and not
                        # obscured after editing, instead of judging a mid-scroll crop.
                        reached=form.locator('#live .finance-flow-group>div,#live .finance-flow-final').evaluate_all('''nodes=>nodes.map(el=>{
                            el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
                            const r=el.getBoundingClientRect(),area=el.closest('.modal-layout').getBoundingClientRect(),foot=el.closest('form').querySelector('footer').getBoundingClientRect(),head=el.closest('form').querySelector('.finance-booking-head').getBoundingClientRect();
                            const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
                            return {label:el.innerText,reachable:r.top>=Math.max(area.top,head.bottom)-1&&r.bottom<=Math.min(area.bottom,foot.top)+1&&Boolean(hit&&(hit===el||el.contains(hit)))}
                        })''')
                        checks.check(len(reached)>6 and all(item['reachable'] for item in reached),label+': all editable receipt rows reachable after choosing a discount '+repr(reached))
                        checks.screenshot(page,label+'-summary-reachable.png')
                        if kind=='discount-close':
                            footer=form.locator('footer');expect(footer).to_be_visible()
                            geo=footer.locator('.btn').evaluate_all('els=>els.map(el=>{const r=el.getBoundingClientRect();return {height:r.height,clear:r.bottom<=innerHeight+1&&r.top>=0}})')
                            checks.check(len(geo)>=2 and all(44<=x['height']<=75 and x['clear'] for x in geo),label+': final footer buttons remain normal-size and visible '+repr(geo))
                        page.keyboard.press('Escape')
                    else:
                        expect(form).to_have_attribute('data-finance-readonly','true')
                        expect(form.locator('input,select,textarea,[type=submit]')).to_have_count(0)
                        rows={smoke.normalized_text(row.locator('span').inner_text()):smoke.normalized_text(row.locator('strong').inner_text()) for row in form.locator('.receipt-row').all()}
                        if kind=='receipt':
                            expected={'Передоплата':'200 грн','Залоговий платіж':'1 000 грн','Всього отримано':'1 200 грн','Оренда до знижки':'700 грн','Коригування оренди':'−100 грн','Оренда після знижки':'600 грн','Доставка':'250 грн','<i>Тестова насадка</i>':'50 грн','Хімія · 1 × 50 грн':'50 грн','Донарахування':'50 грн','Загальна вартість':'1 000 грн','Повернуто клієнту':'200 грн','Доплата клієнта':'0 грн'}
                            checks.check(rows==expected,label+': authoritative amounts exact '+repr(rows))
                            expect(form.locator('.receipt-directions')).to_contain_text('Доставили: Так · Забрали: Ні')
                            expect(form.locator('.receipt-confirm').first).to_have_text('Повернення: Підтверджено')
                            expect(form.locator('.receipt-confirm').last).to_have_text('Доплата: Не потрібно')
                            expect(form.locator('.receipt-refund-paid strong')).to_have_text('200 грн')
                            expect(form.locator('.receipt-outcome-neutral strong')).to_have_text('0 грн')
                            expect(form.locator('.receipt-detail').first).to_have_text('<b>Тестове коригування</b>')
                            expect(form.locator('.receipt-detail b,.receipt-extra-item i')).to_have_count(0)
                            if w in (320,390):
                                snap=form.locator('.receipt-snapshot')
                                expect(snap).to_be_visible()
                                checks.check([smoke.normalized_text(t) for t in snap.locator('dd').all_text_contents()]==['1 200 грн','1 000 грн','200 грн','0 грн'],label+': compact snapshot uses immutable totals')
                                checks.check(snap.evaluate("el=>{const r=el.getBoundingClientRect(),f=el.closest('#financeForm').querySelector('footer').getBoundingClientRect();return r.top>=0&&r.bottom<=f.top+1}"),label+': compact snapshot fits one screenshot')

                        elif kind=='returned':
                            checks.check(rows['Самовивіз']=='0 грн' and rows['Хімія · 4 × 50 грн']=='200 грн' and rows['Загальна вартість']=='900 грн' and rows['Повернуто клієнту']=='300 грн',label+': issued/deposit-returned pickup remains immutable with or without actual delivery data')
                            expect(form.locator('.receipt-directions')).to_have_text('Доставили: Немає даних · Забрали: Немає даних')
                        elif kind=='promo':
                            checks.check(rows['Знижка за промокодом']=='−100 грн' and rows['Самовивіз']=='0 грн' and rows['Додатково всього']=='90 грн' and rows['Додаткові позиції']=='60 грн' and rows['Тестова позиція']=='55 грн' and rows['Хімія']=='30 грн',label+': saved source and mismatch retained '+repr(rows))
                            expect(form.locator('.receipt-detail').first).to_have_text('Тестова акція')
                            expect(form.locator('.receipt-refund-paid')).to_have_count(0)
                            expect(form.locator('.receipt-detail').last).to_have_text('Збережена деталізація неповна')
                            expect(form.locator('.receipt-confirm').first).to_have_text('Повернення: Не підтверджено')
                        elif kind=='aggregate':
                            checks.check(rows['Знижка за лояльність']=='−100 грн' and rows['Додатково всього']=='100 грн' and rows['Тестова позиція']=='60 грн' and rows['Хімія']=='30 грн',label+': independent aggregate mismatch preserves authoritative value '+repr(rows))
                            expect(form.locator('.receipt-detail').last).to_have_text('Збережена деталізація неповна')
                        else:
                            checks.check(rows['Передоплата']==rows['Залоговий платіж']==rows['Всього отримано']==rows['Оренда до знижки']==rows['Знижка на оренду']==rows['Повернення клієнту']=='Немає даних' and rows['Доплата клієнта']=='17 грн',label+': absent legacy snapshot fields remain unavailable '+repr(rows))
                            expect(form.locator('.receipt-directions')).to_have_text('Доставили: Немає даних · Забрали: Немає даних')
                            expect(form.locator('.receipt-confirm').last).to_have_text('Доплата: Не підтверджено')
                            expect(form.locator('.receipt-refund-paid')).to_have_count(0)
                            expect(form.locator('.receipt-due strong')).to_have_text('17 грн')
                            expect(form.locator('.receipt-outcome-neutral strong')).to_have_text('Немає даних')
                        close=form.locator('footer [data-close]');expect(close).to_be_visible()
                        geom=close.evaluate("""el=>{const r=el.getBoundingClientRect(),f=el.closest('footer').getBoundingClientRect(),p=el.closest('#financeForm').getBoundingClientRect();return {height:r.height,width:r.width,footerWidth:f.width,clear:r.bottom<=innerHeight+1&&r.top>=0,formWidth:p.width}}""")
                        checks.check(geom['height']>=48 and geom['width']>=geom['footerWidth']-48 and geom['clear'],label+': 48px full-width visible close '+repr(geom))
                        checks.check(smoke.no_horizontal_overflow(page),label+': no horizontal overflow')
                        checks.screenshot(page,label+'-top.png')
                        scroll=form.locator('.receipt-scroll')
                        if w==440 and kind=='receipt': checks.check(scroll.evaluate('el=>el.scrollHeight<=el.clientHeight+1'),label+': one-screen completed receipt')
                        scroll.evaluate('el=>el.scrollTop=el.scrollHeight')
                        end=form.locator('.receipt-confirm').last
                        checks.check(end.evaluate("""el=>{const r=el.getBoundingClientRect(),p=el.closest('.receipt-scroll').getBoundingClientRect();return r.bottom<=p.bottom+1&&r.top>=p.top-1}"""),label+': final amount and status reachable')
                        checks.screenshot(page,label+'-bottom.png')
                        close.click();expect(form).not_to_be_attached()
                    checks.check(not forbidden and not errors,label+': no backend writes or runtime errors')
                finally:ctx.close()
        browser.close()
    print(json.dumps({'passed':checks.passed,'failed':checks.failed},ensure_ascii=False))
    if checks.failed:raise SystemExit(1)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--root',required=True);parser.add_argument('--browser',choices=['chromium','webkit'],required=True);parser.add_argument('--width',type=int,choices=[440,1440],required=True);parser.add_argument('--artifacts',required=True);parser.add_argument('--editable-only',action='store_true')
    a=parser.parse_args();run(Path(a.root),a.browser,a.width,Path(a.artifacts),a.editable_only)
