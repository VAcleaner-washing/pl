import fs from 'node:fs';
import path from 'node:path';

const root=process.cwd();
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const write=(file,value)=>fs.writeFileSync(path.join(root,file),value);
const existing=files=>files.filter(file=>fs.existsSync(path.join(root,file)));
const config=JSON.parse(read('config/vacleaner.json'));
const money=value=>new Intl.NumberFormat('uk-UA').format(Number(value)||0);
const textFiles=dir=>{
  const full=path.join(root,dir);
  if(!fs.existsSync(full))return[];
  return fs.readdirSync(full).filter(name=>name.endsWith('.txt')).map(name=>path.join(dir,name));
};

const publicTextFiles=()=>{
  const skip=new Set(['admin','supabase','scripts','.github','dist','test-results','pwa-test-results','density-test-results','final-desktop-test-results','__pycache__']);
  const out=[];
  const walk=(dir,rel='')=>{
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      if(skip.has(entry.name))continue;
      const nextRel=rel?path.join(rel,entry.name):entry.name;
      const full=path.join(dir,entry.name);
      if(entry.isDirectory())walk(full,nextRel);
      else if(/\.(?:html|txt|js)$/.test(entry.name))out.push(nextRel);
    }
  };
  walk(root);
  return out;
};
const apply=(files,replacements)=>{
  for(const file of existing(files)){
    let value=read(file);
    for(const [from,to] of replacements)value=value.split(from).join(to);
    write(file,value);
  }
};


// Home picker navigates to another route, not an in-page scroll.
apply(['index.html','_next/static/chunks/01pb0x0z72e41.js'],[['Підібрати рішення ↓','Підібрати рішення →']]);

// Shared public shell parity: the 30-second picker name must never fall back to the old footer label.
apply(publicTextFiles(),[
  ['<a href="/pidbir/">Підбір рішення</a>','<a href="/pidbir/">Підбір за 30 сек</a>'],
  ['children:"Підбір рішення"','children:"Підбір за 30 сек"'],
  ['children\":\"Підбір рішення\"','children\":\"Підбір за 30 сек\"'],
]);


// /yak-tse-pratsiuie/: the Smart Guide must be visible inside the service flow, not only in global navigation.
{
  const file='yak-tse-pratsiuie/index.html';
  let html=read(file);
  if(!html.includes('data-vx-process-smart-guide="1"')){
    const start=html.indexOf('<div class="process-manifesto">');
    const marker='<ol>';
    const at=start<0?-1:html.indexOf(marker,start);
    if(at<0)throw new Error('Cannot locate process manifesto while adding Smart Guide bridge');
    const close=html.lastIndexOf('</div>',at);
    if(close<start)throw new Error('Cannot locate process manifesto closing tag');
    const bridge='<aside class="vx-process-smart-guide" data-vx-process-smart-guide="1" aria-labelledby="vx-process-smart-guide-title"><small>Не знаєте, що саме обрати?</small><h3 id="vx-process-smart-guide-title">Підбір за 30 секунд</h3><p>Відповідаєте на кілька коротких запитань — сайт запропонує техніку, комплект і потрібні засоби під вашу задачу. Без реєстрації.</p><a class="button button-gold" href="/pidbir/">Підібрати рішення →</a></aside>';
    html=html.slice(0,close)+bridge+html.slice(close);
  }
  write(file,html);
}

const homeFiles=['index.html','_next/static/chunks/01pb0x0z72e41.js','index.txt','__next.__PAGE__.txt','__next._full.txt','__next._head.txt','__next._index.txt','__next._tree.txt'];
apply(homeFiles,[
  ['Засоби в комплекті','Засоби під задачу'],
  ['<a href="/pidbir/">Підбір</a>','<a href="/pidbir/">Підбір за 30 сек</a>'],
  ['children:"Підбір"','children:"Підбір за 30 сек"'],
  ['children\":\"Підбір\"','children\":\"Підбір за 30 сек\"'],
  ['<small>Для текстилю</small><h3>Puzzi + Jimmy</h3>','<small>Найчастіше обирають</small><h3>Глибоке очищення диванів і матраців</h3>'],
  ['<small>Генеральне прибирання</small><h3>Puzzi + SC 2 + Jimmy</h3>','<small>М’які меблі + тверді поверхні</small><h3>Генеральне прибирання</h3>'],
  ['<small>HOME RESET</small><h3>Увесь дім</h3>','<small>Повний цикл для дому</small><h3>HOME RESET</h3>'],
  ['<small>Генеральне</small>','<small>Генеральне прибирання</small>'],
  ['label:"Генеральне"','label:"Генеральне прибирання"'],
  ['Місце, де ви спите</small><h3>Матрац</h3>','Пилові кліщі й алергени</small><h3>Глибоке очищення матраца</h3>'],
  ['З Puzzi завжди видаємо 8 порцій хімії: після повернення оплачуєте лише використані по 50 грн','З Puzzi видаємо 8 запечатаних порцій хімії. Вони не входять у вартість оренди: після повернення оплачуєте лише використані по 50 грн'],
]);


