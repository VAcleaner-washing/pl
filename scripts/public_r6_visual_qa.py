"""Public Pages visual inventory on real built files; no external API calls.

Captures every exported public index page plus legacy alias and 404 routes at
the requested viewport. Network calls are intercepted with existing synthetic
fixtures. PNG/JPEG output and JSONL are evidence; manual visual review is separate.
"""
import argparse,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from e2e_smoke import static_server,install_routes,make_api_handler

def slug(route):return route.strip('/').replace('/','__').replace('.html','-html') or 'home'

def args_for(engine):
    result={'headless':True}
    if engine=='chromium':
        result.update(args=['--no-sandbox','--disable-dev-shm-usage'])
        executable=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
    else:
        executable=os.getenv('PLAYWRIGHT_WEBKIT_EXECUTABLE')
    if executable:result['executable_path']=executable
    return result

def snapshot(page,out,name,full=False):
    path=out/f'{name}.jpg';page.screenshot(path=str(path),type='jpeg',quality=72,full_page=full,animations='disabled',timeout=12000)
    return path.name

def measure(page):
    return page.evaluate("""()=>({width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,bodyHeight:document.body.scrollHeight,
    hydration:document.documentElement.dataset.vacleanerHydrated||null,
    clips:[...document.querySelectorAll('main h1,main h2,main h3,main button,main label,main strong')].filter(x=>x.getBoundingClientRect().width>0&&getComputedStyle(x).overflowX==='hidden'&&x.scrollWidth>x.clientWidth+3).slice(0,20).map(x=>x.textContent.trim().slice(0,100)),
    failedImages:[...document.images].filter(x=>x.complete&&!x.naturalWidth&&x.getBoundingClientRect().width>0).map(x=>x.getAttribute('src')).slice(0,20)})""")

def load(page,url):
    page.goto(url,wait_until='domcontentloaded',timeout=14000)
    try:page.wait_for_load_state('networkidle',timeout=3500)
    except Exception:pass
    page.evaluate("()=>document.fonts.ready")
    page.wait_for_timeout(150)

def survey(page,base,root,out,errors,width,only=None):
    routes=['/'+str(p.parent.relative_to(root)).replace('\\','/').strip('.')+'/' for p in root.rglob('index.html') if 'admin' not in p.relative_to(root).parts]
    routes=['/' if x=='//' else x for x in routes]+['/404.html','/abir-wd8.html','/jimmy-jv35.html','/karcher-puzzi.html','/karcher-sc2.html']
    if only is not None:routes=only
    failures=[]
    with (out/'inventory.jsonl').open('w') as log:
        for route in sorted(set(routes)):
            errors.clear();res={'route':route}
            try:
                load(page,base+route)
                # Short aliases may redirect; record the actual target without
                # bypassing the alias, and record the actual rendered page.
                page.wait_for_timeout(200)
                res.update(measure(page));res['url']=page.url.replace(base,'');res['errors']=list(errors)
                res['image']=snapshot(page,out,slug(route),full=True)
                if res['documentWidth']>width+1 or res['width']>width+1 or errors:failures.append(route)
            except Exception as e:
                res['failure']=f'{type(e).__name__}: {str(e)[:500]}';failures.append(route)
            log.write(json.dumps(res,ensure_ascii=False)+'\n');log.flush();print(route,res.get('documentWidth'),res.get('url'),res.get('failure',''),flush=True)
    return failures

