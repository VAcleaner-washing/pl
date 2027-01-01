"""Public Premium Clean journey against static export, intercepted read/create API only."""
import argparse,json,os,re
from datetime import date,timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from e2e_smoke import static_server, install_routes, make_api_handler, choose_booking_slot,next_weekend,normalized_text
from public_quiz_single_choice_qa import exercise as exercise_single_choice

parser=argparse.ArgumentParser()
parser.add_argument('--root',default='dist')
parser.add_argument('--browser',default='chromium',choices=['chromium','webkit'])
parser.add_argument('--artifacts',default='premium-public-test-results')
parser.add_argument('--widths',default='320,390,440,1440',help='Comma-separated viewport widths')
parser.add_argument('--direct-prefill-only',action='store_true',help='Run only the separate direct booking-entry regression')
args=parser.parse_args()
config=json.loads(Path('config/vacleaner.json').read_text())
product='puzzi_sc2_abir'
out=Path(args.artifacts);out.mkdir(parents=True,exist_ok=True)
events=[]
fallback=make_api_handler(config)
def api(route):
    try: body=route.request.post_data_json or {}
    except Exception: body={}
    if '/vacleaner-booking-v5' in route.request.url and body.get('productCode')==product:
        events.append(body)
        action=body.get('action')
        if action=='availability':
            start=date.fromisoformat(body['startDate'])
            weekend=start.weekday()>=5
            full=start.weekday()==5 and (date.fromisoformat(body['returnDate'])-start).days==1 and body['pickupWindow']=='morning' and body['returnWindow']=='evening'
            rate=2900 if full else 1800 if weekend else 1700
            result={'available':True,'remaining':{'puzzi':1,'sc2':1,'abir':1},'estimate':{'baseBeforeDiscount':rate,'baseAmount':rate,'extrasAmount':0,'deliveryAmount':0,'totalAmount':rate,'rentalDays':2 if full else 1,'prepaymentAmount':200,'depositAmount':3000 if full else 2000,'storyGiftEligible':True}}
        elif action=='create':
            result={'success':True,'bookingCode':'VAC-PREMIUM-FIXTURE','status':'pending','telegramText':'Вітаю! Створив(ла) заявку VAC-PREMIUM-FIXTURE на Premium Clean. Прошу підтвердити дату.'}
        else:
            return fallback(route)
        return route.fulfill(status=200,content_type='application/json',body=json.dumps(result),headers={'Access-Control-Allow-Origin':route.request.headers.get('origin','*'),'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info'})
    return fallback(route)