const packageFiles=['komplekty/index.html','_next/static/chunks/09z99witl-xo-v4041.js',...textFiles('komplekty')];
apply(packageFiles,[
  ['Глибоке очищення текстилю','Глибоке очищення диванів і матраців'],
  ['Текстиль + вікна','Дивани + вікна'],
  ['Текстиль + кухня та ванна','Дивани + кухня та ванна'],
  ['Матрац і текстиль · 2 етапи','Дивани й матраци · 2 етапи'],
  ['Текстиль + скло','Дивани + вікна'],
  ['Текстиль + тверді поверхні','М’які меблі + тверді поверхні'],
  ['Puzzi після цього глибоко промиває текстиль.','Puzzi після цього глибоко промиває дивани, матраци та м’які меблі.'],
  ['Puzzi промиває текстиль, а SC 2','Puzzi промиває м’які меблі та матраци, а SC 2'],
  ['Puzzi: текстиль і матраци','Puzzi: м’які меблі й матраци'],
  ['Puzzi — текстиль, SC 2','Puzzi — м’які меблі й матраци, SC 2'],
  ['Jimmy + Puzzi: матраци й текстиль','Jimmy + Puzzi: матраци й м’які меблі'],
  ['Дві основні задачі','Найчастіше обирають'],
  ['<h2>Комбо</h2>','<h2>Дивани + кухня та ванна</h2>'],
  ['"children":"Комбо"','"children":"Дивани + кухня та ванна"'],
  ['children\\\":\\\"Комбо\\\"','children\\\":\\\"Дивани + кухня та ванна\\\"'],
  ['children:"Комбо"','children:"Дивани + кухня та ванна"'],
  ['["combo","Комбо"]','["combo","Дивани + кухня та ванна"]'],
  ['["$","article","Комбо",','["$","article","Дивани + кухня та ванна",'],
  ['[\\"$\\",\\"article\\",\\"Комбо\\",','[\\"$\\",\\"article\\",\\"Дивани + кухня та ванна\\",'],
  ['Текстиль, кухня та ванна одним бронюванням.','Puzzi глибоко промиває дивани й матраци, а SC 2 працює з кухнею, ванною, плиткою та швами.'],
  ['Повний день','Текстиль + тверді поверхні'],
  ['Вікна, дзеркала, плитка та гладкі поверхні без зайвої ручної роботи.','Скло, рами, кути й стики — одним комплектом техніки.'],
  ['Приклад маршруту','Орієнтовний маршрут'],
]);



// Public package catalog parity: keep /komplekty/ and /bronuvannia/ on the same
// client-facing package names/set, while admin keeps its own short operational labels.
const publicPackageCodes=['puzzi_jimmy','puzzi_abir','combo','general','ideal_windows','puzzi_sc2_abir','elite'];
const textileWindows=config.catalog.products.puzzi_abir;
const textileWindowsCard=`<article class="package-card package-card-large"><p class="package-eyebrow">Дивани + вікна</p><h2>Дивани + вікна</h2><p class="package-items">Puzzi + робот для вікон</p><p class="package-purpose">Puzzi глибоко промиває дивани й матраци, а робот працює зі склом і дзеркалами.</p><ul><li>Дивани, матраци й крісла</li><li>Вікна й дзеркала</li><li>Гладкі скляні поверхні</li></ul><div class="package-price"><strong>${money(textileWindows.weekday)} грн</strong><span>будні / доба</span></div><p class="package-value">Будні — ${money(textileWindows.weekday)} грн · вихідний — ${money(textileWindows.weekend)} грн</p><a class="package-link" href="/bronuvannia/?product=puzzi_abir">Перевірити вільну дату <svg aria-hidden="true" class="icon-arrow" focusable="false" viewBox="0 0 16 16"><path d="M4 12 12 4M6 4h6v6"></path></svg></a></article>`;
const textileWindowsBooking=`<button aria-pressed="false" class="" type="button"><strong>Дивани + вікна</strong><span>Puzzi + робот для вікон · м’які меблі, матраци, вікна й дзеркала</span><small>Будні · ${money(textileWindows.weekday)} грн  |  1 вихідний · ${money(textileWindows.weekend)} грн</small></button>`;