def assertions(page,base,out,width):
    load(page,base+'/tekhnika/karcher-puzzi-8-1/')
    for price in page.locator('.puzzi-price strong').all():
        data=price.evaluate("""e=>{const range=document.createRange();range.selectNodeContents(e);return {lines:range.getClientRects().length,whiteSpace:getComputedStyle(e).whiteSpace}}""")
        assert data['lines']==1 and data['whiteSpace']=='nowrap',data
    assert measure(page)['documentWidth']<=width+1
    snapshot(page,out,'puzzi-price-fixed')

    load(page,base+'/bronuvannia/')
    if width<=620:
        summary=page.locator('.booking-mobile-summary')
        note=summary.locator('.vx-mobile-deposit')
        expect(note).to_have_text('Залоговий платіж — після вибору дат')
        size=note.evaluate("e=>({client:e.clientWidth,scroll:e.scrollWidth,overflow:getComputedStyle(e).overflowX})")
        assert size['scroll']<=size['client']+1 and size['overflow']=='visible',size
        task=page.locator('[data-vx-task=know]')
        expect(task).to_be_visible();task.click()
        page.wait_for_timeout(300)
        assert page.locator('.booking-products button:visible').count()>3
        last=page.locator('.booking-products button:visible').last
        last.scroll_into_view_if_needed()
        page.wait_for_timeout(250)
        if width<=360:
            assert summary.evaluate("e=>getComputedStyle(e).position")=='static'
            assert last.bounding_box()['y']+last.bounding_box()['height']<=summary.bounding_box()['y']+1
        else:
            # Fixed panel on the larger phone: the final option can scroll clear.
            assert summary.evaluate("e=>getComputedStyle(e).position")=='fixed'
            assert last.bounding_box()['y']+last.bounding_box()['height']<=summary.bounding_box()['y']+1
        snapshot(page,out,'booking-last-option')
        # No ellipsis even when date-dependent amount/wider CTA is injected.
        last.click()
        page.wait_for_timeout(150)
        assert note.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        snapshot(page,out,'booking-product-selected')
    else:
        expect(page.locator('.booking-summary')).to_be_visible()
    return True

def states(page,base,out,width):
    load(page,base+'/')
    if width<=620:
        menu=page.locator('.menu-button');expect(menu).to_be_visible();menu.click()
        expect(menu).to_have_attribute('aria-expanded','true')
        snapshot(page,out,'menu-open')
        # Scroll menu to last visible links; menu must remain closable.
        menu.click();expect(menu).to_have_attribute('aria-expanded','false')
    load(page,base+'/faq/')
    summary=page.locator('main details summary').first;expect(summary).to_be_visible();summary.click()
    assert summary.locator('..').get_attribute('open') is not None
    snapshot(page,out,'faq-open')
    load(page,base+'/s/')
    assert measure(page)['documentWidth']<=width+1 and measure(page)['width']<=width+1
    # A synthetic opt-out response is supplied by the intercepted API fixture;
    # no real account or phone is contacted and no server mutation occurs.
    page.locator('#phone').fill('+380951111111');page.locator('#f button').click()
    expect(page.locator('#status')).to_contain_text('Готово')
    snapshot(page,out,'sms-unsubscribe-success')
    return True

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',default='dist')
    parser.add_argument('--browser',default='chromium',choices=['chromium','webkit'])
    parser.add_argument('--width',type=int,required=True)
    parser.add_argument('--artifacts',required=True)
    parser.add_argument('--mode',choices=['routes','assertions','both','states'],default='both')
    parser.add_argument('--only',nargs='+',help='Limit survey to these public routes after targeted changes')
    a=parser.parse_args()
    out=Path(a.artifacts);out.mkdir(parents=True,exist_ok=True)
    height={320:740,390:844,440:956,1440:900}.get(a.width,900)
    with static_server(Path(a.root).resolve()) as base,sync_playwright() as p:
        b=getattr(p,a.browser).launch(**args_for(a.browser))
        c=b.new_context(viewport={'width':a.width,'height':height},is_mobile=a.width<=620,has_touch=a.width<=620,device_scale_factor=1,service_workers='block')
        install_routes(c,base,make_api_handler(json.load(open('config/vacleaner.json'))))
        page=c.new_page();page.set_default_timeout(9000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        failures=[]
        if a.mode in ('routes','both'):failures=survey(page,base,Path(a.root).resolve(),out,errors,a.width,a.only)
        if a.mode in ('assertions','both'):assert assertions(page,base,out,a.width)
        if a.mode=='states':assert states(page,base,out,a.width)
        b.close()
        print('ROUTE FAILURES:',failures)
        if failures:raise SystemExit(1)
if __name__=='__main__':main()
