"""Read-only calendar containment and named time controls on a built artifact.

All nonlocal traffic is intercepted. No production data or provider is used.
Viewport/device flags are emulation, not physical iPhone certification.
"""
import argparse
import json
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, sync_playwright, expect
import e2e_smoke as smoke
import admin_idle_qa as idle
from admin_entrypoint_finance_qa import pages_server


def latest_boundary(now):
    boundary = now.replace(hour=22, minute=21, second=0, microsecond=0)
    if boundary > now:
        boundary -= timedelta(days=1)
    return boundary


def main():
    early = datetime(2026, 1, 1, 1, tzinfo=timezone.utc)
    previous = datetime(2025, 12, 31, 22, 21, tzinfo=timezone.utc)
    assert latest_boundary(early) == previous
    assert latest_boundary(previous) == previous
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',default='dist')
    parser.add_argument('--artifacts',default='pwa-test-results/calendar-controls')
    parser.add_argument('--browser',choices=['chromium','webkit'],default='chromium')
    parser.add_argument('--widths',default='320,440,956,1024,1280,1440,1648')
    parser.add_argument('--baseline',action='store_true',help='Require the immutable61 956px containment counterexample')
    args=parser.parse_args()
    root=Path(args.root).resolve();out=Path(args.artifacts).resolve();out.mkdir(parents=True,exist_ok=True)
    config=json.loads((smoke.PROJECT_ROOT/'config/vacleaner.json').read_text())
    results=[]
    with pages_server(root) as base,sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(**({'headless':True,'args':['--no-sandbox']} if args.browser=='chromium' else {'headless':True}))
        for width in map(int,args.widths.split(',')):
            # Exercise the UTC/Kyiv date boundary on every run, including summer time.
            now=datetime.now(timezone.utc)
            instant=latest_boundary(now)
            assert instant<=now
            business_day=instant.astimezone(ZoneInfo('Europe/Kyiv')).date()
            assert business_day==instant.date()+timedelta(days=1)
            forbidden=[];outside=[];errors=[]
            context=browser.new_context(viewport={'width':width,'height':956 if width<=440 else 440 if width==956 else 700},service_workers='block',timezone_id='Europe/Kyiv')
            context.add_init_script(smoke.session_script())
            if width==440 and not args.baseline:
                context.add_init_script("Object.defineProperty(navigator,'standalone',{value:true})")
            api=idle.fixtures(config,28,8,forbidden)
            if not args.baseline:
                reserved=smoke.booking('00000000-0000-4000-8000-000000000098','VAC-CAL-QA','confirmed',0,2)
                start=business_day.isoformat()
                finish=(business_day+timedelta(days=2)).isoformat()
                reserved.update(start_date=start,return_date=finish,start_at=f'{start}T07:00:00.000Z',end_at=f'{finish}T09:30:00.000Z')
                reserved['vacleaner_booking_resources']=[{'resource_code':'puzzi','quantity':1}]
                api.bookings.append(reserved)
            def handle(route):
                request=route.request;url=urlsplit(request.url)
                if request.url.startswith(base+'/'):return route.continue_()
                if url.scheme+'://'+url.netloc!=smoke.SUPABASE_HOST:
                    outside.append({'host':url.hostname,'path':url.path});return route.abort()
                if request.method=='OPTIONS':return route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'})
                if url.path.startswith('/auth/v1/'):
                    return route.fulfill(status=200,content_type='application/json',headers={'Access-Control-Allow-Origin':'*'},body='{"id":"00000000-0000-4000-8000-000000000099"}')
                payload=(request.post_data_json or {}) if request.method=='POST' else {}
                if not args.baseline and payload.get('action')=='calendar' and payload.get('from'):
                    first=date.fromisoformat(payload['from'])
                    days=[dict(day,date=(first+timedelta(days=i)).isoformat()) for i,day in enumerate(smoke.calendar_days())]
                    return route.fulfill(status=200,content_type='application/json',headers={'Access-Control-Allow-Origin':'*'},body=json.dumps({'days':days}))
                return api(route)
            context.route('**/*',handle)
            page=context.new_page();page.on('pageerror',lambda error:errors.append(str(error)))
            page.clock.set_fixed_time(instant)
            page.set_default_timeout(10000)
            record={'width':width,'passed':False}
            try:
                page.goto(base+'/admin/bronuvannia/');page.wait_for_selector('#view .booking-card,#view .upcoming-row')
                idle.navigate(page,'calendar')
                def card_geometry(cards):
                    return cards.evaluate_all('''cards=>cards.map(card=>{
                      const c=card.getBoundingClientRect();return{date:card.querySelector('.slot')?.dataset.date,width:c.width,client:card.clientWidth,scroll:card.scrollWidth,
                        slots:[...card.querySelectorAll('.slot')].map(slot=>{const r=slot.getBoundingClientRect();return{
                          rightOverflow:r.right-c.right,leftOverflow:c.left-r.left,width:r.width,height:r.height,
                          scroll:slot.scrollWidth,client:slot.clientWidth}})};})''')
                cards=page.locator('.day-card')
                mobile_c4=not args.baseline and width<=900 and page.locator('html').get_attribute('data-admin-ui')=='operations'
                if mobile_c4:
                    expect(page.locator('.c4-calendar')).to_be_visible()
                    if width==440:
                        # Extra space belongs to date headers and legend, not slots.
                        measure=lambda: page.locator('.calendar-grid').evaluate("""el=>{
                          const row=el.querySelector('.day-row').getBoundingClientRect(),cards=el.querySelectorAll('.day-card'),first=cards[0].getBoundingClientRect(),last=cards[cards.length-1].getBoundingClientRect(),nav=document.querySelector('.mobile-nav').getBoundingClientRect();
                          return {row:row.height,header:cards[0].querySelector('header').getBoundingClientRect().height,between:cards.length===2?last.top-first.bottom:0,gap:nav.top-el.getBoundingClientRect().bottom};
                        }""")
                        def settle():
                            page.evaluate('() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
                        def await_header(low,high,message,scroll_top=None):
                            try:
                                page.wait_for_function("""([low,high,saved])=>{
                                    const h=document.querySelector('.c4-calendar .day-card header')?.getBoundingClientRect().height;
                                    const main=document.querySelector('.c4-calendar')?.closest('.main');
                                    return h>=low&&h<=high&&(saved===null||main?.scrollTop===saved);
                                }""",arg=[low,high,scroll_top],timeout=2000)
                            except PlaywrightTimeoutError:
                                raise AssertionError((message,measure())) from None
                        settle()
                        expect(page.locator('.c4-booked-note')).to_have_count(2)
                        legend=page.locator('.c4-legend')
                        assert legend.evaluate("el=>parseFloat(getComputedStyle(el).paddingTop)")>=3
                        assert page.locator('.c4-booked-note').first.evaluate("el=>parseFloat(getComputedStyle(el).paddingTop)")>=4
                        for height,safe in [(956,0),(890,0),(880,0),(860,0),(880,20),(770,20)]:
                            page.set_viewport_size({'width':440,'height':height})
                            page.locator('html').evaluate("""(el,s)=>{
                                el.style.setProperty('--pwa-safe-top',s?'15px':'0px');
                                el.style.setProperty('--pwa-safe-bottom',s+'px');
                            }""",safe)
                            settle()
                            # WebKit reports the responsive viewport and its rAF/resize
                            # callbacks asynchronously. Measure the live and compact
                            # layouts together, and wait for the full geometry contract.
                            snapshot="""()=>{
                              const el=document.querySelector('.c4-calendar'),main=el.closest('.main');
                              const limit=Math.min(main.getBoundingClientRect().bottom,document.querySelector('.mobile-nav').getBoundingClientRect().top,
                                visualViewport.offsetTop+visualViewport.height);
                              const cards=el.querySelectorAll('.calendar-grid>.day-card');
                              const clearance=()=>limit-el.getBoundingClientRect().bottom-main.scrollTop;
                              const actual=clearance(),scroll=main.scrollHeight,old=el.style.cssText;
                              const measured={row:cards[0].querySelector('.day-row').getBoundingClientRect().height,
                                header:cards[0].querySelector('header').getBoundingClientRect().height,
                                between:cards[1].getBoundingClientRect().top-cards[0].getBoundingClientRect().bottom};
                              let compact,compactScroll;
                              try{
                                el.style.setProperty('--c4-air','0px','important');
                                compact=clearance();compactScroll=main.scrollHeight;
                              }finally{el.style.cssText=old}
                              const expected=Math.min(18,Math.max(0,(compact-18)/2.88));
                              return {measured,room:{actual,compact,scroll,compactScroll},expected,
                                good:Math.abs(measured.header-30-expected)<=1.1 && measured.row>=45 && measured.row<=46 &&
                                  Math.abs(measured.between-12-.44*expected)<=1.1 && (expected===0 || actual>=17.9) &&
                                  scroll<=compactScroll+1};
                            }"""
                            try:
                                stable=page.wait_for_function("()=>{const s=("+snapshot+")();return s.good&&s}",timeout=2000).json_value()
                            except PlaywrightTimeoutError:
                                raise AssertionError((height,safe,page.evaluate(snapshot))) from None
                            if height==770:
                                main=page.locator('.main')
                                saved=main.evaluate('m=>{m.scrollTop=32;return m.scrollTop}')
                                assert saved>0
                                page.evaluate("dispatchEvent(new Event('resize'))")
                                await_header(30,31,'Compact layout preserves the scroll position',saved)
                                main.evaluate('m=>m.scrollTop=0')
                            if height==880 and not safe:
                                assert stable['expected']>0,'sub-891 viewport with measurable free space must expand'
                                page.screenshot(path=str(out/'440x880-fit.png'))
                        page.locator('html').evaluate("el=>{el.style.removeProperty('--pwa-safe-top');el.style.removeProperty('--pwa-safe-bottom')}")

                        page.set_viewport_size({'width':440,'height':956})
                        await_header(47,49,'Tall viewport restores the extra spacing')
                        # Wrapping the legend consumes the surplus. Rerender through
                        # the existing observer, then restore the fixture before navigation.
                        legend.evaluate("el=>{const note=document.createElement('span');note.dataset.fitWitness='';note.textContent='Довгий підпис '.repeat(100);el.append(note)}")
                        await_header(30,31,'Wrapped legend removes the spare room')
                        legend.locator('[data-fit-witness]').evaluate('el=>el.remove()')
                        await_header(47,49,'Removing the wrapped legend restores the spare room')
                        page.locator('[data-c4-select]').nth(6).click()
                        expect(cards).to_have_count(1)
                        await_header(30,31,'Single-day view must not stretch')
                        page.locator('[data-c4-action=today]').click()
                        expect(cards).to_have_count(2)
                    start=date.fromisoformat(page.locator('.c4-calendar').get_attribute('data-c4-start'))
                    assert start==business_day,(start,business_day)
                    geometry=[]
                    dates_seen=[]
                    for index in range(2):
                        if index==1:page.locator('[data-c4-action=next]').click()
                        expect(page.locator('.c4-calendar')).to_have_attribute('data-c4-page',str(index))
                        controls=page.locator('[data-c4-select]')
                        keys=controls.evaluate_all('els=>els.map(el=>el.dataset.c4Select)')
                        assert keys==[(start+timedelta(days=i)).isoformat() for i in range(index*7,index*7+7)],keys
                        dates_seen.extend(keys)
                        if index==0:expect(page.locator('[data-c4-action=prev]')).to_be_disabled()
                        else:expect(page.locator('[data-c4-action=next]')).to_be_disabled()
                        for i,key in enumerate(keys):
                            controls.nth(i).click()
                            expect(cards).to_have_count(1 if i==6 else 2)
                            expect(page.locator('[data-c4-action=today]')).to_have_attribute('aria-pressed','true' if key==start.isoformat() else 'false')
                            expect(cards.first).to_have_attribute('data-c4-card',key)
                            if i<6:expect(cards.last).to_have_attribute('data-c4-card',keys[i+1])
                            geometry.extend(card_geometry(cards.first))
                    assert [card['date'] for card in geometry]==dates_seen,'every date must have its own canonical slots'
                    page.locator('[data-c4-action=today]').click()
                    expect(page.locator('.c4-calendar')).to_have_attribute('data-c4-page','0')
                else:
                    geometry=card_geometry(cards)
                assert len(geometry)==14 and all(len(card['slots'])==8 for card in geometry),'All14days/four equipment rows must remain reachable'
                overflow=max([max(slot['rightOverflow'],slot['leftOverflow']) for card in geometry for slot in card['slots']]+[0])
                contained=overflow<=1 and all(card['scroll']<=card['client']+1 for card in geometry)
                if args.baseline:
                    assert width==956 and not contained and overflow>=11,'Immutable61 must reproduce real calendar overflow'
                else:
                    assert contained,f'{width}: slot/card overflow {overflow}px'
                    assert all(slot['height']>=44 for card in geometry for slot in card['slots']),f'{width}: slots need44px targets'
                page.screenshot(path=str(out/f'{width}-calendar.png'))
                record={'width':width,'passed':True,'calendarContained':contained,'maxSlotOverflowPx':overflow,'days':len(geometry),'geometry':geometry}
                if not args.baseline:
                    idle.navigate(page,'campaigns')
                    buttons=page.locator('.campaign-head-actions .btn,.campaign-actions .btn,.campaign-more>summary').evaluate_all('''els=>els.filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.height}).map(el=>({name:el.textContent.trim(),width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height}))''')
                    assert buttons and all(b['width']>=44 and b['height']>=44 for b in buttons),f'{width}: campaign touch targets {buttons}'
                    # Use the actual mobile anchored action portal, not a forced
                    # native <details> open which races the responsive enhancer.
                    more=page.locator('.campaign-more').first
                    trigger=more.locator('summary')
                    expected_labels=[label.strip() for label in more.locator('.campaign-more-menu button').all_text_contents()]
                    assert expected_labels
                    if mobile_c4:
                        expect(more).to_have_attribute('data-v2-bound','1')
                        trigger.click()
                        panel=page.locator('.booking-more-sheet[data-action-scope="campaign"]')
                        expect(panel).to_be_visible()
                        actions=panel.locator('.native-v2-sheet-action')
                    else:
                        trigger.click()
                        expect(more).to_have_attribute('open','')
                        actions=more.locator('.campaign-more-menu button')
                    expect(actions).to_have_count(len(expected_labels))
                    for action in actions.all():
                        expect(action).to_be_visible()
                    menu=actions.evaluate_all('els=>els.map(el=>({name:el.textContent.trim(),height:el.getBoundingClientRect().height,width:el.getBoundingClientRect().width}))')
                    assert [b['name'] for b in menu]==expected_labels,(width,menu,expected_labels)
                    assert all(b['height']>=44 and b['width']>=44 for b in menu),f'{width}: campaign menu touch targets {menu}'
                    if mobile_c4:
                        page.keyboard.press('Escape')
                        expect(panel).not_to_be_attached()
                        expect(trigger).to_be_focused()
                    else:
                        trigger.click()
                        expect(more).not_to_have_attribute('open','')
                    page.screenshot(path=str(out/f'{width}-campaigns.png'))
                    idle.navigate(page,'bookings')
                    pending=next(row for row in api.bookings if row['status']=='pending')
                    card=page.locator(f'.booking-card[data-id="{pending["id"]}"]')
                    detail=card.locator('.lab-open-detail,[data-action="detail"]')
                    if detail.count():detail.first.click()
                    else:card.locator('.booking-row-head h2').click()
                    pill=page.locator('.detail .hero-status')
                    expect(pill).to_have_attribute('data-status','pending')
                    if width<=900:
                        expect(page.locator('.detail.v4321-detail-ready')).to_be_visible(timeout=5000)
                    expect(pill).to_have_css('color','rgb(121, 181, 255)',timeout=5000)
                    color=pill.evaluate('el=>getComputedStyle(el).color')
                    assert color=='rgb(121, 181, 255)',f'{width}: pending detail must use the same informational blue, got {color}'
                    page.screenshot(path=str(out/f'{width}-pending-status.png'))
                    record.update(pendingStatusColor=color)
                    page.locator('.detail .back').click()
                    page.locator('#mobileNewBooking:visible,#newBooking:visible').first.click()
                    form=page.locator('#bookingForm');expect(form).to_be_visible()
                    pickup=form.locator('[name=pickupTime]').locator('..').locator('.admin-v4315-time-trigger')
                    returned=form.locator('[name=returnTime]').locator('..').locator('.admin-v4315-time-trigger')
                    assert pickup.get_attribute('aria-label').startswith('Час видачі, ')
                    assert returned.get_attribute('aria-label').startswith('Час повернення, ')
                    pickup.click()
                    evening=page.locator('.admin-v4315-time-overlay [data-time-period=evening]')
                    if page.locator('html').get_attribute('data-admin-ui')=='operations':expect(evening).to_be_visible()
                    if evening.count():evening.click()
                    page.locator('.admin-v4315-time-overlay [data-time="21:00"]').click()
                    assert pickup.get_attribute('aria-label')=='Час видачі, 21:00'
                    record.update(campaignButtons=buttons,campaignMenuButtons=menu,pickupName=pickup.get_attribute('aria-label'),returnName=returned.get_attribute('aria-label'))
                assert not errors and not outside and not forbidden,(errors,outside,forbidden)
                record.update(runtimeErrors=errors,outsideRequests=outside,forbiddenSyntheticActions=forbidden)
            except Exception as error:
                record.update(passed=False,error=str(error),runtimeErrors=errors,outsideRequests=outside,forbiddenSyntheticActions=forbidden)
                try:
                    page.screenshot(path=str(out/f'{width}-failure.png'))
                    (out/f'{width}-failure.html').write_text(page.content())
                except Exception as capture_error:record['failureCaptureError']=str(capture_error)
            finally:
                results.append(record);context.close()
        browser.close()
    receipt={'baselineCounterexample':args.baseline,'browser':args.browser,'root':str(root),'cases':results,'passed':sum(row['passed'] for row in results),'failed':sum(not row['passed'] for row in results),'productionWrites':0,'physicalIphoneTested':False}
    (out/'result.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'passed':sum(row['passed'] for row in results),'failed':sum(not row['passed'] for row in results),'artifacts':str(out)}))
    return int(bool(receipt['failed']))


if __name__=='__main__':raise SystemExit(main())