const premiumClean=config.catalog.products.puzzi_sc2_abir;
const premiumCleanDescription='Puzzi + SC 2 + робот ABIR · текстиль, кухня, ванна та вікна.';
const premiumCleanCard=`<article class="package-card package-card-large" data-vx-product="puzzi_sc2_abir"><p class="package-eyebrow">М’які меблі + кухня + вікна</p><h2>PREMIUM CLEAN</h2><p class="package-items">Puzzi + SC 2 + робот ABIR</p><p class="package-purpose">Puzzi глибоко промиває м’які меблі, SC 2 очищає тверді поверхні парою, а робот ABIR працює зі склом.</p><ul><li>Дивани, матраци й крісла</li><li>Кухня, ванна, плитка та шви</li><li>Вікна й дзеркала</li></ul><div class="package-price" data-price-code="puzzi_sc2_abir"><strong>${money(premiumClean.weekday)} грн</strong><span>будні / доба</span></div><p class="package-value">Будні — ${money(premiumClean.weekday)} грн · вихідний — ${money(premiumClean.weekend)} грн · субота + неділя — ${money(premiumClean.saturdaySunday)} грн</p><a class="package-link" href="/bronuvannia/?product=puzzi_sc2_abir">Перевірити вільну дату <svg aria-hidden="true" class="icon-arrow" focusable="false" viewBox="0 0 16 16"><path d="M4 12 12 4M6 4h6v6"></path></svg></a></article>`;
const premiumCleanBooking=`<button aria-pressed="false" class="" data-product-code="puzzi_sc2_abir" type="button"><strong>PREMIUM CLEAN</strong><span>${premiumCleanDescription}</span><small>Будні · ${money(premiumClean.weekday)} грн  |  1 вихідний · ${money(premiumClean.weekend)} грн  |  Сб + Нд · ${money(premiumClean.saturdaySunday)} грн</small></button>`;
const homePremiumMoney=n=>String(money(n)).replaceAll(' ',' ');
const premiumCleanHome=`<article class=""><small>М’які меблі + кухня + вікна</small><h3>PREMIUM CLEAN</h3><p>Puzzi — м’які меблі, SC 2 — кухня й ванна, робот ABIR — вікна та дзеркала.</p><strong>${homePremiumMoney(premiumClean.weekday)} грн</strong><span>за одну добу</span><b>Будні — ${homePremiumMoney(premiumClean.weekday)} грн · вихідний — ${homePremiumMoney(premiumClean.weekend)} грн · субота + неділя — ${homePremiumMoney(premiumClean.saturdaySunday)} грн</b><a href="/bronuvannia/?product=puzzi_sc2_abir">Перевірити вільну дату <svg aria-hidden="true" class="icon-arrow" focusable="false" viewbox="0 0 16 16"><path d="M4 12 12 4M6 4h6v6"></path></svg></a></article>`;
{
  const file='index.html';let html=read(file);
  if(!html.includes('href="/bronuvannia/?product=puzzi_sc2_abir"')){
    const anchor='<article class="is-featured"><small>Повний цикл для дому</small><h3>HOME RESET</h3>';
    if(!html.includes(anchor))throw new Error('Cannot locate HOME RESET card on home');
    html=html.replace(anchor,premiumCleanHome+anchor);
  }
  write(file,html);
}

{
  const file='komplekty/index.html';
  let html=read(file);
  if(!html.includes('href="/bronuvannia/?product=puzzi_abir"')){
    const anchor='<article class="package-card package-card-large"><p class="package-eyebrow">Найчастіше обирають</p><h2>Дивани + кухня та ванна</h2>';
    const at=html.indexOf(anchor);
    if(at<0)throw new Error('Cannot locate combo card while adding public textile + windows package');
    html=html.slice(0,at)+textileWindowsCard+html.slice(at);
  }
  if(!html.includes('href="/bronuvannia/?product=puzzi_sc2_abir"')){
    const anchor=html.indexOf('<h2>HOME RESET</h2>');
    const close=html.indexOf('</article>',anchor);
    if(anchor<0||close<0)throw new Error('Cannot locate HOME RESET pack');
    const at=close+'</article>'.length;
    html=html.slice(0,at)+premiumCleanCard+html.slice(at);
  }
  html=html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,(full,jsonText)=>{
    try{
      const data=JSON.parse(jsonText);
      const nodes=Array.isArray(data?.['@graph'])?data['@graph']:[data];
      const service=nodes.find(node=>node?.hasOfferCatalog?.itemListElement);
      if(!service)return full;
      const offers=service.hasOfferCatalog.itemListElement;
      const byUrl=new Map(offers.map(offer=>[offer.url,offer]));
      const canonical=[
        ['puzzi_jimmy','Глибоке очищення диванів і матраців · Puzzi + Jimmy'],
        ['puzzi_abir','Дивани + вікна · Puzzi + робот для вікон'],
        ['combo','Дивани + кухня та ванна · Puzzi + SC 2'],
        ['general','Генеральне прибирання · Puzzi + SC 2 + Jimmy'],
        ['ideal_windows','Ідеальні вікна · SC 2 + робот для вікон'],
        ['puzzi_sc2_abir','PREMIUM CLEAN · Puzzi + SC 2 + робот ABIR'],
        ['elite','HOME RESET · повний комплект'],
      ];
      service.hasOfferCatalog.itemListElement=canonical.map(([code,name])=>{
        const product=config.catalog.products[code];
        const url=`https://vacleaner.pp.ua/bronuvannia/?product=${code}`;
        return {...(byUrl.get(url)||{}),'@type':'Offer',name,price:String(product.weekday),priceCurrency:'UAH',url,seller:{'@id':'https://vacleaner.pp.ua/#business'}};
      });
      return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
    }catch{return full;}
  });
  write(file,html);
}

// R7: bind the digits, thousands separator and currency within each public
// package tariff; preserve normal wrapping between tariffs. Apply this to
// the HTML and serialized route copies so SSR, hydration and navigation agree.
const packageTariffCopy=/(?:Будні|Будній день) — [\d   ]+грн · (?:вихідний|один вихідний) — [\d   ]+грн(?: · субота \+ неділя — [\d   ]+грн)?/g;
const packageMoneySpaces=value=>value.replace(/\d(?:[\d   ]*\d)?[   ]+грн/g,amount=>amount.replace(/[   ]+/g,' '));
for(const file of packageFiles){
  const original=read(file);
  write(file,original.replace(packageTariffCopy,packageMoneySpaces));
}

