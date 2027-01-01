import fs from 'node:fs';
import path from 'node:path';

const root=process.cwd();
const sitemap=fs.readFileSync(path.join(root,'sitemap.xml'),'utf8');
const urls=[...sitemap.matchAll(/<loc>(https:\/\/vacleaner\.pp\.ua\/[^<]*)<\/loc>/g)].map(match=>match[1]);
const failures=[];
let passed=0;
const check=(ok,message)=>{if(ok){passed++;console.log(`PASS: ${message}`)}else{failures.push(message);console.error(`FAIL: ${message}`)}};
const attr=(html,name)=>{
  const first=html.match(new RegExp(`<meta[^>]+(?:name|property)="${name}"[^>]+content="([^"]*)"[^>]*>`,`i`));
  if(first)return first[1];
  return html.match(new RegExp(`<meta[^>]+content="([^"]*)"[^>]+(?:name|property)="${name}"[^>]*>`,`i`))?.[1]||'';
};

const intentMap=JSON.parse(fs.readFileSync(path.join(root,'config/seo-map.json'),'utf8'));
const categories={
  '/tekhnika/karcher-puzzi-8-1/':'миючого пилососа',
  '/tekhnika/karcher-sc-2-deluxe/':'пароочисника',
  '/tekhnika/robot-dlia-vikon-abir/':'робота для миття вікон',
};
for(const url of urls){
  const pathname=new URL(url).pathname;
  const rel=pathname==='/'?'index.html':`${pathname.replace(/^\//,'')}index.html`;
  const full=path.join(root,rel);
  check(fs.existsSync(full),`${pathname} has a deployable HTML file`);
  if(!fs.existsSync(full))continue;
  const html=fs.readFileSync(full,'utf8');
  const title=html.match(/<title>([^<]+)<\/title>/i)?.[1]||'';
  const description=attr(html,'description');
  const planned=intentMap[pathname];
  check(planned?.title===title && planned?.description===description,pathname+' matches approved search copy');
  if(categories[pathname]){
    check(title.includes(categories[pathname]) && /^Оренда /.test(title) && title.includes('Полтаві'),pathname+' names rental category and city');
  }
  if(/^\/rishennia\/[^/]+\/$/.test(pathname)){
    check(title.includes('Полтаві') && !/^Оренда /.test(title),pathname+' addresses a local cleaning task');
  }
  const canonical=html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"|<link[^>]+href="([^"]+)"[^>]+rel="canonical"/i);
  const canonicalUrl=canonical?.[1]||canonical?.[2]||'';
  check(Boolean(title),`${pathname} has a title`);
  check(title.length>=20&&title.length<=65,`${pathname} has a concise page title`);
  check(description.length>=100&&description.length<=180,`${pathname} has a useful meta description`);
  check(canonicalUrl===url,`${pathname} canonical matches sitemap URL`);
  check(![attr(html,'robots'),attr(html,'googlebot')].some(value=>/\b(?:noindex|none)\b/i.test(value)),`${pathname} remains indexable`);
  check(attr(html,'og:url')===url,`${pathname} Open Graph URL matches canonical`);
  check(attr(html,'og:title')===title,`${pathname} Open Graph title matches the page`);
  check(attr(html,'og:description')===description,`${pathname} Open Graph description matches the page`);
  check(attr(html,'twitter:title')===title,`${pathname} Twitter title matches the page`);
  check(attr(html,'twitter:description')===description,`${pathname} Twitter description matches the page`);
  check((html.match(/<h1(?:\s|>)/gi)||[]).length===1,`${pathname} has one rendered H1`);
  check(!/(?:favicon\.(?:ico|svg)|apple-touch-icon\.png)\?v=/.test(html),`${pathname} uses stable favicon URLs`);
  check(!/<img(?![^>]*\balt=)[^>]*>/i.test(html),`${pathname} images have alt text`);
}

const deliveryHtml=fs.readFileSync(path.join(root,'dostavka/index.html'),'utf8');
check(deliveryHtml.includes('<h1>Доставка техніки по Полтаві та передмістю</h1>'), 'delivery page names its service and area');
check(deliveryHtml.indexOf('delivery-pricing-grid') < deliveryHtml.indexOf('delivery-terms-grid') && !/<span>0[1-4]<\/span>/.test(deliveryHtml.split('delivery-terms-grid')[1]?.split('</section>')[0] || ''), 'calculator precedes the compact, unnumbered terms cards');
check(!/250 грн|від 350 грн|146[ЕE]/iu.test(deliveryHtml), 'delivery page keeps prices dynamic and pickup address private');
check(deliveryHtml.includes('id="delivery-check" hidden') && deliveryHtml.includes('/assets/delivery-page.js'), 'delivery calculator starts with a safe no-script state');
check(deliveryHtml.includes('role="status"'), 'delivery calculator announces quote status');
check(deliveryHtml.indexOf('delivery-quote-card') < deliveryHtml.indexOf('delivery-zone-guide') && deliveryHtml.indexOf('id="delivery-map"') < deliveryHtml.indexOf('id="delivery-zone-grid"') && deliveryHtml.indexOf('id="delivery-zone-grid"') < deliveryHtml.indexOf('delivery-terms-grid'), 'map and live tariff table follow calculator and precede terms');
const deliveryMapFile=path.join(root,'assets/VAcleaner-delivery-map-premium.webp');
check(deliveryHtml.includes('id="delivery-map"') && /id="delivery-map"[^>]*hidden/.test(deliveryHtml), 'map starts hidden until matching active policy');
check(deliveryHtml.includes('src="/assets/VAcleaner-delivery-map-premium.webp"') && deliveryHtml.includes('width="1920" height="2400"'), 'delivery map has explicit dimensions and stable asset path');
const mapBytes=fs.readFileSync(deliveryMapFile);
check(mapBytes.toString('ascii',0,4)==='RIFF' && mapBytes.toString('ascii',8,12)==='WEBP' && mapBytes.length<500000, 'map is compact WebP');
check(deliveryHtml.includes('OpenStreetMap contributors') && deliveryHtml.includes('https://www.openstreetmap.org/copyright'), 'map attribution retained');

const urlset=sitemap.match(/^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">([\s\S]*?)<\/urlset>\s*$/);
const locEntry=/<url>\s*<loc>https:\/\/vacleaner\.pp\.ua\/(?:[a-z\d-]+\/)*<\/loc>\s*<\/url>/g;
check(Boolean(urlset)&&!urlset[1].replace(locEntry,'').trim(), 'sitemap is a UTF-8 urlset containing only canonical HTTPS locations');
const expected=Object.keys(intentMap).map(route=>`https://vacleaner.pp.ua${route}`);
check(urls.length===expected.length&&new Set(urls).size===urls.length&&expected.every(url=>urls.includes(url)), 'sitemap contains each approved public route exactly once');
const textSitemap=fs.readFileSync(path.join(root,'sitemap.txt'),'utf8');
check(textSitemap===urls.join('\n')+'\n', 'sitemap.txt mirrors XML locations one per line');
const robots=fs.readFileSync(path.join(root,'robots.txt'),'utf8');
check(/^Sitemap:\s+https:\/\/vacleaner\.pp\.ua\/sitemap\.xml\s*$/m.test(robots), 'robots advertises the canonical sitemap endpoint');

const localAssetRefs=new Set();
for(const url of urls){
  const pathname=new URL(url).pathname;
  const rel=pathname==='/'?'index.html':`${pathname.replace(/^\//,'')}index.html`;
  const full=path.join(root,rel);if(!fs.existsSync(full))continue;
  const html=fs.readFileSync(full,'utf8');
  for(const match of html.matchAll(/(?:href|src|content)="(?:https:\/\/vacleaner\.pp\.ua)?(\/[^"?#]+\.(?:png|jpe?g|webp|ico))[^"']*"/gi))localAssetRefs.add(match[1]);
}
for(const ref of [...localAssetRefs].sort())check(fs.existsSync(path.join(root,ref.replace(/^\//,''))),`referenced local media exists: ${ref}`);

const blogIndex=fs.readFileSync(path.join(root,'blog/index.html'),'utf8');
for(const slug of ['yak-pochystyty-kylym-vdoma','yak-pochystyty-sydinnia-avto']){
  const route='/blog/'+slug+'/';
  const url='https://vacleaner.pp.ua'+route;
  const guide=fs.readFileSync(path.join(root,route,'index.html'),'utf8');
  const schema=JSON.parse(guide.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const article=schema['@graph'].find(n=>n['@type']==='BlogPosting');
  check(blogIndex.includes('href="'+route+'"') && urls.includes(url),slug+' linked from blog and sitemap');
  check(article?.mainEntityOfPage===url && guide.includes('<h1>'+article.headline+'</h1>'),slug+' has its own article identity');
  check(guide.includes('href="/tekhnika/karcher-puzzi-8-1/"') && guide.includes('href="/bronuvannia/?product=puzzi"'),slug+' offers Puzzi details and booking');
  check(guide.includes('виробник') && guide.includes('висихання'),slug+' covers material limits and drying');
}
const mattressGuide=fs.readFileSync(path.join(root,'blog/yak-pochystyty-matrats-vdoma/index.html'),'utf8');
check(mattressGuide.includes('Jimmy, Puzzi чи комплект?') && mattressGuide.includes('href="/bronuvannia/?product=puzzi_jimmy"'),'mattress choices preserve bundle booking');

const puzzi=fs.readFileSync(path.join(root,'tekhnika/karcher-puzzi-8-1/index.html'),'utf8');
const puzziCss=fs.readFileSync(path.join(root,'assets/puzzi-seo.css'),'utf8');
check(!puzzi.includes('"streetAddress"'),'Puzzi JSON-LD does not expose a fixed pickup address');
check(puzzi.includes('href="/bronuvannia/?product=puzzi"'),'Puzzi landing preserves product context in booking CTAs');
check(puzzi.includes('width="1086" height="1448"'),'Puzzi hero image has intrinsic dimensions');
check(/\.puzzi-hero-visual img\{[^}]*object-fit:cover/.test(puzziCss),'Puzzi hero image fills its frame without distortion');
check((puzzi.match(/class="mobile-booking"/g)||[]).length===1,'Puzzi landing exposes one mobile booking bar');
check(!/8 порцій хімії|хім(?:ія|ії)[^<"]{0,80}входить у комплект/i.test(puzzi),'Puzzi landing never presents paid chemistry as included');
check(puzzi.includes('8 запечатаних порцій')&&puzzi.includes('не входять у вартість оренди'),'Puzzi landing explains packet payment before booking');
check(!/доставка[^<"]{0,80}250 грн/i.test(puzzi.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/i)?.[0]||''),'Puzzi structured data does not freeze the admin-controlled delivery fee');

// Exercise the actual page bootstrap with synthetic DOM/settings only.
const {runInNewContext}=await import('node:vm');
const mapScript=fs.readFileSync(path.join(root,'assets/delivery-page.js'),'utf8');
const mapPolicy=JSON.parse(fs.readFileSync(path.join(root,'config/vacleaner.json'),'utf8')).deliveryZonesV2;
async function mapScenario(policy, expected, label, valid=Boolean(policy), unavailable=false) {
  const guide={hidden:true},pricing={hidden:true,querySelector:()=>guide};
  const form={hidden:true,closest(selector){if(selector!=='.delivery-pricing-grid')throw Error('Wrong pricing container');return pricing},elements:{address:{addEventListener(){}}},addEventListener(){}};
  const map={hidden:true}, status={dataset:{},after(){}}, rows=[];
  const node=tag=>({tag,dataset:{},addEventListener(){},children:[],append(...children){this.children.push(...children);}});
  const table={hidden:true,tBodies:[{replaceChildren(){rows.length=0;},insertRow(){const cells=[];rows.push(cells);return {dataset:{},cells,append(cell){cells.push(cell);},insertCell(){const cell=node('td');cells.push(cell);return cell;}};}}]};
  const dom={'#delivery-check':form,'#delivery-check-status':status,'#delivery-zone-grid':table,'#delivery-map':map};
  runInNewContext(mapScript,{document:{querySelector:id=>dom[id],createElement:node},fetch:async()=>{if(unavailable)throw Error('offline');return {ok:true,json:async()=>({deliveryPolicy:policy})}},AbortController,setTimeout,clearTimeout});
  await new Promise(resolve=>setImmediate(resolve));
  check(!map.hidden===expected && !table.hidden===valid && !form.hidden===valid && !pricing.hidden===(valid||unavailable||policy!==null) && (valid?rows.length===6:rows.length===0),label);
  if(valid)check(rows.slice(0,5).every(row=>row.length===3&&row[0].scope==='row'&&row[0].children.length===2)&&rows[5].length===2&&rows[5][1].colSpan===2,label+' semantic zone/price rows');
}
await mapScenario(mapPolicy,true,'matching map boundaries load the image');
await mapScenario({...mapPolicy,zones:mapPolicy.zones.map((v,i)=>i?v:{...v,amount:v.amount+50})},true,'price-only revision preserves map');
await mapScenario({...mapPolicy,zones:mapPolicy.zones.map((v,i)=>i?v:{...v,maxKm:3.9})},false,'boundary revision hides map and retains live table');
await mapScenario(null,false,'legacy settings keeps the unavailable calculator and map hidden');
await mapScenario({policyVersion:2,zones:[]},false,'malformed policy preserves recovery state without partial calculator',false);
await mapScenario(null,false,'offline settings preserves recovery state without partial calculator',false,true);

console.log(JSON.stringify({passed,failed:failures.length,failures},null,2));
if(failures.length)process.exit(1);
