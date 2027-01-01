"""Conservative 390px text contrast screen for Astra findings.
Checks immediate text on solid opaque background chains only; excludes gradient,
translucent or image surfaces and is NOT axe/WCAG or VoiceOver certification.
All API data is synthetic; all external requests are aborted.
"""
from pathlib import Path
import os,json,re
from playwright.sync_api import sync_playwright
from home_mobile_density_qa import server
config=json.loads(Path('config/vacleaner.json').read_text());policy={**config['deliveryZonesV2'],'revision':'fixture-base'}
urlpaths={'home':'/','puzzi':'/tekhnika/karcher-puzzi-8-1/','booking':'/bronuvannia/','delivery':'/dostavka/'}
js=r"""()=>{const rgba=x=>x.match(/rgba?\(([^)]+)\)/)?.[1].split(',').map(Number);const lum=x=>x.slice(0,3).map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);let rows=[],skip=0;for(const el of document.querySelectorAll('main *')){if(!el.getClientRects().length||!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||!Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(el),fg=rgba(s.color);if(!fg||fg[3]&&fg[3]<1){skip++;continue};let p=el,bg=null;while(p){const st=getComputedStyle(p),c=rgba(st.backgroundColor);if(st.backgroundImage!=='none'){bg=null;break}if(c&&(!c[3]&&c.length===3||c[3]===1)){bg=c;break}if(c&&c[3]&&c[3]<1){bg=null;break}p=p.parentElement}if(!bg){skip++;continue}const l1=lum(fg),l2=lum(bg),contrast=(Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05),large=parseFloat(s.fontSize)>=24||(parseInt(s.fontWeight)>=700&&parseFloat(s.fontSize)>=18.66);if(contrast<(large?3:4.5)){rows.push({txt:Array.from(el.childNodes).filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim().slice(0,90),tag:el.tagName,cls:el.className,parent:el.parentElement.className,grand:el.parentElement.parentElement.className,color:s.color,bg:bg,contrast:+contrast.toFixed(2),size:s.fontSize,weight:s.fontWeight})}}return {rows,skippedComplex:skip,headings:[...document.querySelectorAll('main h1,main h2,main h3')].filter(e=>e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})).map(e=>({tag:e.tagName,text:e.innerText}))}}"""
out={}
with server(Path(os.environ.get('ASTRA_ARTIFACT_ROOT','dist')).resolve()) as base,sync_playwright() as pw:
 br=pw.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),args=['--no-sandbox'])
 for n,p in urlpaths.items():
  page=br.new_page(viewport={'width':390,'height':844},service_workers='block')
  def intercept(r):
   u=r.request.url
   if u.startswith(base):return r.continue_()
   if u.endswith('/vacleaner-settings'):
    return r.fulfill(json={'deliveryPolicy':policy,'deliveryPricing':config['deliveryPricing'],'slots':config['slots'],'catalog':config['catalog'],'depositRules':config['depositRules']},headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'})
   return r.abort()
  page.route('**/*',intercept)
  page.goto(base+p,wait_until='networkidle')
  out[n]=page.evaluate(js)
  if n=='booking':
   h=page.locator('.vx-smart-entry__head h3,.vx-smart-entry__head h2').first
   print('heading',h.evaluate('e=>({tag:e.tagName,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,font:getComputedStyle(e).fontSize,line:getComputedStyle(e).lineHeight,color:getComputedStyle(e).color,margin:getComputedStyle(e).margin})'))
  page.close()
 br.close()
report=Path(os.environ.get('OUT','astra-ux-test-results/contrast.json'));report.parent.mkdir(parents=True,exist_ok=True)
report.write_text(json.dumps(out,ensure_ascii=False,indent=2))
for n,r in out.items():
 print(n,len(r['rows']),r['skippedComplex'])
 for x in r['rows'][:30]:print(x)

assert not any(r['rows'] for r in out.values()), 'Solid-background contrast candidates remain; inspect report'