{
  const file='bronuvannia/index.html';
  let html=read(file);
  if(!html.includes('<strong>Текстиль + вікна</strong>')&&!html.includes('<strong>Дивани + вікна</strong>')){
    const strong='<strong>Робот для вікон</strong>';
    const strongAt=html.indexOf(strong);
    const end=strongAt<0?-1:html.indexOf('</button>',strongAt);
    if(end<0)throw new Error('Cannot locate window robot booking card while adding textile + windows package');
    const after=end+'</button>'.length;
    html=html.slice(0,after)+textileWindowsBooking+html.slice(after);
  }
  if(!html.includes('data-product-code="puzzi_sc2_abir"')){
    const anchor=html.indexOf('<strong>HOME RESET</strong>');
    const at=html.lastIndexOf('<button',anchor);
    if(anchor<0||at<0)throw new Error('Cannot locate HOME RESET booking button');
    html=html.slice(0,at)+premiumCleanBooking+html.slice(at);
  }
  write(file,html);
}

const solutionsFiles=['rishennia/index.html',...textFiles('rishennia')];
apply(solutionsFiles,[
  ['Скло без драбини','Менше ручної роботи зі склом'],
  ['Надішліть фото або коротко опишіть задачу — ми зберемо рішення.','Відповідайте на кілька питань — підберемо техніку й комплект під усі зони.'],
  ['href="/kontakty">Як зв’язатися ','href="/pidbir/">Підібрати за 30 сек '],
  ['href":"/kontakty","children":["Як зв’язатися ','href":"/pidbir/","children":["Підібрати за 30 сек '],
  ['href":"/kontakty","children":["Як зв’язатися ','href":"/pidbir/","children":["Підібрати за 30 сек '],
]);

const solutionPages={
  textile:{
    heading:'Глибоке промивання текстилю з контрольованою вологою',
    description:'Для дивана, крісел і текстильної оббивки підберіть миючий пилосос і засоби для самостійного чищення. Перевірте дати оренди у Полтаві.',
  },
  steam:{
    heading:'Чистіші кухня й ванна без десятка засобів',
    description:'Плануєте відмити плитку, шви чи кухонні поверхні самостійно? Перевірте, де доречна пара, та оберіть дату оренди пароочисника у Полтаві.',
  },
  windows:{
    heading:'Чисті вікна з меншим обсягом ручної роботи',
    description:'Звичайні чи панорамні вікна? Перевірте, чи підійде робот для вашого скла, як підготувати його до роботи й коли можна взяти в оренду у Полтаві.',
  },
};
for(const [slug,page] of Object.entries(solutionPages)){
  const files=[`rishennia/${slug}/index.html`,...textFiles(`rishennia/${slug}`)];
  const replacements=[
    ['Чистіший матрац у два послідовні етапи',page.heading],
  ];
  if(slug==='textile')replacements.push(
    ['Готове рішення для домашньої хімчистки текстилю. Ми готуємо чисту й перевірену техніку, потрібну насадку, вісім порцій професійного засобу та пояснюємо послідовність роботи.','Готове рішення для глибокого промивання текстилю: чиста техніка, потрібна насадка, вісім запечатаних порцій засобу з оплатою лише за використані та зрозуміла послідовність роботи.'],
    ['8 порцій професійної хімії · оплата лише за використані','8 запечатаних порцій · 50 грн лише за використану'],
  );
  if(slug==='windows')replacements.push(
    ['Скло без драбини', 'Менше ручної роботи зі склом'],
    ['Потрібне рішення «Менше ручної роботи зі склом»?','Потрібне рішення для вікон і дзеркал?'],
  );
  apply(files,replacements);
  const htmlFile=`rishennia/${slug}/index.html`;
  if(fs.existsSync(path.join(root,htmlFile))){
    let html=read(htmlFile).replace(/(<meta[^>]+name="description"[^>]+content=")[^"]*(")/i,`$1${page.description}$2`).replace(/(<meta[^>]+content=")[^"]*("[^>]+name="description"[^>]*>)/i,`$1${page.description}$2`);
    write(htmlFile,html);
  }
}

const mattressFiles=['rishennia/mattress/index.html',...textFiles('rishennia/mattress')];
apply(mattressFiles,[
  ['Jimmy JV35 — глибоке очищення матраців у Полтаві','Puzzi + Jimmy — глибоке очищення матраців у Полтаві'],
]);

const faqFiles=['faq/index.html',...textFiles('faq')];
apply(faqFiles,[
  ['З Puzzi завжди видаємо 8 порцій хімії: після повернення оплачуєте лише використані по 50 грн','З Puzzi видаємо 8 запечатаних порцій хімії. Вони не входять у вартість оренди: після повернення оплачуєте лише використані по 50 грн'],
  ['З Puzzi завжди видаємо 8 порцій професійного засобу. Після повернення оплачуєте лише використані по 50 грн','З Puzzi видаємо 8 запечатаних порцій професійного засобу. Вони не входять у вартість оренди: після повернення оплачуєте лише використані по 50 грн'],
]);

