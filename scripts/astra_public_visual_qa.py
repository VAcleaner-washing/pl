"""Data-free first-screen, links and metadata checks after Astra audit."""
import os,json
from pathlib import Path
from playwright.sync_api import sync_playwright
from home_mobile_density_qa import server
root=Path(os.environ.get('ASTRA_ARTIFACT_ROOT','dist')).resolve()
out=Path(os.environ.get('ASTRA_ARTIFACT_OUT','astra-ux-test-results/public'));out.mkdir(parents=True,exist_ok=True)
routes={'home':'/','puzzi':'/tekhnika/karcher-puzzi-8-1/','kits':'/komplekty/','conditions':'/umovy/','booking':'/bronuvannia/','reviews':'/vidhuky/'}
results=[]
with server(root) as base,sync_playwright() as pw:
 for name in os.environ.get('ASTRA_BROWSERS','chromium,webkit').split(','):
  opts={'headless':True}
  if name=='chromium':opts.update(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),args=['--no-sandbox'])
  browser=getattr(pw,name).launch(**opts)
  for w,h in [(320,640),(390,844),(440,956),(1440,960)]:
   for k,url in routes.items():
    page=browser.new_page(viewport={'width':w,'height':h},service_workers='block')
    page.route('**/*',lambda rt:rt.continue_() if rt.request.url.startswith(base) else rt.abort())
    page.goto(base+url,wait_until='networkidle')
    page.screenshot(path=str(out/f'{name}-{w}-{k}.png'))
    m=page.evaluate("""()=>({width:document.documentElement.scrollWidth,inner:innerWidth,heading:document.querySelector('h1')?.innerText,links:[...document.querySelectorAll('a[href*="/bronuvannia?"]')].length,og:document.querySelector('meta[property="og:image"]')?.content})""")
    if k in ['home','puzzi','kits']:
     sel={'home':'.v21-price-line,.v21-primary','puzzi':'.puzzi-price,.puzzi-hero .button-gold','kits':'.package-card:first-child .package-price,.package-card:first-child .package-link'}[k]
     m['elements']=page.locator(sel).evaluate_all('es=>es.map(e=>({text:e.innerText,y:e.getBoundingClientRect().bottom,width:e.getBoundingClientRect().width}))')
    if w==320 and k in ('home','puzzi','kits'):
     assert all(x['y']<=h+1 for x in m['elements'][:2]),(name,w,k,'first offer/CTA below fold',m)
    assert m['width']<=m['inner']+1,(name,w,k,m)
    assert m['links']==0,(name,w,k,m)
    assert m['og'],(name,w,k,m)
    if k=='booking':
     entries=page.locator('main h1,main h2,main h3').evaluate_all("els=>els.filter(e=>e.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})).map(e=>({tag:e.tagName,text:e.innerText}))")
     assert entries[0]['tag']=='H1' and entries[1]=={'tag':'H2','text':'Що плануєте почистити?'},(name,w,'visible booking hierarchy',entries)
     assert page.locator('.vx-smart-entry__head h3').count()==0
     m['headings']=entries

    results.append({'browser':name,'viewport':[w,h],'page':k,**m})
    (out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
    page.close()
  browser.close()
(out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
print(json.dumps({'passes':len(results)},ensure_ascii=False))