with static_server(Path(args.root).resolve()) as base,sync_playwright() as p:
    opts={'headless':True}
    if args.browser=='chromium':
        opts['args']=['--no-sandbox','--disable-dev-shm-usage']
        if os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'):opts['executable_path']=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
    browser=getattr(p,args.browser).launch(**opts)
    # Use the existing Chromium/WebKit Premium lane: one representative phone
    # covers every single-choice branch, while the Premium matrix below checks
    # framed windows and result/handoff across all of its usual widths.
    if not args.direct_prefill_only:
        single_artifacts=Path(args.artifacts)/'single-choice'
        single_artifacts.mkdir(parents=True,exist_ok=True)
        exercise_single_choice(browser,base,config,402,single_artifacts,args.browser)
    cases=[] if args.direct_prefill_only else [(width,False) for width in map(int,args.widths.split(','))]
    # Full reload into a quiz-prefilled URL can activate booking listeners after DOMContentLoaded.
    cases.append((390,True))
    for width,direct in cases:
        ctx=browser.new_context(viewport={'width':width,'height':{320:740,390:844,440:956,1440:930}.get(width,930)},service_workers='block',is_mobile=width<=620,has_touch=width<=620)
        install_routes(ctx,base,api)
        page=ctx.new_page();page.set_default_timeout(8000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        out=Path(args.artifacts)/('direct-prefill' if direct else '.')
        out.mkdir(parents=True,exist_ok=True)
        if direct:
            page.goto(base+'/bronuvannia/?from=quiz&product=puzzi_sc2_abir&promo=PIDBIR5',wait_until='networkidle')
        else:
            for path,selector in [('/', '.v21-package-grid article'),('/komplekty/','.package-page-grid article')]:
                page.goto(base+path,wait_until='networkidle')
                expect(page.locator('html')).to_have_attribute('data-vacleaner-hydrated','1')
                card=page.locator(selector).filter(has=page.locator('a[href*="product=puzzi_sc2_abir"]'))
                expect(card).to_have_count(1);expect(card).to_contain_text('PREMIUM CLEAN')
                assert all(x in normalized_text(card.inner_text()) for x in ['1 700 грн','1 800 грн','2 900 грн'])
                assert 'Jimmy' not in card.inner_text()
                assert page.evaluate('()=>document.documentElement.scrollWidth<=innerWidth+1')
                assert not errors,errors
                card.scroll_into_view_if_needed();card.screenshot(path=str(out/f'card-{width}-{path.strip("/") or "home"}.png'))
            if width==1440:
                page.goto(base+'/',wait_until='networkidle')
                link=page.locator('.site-header a[href="/komplekty/"],.site-header a[href="/komplekty"]').filter(visible=True).first
                expect(link).to_be_visible()
                link.click()
                expect(page).to_have_url(re.compile('/komplekty/?$'))
                expect(page.locator('.package-page-grid article').filter(has=page.locator('a[href*="product=puzzi_sc2_abir"]'))).to_have_count(1)
                expect(page.locator('.package-page-grid article.package-card-large')).to_have_count(7)
                print('PASS desktop Home → Комплекти navigation retains seven cards and one Premium',flush=True)
            page.goto(base+'/tekhnika/karcher-puzzi-8-1/',wait_until='networkidle')
            for price in page.locator('.puzzi-price strong').all():
                assert price.evaluate('e=>{const r=document.createRange();r.selectNodeContents(e);return r.getClientRects().length}')==1
            assert page.evaluate('()=>document.documentElement.scrollWidth<=innerWidth+1')
            page.screenshot(path=str(out/f'puzzi-price-{width}.png'))
            page.goto(base+'/pidbir/',wait_until='networkidle')
            page.screenshot(path=str(out/f'quiz-step1-{width}.png'))
            for val in ['textile','kitchen','windows']:page.locator(f'.vq-option[data-value="{val}"]').click()
            page.locator('.vq-next').click()
            assert page.locator('.vq-progress__meta').evaluate('e=>e.scrollWidth<=e.clientWidth+1'), 'quiz progress label is not truncated'
            page.screenshot(path=str(out/f'quiz-step2-{width}.png'))
            page.locator('.vq-option[data-value="none"]').click();page.locator('.vq-next').click();page.screenshot(path=str(out/f'quiz-step3-{width}.png'))
            page.locator('.vq-option[data-value="corners"]').click();page.locator('.vq-next').click();page.screenshot(path=str(out/f'quiz-step4-{width}.png'))
            frame_option=page.locator('.vq-option[data-value="frames"]');frame_option.click()
            expect(frame_option).to_have_attribute('aria-pressed','true');expect(frame_option.locator('.vq-option__check')).to_have_text('✓')
            expect(page.locator('.vq-next')).to_be_enabled();page.locator('.vq-next').click()
            expect(page.locator('.vq-result__product h3')).to_have_text('PREMIUM CLEAN')
            assert '1 615' in normalized_text(page.locator('.vq-result__rental-price').inner_text())
            expect(page.locator('.vq-book')).to_have_attribute('href',re.compile(r'product=puzzi_sc2_abir'))
            page.screenshot(path=str(out/f'quiz-{width}.png'))
            print('quiz done',width,flush=True);page.locator('.vq-book').click(timeout=8000);print('navigated',page.url,flush=True)
        expect(page.locator(f'.booking-products button[data-product-code="{product}"]')).to_have_attribute('aria-pressed','true')
        cta=page.locator('.booking-mobile-summary button')
        print('prefill',width,flush=True)
        expect(page.locator('html')).to_have_attribute('data-vacleaner-hydrated','1')
        expect(page.locator(f'.booking-products button[data-product-code="{product}"] strong')).to_have_text('PREMIUM CLEAN')
        assert 'Premium Clean' not in page.locator('body').inner_text(), 'mixed-case customer label after Smart Guide transfer'
        if width<=620:
            expect(page.locator('.booking-form')).to_have_attribute('data-vx-mobile-stepper-bound','1')
            if not page.locator('#booking-dates.is-vx-active').count():
                expect(cta).to_contain_text('Обрати дату')
                cta.click()
            expect(page.locator('#booking-dates.is-vx-active')).to_be_visible()
        print('dates',width,flush=True)
        if width<=620:
            note=page.locator('.vx-mobile-deposit')
            assert note.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), 'full deposit note must fit'
            assert page.locator('.booking-mobile-summary').evaluate('e=>getComputedStyle(e).position')==('static' if width<=360 else 'fixed')
        page.screenshot(path=str(out/f'booking-dates-{width}.png'),full_page=True)
        dates=page.locator('.booking-date-grid input[type="date"]')
        start,finish=next_weekend()
        def pick_date(index,value):
            page.locator('.vx-date-trigger').nth(index).click()
            if index==0:page.screenshot(path=str(out/f'booking-calendar-{width}.png'))
            # A 42-cell month grid includes disabled dates from adjacent months.
            # Their presence must not be mistaken for a selectable date (e.g.
            # Saturday 2 January in the December 2026 grid).
            day=page.locator(f'.vx-calendar-day:not(.is-outside)[data-date="{value}"]')
            if not day.count():
                next_month=page.locator('.vx-calendar-next')
                expect(next_month).to_be_enabled()
                next_month.click()
            expect(day).to_have_count(1)
            expect(day).to_be_visible()
            expect(day).to_be_enabled()
            day.click()
            expect(dates.nth(index)).to_have_value(value)
        pick_date(0,start);choose_booking_slot(page,0,'morning')
        pick_date(1,finish);choose_booking_slot(page,1,'morning')
        expect(page.locator('.availability-card')).to_have_class(re.compile('available'));print('availability',width,flush=True)
        expect(page.locator('.vx-summary-deposit strong')).to_have_text(re.compile(r'2\s000\sгрн'))
        expect(page.locator('.booking-summary-total strong')).to_have_text(re.compile(r'1\s800\sгрн'))
        choose_booking_slot(page,1,'evening')
        expect(page.locator('.vx-summary-deposit strong')).to_have_text(re.compile(r'3\s000\sгрн'))
        expect(page.locator('.booking-summary-total strong')).to_have_text(re.compile(r'2\s900\sгрн'))
        assert any(x.get('action')=='availability' and x.get('returnWindow')=='evening' for x in events)
        if width<=620:cta.click()
        page.screenshot(path=str(out/f'booking-fulfillment-{width}.png'),full_page=True)
        page.locator('.booking-choice-row button',has_text='Самовивіз').click()
        expect(page.locator('.booking-story-toggle input')).to_be_visible()
        page.locator('.booking-story-toggle input').check()
        expect(page.locator('.booking-story-gift')).to_contain_text('50 мл')
        gift='chemistry2' if width<=620 else 'diffuser50'
        page.locator(f'.booking-gift-options label:has(input[value="{gift}"])').click()
        expect(page.locator(f'input[name="storyGift"][value="{gift}"]')).to_be_checked()
        expect(page.locator('.booking-gift-options input:checked')).to_have_count(1)
        page.screenshot(path=str(out/f'booking-gift-{width}.png'),full_page=True)
        if width<=620: cta.click()
        # User-facing payload verified end to end with synthetic POST only.
        contact=page.locator('#booking-contact .booking-contact-grid input')
        contact.nth(0).fill('Тест Premium');contact.nth(1).fill('+380951111111')
        page.locator('#booking-contact .booking-consent:not(.vx-marketing-consent) > input').check()
        if width<=620:
            # Wait for the deposit renderer after React replaces/hides a wizard step.
            # Capturing before this used to show a stale 'after choosing dates' label.
            expect(page.locator('.vx-mobile-deposit')).to_have_text(re.compile(r'Залоговий платіж: 3\s000\sгрн'))
        page.screenshot(path=str(out/f'booking-{width}.png'))
        submit=cta if width<=620 else page.locator('.booking-form button[type="submit"]:visible').first
        expect(submit).to_be_enabled()
        submit.click()
        expect(page.locator('.booking-success')).to_contain_text('VAC-PREMIUM-FIXTURE')
        page.screenshot(path=str(out/f'booking-success-{width}.png'),full_page=True)
        from urllib.parse import unquote
        links=page.locator('.booking-success a').evaluate_all('xs=>xs.map(x=>x.href)')
        assert any('на PREMIUM CLEAN. Прошу' in unquote(link) for link in links), 'customer-ready Telegram message keeps uppercase'
        recorded=[x for x in events if x.get('action')=='create'][-1]
        assert recorded['productCode']==product and recorded['storyGiftChoice']==gift and recorded['promoCode']=='PIDBIR5',recorded
        assert recorded['pickupWindow']=='morning' and recorded['returnWindow']=='evening',recorded
        print('PASS',width,'direct-prefill reload' if direct else 'home/package/quiz path','weekend rate/deposit, mutually exclusive Stories choice and synthetic create payload')
        assert not errors,errors
        ctx.close()
    # Live settings override, same persisted catalog source for every public surface.
    import copy
    live_config=copy.deepcopy(config)
    live_config['catalog']['products'][product].update(weekday=1750,weekend=1850,saturdaySunday=2950)
    live_ctx=browser.new_context(viewport={'width':1440,'height':930},service_workers='block')
    install_routes(live_ctx,base,make_api_handler(live_config))
    page=live_ctx.new_page()
    for path,selector in [('/', '.v21-package-grid article'),('/komplekty/','.package-page-grid article')]:
        page.goto(base+path,wait_until='networkidle')
        card=page.locator(selector).filter(has=page.locator('a[href*="product=puzzi_sc2_abir"]'))
        expect(card).to_contain_text(re.compile(r'1\s750\sгрн'))
        expect(card).to_contain_text(re.compile(r'1\s850\sгрн'))
        expect(card).to_contain_text(re.compile(r'2\s950\sгрн'))
    page.goto(base+'/pidbir/',wait_until='networkidle')
    for val in ['textile','kitchen','windows']:page.locator(f'.vq-option[data-value="{val}"]').click()
    page.locator('.vq-next').click()
    page.locator('.vq-option[data-value="none"]').click();page.locator('.vq-next').click()
    page.locator('.vq-option[data-value="corners"]').click();page.locator('.vq-next').click()
    frame_option=page.locator('.vq-option[data-value="frames"]');frame_option.click()
    expect(frame_option).to_have_attribute('aria-pressed','true');expect(frame_option.locator('.vq-option__check')).to_have_text('✓')
    expect(page.locator('.vq-next')).to_be_enabled();page.locator('.vq-next').click()
    expect(page.locator('.vq-result__rental-price s')).to_have_text(re.compile(r'1\s750\sгрн'))
    expect(page.locator('.vq-result__rental-price strong')).to_contain_text(re.compile(r'1\s662\sгрн'))
    page.locator('.vq-book').click()
    card=page.locator(f'.booking-products button[data-product-code="{product}"]')
    expect(card).to_contain_text(re.compile(r'1\s750\sгрн'))
    expect(card).to_contain_text(re.compile(r'1\s850\sгрн'))
    expect(card).to_contain_text(re.compile(r'2\s950\sгрн'))
    print('PASS live edited rates propagate to home, packages, quiz discount and booking card',flush=True)
    live_ctx.close()
    browser.close()