const bookingFiles=['bronuvannia/index.html','_next/static/chunks/146ntlcv_t6~w-v4041.js',...textFiles('bronuvannia')];
apply(bookingFiles,[
  ['<strong>Kärcher Puzzi</strong>','<strong>Kärcher Puzzi 8/1</strong>'],
  ['label:"Kärcher Puzzi"','label:"Kärcher Puzzi 8/1"'],
  ['children":"Kärcher Puzzi"','children":"Kärcher Puzzi 8/1"'],
  ['children\":\"Kärcher Puzzi\"','children\":\"Kärcher Puzzi 8/1\"'],
  ['Текстиль · 8 запечатаних порцій, оплата лише за використані','Миючий пилосос · дивани, матраци, килими'],
  ['Глибоке очищення текстилю','Глибоке очищення диванів і матраців'],
  ['Puzzi + Jimmy · сухий пил, пилові кліщі й алергени в матрацах та м’яких меблях','Puzzi + Jimmy · сухий пил, пилові кліщі й алергени + глибоке промивання'],
  ['Кухня, ванна, плитка','Очищення парою · кухня, ванна, плитка, шви'],
  ['Вікна, дзеркала, гладкі поверхні','Вікна, дзеркала, скляні поверхні'],
  ['Текстиль + вікна','Дивани + вікна'],
  ['Puzzi + робот для вікон · текстиль, скло, дзеркала','Puzzi + робот для вікон · м’які меблі, матраци, вікна й дзеркала'],
  ['Текстиль + кухня та ванна','Дивани + кухня та ванна'],
  ['Puzzi + SC 2 · дивани, кухня, ванна','Puzzi + SC 2 · м’які меблі, кухня, ванна, плитка та шви'],
  ['Puzzi + SC 2 + Jimmy · пилові кліщі й алергени, текстиль, кухня та ванна','Puzzi + SC 2 + Jimmy · пил, алергени, м’які меблі, кухня та ванна'],
  ['SC 2 + робот для вікон · рами, скло, плитка','SC 2 + робот для вікон · скло, рами, кути, стики та дзеркала'],
  ['Повний комплект для дому · текстиль, кухня, ванна, вікна','Уся техніка · повний цикл прибирання дому'],
  ['Уся техніка · текстиль, кухня, ванна та вікна','Уся техніка · повний цикл прибирання дому'],
  ['<strong>Комбо</strong>','<strong>Дивани + кухня та ванна</strong>'],
  ['label:"Комбо"','label:"Дивани + кухня та ванна"'],
  ['<h3>Додати до замовлення</h3>','<h3>Професійні засоби</h3>'],
  ['Універсальний плямовивідник · 50 мл','VA SPOT FIX · 50 мл'],
  ['VA SPOT FIX — для плям від їжі, жиру, косметики та забруднень невідомого походження.','Універсальний плямовивідник для локальної обробки свіжих і змішаних забруднень. Жирні сліди · їжа · косметика · побутові плями.'],
  ['Плямовивідник від кави, вина та ягід · 30 мл','VA STAIN OX · 30 мл'],
  ['VA STAIN OX — для старих слідів від кави, чаю, вина, ягід і соків','Для стійких органічних плям. Кава · чай · червоне вино · ягоди · натуральні фруктові соки.'],
  ['Для стійких плям від напоїв і харчових продуктів. Кава · чай · червоне вино · соки · ягоди.','Для стійких органічних плям. Кава · чай · червоне вино · ягоди · натуральні фруктові соки.'],
  ['<b>Shower Care</b><small>Вапняний і мильний наліт у душі та ванній</small>','<b>Shower Care · 250 мл</b><small>Мильний і вапняний наліт у душовій, ванній та на сантехніці.</small>'],
  ['label:"Shower Care",detail:"Вапняний і мильний наліт у душі та ванній"','label:"Shower Care · 250 мл",detail:"Мильний і вапняний наліт у душовій, ванній та на сантехніці."'],
  ['<b>Soft Degreaser</b><small>Непригорілий жир і кухонний бруд</small>','<b>Soft Degreaser · 250 мл</b><small>Жирові забруднення на кухонних і твердих поверхнях.</small>'],
  ['label:"Soft Degreaser",detail:"Непригорілий жир і кухонний бруд"','label:"Soft Degreaser · 250 мл",detail:"Жирові забруднення на кухонних і твердих поверхнях."'],
  ['<b>Grill Force</b><small>Нагар і пригорілий жир у духовках та грилях</small>','<b>Grill Force · 250 мл</b><small>Нагар і стійкий пригорілий жир у духовках, на грилях і решітках.</small>'],
  ['label:"Grill Force",detail:"Нагар і пригорілий жир у духовках та грилях"','label:"Grill Force · 250 мл",detail:"Нагар і стійкий пригорілий жир у духовках, на грилях і решітках."'],
  ['<b>Scalex Pro</b><small>Іржа, водний наліт і вапняні відкладення</small>','<b>Scalex Pro · 250 мл</b><small>Водний камінь, іржа та стійкі мінеральні відкладення.</small>'],
  ['label:"Scalex Pro",detail:"Іржа, водний наліт і вапняні відкладення"','label:"Scalex Pro · 250 мл",detail:"Водний камінь, іржа та стійкі мінеральні відкладення."'],
  ['<b>Eco Clean</b><small>Щоденний бруд на сталі, склі, пластику й кераміці</small>','<b>Eco Clean · 250 мл</b><small>Щоденні забруднення на сталі, склі, пластику та кераміці.</small>'],
  ['label:"Eco Clean",detail:"Щоденний бруд на сталі, склі, пластику й кераміці"','label:"Eco Clean · 250 мл",detail:"Щоденні забруднення на сталі, склі, пластику та кераміці."'],
  ['<b>Glass Perfect Care</b><small>Скло, дзеркала й глянець без розводів</small>','<b>Glass Perfect Care · 250 мл</b><small>Скло, дзеркала та глянцеві поверхні без розводів.</small>'],
  ['label:"Glass Perfect Care",detail:"Скло, дзеркала й глянець без розводів"','label:"Glass Perfect Care · 250 мл",detail:"Скло, дзеркала та глянцеві поверхні без розводів."'],
  ['Ранок · 7:00–9:00','Ранок · 08:00–10:00'],
  ['Ранок · 7:00–9:30','Ранок · 08:00–10:00'],
  ['7:00–9:30','08:00–10:00'],
  ['Вечір · 18:00–20:00','Вечір · 17:30–20:00'],
]);

const legacyAdminChunk=['_next/static/chunks/09z99witl-xo-v4041.js'];
apply(legacyAdminChunk,[
  ['07:00–09:30','08:00–10:00'],
  ['"07:00"','"08:00"'],
  ['"09:30"','"10:00"'],
]);

const puzzi='tekhnika/karcher-puzzi-8-1/index.html';
apply([puzzi],[
  ['Оренда Kärcher Puzzi 8/1 у Полтаві від 700 грн/доба. 8 порцій хімії, інструктаж, доставка 250 грн і онлайн-перевірка вільної дати.','Миючий пилосос Kärcher Puzzi 8/1 для дивана, матраца чи салону авто. Оренда у Полтаві від 700 грн за добу. Перевірте вільні дати онлайн.'],
  ['Професійний миючий пилосос для диванів, матраців, килимів і салону авто. Від 700 грн/доба.','Kärcher Puzzi 8/1 для диванів, матраців і текстилю: від 700 грн/доба, інструктаж, підтримка та онлайн-перевірка дати.'],
  ['Від 700 грн/доба · 8 порцій хімії · доставка · онлайн-бронювання','Від 700 грн/доба · хімія за фактом використання · онлайн-бронювання'],
  ['Чистий і перевірений Kärcher Puzzi 8/1, насадка для меблів, 8 порцій професійної хімії, короткий інструктаж і підтримка під час роботи.','Чистий Kärcher Puzzi 8/1, насадка, 8 запечатаних порцій хімії з оплатою лише за використані, короткий інструктаж і підтримка під час роботи.'],
  ['Видаємо 8 порцій. Після повернення оплачуєте лише використані','Видаємо 8 запечатаних порцій, які не входять у вартість оренди. Після повернення оплачуєте лише використані'],
  ['Так. Доставка техніки до вас і повернення назад коштує 250 грн. Також доступний самовивіз у Полтаві.','Так. Доступні доставка техніки до вас і назад та самовивіз у Полтаві. Актуальну вартість сайт показує під час оформлення.'],
  ['<small>У комплекті</small><strong>8 порцій хімії</strong>','<small>Видаємо запечатаними</small><strong>8 порцій · оплата за використані</strong>'],
  ['<strong>8 порцій</strong><p>видаємо з Puzzi</p>','<strong>8 порцій</strong><p>50 грн лише за використану</p>'],
  ['Ранок 07:00–09:30 · вечір 17:30–20:00. Вільність перевіряється онлайн перед бронюванням.','Ранок 08:00–10:00 · вечір 17:30–20:00. Доступність техніки перевіряється онлайн перед бронюванням.'],
  ['Рахуємо використану хімію, extras та робимо фінальний взаєморозрахунок із залогом.','Рахуємо використану хімію й додаткові засоби та робимо фінальний взаєморозрахунок із залогом.'],
  ['Перевірте вільність техніки онлайн. Система одразу покаже тариф, отримання та суму до оформлення.','Перевірте доступність техніки онлайн. Система одразу покаже тариф, отримання та суму до оформлення.'],
]);

const descriptions={
  'index.html':'Почистіть диван, матрац, кухню чи вікна самостійно. Підберіть техніку, перевірте вільні дати й забронюйте онлайн з доставкою по Полтаві або самовивозом.',
  'rishennia/index.html':'Оберіть, що потрібно почистити вдома. Порівняйте техніку для дивана, матраца, кухні й вікон та перевірте доступність у Полтаві.',
  'vidhuky/index.html':'Як проходить оренда VAcleaner у Полтаві: реальні кадри процесу, завершені оренди та оригінальні відгуки клієнтів у Instagram Highlights.',
  'umovy/index.html':'Умови оренди VAcleaner: підтвердження заявки, передоплата 200 грн, скасування за 3 доби, залог, видача, користування, повернення та фінальний розрахунок.',
  'kontakty/index.html':'Контакти VAcleaner у Полтаві: телефон, Instagram і Telegram для підбору техніки, перевірки вільної дати, доставки або самовивозу.',
};
for(const [file,description] of Object.entries(descriptions)){
  if(!fs.existsSync(path.join(root,file)))continue;
  let html=read(file)
    .replace(/(<meta[^>]+name="description"[^>]+content=")[^"]*(")/i,`$1${description}$2`)
    .replace(/(<meta[^>]+content=")[^"]*("[^>]+name="description"[^>]*>)/i,`$1${description}$2`);
  write(file,html);
}

apply(['blog/yak-pochystyty-matrats-pislia-dytyny/index.html',...textFiles('blog/yak-pochystyty-matrats-pislia-dytyny')],[
  ['Як почистити матрац після дитини — пляма та запах сечі | VAcleaner','Як почистити матрац після дитини: пляма й запах | VAcleaner'],
]);



// v4.1.45 — trust, cancellation and tiered delivery rules.
const v4145Footer='Передоплата 200 грн — після підтвердження · доставка до вас і назад — 250/350 грн · самовивіз у Полтаві';
apply(publicTextFiles(),[
  ['Передплата 200 грн входить у погоджену суму · доставка до вас і назад — 250 грн · самовивіз у Полтаві · місце повідомить менеджер',v4145Footer],
]);

const termsFiles=['umovy/index.html',...textFiles('umovy')];
apply(termsFiles,[
  ['Після підтвердження заявки вноситься передплата 200 грн. Вона входить у загальну вартість оренди, а після оплати за вами фіксується дата. Реквізити та призначення платежу менеджер надсилає приватно.','Передоплата 200 грн вноситься тільки після підтвердження заявки менеджером, закріплює дату та входить у загальну вартість. Реквізити та призначення платежу менеджер надсилає приватно.'],
  ['Умови для вашої дати фіксуємо в листуванні до оплати. Ви спочатку бачите правила перенесення й повернення передплати, і лише потім підтверджуєте бронювання.','Скасування за 3 доби або раніше до видачі — передоплату 200 грн повертаємо. Якщо до видачі менше 3 діб — передоплата не повертається, бо дата й техніка були зарезервовані. Перенесення за 3+ доби — без втрати передоплати.'],
  ['Самовивіз у Полтаві: точне місце отримання менеджер повідомить під час опрацювання заявки. Доставка в межах міста коштує 250 грн і включає привезення техніки до вас та її повернення назад. Для доставки потрібно вказати точну адресу.','Самовивіз у Полтаві: точне місце отримання менеджер повідомить під час опрацювання заявки. Доставка до вас і назад: Полтава, Розсошенці, Щербані та Горбанівка — 250 грн; інше передмістя в межах зони доставки — від 350 грн. Для адреси за межами зони вартість погоджуємо до передоплати.'],
  ['Для заповнення договору потрібно приватно надіслати менеджеру фото паспорта або водійського посвідчення та надати актуальний номер телефону. Документ не завантажується через сайт.','Новий клієнт приватно надсилає менеджеру фото паспорта, ID-картки або водійського посвідчення для договору. Повторному клієнту, чиї дані вже є в базі, повторно надсилати документ не потрібно. Документ не завантажується через сайт.'],
  ['Залог вноситься під час передачі техніки. Його точна сума залежить від кількості обраної техніки та повідомляється до видачі.','Залоговий платіж сплачується під час отримання техніки. Точну суму сайт показує для вибраної техніки й періоду; вона не є додатковою вартістю оренди.'],
  ['Перед отриманням разом перевіряємо техніку, насадки й витратні матеріали. Ви отримуєте короткий інструктаж.','Перед отриманням разом перевіряємо стан і комплектність техніки, насадки й витратні матеріали. Клієнт не відповідає за дефекти, зафіксовані до початку оренди. Ви отримуєте короткий інструктаж.'],
  ['Якщо під час роботи виникає питання, напишіть у Telegram або Instagram — підкажемо правильну дію.','Якщо техніка перестала нормально працювати — припиніть використання, не розбирайте її та зв’яжіться з VAcleaner. Якщо несправність виникла не з вини клієнта, запропонуємо заміну або справедливий перерахунок. З інших питань під час роботи ми також залишаємося на зв’язку.'],
  ['Повну суму, залог, реквізити, правила перенесення та склад комплекту погоджуємо письмово до передплати — без нових вимог під час видачі.','Передоплата 200 грн і залоговий платіж входять у фінальний взаєморозрахунок: після повернення віднімаємо оренду, доставку, додаткові засоби та використану хімію. Залишок повертаємо клієнту або клієнт доплачує різницю.'],
]);

const deliveryFiles=['dostavka/index.html',...textFiles('dostavka')];
apply(deliveryFiles,[
  ['Самовивіз у Полтаві або доставка по місту. Точні умови бачите до підтвердження бронювання.','Самовивіз у Полтаві або доставка по Полтаві та передмістю. Тариф за адресою бачите до передоплати.'],
  ['02 Доставка · 250 грн','02 Доставка · 250 / 350 грн'],
  ['У межах Полтави. У вартість входить доставка техніки до вас і її повернення назад. У заявці вказується актуальна адреса доставки.','Полтава, Розсошенці, Щербані та Горбанівка — 250 грн. Інше передмістя — від 350 грн. Тариф включає доставку техніки до вас і її повернення назад. За межами робочої зони вартість погоджуємо до передоплати.'],
  ['Вноситься після підтвердження заявки менеджером, закріплює дату та входить у фінальний взаєморозрахунок.','Вноситься тільки після підтвердження заявки менеджером, закріплює дату та входить у загальну вартість.'],
  ['Сума залежить від техніки та періоду оренди. Сплачується під час отримання; фактично отриману суму менеджер фіксує при видачі.','Точну суму показуємо для вибраної техніки та періоду. Сплачується під час отримання і не є додатковою вартістю оренди. Після повернення входить у фінальний розрахунок.'],
  ['Конкретний час, місце самовивозу, склад комплекту й фінальну суму менеджер підтверджує під час опрацювання заявки.','До передоплати ви бачите тариф доставки, вартість бронювання та залоговий платіж. Місце самовивозу й реквізити менеджер надсилає приватно після опрацювання заявки.'],
]);

const faqV4145=['faq/index.html',...textFiles('faq')];
apply(faqV4145,[
  ['Так. Самовивіз у Полтаві — точне місце отримання менеджер повідомить під час опрацювання заявки. Доставка в межах Полтави — 250 грн за привезення техніки до вас і повернення назад; у заявці потрібно вказати адресу.','Так. Полтава, Розсошенці, Щербані та Горбанівка — 250 грн за доставку до вас і повернення техніки назад. Інше передмістя — від 350 грн. За межами робочої зони вартість погоджуємо до передоплати.'],
  ['Створіть онлайн-заявку або напишіть у Telegram. Після підтвердження менеджером та узгодження повної вартості дата фіксується передплатою 200 грн. Це частина суми замовлення, а не додаткова оплата.','Створіть онлайн-заявку. Передоплата 200 грн вноситься тільки після підтвердження заявки менеджером, закріплює дату та входить у загальну вартість.'],
  ['Перед підтвердженням бронювання повідомляємо повний перелік умов отримання та повернення саме для вашого комплекту. Жодних нових платежів або вимог під час видачі без попереднього погодження.','Новому клієнту для договору потрібен документ, який надсилається менеджеру приватно. Повторному клієнту з даними в базі повторно надсилати його не потрібно. Точний залоговий платіж показуємо для вибраного комплекту; стан техніки перевіряємо разом при видачі.'],
  ['Напишіть якомога раніше. Умови перенесення або скасування фіксуємо в листуванні до внесення передплати, щоб ви бачили їх до оплати. Без погоджених умов переказ робити не потрібно.','Якщо скасовуєте за 3 доби або раніше до видачі — передоплату 200 грн повертаємо. Якщо до видачі менше 3 діб — передоплата не повертається. Перенесення за 3+ доби — без втрати передоплати.'],
]);


// v4.2.0 — one canonical full delivery answer across every public FAQ surface.
// Compact badges/footer copy may stay Poltava-only, but a full FAQ answer must
// always disclose the suburb tariff before the customer reaches checkout.
const canonicalDeliveryFaq='Так. Полтава, Розсошенці, Щербані та Горбанівка — 250 грн у два боки. Інше передмістя — від 350 грн; точну суму підтвердимо до передоплати.';
const fullDeliveryFaqFiles=[
  ...homeFiles,
  ...faqV4145,
  'tekhnika/karcher-puzzi-8-1/index.html',
  'tekhnika/karcher-sc-2-deluxe/index.html',
  'tekhnika/robot-dlia-vikon-abir/index.html',
];
apply(fullDeliveryFaqFiles,[
  ['Так. Самовивіз у Полтаві — точне місце отримання менеджер повідомить під час опрацювання заявки. Доставка в межах Полтави — 250 грн за привезення техніки до вас і повернення назад; у заявці потрібно вказати адресу.',canonicalDeliveryFaq],
  ['Так. Полтава, Розсошенці, Щербані та Горбанівка — 250 грн за доставку до вас і повернення техніки назад. Інше передмістя — від 350 грн. За межами робочої зони вартість погоджуємо до передоплати.',canonicalDeliveryFaq],
  ['Так. Доставка по Полтаві до вас і назад коштує 250 грн; також доступний самовивіз.',canonicalDeliveryFaq],
  ['Так. Доставка до вас і назад коштує 250 грн; також доступний самовивіз.',canonicalDeliveryFaq],
  ['Так. Доступні доставка техніки до вас і назад та самовивіз у Полтаві. Актуальну вартість сайт показує під час оформлення.',canonicalDeliveryFaq],
]);

apply(['yak-tse-pratsiuie/index.html',...textFiles('yak-tse-pratsiuie')],[
  ['Після узгодження повної вартості дата фіксується передплатою 200 грн. Вона входить у суму замовлення.','Після підтвердження заявки менеджером дата фіксується передоплатою 200 грн. Вона входить у загальну вартість.'],
]);

// v4.1.47.1 — make the wider service zone explicit without turning suburbs into doorway pages.
apply(publicTextFiles(),[
  ['Інше передмістя в межах зони доставки — 350 грн.','Інше передмістя в межах робочої зони до 30 км від Полтави — 350 грн.'],
  ['інше передмістя в межах зони доставки — 350 грн.','інше передмістя в межах робочої зони до 30 км від Полтави — 350 грн.'],
]);

// Keep booking, hydrated FAQ, and footer copy neutral until settings and
// the authoritative quote have loaded.
apply(publicTextFiles(),[
  ['Так. Полтава, Розсошенці, Щербані та Горбанівка — 250 грн у два боки. Інше передмістя — від 350 грн; точну суму підтвердимо до передоплати.',
    'Так. Доставляємо техніку по Полтаві та передмістю. Вкажіть населений пункт, вулицю й будинок. Точну суму підтвердимо до передоплати.'],
  ['Полтава, Розсошенці, Щербані та Горбанівка — 250 грн. Інше передмістя — від 350 грн; точну суму підтвердимо до передоплати.',
    'Доставляємо техніку по Полтаві та передмістю. Точну суму підтвердимо до передоплати.'],
  ['доставка по Полтаві — 250 грн · самовивіз у Полтаві','доставка за адресою · самовивіз у Полтаві'],
  ['до вас і назад · Полтава 250 грн','привезення й забір · вартість за адресою'],
]);

console.log('Synchronized static public copy across HTML, RSC and hydrated chunks.');
