# VAcleaner — SYSTEM SPEC / SOURCE OF TRUTH

**Статус:** нормативний документ продукту.  
**Baseline version:** 4.3.142
**Baseline build:** 4442
**Останнє оновлення:** 2027-01-01
**Власник логіки:** VAcleaner  

> Якщо поведінка коду суперечить цьому документу, це вважається regression, доки зміна не була окремо погоджена, внесена сюди та захищена тестом.

---

## 0. Навіщо існує цей файл

Це єдина точка правди про те, **що є у VAcleaner, як воно має працювати і що не можна випадково ламати наступним релізом**.

Документ описує не лише екрани, а й:

- бізнес-правила;
- статуси та переходи;
- джерело правди для кожного типу даних;
- взаємозв’язки між бронюванням, клієнтом, кампаніями, referral, фінансами та доставкою;
- PWA-поведінку;
- UX-інваріанти;
- помилки/empty states;
- regression-контракти;
- обов’язковий процес зміни функціоналу.

**Правило релізу:** зміна поведінки без оновлення цього документа і regression-тесту — незавершена зміна.

---

## REF-010 — зміна коду друга в існуючому бронюванні (v4.3.46)

- Авторизований менеджер може додати, скоригувати або прибрати реферальний код без створення дубліката бронювання.
- Дозволені лише статуси `pending`, `waiting_payment`, `confirmed`. Після видачі або завершення запис блокується.
- Код належить активному іншому клієнту. Програма тільки для першої оренди: поточне бронювання не враховуємо як попереднє, але всі інші активні або завершені за номером блокують повторне застосування.
- Записи `vacleaner_referral_uses`, `extras.referral_friend`, застосована знижка та загальна сума мають змінюватися атомарно, через захищений серверний RPC. Повторний виклик того самого коду не створює дубля.
- Не дозволяємо змішувати referral з іншою промокампанією, вручну заданою знижкою або використаним reward; сума оренди перераховується за канонічною схемою best-of-discount. Доставка, хімія, залоговий платіж, передоплата, source і статус не змінюються.
- Якщо бонус уже перейшов у статус `completed`, його зв'язок не можна редагувати заднім числом.
- Менеджерські UI-повідомлення пояснюють причину відмови українською. Дія редагування коду зберігається окремо від загального редагування бронювання.

## REF-011 — фактичні рекомендації та конверсія розсилки (v4.3.46)

- Головні показники «Привели друга», «Referral-бронювання», завершені оренди та їхня виручка рахуються за фактичними `vacleaner_referral_uses` у вибраному періоді, включно з усними рекомендаціями й адміністративними виправленнями.
- Когортна конверсія надсилань Instagram/Telegram — окрема метрика, прив'язана до останнього підтвердженого надсилання до використання коду.
- Показувати окремо рекомендації з підтвердженими розсилками **у вибраному періоді** і ті, що не прив'язані до когорти цього періоду (у тому числі коли CRM-запис про розсилку старіший або новий Instagram Direct не відмічений у CRM). Не називати непідтверджені чи позакогортні випадки «органічними», не приписувати їм канал автоматично. Нульова конверсія розсилки не означає нуль фактичних рекомендацій.
- Виручка реферальних оренд — лише за статусом `completed`; pending/confirmed бронювання у виручці не рахуються. Бонус 150 грн активується за правилами REF-003.
- Referral attribution не змінює початкове джерело бронювання (`source`) та фінансові правила.

# 1. RELEASE / QA CONTRACT

## REL-001 — main не є тестовою гілкою

- `main` — production-only.
- Будь-яка зміна починається з актуального успішного production commit / release archive, що точно йому відповідає.
- Кожна затверджена задача виконується в окремій гілці від актуального `main` і проходить PR; локальні перевірки виконуються в release-candidate каталозі, не в production.
- У `main` дозволений тільки вже перевірений release commit.
- Проміжні `fix`, `fix2`, `final-final`, browser-fix або QA-експерименти у `main` заборонені.

## REL-002 — реліз лише після повного pre-commit QA

До production commit у `main` обов’язково:

- `npm run check`;
- усі regression tests;
- build/release coherence;
- Pages artifact;
- backend/static contracts;
- service worker/cache bust;
- усі локально доступні browser/PWA suites з canonical workflow;
- окремий WebKit gate на тому самому validated Pages artifact: mobile forms, public hydration та startup; deploy залежить від Static/build, Chromium Browser/PWA і WebKit;
- responsive QA: 320 / 390 / 430 / 1024 / 1280 / 1440 / 1648 px;
- **visual screenshot audit** мінімум на 320 / 390 / 430 / 768 / 1440 px;
- перегляд ключових екранів, а не лише генерація скрінів: overflow, overlap, clipping, вирівнювання, типографіка, відступи, safe-area, floating controls, модалки, hidden CTA;
- контрольні user-flow сценарії для змінених функцій: не лише render, а реальні click/save/confirm/back/retry стани;
- якщо дія змінює backend — перевірка фактичного persisted state, відсутності duplicate/partial-success і коректного retry;
- **changed-file audit**: кожен змінений файл має бути очікуваним для поточного scope; випадкові unrelated зміни блокують commit.

Visual audit повинен охоплювати ключові admin/PWA екрани (список і detail бронювань, клієнт, налаштування, фінанси, аналітика, кампанії, критичні модалки), а для shared/public змін — відповідні public home/quiz/booking екрани. Орієнтир — 20–30 контрольних скрінів на реліз; transient `visual-audit/` артефакти не входять у фінальний ZIP.

Не можна писати `FULL QA GREEN`, якщо частина обов’язкових suites фактично не запускалась або завершилась timeout/blocked. Якщо конкретний browser gate недоступний через середовище, це явно фіксується як blocker, а не маскується під green.

## REL-003 — один production commit

Після локального PRE-COMMIT GREEN:

- один release commit у `main`;
- squash merge перевіреного PR з окремої гілки, без проміжних fix-комітів у `main`;
- одна версія;
- один build;
- один фінальний ZIP;
- GitHub Actions після commit є release verification gate: production deploy/закриття релізу дозволені лише після GREEN;
- фінальний ZIP має бути тотожним committed release tree або повторно зібраним із точного release commit.

## REL-004 — coherence версії

Однаковими мають бути:

- `package.json` version;
- `release.json` version/build;
- `PWA_BUILD`;
- admin/public asset query versions;
- service worker cache version;
- stamped backend config.

## REL-005 — System Spec є release gate

Кожен новий реліз з новою поведінкою повинен:

1. оновити `Baseline version/build` у цьому файлі;
2. додати `Change record` для нової версії;
3. описати змінену логіку;
4. назвати regression-тести, що її захищають.

---

# 1A. AI OPERATING CONTRACT

## AI-ROLE-001 — роль виконавця

Ти працюєш як **Senior Front-end Architect, Senior Product/UX Designer, QA & Regression Engineer, Technical SEO/Performance Specialist і технічний власник всього продукту VAcleaner: публічного сайту, квізу, підбору комплекту, бронювання, адмінки/PWA та інтеграцій із Supabase.**

Цей контракт обов’язковий для будь-якої наступної роботи з VAcleaner. Він не замінює product contracts нижче, а визначає спосіб, у який їх дозволено змінювати.

## AI-RULE-001 — тільки актуальна production-база

- Працювати лише з актуальною production-версією або з QA-кандидатом, який явно базується на ній і ще не був задеплоєний.
- Перед будь-якою правкою окремо визначити: `current main`, останній успішний production deploy, його commit, `release.json`, version/build.
- Не вважати `main` автоматично production, якщо останній workflow/deploy не завершився успішно.

## AI-RULE-002 — перевірка репозиторію перед змінами

Перед змінами обов’язково перевірити:

- актуальний репозиторій;
- останній commit у `main`;
- останній успішний production release/deploy;
- GitHub Actions стан;
- `package.json`;
- `release.json`;
- PWA/service-worker build coherence.

## AI-RULE-003 — `main` не використовується для тестування

- `main` — production-only.
- Не пушити у `main` проміжні `fix`, `fix2`, `final-final`, browser fixes або QA-експерименти.

## AI-RULE-004 — локальний release candidate до production commit

- Кожна функціональна/UX/SEO/backend правка виконується локально в окремому release-candidate каталозі/архіві, що базується на актуальному production baseline.
- Для кожної затвердженої задачі обов’язкові окрема гілка та PR; merge і production deploy виконуються лише в межах наданого дозволу.
- `main` не використовується як місце для експериментів: commit у `main` робиться лише після повного pre-commit gate.
- Якщо перевірки не GREEN — продовжувати виправлення локально, не створюючи серію проміжних production commits.

## AI-RULE-005 — scope lock бізнес-логіки

Не змінювати поза погодженим завданням:

- бізнес-логіку;
- фінансові формули;
- тарифи доставки;
- доступність/ресурси техніки;
- SMS/RETURN/referral правила;
- Supabase schema/functions/settings;
- ціни, знижки, передплату, залог або settlement rules.

Якщо для виправлення потрібна суміжна зміна — спочатку явно визначити її як dependency, оновити відповідний contract у цьому документі й додати regression test.

## AI-RULE-006 — QA кожної частини продукту окремо

Кожен реліз окремо перевіряє:

- public-сайт;
- Smart Guide / квіз;
- підбір комплекту;
- public booking;
- admin;
- installed PWA;
- mobile/browser responsive;
- Technical SEO;
- analytics/attribution;
- Supabase/static contracts, якщо вони зачеплені.

Green одного шару не означає green усього продукту.

## AI-RULE-007 — targeted QA після fix + один повний QA перед commit

- Після кожного окремого fix запускається відповідний targeted regression/visual/user-flow test для зміненої зони.
- Після завершення всього пакета правок запускається **один повний regression/browser/PWA/responsive QA** перед production commit.
- Якщо targeted fix зачепив shared CSS, shell, data contract або backend dependency, scope перевірки розширюється на всі залежні екрани/сценарії.
- Якщо test застарів через погоджену нову архітектуру, його можна оновити тільки після оновлення цього System Spec. Не послаблювати assertion лише заради green.

## AI-RULE-008 — зелений build ≠ готовий реліз

Реліз не вважається готовим лише тому, що:

- `npm run build` успішний;
- Static / build gate зелений;
- частина browser suites зелена.

Готовність = усі обов’язкові static/regression/browser/PWA/responsive gates реально пройдені.

## AI-RULE-009 — перевірка Actions, deploy і `release.json`

Перед фінальним релізом обов’язково перевірити:

- точний GitHub Actions run і всі jobs;
- exact logs кожного failure;
- фактичний deployed commit;
- реальний сайт після deploy;
- `release.json` на задеплоєному сайті;
- version/build/PWA/SW coherence.

Не писати `FULL QA GREEN`, якщо хоча б один з цих пунктів не перевірений.

## AI-RULE-010 — ізоляція VA HOME у спільному Supabase

VAcleaner і VA HOME можуть використовувати спільний Supabase project, але **VA HOME є окремим продуктом**.

Під час роботи над VAcleaner заборонено без прямого окремого погодження:

- змінювати таблиці/дані VA HOME;
- змінювати VA HOME Edge Functions;
- змінювати VA HOME auth/settings/storage;
- запускати migrations, які зачіпають VA HOME objects;
- перейменовувати або видаляти shared objects без доказу, що VA HOME їх не використовує.

Будь-яка Supabase mutation для VAcleaner повинна бути scope-checked на відсутність впливу на VA HOME.

## AI-RULE-011 — Source of Truth оновлюється з кожною зміною

Після кожної погодженої поведінкової зміни оновлюється єдиний source of truth: `docs/VAcleaner-SYSTEM-SPEC.md`.

Обов’язково:

1. оновити/додати affected contract;
2. додати change record;
3. додати або оновити regression test;
4. зафіксувати, що спеціально PRESERVED;
5. не дозволяти CI пропустити behavioral diff без оновлення System Spec.

Якщо код і System Spec суперечать один одному — код вважається regression, доки зміна не була окремо погоджена й внесена у Source of Truth.

## AI-RULE-012 — обов’язковий visual + scenario audit перед commit

Перед тим як сказати «можна комітити» або передати release archive:

1. згенерувати контрольні скріншоти ключових екранів мінімум на 320 / 390 / 430 / 768 / 1440 px;
2. **візуально переглянути** кожен контрольний скрін, а не покладатися лише на pixel/DOM assertions;
3. порівняти з попереднім стабільним visual baseline там, де зміна не повинна була впливати на екран;
4. пройти реальні сценарії змінених функцій із success/error/retry/back станами;
5. для backend mutations перевірити фактичний запис у Supabase і відсутність duplicate/partial state;
6. перевірити diff/changed-file scope перед commit;
7. не класти screenshot/test-result/debug артефакти у фінальний ZIP.

Візуальний дефект, який видно на контрольному скріні (криве поле, зміщення, обрізаний текст, чорна зона, overlap, неправильний safe-area, невірна типографіка), вважається release blocker навіть якщо automated assertions GREEN.

---

# 2. DOMAIN MODEL / ДЖЕРЕЛА ПРАВДИ

## DATA-001 — бронювання

### SRC-BOOK-001 — джерело бронювання

- Для ручного створення/редагування бронювання доступні окремі джерела: `Instagram`, `Telegram`, `Телефон`, `Сайт`, `Інше`.
- Значення Telegram зберігається як `source = 'telegram'` і не повинно зливатися з `Інше` в аналітиці.
- Публічне онлайн-бронювання як і раніше зберігає `vacleaner_website`; ця зміна стосується менеджерського вибору джерела та звітності.


Source of truth: `vacleaner_bookings` + `vacleaner_booking_resources` + snapshot у `extras`.

Ключові сутності бронювання:

- booking code;
- product code;
- resources;
- дати/слоти;
- fulfillment;
- customer data snapshot;
- base amount;
- extras amount;
- delivery amount;
- total amount;
- prepayment;
- deposit;
- issue payment;
- return payment;
- status;
- promo/discount snapshot;
- settlement snapshot;
- route/delivery metadata, якщо фактично відомі.

## DATA-002 — клієнт

Source of truth: `vacleaner_customers`.

Customer profile зберігає актуальні:

- ПІБ;
- телефон;
- Instagram;
- Telegram;
- preferred channel;
- чисту адресу будинку;
- окремо під’їзд / поверх / домофон / орієнтир у `address_detail`;
- документ;
- marketing consent;
- referral send metadata.

**Актуальний customer profile має пріоритет над старим booking JSON** для контактів.

## DATA-003 — ресурси техніки

`product_code` — це комерційний продукт/комплект.  
`resources` — це фізична техніка, яка реально входить у бронювання.

Приклад:

- `puzzi_jimmy` → `puzzi + jimmy`;
- `combo` → `puzzi + sc2`;
- `general` → `puzzi + sc2 + jimmy`;
- `elite / HOME RESET` → `puzzi + sc2 + jimmy + abir`.

Фінансова окупність фізичної техніки не повинна визначатись пошуком слова у назві продукту.

## DATA-004 — налаштування

Глобальні бізнесові налаштування мають зберігатися серверно через `vacleaner_settings`, а не тільки в `localStorage`.

Локальний браузерний стан допустимий лише для UI preference/cache, але не для фінансової правди бізнесу.

## DATA-005 — unknown ≠ zero

У бізнесових метриках:

- `0` = достовірно відомий нуль;
- `null / missing` = даних немає.

Невідомі дані не можна автоматично перетворювати на `0 грн`, `0 км`, `8 км` чи іншу умовну цифру.

UI у такому випадку показує:

- `Недостатньо даних`;
- `Відстань не зафіксована`;
- `Не налаштовано`;
- інший точний empty-state.

---

# 2A. PUBLIC WEBSITE — ПОВНИЙ SOURCE OF TRUTH

Цей блок описує **публічний сайт VAcleaner**, а не лише адмінку. Він є нормативним для головної, каталогу, Smart Guide, бронювання, сторінок техніки, рішень, комплектів, доставки, умов, блогу, SEO, аналітики й public responsive UX.

**Правило:** зміна public JS/CSS/HTML/config, яка змінює поведінку або видимий UX, повинна оновити відповідний `WEB-* / QUIZ-* / PUBBOOK-* / TECH-* / PUBVIS-* / SEO-*` contract і regression test.

---

## WEB-001 — роль публічного сайту

Публічний сайт не є просто каталогом техніки. Його funnel:

`задача клієнта → зрозуміле рішення → техніка/комплект → дата → отримання → контакти → заявка`.

Клієнта не змушують знати слова `екстрактор`, `ресурс`, `product_code` чи інші внутрішні терміни. Комунікація описує **що можна почистити і який результат отримати**.

Основні CTA:

- `Підібрати рішення / Підбір за 30 сек` → `/pidbir/`;
- `Перевірити вільну дату / Забронювати онлайн` → `/bronuvannia/` або `/bronuvannia/?product=...`;
- контекстні CTA з solution/equipment/package page повинні передавати правильний `product`.

## WEB-002 — глобальна навігація

Основне public menu:

1. Що почистити → `/rishennia/`
2. Комплекти → `/komplekty/`
3. Як це працює → `/yak-tse-pratsiuie/`
4. Відгуки → `/vidhuky/`
5. Підбір за 30 сек → `/pidbir/`
6. Забронювати онлайн → `/bronuvannia/`
7. Контакти → `/kontakty/`
8. Instagram → `@vacleaner_washing.pl`

Footer додатково містить:

- Про VAcleaner;
- Поради / Blog;
- Доставка й оплата;
- FAQ;
- Умови оренди;
- Політика конфіденційності.

Навігація не повинна мати дубльованих пунктів, dead links, різних URL для однієї canonical сторінки або кнопок із однаковим текстом і різною логікою.

## WEB-002A — approved shared footer (UX-02)

- One adaptive footer: the original VA / CLEANER / POLTAVA logo, current description and verified contacts on the left, four navigation categories on the right at desktop widths. Preserve all existing destinations and copy; `Інформація` contains the existing rental terms/privacy links. No commercial or legal claims are added.
- The prominent phone, Instagram and delivery/pickup contact links use the existing verified destinations. Hydrated pages retain their existing delegated `contact_click` owner, with one event per click and the original method/URL/attribution. Standalone exports have no React ContactAnalytics owner: only their footer gets one idempotent, same-schema contact adapter; it must never also bind on hydrated routes. VA HOME remains an ordinary external link, without an invented analytics event.
- Mobile uses four native `details/summary` disclosures. Their opened links form two balanced columns; keyboard toggling and focus remain native. Categories start open in server HTML for no-JS accessibility/SEO and initialize closed only after hydration at ≤620px. Repeated enhancement/mutations preserve user disclosure state; breakpoint transitions restore the appropriate default. Desktop/tablet exposes all groups without a duplicated footer.
- VA HOME is a separate linked premium horizontal banner, compact on mobile, with the previously approved decorative diffuser illustration (decorative empty alt, no synthetic product claim). Keep the existing VA HOME URL/target/rel and tagline. Copyright is unchanged.
- `assets/site-v400.js` owns the canonical markup. The existing `scripts/sync-public-hydration.mjs` derives all public SSR footers and the three retained React footer components from it; cache-busted chunks preserve hydration/client-navigation parity. No alternate device tree or delayed footer repaint.
- Black background, gold outline icons, restrained gradient/borders and compact proportions follow the owner's final attached reference. Scope is the footer: public/PWA header, global navigation, booking visibility thresholds, product selection and commercial text remain unchanged. The final copyright/banner must scroll clear of the existing mobile booking bar, including safe-area clearance.
- Regression: `npm run test:public-visual-contract` checks server/client ownership and all public routes; the existing Chromium/WebKit public hydration command invokes `ux02_footer_qa.py` for native disclosure, real contact analytics, link/image integrity, containment and final-content clearance. Existing slow-JS, booking, CTA, SEO, attribution and full release gates remain mandatory. Actual N screenshots at mobile/tablet/desktop are required for independent visual review. Physical iPhone evidence remains separate.

## WEB-003 — canonical public routes

Основні індексовані маршрути:

- `/`
- `/pidbir/`
- `/rishennia/`
- `/rishennia/textile/`
- `/rishennia/mattress/`
- `/rishennia/steam/`
- `/rishennia/windows/`
- `/komplekty/`
- `/bronuvannia/`
- `/tekhnika/karcher-puzzi-8-1/`
- `/tekhnika/karcher-sc-2-deluxe/`
- `/tekhnika/robot-dlia-vikon-abir/`
- `/vidhuky/`
- `/yak-tse-pratsiuie/`
- `/pro-nas/`
- `/dostavka/`
- `/faq/`
- `/umovy/`
- `/kontakty/`
- `/blog/`
- blog article routes із sitemap;
- `/polityka-konfidenciynosti/`.

Legacy static routes типу `/karcher-puzzi.html`, `/karcher-sc2.html`, `/abir-wd8.html`, `/jimmy-jv35.html` — compatibility/legacy layer. Вони не повинні ставати новими canonical destinations або створювати дубльований SEO-контент.

---

# 2B. PUBLIC HOME / РІШЕННЯ / КОМПЛЕКТИ

## WEB-HOME-001 — головна сторінка

Головна відповідає на питання **«що я можу почистити сам і як VAcleaner допоможе?»**.

Обов’язкова логічна ієрархія:

1. Hero: `Глибоке прибирання — без виклику майстра.`
2. Primary CTA до бронювання / перевірки дати.
3. Secondary CTA до Smart Guide.
4. Блок задач: дивани/крісла, матрац, кухня/ванна, вікна.
5. Сервісна цінність: підбір, чиста перевірена техніка, зрозумілий інструктаж, менеджер на зв’язку.
6. HOME RESET / маршрут повного прибирання.
7. Готові комплекти.
8. Реальний процес / відгуки.
9. FAQ / важливі умови.
10. фінальний CTA.

Головна не повинна перетворюватися на список усієї техніки без пояснення задач.

## WEB-SOL-001 — сторінка «Що почистити»

`/rishennia/` — task-first entry point.

Чотири основні напрями:

- текстиль → `/rishennia/textile/`;
- кухня/ванна/пара → `/rishennia/steam/`;
- матрац → `/rishennia/mattress/`;
- вікна/дзеркала → `/rishennia/windows/`.

Поряд із готовими напрямами завжди доступні:

- Smart Guide;
- загальне бронювання.

## WEB-SOL-002 — solution → product mapping

Нормативні primary recommendations:

| Solution | Primary product |
|---|---|
| Диван / м’які меблі | `puzzi` |
| Матрац із сухим пилом/алергенами + промивання | `puzzi_jimmy` |
| Кухня / ванна / плитка / шви | `sc2` |
| Тільки скло / дзеркала | `abir` |
| Вікна + рами/кути/стики | `ideal_windows` |

Solution page може пропонувати ширший комплект, але CTA `Перевірити вільну дату` не повинен передавати випадковий або неправильний product code.

## WEB-KIT-001 — комплекти

`/komplekty/` показує готові сценарії, а не технічний inventory list.

Публічні комплекти:

- `puzzi_jimmy` — Глибоке очищення диванів і матраців;
- `puzzi_abir` — Дивани + вікна;
- `combo` — Дивани + кухня та ванна;
- `general` — Генеральне прибирання;
- `ideal_windows` — Ідеальні вікна;
- `elite` — HOME RESET.

Кожна package card повинна:

- мати чітку задачу;
- показувати актуальну ціну з canonical catalog;
- пояснювати склад людською мовою;
- вести в `/bronuvannia?product=<code>`;
- не вигадувати інший склад, ніж `resources` у catalog.

## WEB-KIT-002 — HOME RESET

HOME RESET = `elite`:

- Puzzi;
- SC 2;
- Jimmy;
- ABIR;
- подарунок VA HOME Entry відповідно до чинної gift policy.

Подарунок не повинен змінювати rental revenue, resources або delivery fee. Gift UX не може маскувати основну ціну оренди.

---

# 2C. PUBLIC CATALOG / ТЕХНІКА

## TECH-001 — canonical catalog source

Source of truth для public catalog:

- `config/vacleaner.json`;
- stamped `assets/vacleaner-core.js`;
- server `vacleaner-settings` як remote refresh.

Public HTML не є незалежним джерелом ціни. Якщо remote settings недоступні, сайт використовує stamped canonical config, а не випадкові hardcoded альтернативи.

## TECH-002 — products, ціни та resources

| Code | Public label | Будні | 1 вихідний | Сб+Нд | Resources |
|---|---|---:|---:|---:|---|
| `puzzi` | Kärcher Puzzi 8/1 | 700 | 800 | — | Puzzi ×1 |
| `puzzi_jimmy` | Глибоке очищення текстилю | 1050 | 1150 | — | Puzzi + Jimmy |
| `puzzi_abir` | Текстиль + вікна | 1500 | 1700 | — | Puzzi + ABIR |
| `sc2` | Kärcher SC 2 Deluxe | 500 | 600 | — | SC 2 ×1 |
| `abir` | Робот для вікон | 800 | 900 | — | ABIR ×1 |
| `combo` | Дивани + кухня та ванна | 1000 | 1200 | 1800 | Puzzi + SC 2 |
| `general` | Генеральне прибирання | 1300 | 1400 | 2200 | Puzzi + SC 2 + Jimmy |
| `ideal_windows` | Ідеальні вікна | 1200 | 1300 | 1900 | SC 2 + ABIR |
| `elite` | HOME RESET | 2300 | 2500 | 3500 | Puzzi + SC 2 + Jimmy + ABIR |

**Тарифи самостійно не змінювати.** Якщо ціни змінено погоджено, одночасно оновлюються config, server settings, public cards, booking, System Spec і regression tests.

## TECH-003 — rental day pricing

Pricing source: `VACLEANER_CORE.rentalBase()`.

- paid period залежить від дат і morning/evening slot;
- weekend moment має weekend rate;
- для продуктів із `saturdaySunday` повний двомоментний weekend використовує спеціальний тариф;
- UI summary і backend повинні використовувати ту саму семантику.

Не допускається окремий frontend calculator, який дає іншу суму, ніж backend.

## TECH-004 — canonical equipment pages

Публічні SEO/product pages:

### Kärcher Puzzi 8/1
`/tekhnika/karcher-puzzi-8-1/`

Має пояснювати:

- дивани/крісла;
- матраци;
- невеликі килими після перевірки;
- салон авто;
- 8 порцій базової професійної хімії з оплатою за використане;
- Stories bonus;
- інструктаж і підтримку;
- 5-step cleaning process;
- тарифи, залог, отримання, слоти;
- CTA з `product=puzzi`.

### Kärcher SC 2 Deluxe
`/tekhnika/karcher-sc-2-deluxe/`

Має пояснювати:

- кухня;
- ванна;
- шви/кути;
- тверді поверхні;
- обмеження матеріалів і необхідність перевірки;
- насадки, інструктаж, підтримку;
- CTA з `product=sc2`.

### ABIR WD8
`/tekhnika/robot-dlia-vikon-abir/`

Має пояснювати:

- звичайні склопакети;
- панорамні вікна;
- дзеркала;
- гладкі поверхні;
- робот не замінює ручне очищення рам/країв;
- базовий засіб для робота входить у комплект;
- CTA з `product=abir`.

Jimmy JV35 зараз не має окремої canonical SEO-сторінки в sitemap; він продається як частина сценарію/комплекту. Не створювати нову canonical сторінку без окремого рішення про IA/SEO.

## TECH-005 — product page consistency

На product page одночасно мають збігатися:

- назва;
- product code у CTA;
- weekday/weekend price;
- deposit group;
- склад комплекту;
- фото;
- linked solution;
- FAQ/умови;
- structured metadata.

Якщо змінено product code/label у catalog, product page та booking prefill не можуть залишитися зі старим alias як primary source.

---

# 2D. SMART GUIDE / КВІЗ

## QUIZ-001 — роль Smart Guide

`/pidbir/` і modal Smart Guide — один product logic.

Мета: за ~30 секунд визначити:

1. потрібний продукт/комплект;
2. релевантні додаткові засоби;
3. safety warnings;
4. передати результат у booking без повторного вибору.

Smart Guide не показує весь каталог хімії «про всяк випадок».

## QUIZ-002 — перший крок: зони

Клієнт може вибрати одну або кілька зон:

- диван / крісла (`textile`);
- матрац (`mattress`);
- невеликий килим (`carpet`);
- кухня (`kitchen`);
- ванна (`bathroom`);
- вікна / дзеркала (`windows`).

Вибір кількох зон повинен формувати один сумісний комплект.

## QUIZ-003 — textile branching

Для текстилю доступні проблеми:

- їжа/жир/косметика/невідома пляма → кандидат `spot_lifter`;
- кава/чай/вино/ягоди/натуральний сік → кандидат `stain_exit`;
- запах → додаткове питання про тип запаху;
- пил/шерсть/пилові кліщі/алергени → потреба у Jimmy;
- нічого з цього → лише базове очищення.

`none` взаємовиключний з іншими textile problems.

## QUIZ-004 — запахи

Типи запаху:

- urine → Neutralix;
- pet → Neutralix;
- unknown/local persistent → Neutralix;
- musty → Odour Zero;
- smoke → Odour Zero;
- food → Odour Zero.

Засіб має рекомендуватися з поясненням **чому базового промивання може бути мало** і що дає засіб.

## QUIZ-005 — kitchen branching

Проблеми кухні:

- regular dirt → Eco Clean;
- fresh/regular grease → Soft Degreaser;
- carbon → Grill Force тільки для safe material;
- light scale → Shower Care, якщо surface safe;
- heavy scale/rust → Scalex Pro тільки для acid-safe surfaces;
- odor → Odour Zero;
- corners → premium nozzles.

Для нагару обов’язково уточнюється surface:

- steel/enamel → Grill Force допустимий;
- aluminum/copper/teflon/painted/lacquered → не рекомендувати;
- unknown → не додавати агресивний засіб автоматично.

Для scale surface:

- glass/ceramic/chrome/stainless = acid-safe;
- aluminum;
- natural stone;
- painted;
- unknown.

## QUIZ-006 — bathroom branching

Проблеми:

- regular dirt → Eco Clean;
- light soap/lime scale → Shower Care на сумісних поверхнях;
- heavy scale/rust → Scalex Pro тільки acid-safe;
- grout/corners → premium nozzles.

Natural stone (`marble/travertine/dolomite`) не отримує кислотний засіб автоматично. Для регулярного догляду може бути Eco Clean.

## QUIZ-007 — windows branching

- `glass` → ABIR;
- `frames` (скло + рами/кути/стики) → рішення з SC 2 + ABIR.

Glass Perfect Care — необов’язковий фініш; базовий засіб для робота вже входить у комплект.

## QUIZ-008 — product decision matrix

Нормативна matrix:

| Selected need | Product |
|---|---|
| text only | `puzzi` |
| text + dry debris/allergens | `puzzi_jimmy` |
| hard surfaces only (kitchen/bath) | `sc2` |
| windows glass only | `abir` |
| windows + frames | `ideal_windows` |
| text + hard | `combo` |
| text + hard + Jimmy need | `general` |
| hard + windows | `ideal_windows` |
| text + windows | `puzzi_abir` |
| text + windows + Jimmy need або window steam | `elite` |
| text + hard + windows | `elite` |

Зміна цієї матриці — бізнесова зміна і потребує окремого погодження.

## QUIZ-009 — stain safety

Якщо одночасно `SPOT FIX` і `STAIN OX`:

- не використовувати одночасно;
- промити поверхню між етапами;
- протестувати на непомітній ділянці;
- для делікатної/невідомої тканини — погодження з менеджером.

Smart Guide не повинен радити сильну хімію без surface/material guard.

## QUIZ-010 — бонус −5%

Завершений Smart Guide передає promo `PIDBIR5`.

Booking URL:

`/bronuvannia?from=quiz&product=<code>&promo=PIDBIR5&extras=<codes>`.

На result screen:

- показується original weekday rental price;
- показується −5% rental price;
- selected extras додаються окремо;
- −5% не повинен знижувати delivery/chemistry/extras, якщо бізнес-правила не змінено.

## QUIZ-011 — quiz → booking continuity

Після переходу в booking:

- selected product уже вибраний;
- selected extras уже checked;
- promo already filled;
- показується preset banner;
- клієнт може змінити техніку/extra;
- не потрібно проходити Smart Guide повторно.

Якщо один preset extra відсутній у DOM/config, це error/regression, а не причина мовчки втратити решту selection.

## QUIZ-012 — analytics

Мінімальні events:

- `cleaning_quiz_started`;
- `cleaning_quiz_completed`;
- `cleaning_quiz_booking_click`.

Event повинен містити product і extras без PII.

---

# 2E. PUBLIC BOOKING

## PUBBOOK-001 — booking має 4 робочі кроки

`/bronuvannia/`:

1. **Техніка**
2. **Дата**
3. **Отримання**
4. **Контакти**

На mobile ці кроки працюють як компактний step flow; на desktop форма й summary можуть бути видимі одночасно.

Кнопка progress не повинна перескакувати `2 → 4`, губити введені дані або відкривати крок із невалідним прихованим field state.

## PUBBOOK-002 — крок 1 / вибір продукту

Booking показує canonical public products із `TECH-002`.

Додатково може бути Smart Entry `Що плануєте почистити?`, який лише фільтрує/ранжує релевантні продукти. Він **не створює іншу pricing/product logic**.

Якщо URL має `?product=<valid code>`:

- цей продукт preselected;
- UI показує compact `Ваш вибір`;
- клієнт може натиснути `Змінити техніку` і розгорнути каталог.

Invalid product code не повинен ламати форму.

## PUBBOOK-003 — draft restoration

Незавершене бронювання може зберігатися у session storage як draft.

Draft включає щонайменше:

- product;
- task;
- fulfillment;
- dates;
- slots;
- contact fields;
- comment;
- promo/address controls;
- active step.

Якщо відкрито URL з explicit preset (`product/from/promo/extras/hash`), external preset має пріоритет над старим draft.

Після успішного booking draft очищається.

Автозбереження не може перезаписати збережену чернетку порожнім станом ініціалізації до першої спроби відновлення. Поточне явне введення користувача має пріоритет над відкладеним replay старої чернетки; програмні події відновлення не вважаються новою взаємодією користувача.

## PUBBOOK-004 — крок 2 / дати і слоти

Слоти:

- Ранок `08:00–10:00`;
- Вечір `17:30–20:00`.

Source: `vacleaner-settings`, fallback canonical config.

Дата повернення не може бути раніше дати видачі. Rental duration/pricing використовує єдину core-логіку.

Public booking date bounds є **rolling runtime contract**, а не датою static export:

- мінімальна дата отримання не може бути раніше локальної поточної дати користувача;
- якщо static export містить застарілий `min`, runtime переносить `min/max` вперед, зберігаючи наявний горизонт бронювання;
- production static horizon `2026-08-05 → 2027-02-01` дорівнює 180 дням і після rollover лишається 180 днів;
- календар відкривається на місяці валідної обраної дати; якщо дата порожня або вже в минулому — на місяці актуального `min` / сьогодні;
- застарілий draft не може повернути календар у минулий місяць, а минулі дати не стають доступними.

## PUBBOOK-005 — availability

Availability перевіряється по фактичних `resources`, а не лише по product label.

Якщо selected period unavailable:

- не дозволяти створити конфліктну бронь;
- показати найближче доступне вікно, якщо backend його повернув;
- CTA `Обрати <дата/ранок|вечір>` переносить suggestion у date controls;
- клієнт завжди може вибрати іншу дату вручну.

## PUBBOOK-006 — крок 3 / fulfillment

Два варіанти:

- Самовивіз · Полтава · 0 грн;
- Доставка.

На новій формі спосіб отримання початково не обрано. Static HTML і hydrated React state мають однаково показувати обидві кнопки без виділення, доки клієнт не натисне «Самовивіз» або «Доставка». Одне лише підсвічування не є вибором. Після натискання виділено рівно один варіант, а перехід до контактів відповідає справжньому стану форми та перевірці адреси. Збережений у draft вибір відновлюється через канонічну дію форми; schema/TTL і пріоритет external preset не змінюються.

Для самовивозу точну точку отримання не публікуємо автоматично; менеджер повідомляє її при опрацюванні заявки.

Для доставки address controls стають активними й обов’язковими відповідно до `PUBADDR-*`.

## PUBADDR-001 — public address structure

Public booking має:

1. **основне поле адреси** — вулиця + номер будинку;
2. **Під’їзд / орієнтир** — необов’язкова додаткова інформація.

У route/geocoding передається **лише чиста адреса будинку**.

Під’їзд/орієнтир не повинен погіршувати Google/OpenStreetMap routing або address match.

Canonical storage завжди розділене: `fulfillment_address` містить тільки адресу будинку, а `fulfillment_address_detail` — під’їзд / поверх / домофон / орієнтир. Composed string із separator ` · ` дозволений лише як legacy input для міграційного parser, але не для нового запису.

## PUBADDR-002 — autocomplete

Autocomplete:

- починає пошук після достатньої кількості символів;
- показує keyboard-accessible listbox;
- Arrow Up/Down — навігація;
- Enter — вибір;
- Escape — закриття;
- house number required для verified address.

Після verified selection зберігаються metadata:

- settlement;
- lat/lon;
- route/pricing distance, якщо доступно;
- distance source;
- verified state.

## PUBADDR-003 — manual fallback

Якщо address provider unavailable або точного match немає:

- **не блокувати бронювання назавжди**;
- дозволити manual address;
- показати, що менеджер перевірить адресу/тариф до передоплати;
- не вигадувати coordinates або distance.

Delivery booking без вулиці + номера будинку не submit-иться і має явну помилку.

## PUBADDR-004 — public delivery tariff

Поточна canonical логіка:

- Полтава / Розсошенці / Щербані / Горбанівка → 250 грн;
- інші адреси → distance-zone tariff згідно з canonical settings;
- якщо route quote не вдалось отримати або адреса поза стандартною зоною → `тариф підтвердить менеджер до передоплати`.

Не можна підставляти фіктивну відстань.

## PUBBOOK-007 — професійні засоби / extras

Extras показуються як **покупка окремого засобу, який залишається у клієнта**, якщо це саме така позиція.

Поточні active extras:

| Code | Public label | Price |
|---|---|---:|
| `premium_nozzles` | Насадки «Преміум» до SC 2 | 200 |
| `odour_zero` | Odour Zero · 250 мл | 250 |
| `neutralix` | Neutralix · 250 мл | 200 |
| `shower_care` | Shower Care · 250 мл | 250 |
| `soft_degreaser` | Soft Degreaser · 250 мл | 250 |
| `grill_force` | Grill Force · 250 мл | 250 |
| `scalex_pro` | Scalex Pro · 250 мл | 250 |
| `eco_clean` | Eco Clean · 250 мл | 250 |
| `spot_lifter` | VA SPOT FIX · 50 мл | 100 |
| `stain_exit` | VA STAIN OX · 30 мл | 100 |
| `glass_perfect` | Glass Perfect Care · 250 мл | 150 |

`carp_deta` — legacy/inactive; не повинен повертатися в public UI як active choice без погодження.

## PUBBOOK-008 — Puzzi base chemistry

Для Puzzi-вмісних продуктів:

- видаються 8 запечатаних порцій базового засобу;
- вони не входять автоматично у rental price;
- після повернення оплачується лише фактично використане по 50 грн/порція;
- невикористане повертається без оплати;
- Stories bonus: 2 використані порції безкоштовно за чинним правилом.

Цю модель не змішувати з extra bottles `SPOT FIX/STAIN OX/Neutralix/...`.

## PUBBOOK-009 — promo + loyalty

За телефоном public booking перевіряє loyalty і **активований** phone promo.

Loyalty:

- Start: 0–2 completed;
- Regular: −5% після 3 completed;
- VIP: −10% після 6 completed.

Promo і loyalty не сумуються; застосовується вигідніша допустима rental discount.

Delivery, extras та chemistry не знижуються через loyalty/promo, якщо contract не змінено.

**Важливо:** pending RETURN після самого SMS не повинен автоматично з’являтися на public booking як active discount. Public auto-apply дозволений лише для вже активованого персонального bonus.

## PUBBOOK-010 — contacts

Обов’язкові/доступні поля:

- ПІБ;
- телефон;
- Telegram — optional;
- Instagram — optional;
- preferred contact — phone / Telegram / Instagram;
- comment/задача;
- required consent;
- optional marketing consent окремо.

Preferred contact не може вказувати на канал, якого фактично немає; fallback → інший доступний канал або phone.

## PUBBOOK-011 — consent

Required consent для заявки:

- обробка контактних даних;
- acceptance `/umovy/`;
- acceptance `/polityka-konfidenciynosti/`.

Marketing consent — окрема необов’язкова дія. Не можна робити marketing consent умовою бронювання.

## PUBBOOK-012 — передплата і залог у public summary

Передплата:

- 200 грн;
- тільки після підтвердження заявки менеджером;
- закріплює дату;
- входить у вартість.

Залоговий платіж:

- окремий від вартості;
- залежить від product/deposit group і weekend policy;
- сплачується під час отримання;
- фінальний розрахунок робиться після повернення.

Public UI не може називати deposit частиною rental price.

## PUBBOOK-013 — deposit groups

Canonical groups:

- oneUnit: day 1000 / weekend 2000;
- twoUnits: day 1500 / weekend 3000;
- general: day 2000 / weekend 3000;
- elite: day 3000 / weekend 4000.

Weekend deposit визначається core period logic, а не просто `дата припала на суботу`.

## PUBBOOK-014 — summary

Summary повинно окремо показувати:

- product/rental;
- selected extras;
- delivery;
- promo/discount, якщо є;
- rental booking total;
- передплату як payment step;
- залог як separate refundable/security payment.

Невідомий delivery quote не можна показувати як 0 грн; UI пише `за погодженням / після підтвердження`.

## PUBBOOK-015 — submit

Submit не може «нічого не робити».

Перед create обов’язково валідні:

- product;
- period/slots;
- availability;
- fulfillment;
- address, якщо delivery;
- customer name;
- phone;
- required consent.

При validation failure:

- перейти/прокрутити до проблемного кроку;
- показати конкретну причину;
- focus проблемного control;
- не створювати duplicate booking.

При server/network failure — явний error state з можливістю повторити, без втрати введених даних.

## PUBBOOK-016 — success state

Після успішного create клієнт повинен розуміти:

- заявку прийнято;
- це ще не автоматично confirmed rental;
- менеджер опрацює заявку;
- передоплата сплачується після підтвердження;
- booking code/наступна дія відображається, якщо backend її повертає.

Draft очищається тільки після фактичного success.

## PUBBOOK-017 — query/preset contract

Supported entry params:

- `product`;
- `from=quiz`;
- `from=extras`;
- `promo`;
- `extras`.

Контекстний CTA з equipment/solution/package/quiz повинен передавати валідний product code. Query prefill не повинен блокувати можливість змінити вибір.

---

# 2F. PUBLIC VISUAL / RESPONSIVE UX

## PUBVIS-001 — загальний стиль

Public site має виглядати як **спокійний premium service**, а не marketplace чи технічна панель.

Основні візуальні принципи:

- editorial hierarchy;
- великі, але контрольовані hero headlines;
- теплий ivory/stone контент + dark premium sections;
- gold як accent/primary CTA, не як колір кожного елемента;
- достатній whitespace;
- картки без зайвої вкладеності;
- secondary text читається, а не стає надто світлим;
- жодного випадкового bold у кожному рядку.

## PUBVIS-002 — global container

Основні editorial sections орієнтуються на max content width близько `1380px` там, де це передбачено layout.

На вузьких екранах padding зменшується, але content не торкається країв і не створює horizontal overflow.

Службова public-форма відмови від рекламних SMS «/s/» теж не розширює layout viewport при 320px. Статичні noindex-сторінки 404 зберігають посилання на головну та не запускають React hydration для відсутнього маршруту.

## PUBVIS-003 — mobile header/menu

На `≤620px`:

- header ≈ 68 px;
- burger control мінімум 44×44;
- desktop CTA у header не стискає logo/menu;
- mobile menu має scroll і safe-area bottom;
- menu не обрізає останні links;
- відкритий menu не залишає interactive content під собою.

## PUBVIS-004 — touch targets

Ключові public controls на mobile мають touch target не менше приблизно 44 px:

- CTA;
- menu;
- booking progress buttons;
- form buttons;
- FAQ summary;
- quiz options;
- select/dropdown interactions.

## PUBVIS-005 — booking responsive

Booking перевіряється мінімум на:

- 320;
- 390;
- 430;
- 1024;
- 1280;
- 1440;
- 1648 px.

На mobile:

- progress compact;
- один active step не має показувати частини іншого кроку;
- mobile summary не перекриває CTA;
- прямий reload бронювання з параметрами prefill (у тому числі пізня React hydration після DOMContentLoaded) синхронізує mobile суму залогового платежу з авторитетним desktop-підсумком після зміни дати, техніки чи кроку без повторного підключення address/delivery handlers;
- суму та повну назву залогового платежу видно без ellipsis; на 320px-класі (≤360px) summary/CTA йде в нормальному потоці після активного кроку, на ширших mobile scroll має достатній safe-area резерв під fixed summary;
- keyboard не ховає focused input;
- address suggestion list не виходить за viewport;
- довгі product/extras labels wrapping без горизонтального scroll.

На desktop:

- form і summary не створюють непропорційну пустоту;
- sticky summary не перекриває footer/fields;
- cards мають однаковий rhythm;
- CTA видно без пошуку по сторінці.

## PUBVIS-006 — quiz responsive

Smart Guide modal/page:

- не виходить за viewport height/width;
- body scroll — усередині modal;
- footer/result CTA не перекриває content;
- 320/390 px не обрізають тексти й prices;
- короткий progress-label повністю видимий в один рядок у 320 px, без ellipsis;
- selected option state чітко читається;
- кнопка Back/Close залишається доступною;
- Escape закриває modal там, де це не standalone `/pidbir/`.

На standalone `/pidbir/` закриття повертає на головну, а не залишає пусту сторінку.

## PUBVIS-007 — equipment pages

Сума і валюта тарифа Puzzi залишаються в одному рядку; на вузькому екрані (≤420px) одиницю «/ доба» можна перенести під суму.

Equipment page не повинна виглядати як нескінченний SEO-текст.

Потрібен rhythm:

- hero;
- use cases;
- що входить;
- процес;
- ціна/умови;
- real proof;
- guide links;
- CTA.

На mobile headings не повинні створювати 1–2 слова в рядку через завелику font-size.

## PUBVIS-008 — no visual regressions

Заборонено релізити public visual change, якщо є:

- horizontal overflow;
- обрізана modal;
- text/button overlap;
- різні висоти сусідніх controls без причини;
- недоступний CTA;
- невидимий focus;
- sticky element поверх поля;
- hero/text за межами screen;
- skeleton/error-looking block у normal state;
- duplicate CTA з різною логікою.

---

# 2G. PUBLIC TRUST / CONTENT

## TRUST-001 — «Як це працює»

`/yak-tse-pratsiuie/` пояснює сервісний процес:

1. клієнт описує задачу / проходить Smart Guide;
2. отримує точний підбір;
3. фіксує дату;
4. VAcleaner готує техніку;
5. проводить інструктаж;
6. підтримує під час роботи.

Ця сторінка не повинна створювати інші умови, ніж booking/terms.

## TRUST-002 — доставка й оплата

`/dostavka/` пояснює:

- самовивіз;
- delivery;
- передплату 200;
- залоговий платіж;
- CTA до terms і booking.

Цифри повинні братися з чинної бізнес-логіки. Якщо tariff changed, сторінка не може залишитися зі старим copy.

## TRUST-003 — умови

`/umovy/` — public contract summary, зокрема:

- booking/prepayment;
- cancellation/reschedule;
- rental term;
- pickup/delivery;
- document/contract;
- deposit;
- комплектність;
- return;
- support;
- loyalty;
- дбайливе користування.

Не додавати штрафи/умови, яких немає у погодженій бізнес-логіці.

## TRUST-004 — FAQ

FAQ copy повинно бути узгоджене з:

- 8 Puzzi packets;
- 50 грн за використану порцію;
- Stories bonus;
- delivery tariff;
- prepayment;
- deposit;
- document rule;
- cancellation rule;
- drying times;
- support.

FAQ — не окреме джерело правил; він відображає основні contracts.

## TRUST-005 — reviews

`/vidhuky/` та public proof blocks можуть вести до реальних Instagram Highlights.
На `/vidhuky/` прямі посилання власника «Відгуки 2.0» та «Ваші відгуки» показуються перед довгими прикладами процесу. Зберігаємо повні URL із параметрами, відкриваємо в окремій вкладці, повідомляємо про можливий вхід в Instagram; не імпортуємо клієнтські фото, імена, аватари або вигадані цитати. Дозволені лише дослівні фрагменти наданих власником відгуків із датами, без особистих ідентифікаторів; оприлюднення після окремого погодження.

Не вигадувати testimonial quotes або кількість відгуків, якщо це не підтверджено актуальним джерелом.

## TRUST-006 — contact channels

Public contacts:

- Telegram;
- Instagram;
- phone;
- Полтава.

Номер/username у header/footer/contact page мають бути узгоджені. Broken deep link у Telegram/Instagram — regression.

---

# 2H. BLOG / CONTENT SYSTEM

## CONTENT-001 — роль блогу

Blog — практичні матеріали, які ведуть до solution/quiz/booking, а не окремий контентний сайт.

Canonical topics включають:

- як почистити диван вдома;
- скільки сохне диван;
- як прибрати запах;
- як почистити матрац;
- що можна/не можна чистити пароочисником;
- як помити вікна роботом;
- робота з плямами;
- матрац після дитини.

## CONTENT-002 — safety/content accuracy

Гайд не повинен суперечити chemistry safety у Smart Guide/product pages.

Особливо:

- не радити агресивно втирати пляму;
- не змішувати SPOT FIX/STAIN OX;
- тест на непомітній ділянці;
- не використовувати кислотні/агресивні засоби на несумісних матеріалах;
- не давати гарантію видалення плями/запаху.

---

# 2I. PUBLIC SEO / TECHNICAL

## SEO-001 — canonical / sitemap / robots

Для діагностики в Search Console додатковий `/sitemap.txt` повторює адреси з XML у тому самому порядку, по одній на рядок у UTF-8. У `robots.txt` залишається лише посилання на `/sitemap.xml`.

Кожен indexable route має:

- self-consistent canonical;
- коректний title/description;
- locale `uk_UA`, де доречно;
- sitemap inclusion, якщо сторінка повинна індексуватися;
- robots policy без випадкового `noindex`.

404, службові та неканонічні маршрути не входять до sitemap. Публічний `/sitemap.xml` містить рівно по одному абсолютному HTTPS `loc` на погоджену публічну адресу з SEO map. У sitemap не публікуються непідтверджені дати оновлення чи `priority`; збірка та SEO-обробка не підставляють дату деплою і не переписують файл.

## SEO-002 — local intent

Гіди про тканинні сидіння авто й килими доступні з /blog/ та обох карт сайту. Для кожного потрібні власні H1, canonical, BlogPosting, умови сумісності з вологим чищенням, перехід до картки Puzzi й бронювання з product=puzzi. Гід про матраци розрізняє сухий догляд, промивання та комплект і зберігає product=puzzi_jimmy. Нових товарних адрес для Jimmy не додаємо.

[Карта запитів](SEO-LOCAL-INTENT.md) розділяє вибір техніки під завдання у Полтаві, оренду конкретної моделі й поради блогу. Для чотирьох сторінок рішень у title вказуємо місто. Для карток моделей указуємо оренду, категорію техніки й місто. Title і description узгоджені між SEO map, HTML, соціальними тегами та відповідними даними Next.js.

Public core pages повинні послідовно комунікувати **Полтаву** без keyword stuffing.

Не створювати fake location pages для районів/передмість лише заради SEO.

## SEO-003 — structured data

LocalBusiness / relevant structured metadata повинні містити актуальні:

- VAcleaner;
- site URL;
- phone;
- area served;
- social profile.

Не залишати старі ціни/контакти у JSON-LD після зміни visible site data.

## SEO-004 — 404 / redirects

Неправильний URL повинен мати нормальний 404 experience і шлях на головну.

При перенесенні canonical page старий URL отримує контрольований redirect/compatibility behavior; не створювати silent duplicate pages.

## SEO-005 — metadata coherence

Build stamping не повинен зламати:

- favicon;
- apple-touch-icon;
- OG images;
- canonical;
- GTM;
- sitemap;
- static route asset paths.

---

# 2J. PUBLIC ANALYTICS / ATTRIBUTION

## WEBANA-001 — GTM/GA4

Public site зберігає GTM/GA4 integration. UI/CSP/performance cleanup не повинен випадково видалити tracking container із production pages.

## WEBANA-002 — booking funnel

Мінімально важливі funnel events:

- booking started;
- product/task selected;
- quiz started/completed/booking click;
- booking success;
- source/attribution, якщо доступно.

Analytics не повинна містити document number або інші чутливі PII.

## WEBANA-003 — attribution

Перехід із Instagram/Google/direct/quiz/product page не повинен ламати source attribution під час SPA-like navigation або booking preset.

---

# 2K. PUBLIC RESILIENCE / ACCESSIBILITY

## WEBRES-001 — remote settings fallback

Якщо `vacleaner-settings` тимчасово недоступний:

- public catalog/slots повинні працювати зі stamped canonical config;
- booking не повинен стати білим екраном;
- UI може показати stale/fallback data лише якщо вона є частиною цього build.

## WEBRES-002 — address provider failure

Address provider failure не блокує заявку з валідною manual address, але tariff позначається як такий, що потребує підтвердження.

## WEBRES-003 — keyboard/focus

Public interactive controls повинні мати:

- видимий focus;
- logical tab order;
- Escape для modal/menu, де доречно;
- keyboard address list;
- no focus trap bugs;
- після validation error focus переходить до проблемного field.

## WEBRES-004 — JS enhancement principle

Runtime enhancement layer не повинен дублювати уже наявний DOM-функціонал так, щоб з’являлося дві однакові кнопки/форми/CTA.

MutationObserver enhancement має бути idempotent: повторний scan не створює duplicate block.

## WEBRES-005 — public service worker/cache

Public service worker:

- не повинен кешувати старий JS/CSS після build bump;
- cache version = release build;
- admin route не повинен випадково отримати public service-worker behavior, який ламає admin PWA;
- network update не може залишити суміш assets різних build.

---

# 2L. PUBLIC CROSS-CONTRACTS

## CROSS-001 — config → cards → booking → backend

Для кожного product зміна має пройти ланцюг:

`config/resources/price → public card → query CTA → booking selection → availability → backend create → admin booking`.

Якщо хоч один етап використовує інший code/resources/price — release blocked.

## CROSS-002 — quiz → booking

`quiz result product/extras/promo` = `booking preset product/extras/promo`.

Нічого не губиться між сторінками.

## CROSS-003 — booking → admin

У створеній public заявці admin повинен бачити те, що реально ввів/обрав клієнт:

- product/resources;
- dates/slots;
- fulfillment;
- address + delivery metadata;
- extras;
- customer contacts;
- preferred channel;
- promo/loyalty snapshot;
- comment;
- source.

## CROSS-004 — terms consistency

Ціни, delivery, prepayment, deposit, chemistry, loyalty, cancellation і document rules не можуть відрізнятися між:

- homepage;
- FAQ;
- delivery page;
- terms;
- equipment page;
- booking;
- admin.

## CROSS-005 — public visual change

CSS-only change все одно вважається behavioral, якщо вона може:

- приховати control;
- змінити responsive step;
- перекрити modal/footer;
- зламати click/focus;
- змінити visual hierarchy настільки, що primary action стає неочевидною.

Тому public CSS входить у System Spec gate.

---

---

# 3. ADMIN INFORMATION ARCHITECTURE

## NAV-001 — основні розділи

Адмінка має такі розділи без дублювання:

1. Бронювання
2. Календар
3. Найближчі
4. Техніка
5. Клієнти
6. Кампанії
7. Фінанси
8. Аналітика
9. Хімія
10. Налаштування

Не допускаються дубльовані пункти меню або однакові дії з різною логікою.

## NAV-002 — головна дія екрана

Кожен робочий екран повинен мати одну очевидну primary action.

Gold fill використовується насамперед для primary CTA; secondary actions не повинні конкурувати з ним.

## NAV-003 — контекст не губиться

Перехід з картки клієнта в конкретне бронювання зберігає `return context`.

Сценарій:

`Картка клієнта → Остання/активна оренда → ← До картки клієнта`.

Закриття detail не повинно змушувати менеджера повторно шукати клієнта.

## NAV-004 — дочірня картка повертає в батьківський контекст

Якщо менеджер із booking detail або client card відкриває іншу картку / modal через робочу кнопку, новий шар отримує `return context`.

Користувацьке закриття через `×`, backdrop, `Escape` або явну кнопку `← Назад` повертає саме до попередньої картки/деталі, а не в корінь розділу. Успішна програмна дія (save/confirm/create), яка свідомо завершує flow, може закрити ланцюжок без автоматичного повернення.

Canonical приклади:

- `Бронювання → Картка клієнта → ×/Назад → Бронювання`;
- `Картка клієнта → Приведи друга → ×/Назад → Картка клієнта`;
- `Картка клієнта → Нова оренда → ×/Назад → Картка клієнта`;
- `Картка клієнта → Остання оренда → ← До картки клієнта`.

## NAV-006 — одна позиція для повернення

Повноекранні деталі та форми мають спільну кнопку `Назад` зліва вгорі: однакова іконка, touch target щонайменше44×44px, доступна назва та узгоджений відступ від safe area. Кнопка залишається в шапці поза scroll-body. На кореневих розділах з основною навігацією штучне повернення не додається.

- У бронюванні кроки2–4 повертають на попередній крок, зберігаючи дані. На кроці1 повернення залишає форму через поточний dirty/pending guard.
- Вкладені картки зберігають NAV-004/005: клієнт, referral та нова оренда повертаються до точного батьківського контексту.
- SMS має ту саму позицію `Назад`: одержувачі розсилки → журнал → попередній SMS-крок. Текст, аудиторія та маршрут зберігаються при внутрішньому поверненні. Повернення не виконує preflight, надсилання або синхронізацію провайдера.
- Закриття через `×`, `Escape`, backdrop та footer діє через наявні обробники. Новий header-control також входить у dirty/pending policy. Перехід між кроками не є виходом з форми.

---

# 4. GLOBAL SEARCH

## SEARCH-001 — області пошуку

Глобальний пошук шукає по:

- бронюваннях;
- клієнтах;
- ПІБ;
- телефону;
- booking code;
- referral code;
- витратах;
- кампаніях.

## SEARCH-002 — exact match priority

Точний збіг по:

- телефону;
- booking code;
- referral code

має підніматися вище нечітких текстових збігів.

## SEARCH-003 — UX видачі

Пошук не повинен розвалюватися у великі важкі колонки.

Результат має бути компактним ranked list із типом сутності та достатнім контекстом для одного кліку.

## SEARCH-004 — лічильники

Якщо UI показує лише частину результатів, текст повинен відрізняти:

- `знайдено N`;
- `показано X із N`.

Не можна писати `8 знайдено`, якщо знайдено 27, а відображено 8.

---

# 5. BOOKING — STATUS MACHINE

## BOOK-001 — основні статуси

Основний робочий ланцюжок:

`Нова (pending)` → `Очікує передплату (waiting_payment)` → `Підтверджена (confirmed)` → `Видана (issued)` → `Повернена (completed)`.

Додаткові неактивні стани:

- cancelled;
- declined.

## BOOK-002 — completed не ставиться ручною корекцією

Завершення оренди відбувається через settlement/return workflow, а не простим ручним status change.

Це потрібно, щоб не обійти:

- доплату;
- повернення депозиту;
- фактичне завершення;
- referral reward;
- фінансові snapshot-и.

## BOOK-003 — нова заявка

До підтвердження менеджер повинен мати можливість перевірити/зафіксувати:

- клієнта;
- контакти;
- документ/статус документа;
- умови;
- передплату;
- продукт;
- дати/слоти;
- fulfillment;
- адресу;
- bonus/promo;
- коментар.

## BOOK-004 — передплата

Передплата: **200 грн**.

Вона:

- вноситься після підтвердження заявки менеджером;
- закріплює дату;
- входить у загальну вартість.

## BOOK-005 — видача

Видача повинна фіксувати фактично отриманий депозит та платежі, а не тільки теоретичну суму.

Повторний submit зі старої вкладки/модалки після вже успішної видачі не є бізнес-помилкою: UI перед записом звіряє актуальний статус, а backend трактує повторний `issued → issued` як idempotent retry. Сирий `invalid_transition` користувачу не показується.

Звичайна зміна на `waiting_payment` або `confirmed` у менеджерському API v4 перевіряє прочитані `status` та `updated_at` під тим самим транзакційним блокуванням резервування. Якщо між читанням і записом інший менеджер скасував або змінив бронювання, повертається 409 (`booking_edit_conflict`) без зміни ресурсів, статусу або оплати. Нове бронювання та окрема дозволена ручна корекція статусу зберігають власні існуючі маршрути.

## BOOK-006 — повернення

Return workflow повинен фіксувати:

- фактичну фінальну суму;
- доплату;
- повернення депозиту;
- завершення;
- snapshot знижок/promo;
- тригери referral, якщо застосовно.

---

# 6. BOOKING — ДАТИ ТА СЛОТИ

## SLOT-001 — часові слоти

Ранок: **08:00–10:00**.  
Вечір: **17:30–20:00**.

## SLOT-002 — мінімальний термін

Мінімальний термін оренди — одна доба.

## SLOT-003 — ресурсна доступність

Доступність бронювання визначається не лише `product_code`, а фактичними `resources`, щоб комплект не міг подвійно зайняти ту саму фізичну техніку.

Для резервування використовуються точні моменти видачі й повернення (напіввідкритий інтервал [start_at, end_at)); максимальна одночасна зайнятість у кожному ресурсі не перевищує його capacity. Повернення о 16:00 блокує ранковий слот 08:00–10:00, але не вечірній 17:30–20:00. Для календаря «Вільно» означає повну доступність упродовж усього показаного слота; «Залишилось N» — мінімальну доступність за цей інтервал. Активний hold резервує, прострочений hold звільняє ресурс. Якщо погоджений час повернення вже настав за київським діловим годинником, але бронювання досі має статус `issued`, техніка лишається зайнятою до фактичного повернення або нового підтвердженого часу повернення; розклад не вигадує вільний залишок. Однакова логіка SQL, публічної перевірки, адмінської перевірки та календаря. Для непрострочених видач зберігається точна запланована межа. Тарифи та тривалість оренди зберігають погоджену логіку.


---

# 7. BOOKING — АДРЕСА

## ADDR-001 — адреса є в кожному admin booking

У формі нового бронювання є одна редагована строка **Адреса** незалежно від fulfillment.

Вона потрібна як customer profile data навіть для самовивозу.

## ADDR-002 — повторний клієнт

Після введення телефону повторного клієнта:

- підтягується остання/збережена чиста адреса;
- менеджер може її відредагувати;
- адреса сама по собі **не перемикає** fulfillment на delivery.

## ADDR-003 — Google Maps address чиста

У маршрут передається тільки адреса будинку.

Приклад:

`Юрія Тимошенка 8` + `7 під’їзд` →

- route address: `Юрія Тимошенка 8`;
- delivery detail: `7 під’їзд`.

## ADDR-004 — під’їзд / орієнтир

Під’їзд, поверх, код домофона, орієнтир, уточнення двору — це **окреме поле доставки**, а не Google Maps address і не `customer_comment`.

`vacleaner_customers.address_detail` зберігає актуальне значення профілю, а `vacleaner_bookings.fulfillment_address_detail` — незмінний snapshot конкретного бронювання. Старі склеєні адреси розкладаються data migration; placeholder `Історична доставка · адреса не збережена` не перетворюється на вигадану адресу.

## ADDR-014 — legacy backfill є production-міграцією, а не лише файлом у ZIP

Колонки `address_detail` / `fulfillment_address_detail` та backfill старих адрес вважаються виконаними тільки після фактичного застосування migration у production Supabase і перевірки даних. Parser/backfill повинен розуміти щонайменше `·`, ` - `, `–`, `—`, кому/крапку, `3 під’їзд`, `під’їзд 3`, `6й під’їзд`, `2п`, `подъезд 1`, поверх/домофон/квартиру/орієнтир. Номер будинку/корпусу не можна помилково переносити в detail.

## ADDR-005 — delivery validation

Якщо fulfillment = delivery:

- route-safe address обов’язкова;
- delivery pricing UI має бути видимим;
- submit не може мовчки нічого не робити;
- при помилці менеджер отримує точне пояснення.

## ADDR-007 — одна адреса в booking UX

Адреса редагується тільки в кроці **Клієнт**. Крок **Видача та оплата** не дублює повний текст адреси — він використовує те саме значення лише для тарифу та кнопки маршруту.

Для локальної адреси без явного префікса `Полтава,` (наприклад `Бульвар Богдана Хмельницького 12а`) система не повинна помилково трактувати її як передмістя.

---

# 8. CATALOG / PRODUCTS

Source of truth: `config/vacleaner.json`.

## CAT-001 — техніка та комплекти

| Код | Назва | Будні | Вихідний | Сб+Нд | Resources |
|---|---|---:|---:|---:|---|
| puzzi | Kärcher Puzzi 8/1 | 700 | 800 | — | Puzzi |
| sc2 | Kärcher SC 2 Deluxe | 500 | 600 | — | SC2 |
| abir | Робот для вікон | 800 | 900 | — | ABIR |
| puzzi_jimmy | Глибоке очищення текстилю | 1050 | 1150 | — | Puzzi + Jimmy |
| puzzi_abir | Текстиль + вікна | 1500 | 1700 | — | Puzzi + ABIR |
| combo | Дивани + кухня та ванна | 1000 | 1200 | 1800 | Puzzi + SC2 |
| general | Генеральне прибирання | 1300 | 1400 | 2200 | Puzzi + SC2 + Jimmy |
| ideal_windows | Ідеальні вікна | 1200 | 1300 | 1900 | SC2 + ABIR |
| elite | HOME RESET | 2300 | 2500 | 3500 | Puzzi + SC2 + Jimmy + ABIR |

Ціни не можна дублювати в UI вручну, якщо існує catalog source of truth.

## CAT-002 — Puzzi chemistry packets

Базова ціна однієї використаної порції: **50 грн**.

Story bonus та інша chemistry-логіка повинні бути окремою складовою від rental revenue.

## CAT-003 — назви

Комерційні назви мають використовувати canonical labels із catalog.

`HOME RESET` не можна самовільно повертати до старої назви.

---

# 9. DISCOUNTS / LOYALTY

## DISC-001 — знижки мають джерело

Кожна знижка повинна мати явне джерело:

- promo/campaign;
- loyalty;
- referral;
- manual discount;
- інше погоджене правило.

UI не повинен просто показувати зменшену суму без пояснення.

## DISC-002 — manual discount

Менеджер може застосовувати manual discount через контрольований editor.

Причина manual discount має бути збережена.

## DISC-003 — loyalty автоматична

Зароблений loyalty tier не повинен залежати від ручного toggle менеджера.

Менеджер не може випадково «вимкнути» вже зароблену клієнтом лояльність.

## DISC-004 — конфіденційність публічних знижок

Без підтвердження володіння номером публічні відповіді booking-v5 віддають лише рівень та відсоток лояльності, необхідні для чинного розрахунку. Точний лічильник завершених оренд, дати та персональний прогрес не повертаються. Публічний інтерфейс показує рівень, знижку та загальні умови програми, без персонального лічильника.

Об’єкти промокодів і referral у відповідях успіху та помилок мають явний перелік дозволених полів для розрахунку й пояснення знижки. Номер власника referral, внутрішні ID кампанії, коду і reward, дата дії персонального reward залишаються лише на сервері. Атомарний запис, правила знижок та історія для авторизованого менеджера не змінюються.

---

# 10. RETURN / SMS BONUS

## RET-001 — SMS sent ≠ active

Факт `sent/delivered` означає лише, що персональна пропозиція **видана**.

Вона ще не активна.

## RET-002 — стани RETURN

Логічна state machine:

`issued / pending` → `activated` → `used`.

Окремо можливий стан unavailable/expired.

## RET-003 — активація клієнтом

Бонус може активуватись через персональний link клієнта.

Після активації діє **21 день**.

Повторний перехід не повинен нескінченно продовжувати строк.

## RET-004 — ручна активація менеджером

Якщо клієнт звернувся напряму і показав/підтвердив SMS, при додаванні/редагуванні бронювання менеджер бачить pending RETURN та checkbox:

**Клієнт підтвердив SMS**.

Тільки після checkbox виконується server-side activation існуючого персонального promo.

Activation source фіксується як admin.

## RET-005 — auto apply

Автоматично застосовувати можна тільки **already active** bonus.

Pending SMS не може автоматично давати −10% лише через факт доставки SMS.

## RET-006 — used once

Після redemption цей самий RETURN не можна використати вдруге.

## RET-007 — ignored SMS

Якщо клієнт отримав SMS, не активував його і просто зробив звичайне бронювання — знижка автоматично не надається.

## RET-008 — приклад regression

Номер `0661301450` був показовим regression: SMS був delivered, персональний RETURN існував, але production backend не повертав pending state. Цей клас помилки повинен покриватися контрактом backend/frontend coherence.

---

# 11. REFERRAL — «ПРИВЕДИ ДРУГА»

## REF-001 — персональний код

Referral code:

- постійний;
- безстроковий;
- може передаватися кільком друзям.

## REF-002 — бонус друга

Друг отримує **−100 грн** на **першу оренду**.

## REF-003 — reward власника коду

Клієнт, який рекомендував, отримує **−150 грн** після успішного завершення оренди друга.

## REF-004 — reward lifetime

Reward діє **150 днів**.

Кожен завершений друг створює окремий reward.

Максимум один referral reward на одну оренду.

## REF-005 — канали відправки

Referral modal використовує актуальний customer profile.

Якщо є:

- Instagram — показати Instagram;
- Telegram — показати Telegram;
- обидва — показати обидва.

Preferred channel може бути primary, але не приховує інший доступний канал.

## REF-006 — Telegram fallback

Telegram:

1. `@username`, якщо є коректний username;
2. номер телефону як fallback.

## REF-007 — send analytics

Перший клік відкриває канал/копіює текст, але **не записує факт відправки**.

Лише після явного підтвердження `□ Так, надіслано` send записується в referral analytics. Після успішного запису control переходить у явний стан `✓ Надіслано`, а referral status показує канал і час.

Запис повинен бути retry-safe: повтор після network/backend retry не створює дубль журналу, а якщо journal уже існує, customer/reward state доводиться до того самого `sent_at`.

## REF-008 — видимість у client card

`Приведи друга` — важлива робоча дія картки клієнта; її не можна ховати внизу або робити недоступною.

## REF-009 — referral modal communication UX

Referral modal використовує **актуальні контактні дані CRM**, а не випадковий старий snapshot бронювання. Порожнє або застаріле поле з іншого джерела не може затерти непорожній Instagram / Telegram / preferred channel актуального профілю.

Якщо preferred channel = Instagram, він лишається primary навіть коли username ще не збережений: у такому випадку CTA відкриває Instagram Direct/inbox без вигаданого username. Сам факт відсутності handle не дозволяє автоматично понизити preferred channel до Telegram.

- `Надіслати в Instagram` є першим і primary CTA;
- Telegram лишається доступним як додатковий канал, якщо він доступний через username або номер телефону;
- UI явно підписує основний канал.

Готовий referral-текст показується **одразу у відкритій картці**, без `details`/accordion. Кнопка копіювання знаходиться поруч із текстом.

Desktop modal не може залишати порожню праву колонку через невідповідність ширини `.modal-card` і внутрішньої referral-form: контейнер діалогу має відповідати реальній ширині контенту.

Двоетапне підтвердження фактичної відправки та referral analytics не змінюються.

---

# 12. CLIENT CARD — CRM HUB

## CLIENT-001 — дані картки

Картка клієнта містить:

- ПІБ;
- телефон;
- Instagram;
- Telegram;
- preferred channel;
- адресу;
- документ;
- кількість оренд;
- витрачено;
- останню оренду;
- історію оренд;
- відкриття конкретної броні;
- Нова оренда;
- активна/остання оренда;
- бонуси;
- SMS;
- Що робити далі;
- Приведи друга.

## CLIENT-002 — одна дія = одна логіка

Не допускається дві кнопки `Нова оренда`, якщо одна відкриває prefilled клієнта, а інша глобальну чисту форму.

Runtime compatibility/glass layer не має права інжектити дубльовані actions.

## CLIENT-003 — нова оренда з клієнта

`Нова оренда` з client card відкриває форму з prefill:

- ПІБ;
- телефон;
- актуальні контакти;
- адреса;
- loyalty/promo context.

## CLIENT-004 — мобільні KPI

На 390/430 summary KPI залишається компактним 2×2, а не чотири великі блоки по одному. Native mobile layer must preserve that layout in the shipped asset cascade; the primary client action and any final unpaired action occupy a full row.

## CLIENT-005 — mobile actions

На мобільному:

- одна primary CTA;
- контакти компактні;
- referral видимий, але не перекрикує booking CTA;
- не повинно бути orphan button або гігантської вертикальної «драбини» дій.

## CLIENT-006 — save footer

Якщо дані не змінені, мобільний disabled footer `Зберегти` не повинен постійно забирати висоту.

При dirty state save action стає доступною.

## CLIENT-008 — secondary reads on demand

- Contacts, completed-only KPIs and rental history render immediately from the current authoritative in-memory snapshot.
- Closed client disclosures make no bonus, referral, SMS-history or private-document requests. Their summaries must not claim an API check or consent state before loading; existing document metadata remains visible.
- Opening Benefits loads promo and referral in parallel; Document loads its private preview; SMS loads consent/history. Existing controls and save payloads remain available.
- Each disclosure shares its pending load and reuses a successful result only within that card instance. Repeated close/open must not duplicate reads; reopening the card starts fresh on demand. No API data is persisted in service-worker storage or another cache.
- A failed read exposes an explicit retry and may retry on reopening. Results from a removed card must not update the next card or start a private image download into detached DOM.
- Client save, consent changes, new-rental prefill and server-side promo/finance authority retain their existing paths.

## CLIENT-007 — desktop geometry

На wide desktop client card лишається візуально центрованою відносно viewport і не може виглядати «зсуненою вліво» через односторонній scrollbar gutter або grid-row, де коротка третя секція резервує порожню висоту.

Починаючи з 1221 px, CRM-контент формують три **незалежні вертикальні колонки** з однаковим gap і спільним центрованим max-width:
- контакти + referral;
- документ + next action;
- історія + бонуси + SMS.

На 1220 px і нижче wrappers стають `display: contents`, щоб зберегти існуючий tablet/mobile порядок і responsive contract.

---

# 13. CAMPAIGNS / SMS

## CAMP-001 — сегменти

RETURN-аудиторія формується за завершеними орендами та dormancy правилами, а не лише за ручним списком.

## CAMP-002 — consent / opt-out

SMS кампанії повинні поважати:

- explicit consent;
- legacy policy, якщо вона дозволена поточною логікою;
- opt-out;
- cooldown;
- наявність активної броні.

## CAMP-003 — cooldown

Після недавньої рекламної SMS клієнт не повинен автоматично знову потрапити в selectable audience, доки діє cooldown.

## CAMP-004 — UI кодів

Один або кілька promo codes не повинні створювати модалку з величезною пустою висотою.

Список прокручується всередині; modal має адекватний max-height.

## CAMP-005 — RETURN backend coherence

Frontend action `pending_bonus` / `activate_bonus` має існувати у фактично deployed campaign Edge function тієї ж версії логіки.

Static code green при старому backend не вважається release green.

---

# 14. DELIVERY — ТАРИФИ

## DEL-001 — база

База доставки: **Європейська, 146Е**.

Вона використовується як route origin для внутрішнього розрахунку, але не повинна публікуватись як постійна адреса видачі там, де це юридично/SEO некоректно.

## DEL-002 — локальний тариф

Полтава, Розсошенці, Щербані, Горбанівка: **250 грн** у два боки за поточною бізнес-логікою.

Тарифи самостійно не змінювати без прямого погодження.

## DEL-003 — route multiplier

Реальний маршрут доставки:

`база → клієнт → база → клієнт → база`.

Тобто `one-way distance × 4`.

## DEL-004 — відстань

Для собівартості використовується тільки реально зафіксована one-way route distance.

Заборонено:

- `routeKm || 8`;
- виробляти 8 км з max zone;
- іншу умовну відстань.

## DEL-005 — останні 30 доставок з чесними знаменниками

`Карта прибутковості доставки` використовує **до 30 останніх завершених реальних доставок** (`fulfillment = delivery`), включно з історичними доставками, навіть якщо старий запис не має окремо збереженої ціни доставки або route distance.

Метрики мають різні чесні знаменники:

- sample count — усі фактичні завершені доставки у вибірці;
- average delivery price — тільки записи, де фактична ціна доставки відома;
- route/mileage/fuel — тільки записи з реальною route distance;
- `залишається після пального` — тільки записи, де одночасно відомі і ціна доставки, і маршрут.

Невідомі історичні значення не перетворюються на `0 грн` або `0 км`. UI прямо показує `X із N` для ціни, маршруту та matched sample, щоб менеджер розумів, по скількох доставках порахована кожна цифра.

## DEL-006 — два авто

Міський розхід:

- твоє авто: **11 л/100 км, А-95 бензин**;
- авто дружини: **10 л/100 км, LPG/газ**.

Для одного й того самого sample показується:

- собівартість, якби возило твоє авто;
- собівартість, якби возило авто дружини;
- за потреби середня між двома авто.

## DEL-007 — траса/передмістя

Траса/передмістя має окремий consumption setting і не змішується з міським розходом двох авто.

## DEL-008 — fuel settings hierarchy

У Settings візуально окремо:

1. База доставки;
2. Ціна палива: бензин / газ;
3. Розхід: траса/передмістя / твоє авто місто / авто дружини місто.

## DEL-009 — старі доставки без distance

Якщо зі старої доставки відомо, скільки клієнт заплатив, але route distance нема:

можна врахувати у:

- кількості доставок;
- середній отриманій ціні.

Не можна включати її у:

- fuel cost average;
- average route distance;
- margin after fuel.

## DEL-010 — ключова метрика

Головне питання блоку:

**Яка середня фактична ціна доставки і скільки після неї залишається після пального?**

## DEL-011 — локальний маршрут теж зберігається

Фіксований локальний тариф 250 грн не означає `routeKm = 0`. Після вибору точної адреси в локальній зоні система окремо рахує one-way route від бази і зберігає його для аналітики пального.

## DEL-012 — backfill старих доставок

Для останніх доставок без route distance адміністратор може повторно розрахувати маршрут за збереженою адресою. Зберігати backfill дозволено тільки коли address provider повернув точний будинок; приблизні координати вулиці не перетворюються на «факт». Якщо точного збігу нема — доставка залишається без distance. Історичний пошук звіряє населений пункт, вулицю (включно з типом, якщо обидва відомі), номер будинку й однозначні координати; manual/street-only або неоднозначні результати не зберігаються. Окремий route_search для авторизованого адміністратора в Полтаві має bounded primary Photon 5 с (structured + залишок часу для free-text), резерв офіційного ГІС Полтавської міської ради до 8,5 с та перевірку прав до 4 с. До ГІС надсилається лише населений пункт, вулиця й номер будинку; без імені, телефону, під’їзду чи інших даних клієнта. Відповідь перевіряється на точний номер, тип вулиці (якщо відомий), населений пункт, допустимі й однозначні координати. Неавторизований і попередній клієнти route_search не використовують новий провайдер. Інші населені пункти зберігають чинний Photon. Публічна форма використовує окремий opt-in autocomplete: для Полтави резерв ГІС повертає підказку вулиці без координат або один точний будинок; вулиця кешується лише короткочасно, точні запити не зберігаються після відповіді. Client deadline 22 с для admin lookup, 12 с для quote, загальний lookup до 36 с; запис і читання мають чинні 15 с, batch 60 с. Після одного явного provider unavailable пакет може перевірити наступну адресу, два послідовні збої зупиняють пакет. Відсутній точний збіг пропускається без запису; quote приймається лише з road/road_city. Посилання на ГІС у наявних примітках доставки.  Публічний тариф та його fallback не змінюються. На деталі броні відсутній маршрут має явний стан і повторну спробу, а не умовні км. Збереження прив’язане до незмінної адреси та версії запису; редагування без нової відстані не стирає попередній підтверджений маршрут (включно з manual_map), але зміна адреси не переносить цей маршрут. Непідтверджений запис перевіряється читанням, а не автоматичним повтором.

---

# 15. FINANCE — EQUIPMENT PAYBACK

## FIN-001 — фізична техніка ≠ продукт

Окупність рахується по фізичному виду ресурсу:

- Puzzi;
- SC2;
- Jimmy;
- ABIR.

Не по комерційному package label.

## FIN-002 — стартова вартість

Для кожного виду техніки зберігається:

- кількість;
- стартова ціна за одиницю;
- загальна стартова вартість парку.

Приклад:

`2 Puzzi × 26 000 = 52 000 грн`.

Ремонт або ручка не може підмінити цю стартову базу.

## FIN-003 — global baseline

Equipment baseline зберігається глобально через settings API, не лише у браузері.

## FIN-004 — rental revenue only

В equipment payback не входять:

- доставка;
- хімія;
- deposit;
- extras, що не є rental price конкретної техніки.

Джерело — rental/base revenue після відповідних rental discounts.

## FIN-005 — комплекти

Якщо в оренді комплект, повна сума комплекту **не може** бути приписана кожній одиниці техніки.

Rental pool розподіляється між фактичними resources за versioned allocation model.

## FIN-006 — allocation invariant

Сума revenue allocation усіх resources одного booking:

**ніколи не перевищує rental revenue цього booking** і в нормальному завершеному snapshot дорівнює йому.

## FIN-007 — snapshot

При завершенні бронювання allocation бажано/потрібно заморожувати snapshot-ом із model version.

Пізні зміни тарифів не повинні переписувати історичну окупність заднім числом.

## FIN-008 — вкладення

Окремо показуються:

- стартова вартість;
- додаткові вкладення;
- ремонти;
- модернізації;
- виручка;
- % окупності;
- залишилось до окупності.

## FIN-009 — expense linkage

Нова витрата, яка стосується техніки, повинна мати явну прив’язку до виду обладнання.

Inference із тексту `vendor/note` допускається лише для historical fallback, не як основна модель нових записів.

## FIN-010 — окупність

Основний показник стартової окупності:

`розподілена rental revenue / стартова вартість парку`.

Ремонти та модернізації показуються окремо і не підміняють denominator без окремо погодженої метрики total invested capital.

---

# 16. FINANCE — ДОСТОВІРНІСТЬ

## FINTRUTH-001 — period completeness

Наявність хоча б однієї витрати в базі не означає, що витрати поточного місяця повністю внесені.

Фінансовий UI не повинен називати неповні дані «реальним прибутком» без відповідного status/caveat.

## FINTRUTH-002 — estimated vs actual

Якщо метрика використовує середній cost або неповні route/vehicle data, назва повинна бути `Оцінка` / `Попередня оцінка`.

`Фактична` / `Реальна` допускається лише при достатніх фактичних даних.

## FINTRUTH-003 — owner-approved provisional UX-01 reporting

A successful empty expense read has a recorded operating-expense total of 0 грн. It does not confirm the absence of actual expenses or a complete period. Both Finance and Analytics use the single canonical `financialSummary`: show provisional operating profit (completed revenue minus recorded operating costs), and provisional margin only when revenue is positive, with explicit incomplete-accounting caveats. Investment-only records do not establish operating costs. Unavailable/unloaded financial data is not an empty ledger: costs/profit/margin remain unknown. Preserve genuine losses; zero-revenue margin remains undefined. Keep booking-margin estimates, rental/deposit calculations, data sources and write contracts unchanged. This is the owner's explicit Functional Freeze exception for report presentation, not confirmation of period completeness or a second calculator.

---

# 17. PUSH

## PUSH-001 — UI структура

Push settings окремо показують:

- статус;
- увімкнути / перепідключити;
- тест;
- назву пристрою;
- список підключених пристроїв.

## PUSH-002 — visual consistency

Input та button одного ряду мають однакову оптичну висоту, alignment та spacing.

## PUSH-003 — функції не ламаються CSS-правками

Зберегти:

- production subscription;
- test push;
- локальні notifications;
- admin icon;
- device naming.

---

# 18. PWA

Mobile C8 polish: ordinary new-booking steps 1–3 hide the navigation footer only while the keyboard is open, preserving final Save, draft and editor rules. The add-on amounts are legible without wrapping; the calendar uses slightly larger text, and the normal Clients list exposes only its existing inline segment and sort. The mobile time sheet keeps all canonical choices and respects reduced motion. Desktop flows are unchanged.
The admin home-screen icon uses the owner-approved stacked cream `VA`, gold `CLEANER` and `ADMIN` on a near-black tile with a thin gold frame. Keep the iOS 180 px and manifest 192/512 px variants visually consistent; the public site icons, admin route and manifest identity are unchanged. Existing iOS Home Screen shortcuts can retain the previously installed icon.

## PWA-001 — edge-to-edge shell + bottom navigation

Standalone PWA використовує edge-to-edge content shell: основний scroll surface фізично доходить до верхнього і нижнього краю viewport.

На старті сторінки контент починається **нижче fixed Liquid Glass search** завдяки внутрішньому top padding. Під час скролу цей padding прокручується, тому контент проходить **під пошуком**, а сам пошук лишається fixed — як у нативному iOS 27 shell.

Bottom nav плаває **поверх** content surface. `.main` не може закінчуватися над navigation через `bottom: var(--mobile-nav-shell)` або подібний reserve. Замість цього достатній bottom padding гарантує, що останній робочий контент / footer / CTA можна повністю доскролити вище панелі, хоча фон і проміжний контент продовжуються під нею до фізичного низу екрана.

## PWA-002 — keyboard

При відкритій клавіатурі mobile nav не повинна накладатися на inputs/CTA. Використовується той самий fixed nav node: він стає прозорим, неактивним і зсувається за робочу область; `display:none` / DOM recreation / layout reflow не використовуються. Після закриття клавіатури nav повертається на той самий safe-area inset.

Root shell не має панитися/скролитися у порожній простір через Safari keyboard behavior.

## PWA-003 — iPhone input zoom

Текстові input на iPhone мають достатній font-size, щоб Safari не викликав auto-zoom.

## PWA-004 — overflow

На 320/390/430 px не допускається horizontal overflow через:

- modal;
- table;
- action row;
- long code/phone;
- select/input;
- fixed/sticky element.

## PWA-005 — initial nav

Mobile navigation існує у початковому admin HTML і не повинна вдруге створюватися runtime-ом.

## PWA-006 — service worker

Кожен build має узгоджений SW/cache bust.

Старий cache не повинен залишати frontend на попередній логіці після production deploy.

## PWA-007 — idle UI settles

- Presentation observers remain active for real data, modal and viewport changes, but must not sustain DOM writes or animation-frame scans while the admin is idle.
- Text/labels/alert markup are changed only when their displayed value changes. Upcoming status stays in the approved operational title area; competing enhancement layers must not move it back and forth.
- Detail-action labels preserve icons and existing click handlers without rewriting the same label on every observation.
- The shipped-artifact idle suite covers all ten admin views and booking/client/finance modals with synthetic data at current production scale (414 bookings / 322 customers at audit), desktop/mobile and Chromium/WebKit. Counts are fixture sizing, not a second source of business data.
- Frame/DOM quiescence is a regression contract. Laboratory timings do not represent physical iPhone battery use or production network latency; finance, live refresh, push, offline cache and session semantics stay unchanged.

---

# 19. UI / VISUAL SYSTEM

## UI-001 — typography hierarchy

- 400–460 → helper/meta/описовий текст;
- 480–500 → field labels, status chips, secondary controls, table/service labels;
- 540–600 → робочі значення, суми, selected/primary state;
- 600–620 → назви секцій і карток;
- 650–680 → великі page/modal headings.
- у фінансових summary-рядках назви (`Передоплата`, `Залоговий платіж`, `Повернено клієнту`, `Доплату отримано`) залишаються 420–480; жирність належить сумі, а не всьому рядку.
- booking status (`Видана`, `Повернена`, `Підтверджена`), deposit chips та helper pills не повинні виглядати як headline; target = 500 або нижче.
- field labels (`Основний канал`, `Під’їзд / поверх / домофон / орієнтир`, `Телефон`, `Адреса доставки`) target = 500; значення поля не дублює їхню жирність.
- client loyalty/meta (`Regular · 3 завершених оренд · базова знижка −5%`) має окрему візуальну ієрархію: level та discount помітніші, completed count — medium, але це не суцільний bold-рядок.
- blanket rule `strong/b = 600+` для всієї адмінки заборонений; default strong/b = 560, вищі weight лише для семантично важливих значень/заголовків.
- 700+ допускається тільки для декоративного символу/іконки або свідомого одиничного бренд-акценту, але не для читабельного службового тексту.

Не робити весь екран bold.

## UI-002 — cards

Не упаковувати кожну цифру в окрему важку card без причини.

Nested card-in-card допускається лише коли є реальна зміна контексту.

## UI-003 — actions

Action row повинен витримувати реальну кількість кнопок без:

- orphan button;
- випадкового 4+1 layout;
- різної висоти;
- притиснутого тексту;
- переповнення.

## UI-004 — modal

Modal має:

- зрозумілий header;
- scrollable body при довгому контенті;
- footer, який не перекриває body;
- max-height під viewport;
- mobile safe areas.

## UI-005 — empty state

Порожній блок не повинен виглядати як skeleton/error.

Пояснення має сказати, чому даних нема і що робити далі, якщо дія можлива.

## UI-006 — desktop whitespace

Дві сусідні cards не повинні насильно мати однакову висоту, якщо це створює велику мертву порожню площу.

## UI-007 — compatibility layers

`admin-glass-test.*` або інший compatibility layer не повинен створювати другу бізнес-логіку поверх native admin runtime.

Він може стилізувати/маркувати, але не дублювати action ownership.

## UI-008 — finance surfaces

Фінанси не будуються як card-inside-card-inside-card. Усередині основної фінансової секції метрики та рядки мають використовувати separators, compact rows і спокійну типографіку. Окрема важка card потрібна тільки при реальній зміні контексту.

---

## BOOK-QUEUE-001 — сортування бронювань за найближчою реальною дією (candidate v4.3.67)

- Основний список «Бронювання» (у звичайному й компактному вигляді) сортується за **часом наступної операції**, а не за історичним початком оренди.
- Для `confirmed` та `waiting_payment` наступна планова дія — **видача** (`start_date + extras.pickup_time` або чинний часовий слот).
- Для `issued` наступна планова дія — **повернення** (`return_date + extras.return_time` або чинний часовий слот).
- Події в одній групі терміновості розміщуються у зростанні локальної дати й часу Полтави/України (ISO date + HH:mm); не порівнювати збережений `start_at` для вже виданого обладнання, бо це минула подія.
- Існуючий пріоритет прострочених дій і необроблених заявок `pending` **зберігається**; нові заявки залишаються перед звичайними запланованими видачами/поверненнями. Між двома pending більш нова заявка йде вище.
- Під час однакової дати/часу порядок стабільний за `booking_code`, без хаотичних перестановок після оновлення.
- Фільтри статусів, пошук, дати, суми, статуси, prepayment, календар і розділ «Найближчі» не змінюються. Завершені та повернені записи залишаються відсортованими за фактичною датою завершення у зворотному порядку.
- Приклад з production-скріну 17.11.2026: **VAC-261117-28D0A (видача сьогодні 18:00)** має йти **перед VAC-261117-246AC (повернення завтра 08:30)**, хоча остання оренда почалася раніше.
- Гейт: `test:booking-next-action` перевіряє screenshot-fixture, обидва типи операцій, часові значення, прострочення, pending, status filters, completed і стабільність. Додатково `test:booking-next-action-browser` перевіряє реальний DOM PWA на 390/440 px у повному та компактному режимах Chromium/WebKit без серверних записів.

# 20. CALENDAR / UPCOMING

## CAL-001 — календар

У мобільному календарі горизонтальний свайп по смузі дат або картках днів вибирає сусідній день у межах наявних 14 днів. Сторінка дат змінюється лише при переході між 7-м і 8-м днем. Тап по даті, кнопка «Сьогодні», тижневі стрілки, вертикальна прокрутка та правила доступності слотів не змінюються.

Календар відображає ті самі booking facts/statuses, що й основний booking state.

Не допускаються різні status interpretations між Calendar і Bookings.

## CAL-002 — найближчі

Upcoming фокусується на операційних діях:

- видача;
- повернення;
- прострочення;
- очікування передплати.

---

# 21. ANALYTICS

## ANA-001 — роль Analytics

Analytics відповідає за:

- динаміку;
- повторних клієнтів;
- продукти;
- завантаження;
- джерела;
- тренди;
- referral funnel.

Finance відповідає за фінансову правду.

Мобільні деталі «Окупність техніки» та «Доставка по факту» явно показують фактичне охоплення: усі завершені оренди й до 30 останніх завершених доставок відповідно, незалежно від перемикача звітного періоду. Методологія розкривається окремо; попередження про розподіл, маршрути й неповні дані залишаються видимими. Формули та desktop-подача не змінюються.

Не дублювати складну фінансову модель у двох незалежних реалізаціях.

## ANA-002 — completed

Метрики завершених оренд мають однаково визначати completed booking у всіх модулях.

## ANA-003 — approved UX-01 dashboard presentation

- Product Owner's final attached visual reference takes precedence over the earlier UX-01/R2 proposals. Preserve the existing global header, navigation, search and business actions.
- Analytics emphasizes the existing operating-profit result, with compact revenue, recorded operating expenses, completed-rental count and utilization surfaces, the real revenue/rentals trend, and access to every existing metric/report. Average check and comparisons remain available. Never invent a profit comparison or copy the reference's demonstration values/graph.
- The compact mobile/desktop period dropdown exposes the same7/30/month/year/all periods and preserves the existing month/year pickers, step controls and synchronization with Finance. Both reports use the same dropdown geometry and touch targets of at least44px. The full month/year button opens one inline panel directly below the mobile date row. The native period select keeps keyboard focus continuity after keyboard selection but does not refocus the replacement select after a touch change. Desktop behavior and reporting calculations are unchanged.
- Finance presents one summary: operating profit, revenue, operating expenses and margin; the incomplete-expense warning remains visible. Unknown is not zero, negative profit must not look positive, and deposits/investments retain their existing accounting meaning.
- Expense creation/editing/category filters, equipment payback, delivery detail, expense structure and explanatory data remain accessible. Disclosures retain existing controls/handlers and user open state across report rerenders; they do not create a second calculator, save path or data authority.
- Mobile uses the actual canonical line/area trend with actual points, scales, revenue/rental toggle and readable date labels. Desktop keeps a real line plot. This replaces the former mobile-bars visual assertion in the same change; trend calculations/data selection and fail-closed financial contracts are unchanged.
- UI projection runs through the existing finite scheduled presentation pass. Preserve PWA-007 idle quiescence, keyboard/focus, safe scrolling and all unaffected views.
- Regression: Back-navigation, route-recovery, LAB forms and R4 section checks exercise the newly visible controls (including native referral disclosure); financial assertions retain their exact fixture values. Existing analytics visual QA plus the UX-01 dashboard helper invoked by the current normal-candidate Operations suite; current registry membership, CI engines/variants/gates and deployment policy are unchanged. Visual acceptance additionally requires actual N screenshots against the approved reference, not green tests alone. Footer is a separate UX-02 package.

---

# 22. CHEMISTRY

## CHEM-001 — source of truth

Назви, ціни, об’єм, active/legacy status та короткі описи chemistry зберігаються в catalog/config та/або відповідному backend source of truth.

Не дублювати ручні ціни в кількох UI-файлах.

## CHEM-002 — legacy products

Legacy/disabled позиція не повинна випадково повертатися у primary recommendations після unrelated UI change.

---

# 23. SETTINGS

## SET-001 — логічні групи

Settings не змішує різні сутності в одну випадкову сітку.

Delivery settings: база / fuel prices / consumption — окремими групами.

Equipment baselines — окремо від repairs/expenses.

Push — окремий блок.

## SET-002 — analytics не маскується під setting

Фактична profitability analytics не повинна виглядати як input setting.

Якщо в Settings є preview/calculator, він явно позначається як прогноз.

## SET-003 — task-focused tabs

Налаштування мають чотири робочі вкладки: `Оренда`, `Доставка`, `Сповіщення`, `Система`. Одночасно видима тільки одна вкладка. Це не декоративна навігація: кожна вкладка володіє своїм сценарієм і своїми save/actions.

- `Оренда` — часові слоти + залогові платежі;
- `Доставка` — тарифи + база + пальне/розхід;
- Стартова вартість парку редагується в окремому workspace **Техніка → Вартість і окупність** (PR #79), а не у вкладці Settings; глобальний persistence contract SET-005 збережено.
- `Сповіщення` — push status/test/device naming/list;
- `Система` — production health.

Фактична прибутковість доставки не дублюється у Settings — вона живе у Finance.

## SET-004 — compact settings surfaces

Settings не будується як довга стіна рівнозначних cards. Усередині активної вкладки використовуються compact rows/tables/separators. Gold fill — тільки для основної save/action поточного сценарію. На 320–430 px вкладки можуть горизонтально прокручуватися, але сам page не має horizontal overflow. Статус сповіщень на цьому пристрої повністю читається навіть на 320 px: бейдж за потреби переносить текст, не обрізає його і не розширює сторінку.

---

# 24. ERROR HANDLING


## SET-005 — equipment baseline persistence

- `Кількість × ціна за 1 шт` має одразу показувати живу суму `Разом` до збереження.
- Екран техніки також має показувати загальну кількість одиниць і загальну стартову вартість усього парку; summary оновлюється під час вводу.
- Стартова вартість зберігається глобально через `vacleaner-settings`, а не лише в localStorage конкретного пристрою.
- Сирі backend-коди (`nothing_to_save`, `invalid_*`) не показуються менеджеру як текст toast.
- Текстове повідомлення toast з `role=status` та `aria-live=polite` не перехоплює торкання кнопок під ним; після відмови збереження користувач може одразу повторити дію, не очікуючи зникнення повідомлення. Інтерактивне сповіщення оновлення PWA зберігає свої кнопки.
- На PWA при numeric keyboard bottom navigation не повинна накривати input або save action.

## ERR-001 — кнопка не може «нічого не робити»

Submit/action завжди має один із результатів:

- success;
- loading;
- disabled із поясненням;
- видима validation error;
- server/network error.

Silent failure заборонений.

## ERR-002 — server errors

Відомі backend error codes повинні мапитися на людські повідомлення.

Не показувати менеджеру сирий `service_error`, якщо причина відома.

## ERR-003 — network

Offline/network error не повинен виглядати як validation error або скидання даних.

---

# 25. SECURITY / DATA SAFETY

## SEC-001 — customer PII

Customer PII не повинна потрапляти у release ZIP як historical import payload або debug fixture.

## SEC-002 — document photo

Фото документа — приватне, не публічний asset.

## SEC-003 — admin-only writes

Критичні зміни status, finance, promo activation, referral reward та customer documents виконуються через контрольований admin/backend path.

## SEC-ADMIN-001 — фактичний admin auth

Admin/PWA входить через Supabase Auth. Кожен захищений Edge Function повторно перевіряє bearer token через `auth.getUser()` і наявність user ID в admin allowlist; browser role не має прямого доступу до критичних таблиць.

## SEC-ADMIN-002 — MFA не є чинним gate

MFA зараз не примусово вимагається. Міграція `20260813083000_vacleaner_admin_mfa_guard.sql` створила helper перевірки verified factor, але наступна міграція `20260813101500_vacleaner_remove_admin_mfa_guard.sql` його видаляє, а активні Edge Functions не перевіряють AAL2/MFA. Це фіксація фактичного стану схеми, а не припущення про причину rollback.

Повторне ввімкнення MFA є окремою security-зміною: потрібні погоджена політика, enrollment/recovery UX для обох admin-пристроїв, server-side AAL2 enforcement, аварійний recovery path і окремий regression/browser gate. Не повертати старий helper ізольовано від повного auth flow.

---

# 26. REGRESSION CONTRACT MAP

Цей розділ описує мінімальні тести, які повинні існувати після зміни відповідної логіки.

| Область | Контракти | Мінімальний regression gate |
|---|---|---|
| Booking core | BOOK / SLOT / ADDR | current `booking-return` + `address-resilience`, booking E2E, public booking |
| Client card | CLIENT / NAV | current `client-card` + `admin-navigation`, client-card mobile/visual, desktop-final |
| RETURN | RET | current `booking-return` + `stabilization`, client-promo-regression, persistence browser QA |
| Referral | REF | current `referral-core` + `referral-analytics` + `referral-contact`, referral browser QA |
| Delivery | DEL | delivery-settings, current `delivery-road-truth` + `address-resilience`, finance delivery visual |
| Finance | FIN / FINTRUTH | financial-control, current `finance-truth` + `finance-extra-breakdown`, stabilization acceptance |
| PWA | PWA | pwa-static, PWA visual/focus, glass 320/390/430 |
| Campaigns | CAMP | sms-campaigns, campaign-sms-ux, client-promo-regression |
| Calendar | CAL | calendar-live, calendar-focused |
| Search | SEARCH | current `admin-navigation` + route/browser search scenarios |
| UI | UI | current `admin-controls`, glass, density, desktop-final, keyboard-nav |
| Public IA/catalog | WEB / TECH / CROSS | E2E, current `public-architecture`, public visual contract |
| Smart Guide | QUIZ | smart-guide-logic, smart-guide-fit, booking preset continuity |
| Public booking | PUBBOOK / PUBADDR | public booking, booking CTA, E2E, current `address-resilience` |
| Public visual | PUBVIS | public visual contract/parity, home/equipment density, inner heroes, content/growth visual |
| Public SEO/content | SEO / TRUST / CONTENT | public SEO audit, current `public-seo`, static copy integrity, growth content |
| Public resilience | WEBRES / WEBANA | E2E, booking resilience, keyboard-nav, process metadata, attribution checks |

**Правило:** якщо додана нова бізнесова можливість, для неї створюється новий contract ID та мінімум один автоматичний regression test.

---

# 27. ОБОВ’ЯЗКОВИЙ CHANGE PROTOCOL

Перед реалізацією будь-якої функції:

1. знайти affected contract IDs у цьому файлі;
2. описати очікувану зміну;
3. визначити, які існуючі інваріанти не можна змінити;
4. перевірити source of truth;
5. додати/оновити regression test **до production commit**;
6. після кожного fix прогнати targeted QA, а перед commit — один повний regression/browser/PWA/responsive + visual screenshot audit;
7. перевірити changed-file scope і, якщо є backend mutation, фактичний persisted state;
8. оновити Change record нижче.

Якщо зміна навмисно змінює старе правило:

- старий contract не видаляється мовчки;
- у Change record пишеться `CHANGED`;
- нова поведінка стає новою нормативною версією;
- тест на стару поведінку оновлюється лише після цього.

---

# 28. CHANGE RECORD TEMPLATE

Копіювати цей блок у наступному релізі:

```md
## Change record — vX.X.X

### ADDED
- CONTRACT-ID — що додали.

### CHANGED
- CONTRACT-ID — що було → що стало → чому.

### FIXED
- CONTRACT-ID — який regression виправлено.

### PRESERVED
- CONTRACT-ID — які сусідні правила спеціально перевірені, щоб не зламались.

### TESTS
- назва regression test;
- browser suite;
- responsive widths.
```

---

# 29. Change record — v4.2.22

### ADDED

- **REL-005** — System Spec стає обов’язковим release gate.
- **DEL-005/006** — profitability delivery рахується по останніх 15 завершених доставках окремо для 11 та 10 л/100 км, плюс середня між авто.
- **FIN-005/006/007** — bundle rental revenue розподіляється між фактичними resources, allocation заморожується versioned snapshot-ом при завершенні.
- **RET-004** — manager checkbox `Клієнт підтвердив SMS` для ручної activation pending RETURN.
- **ADDR-001/002** — адреса присутня у будь-якому admin booking та підтягується повторному клієнту з можливістю редагування.
- **WEB-001…003 / WEB-HOME / WEB-SOL / WEB-KIT** — повний source of truth для public IA, головної, рішень і комплектів.
- **TECH-001…005** — canonical public catalog, equipment pages, price/resources consistency.
- **QUIZ-001…012** — повна логіка Smart Guide: питання, branching, product matrix, chemistry safety, −5% і quiz→booking continuity.
- **PUBBOOK-001…017 / PUBADDR-001…004** — повний контракт public booking: 4 кроки, dates/slots, availability, delivery, address, extras, loyalty/promo, contacts, consent, deposit, submit/success.
- **PUBVIS / TRUST / CONTENT / SEO / WEBANA / WEBRES / CROSS** — visual, responsive, content, SEO, analytics, resilience та cross-layer contracts публічного сайту.

### CHANGED

- **CLIENT-004/005** — мобільна client card стала компактнішою: KPI 2×2, actions з нормальною ієрархією.
- **NAV-003** — booking detail, відкритий із client card, зберігає шлях назад.
- **SEARCH-001** — global search включає referral code.
- **FIN-003** — equipment baseline переноситься з browser-only storage у global settings source of truth.

### FIXED

- **DEL-004** — видалено вигаданий fallback `8 км`.
- **CLIENT-002** — прибрано duplicated client actions із compatibility/glass layer.
- **RET-001/005** — delivered SMS більше не прирівнюється до активного RETURN.
- **ADDR-003/004** — під’їзд/орієнтир більше не забруднює Google Maps route address.
- **ERR-001** — booking delivery UI синхронізується після customer lookup; submit не має мовчки провалюватися.
- **CAMP-004** — promo code modal не розтягується порожнім екраном.
- **PWA-001/002** — safe bottom та keyboard behavior не повинні перекривати робочі controls.

### PRESERVED

- **REF-001…008** — referral logic не змінюється.
- **BOOK-001…006** — статусний ланцюжок і settlement guards не змінюються.
- **CAT-001…003** — canonical catalog/resources не змінюються.
- **PUSH-001…003** — production push functionality не змінюється UX cleanup-ом.
- **WEB / QUIZ / PUBBOOK / TECH / PUBVIS** — поточна public funnel логіка зафіксована як нормативна й не може змінюватись мовчки наступними admin/backend релізами.

### TESTS

- `scripts/test-v4-2-22-admin-truth-ux.mjs`;
- `test:client-card-mobile`;
- `test:referral-admin-mobile`;
- `test:campaign-sms-ux`;
- `test:pwa-static`;
- `test:public-booking`;
- `test:public-visual-contract`;
- `test:smart-guide-logic`;
- `test:smart-guide-fit`;
- `test:public-seo`;
- `test:booking-cta`;
- `test:public-inner-heroes`;
- `test:home-mobile-density`;
- `test:equipment-mobile-density`;
- `glass` widths 320 / 390 / 430 / 1024 / 1280 / 1440 / 1648;
- full workflow suites перед production merge.

---

# 30. НЕ МОЖНА РОБИТИ

- Не вигадувати відсутні дані.
- Не змінювати тарифи без прямого погодження.
- Не використовувати `main` як QA branch.
- Не додавати другу реалізацію тієї ж дії у compatibility layer.
- Не визначати equipment finance по текстовій назві продукту, якщо є resources.
- Не вважати SMS delivered автоматично активованим RETURN.
- Не класти під’їзд у Google Maps address.
- Не втрачати client context при переході у booking detail.
- Не робити silent submit failure.
- Не оновлювати regression test лише «щоб став green», якщо реально зламана погоджена логіка.
- Не релізити behavioral change без оновлення цього System Spec.
- Не міняти public product/price/resources лише в HTML або лише в config — ланцюг config → card → booking → backend має залишатися coherent.
- Не ламати quiz → booking передачу product/extras/promo.
- Не радити у Smart Guide агресивну хімію без material/surface guard.
- Не блокувати public booking через недоступний address provider, якщо клієнт ввів валідну адресу вручну.
- Не показувати pending RETURN як active bonus на public booking.
- Не створювати public visual regressions (overflow/overlap/hidden CTA) під виглядом CSS-only правки.

# 31. Change record — v4.2.23

### ADDED

- **AI-ROLE-001 / AI-RULE-001…011** — нормативний operating contract для наступних AI/engineering змін: production baseline, QA branch, scope lock, full regression, deploy verification, VA HOME isolation і обов’язковий Source of Truth update.
- **REL-005** — System Spec Guard тепер перевіряє AI operating contracts як частину release gate.
- **ADDR-006** — admin booking має окреме редаговане поле `Під’їзд / орієнтир` так само, як public booking.

### CHANGED

- **ADDR-002/003/004** — repeat-customer restore розкладає legacy address на чисту route address + окремий entrance/landmark control; pickup при цьому не перемикається автоматично на delivery.
- **REL-002/005** — workflow явно запускає System Spec / AI contract gate до build; checkout history доступна guard-у для behavioral diff.

### FIXED

- **PWA-003 / ADDR-006** — виправлено GitHub Actions regression `mobile-390: repeat customer restores editable route address plus separate entrance/comment while pickup remains selected`.
- **QA-001** — прибрано Python `SyntaxWarning` у PWA fixture для regex `\D`.
- **QA-002** — legacy v4.1.34 address regression оновлено під погоджену архітектуру окремого `Під’їзд / орієнтир`, без послаблення route-address перевірки.
- **QA-003** — v4.2.22 address contract оновлено під ту саму погоджену архітектуру: clean route address зберігається окремо, access detail відновлюється у власному UI-контролі та при save переходить у booking comment.

### PRESERVED

- **RET-001…007** — RETURN pending → activated → used не змінюється.
- **DEL-001…006 / FIN-001…007** — доставка й окупність не змінюються цим fix.
- **PUBADDR-001…004** — public address UX і manual fallback не змінюються.
- **PUSH-001…003** — push не змінюється.
- **AI-RULE-010** — VA HOME objects у Supabase не змінюються.

### TESTS

- `scripts/test-v4-2-23-system-spec-pwa-guard.mjs`;
- `scripts/pwa_visual_qa.py` — exact repeat-customer address regression;
- `npm run check`;
- повний browser aggregate workflow перед production merge;
- responsive widths 320 / 390 / 430 / 1024 / 1280 / 1440 / 1648.



# 32. Change record — v4.2.24

### ADDED

- **DEL-011** — локальна точна адреса зберігає реальний one-way route від бази навіть при фіксованому локальному тарифі 250 грн.
- **DEL-012** — у фінансах є керований backfill останніх доставок без distance; зберігаються тільки точні house-level маршрути.
- **DEL-013** — legacy delivery address перед backfill очищається від під’їзду/орієнтира/коментаря та повторно шукається через кілька нормалізованих варіантів; приблизні street-only координати як і раніше не записуються.
- **DEL-014** — production `vacleaner-admin-data-v1` підтримує authenticated `save_delivery_route`; backfill не вважається успішним, доки route snapshot реально не записаний у booking extras.
- **DEL-015** — після вибору локальної адреси UI завжди явно підтверджує модель доставки «до під’їзду» і можливість додати орієнтир; розрахунок route distance для аналітики не може прибирати це пояснення.
- **RET-001/004 coherence** — production `vacleaner-campaigns-v1` синхронізовано з source, щоб pending RETURN був видимий менеджеру до ручної активації.

### CHANGED

- **ADDR-007** — адреса редагується один раз у кроці «Клієнт»; крок «Видача та оплата» більше не дублює повний текст адреси.
- **DEL-002/011** — локальна адреса без тексту `Полтава,` все одно отримує локальний тариф, якщо це звичайна адреса вулиці/будинку.
- **UI-008** — блоки «Окупність техніки» і «Доставка по факту» переведені з nested tiles у compact rows / separators.
- **SET-003/004** — Налаштування переведені на 5 task-focused вкладок; активний сценарій показується один, profitability доставки перенесена тільки у Finance, а input-групи стали compact rows/table замість стіни cards.
- **UI-006** — Finance dashboard більше не розтягує сусідні блоки до однакової висоти й не створює великі порожні площі.

### ADDED / HARDENED

- **QA-004** — перед передачею ZIP запускається локальний `npm run qa:full`; release candidate не видається, якщо summary містить хоча б один failure.
- **QA-005** — локальний `qa:full` і GitHub Browser/Static gates повинні використовувати той самий перелік regression/browser suites; browser QA завжди завершує всі suites і лише потім агрегує failures.
- **PWA-004** — keyboard mode зберігає один і той самий fixed bottom-nav node: `opacity:0 + pointer-events:none + offscreen transform`, без `display:none`, `visibility:hidden` або DOM recreation.
- **ADDR-008** — крок «Видача та оплата» не друкує адресу вдруге; він показує тариф і route action, які використовують єдину адресу з кроку «Клієнт».

### FIXED

- **SET-005 / PWA-002** — збереження стартової вартості техніки більше не повертає сирий `nothing_to_save`: production `vacleaner-settings` синхронізований із source, totals рахуються одразу під час вводу, а клавіатура прибирає bottom nav з робочої області.
- RETURN для клієнта з доставленим SMS більше не зникає через відставання deployed campaign function від GitHub source.
- локальний booking більше не показує `0,0 км за межами Полтави` та порожній тариф для адреси типу `Бульвар Богдана Хмельницького 12а`.
- локальний autocomplete більше не записує `routeKm = 0` лише тому, що тариф фіксований.

### PRESERVED

- тариф локальної зони 250 грн не змінюється.
- RETURN лишається `pending → activated → used`; SMS delivered саме по собі не активує −10%.
- **FIN-004…010** — формули окупності й bundle allocation не змінюються цим visual/delivery fix.
- public booking, quiz, referral, push та VA HOME objects не змінюються.

### TESTS

- `scripts/test-v4-2-24-finance-delivery-return.mjs` — RETURN/delivery/finance/settings tab contracts, legacy-route normalization і backfill persistence;
- `scripts/pwa_visual_qa.py` — усі 5 settings tabs на mobile/PWA;
- `scripts/final_desktop_visual_qa.py` — усі 5 settings tabs на desktop;
- `npm run check`;
- `npm run check:backend`;
- `node --check assets/admin-v250.js`;
- `node --check assets/address-autocomplete.js`;
- full browser/PWA aggregate in QA branch before production merge.

# 33. Change record — v4.2.25

### ADDED

- Окремий тип пального для кожного міського авто: `petrol` для авто Вадима та `lpg` для авто дружини.
- Окреме поле «Під’їзд / орієнтир» у картці клієнта; воно не потрапляє в Google Maps route query.

### CHANGED

- Метрика доставки підписана як повний пробіг і показує розрахунок `відстань в один бік × 4`.
- Середні операційні витрати в деталях бронювання показують суму витрат і кількість завершених оренд, з яких отримано середнє.

### FIXED

- **UI-009** — глобальний пошук використовує тільки shell page heading; другий заголовок «Пошук» усередині результатів заборонений.
- **CRM-008** — збережені Instagram і preferred contact не губляться під час побудови картки клієнта з профілю та історії бронювань; після save UI повторно читає серверний стан.
- **ADDR-009** — картка клієнта й admin booking мають два окремі значення: route-safe «Адреса доставки» та необов’язковий «Під’їзд / орієнтир». У route calculation передається лише адреса будинку.
- **AUDIT-001** — блок «Історія бронювання» має реальний authenticated loader, empty/error/retry states і не може назавжди залишатися у стані «Завантажуємо історію…».
- **DEL-016** — кожен профіль авто зберігає fuel type. Твоє авто рахується за ціною А-95, авто дружини — за ціною LPG; спільна ціна бензину для обох авто заборонена.
- **DEL-017** — `Середній повний пробіг` прямо показує джерело формули: середня one-way route distance × 4.
- **FIN-011** — у booking margin показується база середніх операційних витрат: сума операційних витрат / кількість завершених оренд за останні 30 днів.
- **REF-008** — готовий текст referral-повідомлення видимий одразу; менеджер не повинен шукати його в закритому details-блоці.

### PRESERVED

- Тариф доставки, джерело маршруту, останні 15 завершених доставок і правило відсутності умовних кілометрів не змінені.
- Старі доставки без збереженого маршруту беруть участь тільки в кількості та середній отриманій ціні, але не у пробігу, пальному чи маржі.

### TESTS

- `scripts/test-v4-2-25-admin-qa-repair.mjs`;
- static, build, browser, desktop and PWA QA gates before release ZIP.

# 34. Change record — v4.2.26

### ADDED

- Окремий regression-контракт для desktop-grid кроку «Клієнт» у формі бронювання.

### CHANGED

- Паспортний блок і картка повторного клієнта завжди займають повну ширину двоколонкової форми.

### FIXED

- **UI-010** — прибрана «шахматна дошка», коли паспорт відображався праворуч, а картка повторного клієнта нижче ліворуч із великими порожніми зонами.

### PRESERVED

- На мобільному форма лишається одноколонковою; порядок полів і бізнес-логіка бронювання не змінені.

### TESTS

- `scripts/test-v4-2-26-booking-grid.mjs`;
- повний static/build regression перед передачею ZIP.

# 35. Change record — v4.2.27

### ADDED

- `vacleaner_customers.address_detail` — актуальний під’їзд / поверх / домофон / орієнтир клієнта.
- `vacleaner_bookings.fulfillment_address_detail` — snapshot уточнення адреси конкретного бронювання.
- Data migration для безпечного розділення старих склеєних адрес клієнтів і бронювань.

### CHANGED

- Canonical address storage більше не використовує composed string `адреса · під’їзд`; route address і courier detail мають окремі колонки та окремі API fields.

### FIXED

- **ADDR-010** — сайт, admin booking і картка клієнта більше не склеюють два поля перед збереженням.
- **ADDR-011** — під’їзд не копіюється в `customer_comment`; коментар клієнта зберігає тільки побажання клієнта.
- **ADDR-012** — повторний клієнт отримує два окремі редаговані значення з профілю або останньої доставки.
- **ADDR-013** — legacy-адреси на кшталт `Юрія Тимошенка 8, 7 під’їзд` і `18/12 під’їзд 3` розділяються без пошкодження номера будинку; історичний placeholder залишається без вигаданого маршруту.

### PRESERVED

- Google Maps, autocomplete і delivery quote отримують лише `fulfillment_address`.
- Крок «Видача та оплата» не дублює два input; він показує summary і route action.

### TESTS

- `scripts/test-v4-2-27-address-separation.mjs`;
- static/build regression та browser/PWA gates перед production merge.
# 36. Change record — v4.2.28

### ADDED

- **REF-009** — окремий contract для актуального CRM-каналу, видимого referral-тексту та геометрії referral modal.
- `scripts/test-v4-2-28-referral-modal.mjs` для захисту contact priority, primary CTA, always-visible message і dialog width.

### CHANGED

- Referral modal тепер бере Instagram / Telegram / preferred channel з актуального customer profile з безпечним fallback, не дозволяючи порожньому snapshot затерти непорожній контакт.
- Якщо основний канал клієнта — Instagram, Instagram стає першим primary CTA; Telegram лишається другим доступним каналом.
- Готовий текст повідомлення перенесений вище історії та завжди показується відкритим разом із кнопкою `Скопіювати текст`.
- Desktop dialog піджато до реальної ширини referral-контенту; порожня права зона прибрана.

### FIXED

- **REF-005/009** — клієнт із збереженим Instagram і preferred contact `instagram` більше не отримує Telegram як єдиний/основний CTA через порожнє поле в іншому snapshot.
- **REF-008/009** — текст повідомлення більше не виглядає як порожній або прихований нижній блок.
- **UI-004/006** — referral modal більше не має широкої мертвої колонки праворуч від фактичного контенту.
- **QA-004 / ADDR-011** — canonical PWA regression більше не очікує під’їзд у `customerComment`; create payload перевіряється по окремих `deliveryAddressDetail` / `customerAddressDetail`, а route address лишається чистою.

### PRESERVED

- Друг отримує −100 грн, власник коду −150 грн після завершення оренди друга, reward lifetime 150 днів.
- Telegram fallback за номером телефону, двоетапне `Так, надіслано` та referral analytics не змінені.
- Public booking, доставка, фінанси, RETURN, Supabase schema/functions і VA HOME objects не змінюються.

### TESTS

- `scripts/test-v4-2-28-referral-modal.mjs`;
- `scripts/referral_admin_mobile_qa.py`;
- `scripts/referral_modal_visual_qa.py`;
- `scripts/pwa_visual_qa.py` — create payload перевіряє ADDR-011: clean route address + separate address detail + untouched customer comment;
- повний static/build/browser/PWA/responsive QA перед production merge.



# 37. Change record — v4.2.29

### ADDED

- **NAV-004** — parent/child navigation contract для booking detail, client card, referral modal і new-booking modal.
- **ADDR-014** — production migration/backfill gate для фізичного розділення старих address/detail.
- Регресійний тест v4.2.29 на navigation context, legacy address parser, referral preferred Instagram та delivery sample denominators.

### CHANGED

- **DEL-005** — delivery profitability sample збільшено з 15 до 30 останніх фактичних завершених доставок; різні метрики мають окремі прозорі знаменники.
- **REF-009** — preferred Instagram не демотується до Telegram лише через відсутній username; Instagram primary CTA відкриває Direct/inbox.
- Referral modal використовує двоколонкову desktop-композицію: action/status + готовий текст одночасно в першому екрані, history нижче.
- Client card нормалізує legacy combined address при показі й передає окремий address detail у наступні flow.

### FIXED

- **UI-001/008** — фінансові рядки в booking detail більше не роблять назви типу `Повернено клієнту` жирними; label regular/medium, сума має окремий акцент.
- **UI-001** — проведений повний typography audit адмінки: bookings, calendar, upcoming, equipment, clients, campaigns, finances, analytics, chemistry, settings, client/referral/finance modals. Службовий текст понад 700 weight заборонений browser regression-ом.
- Старі формати адрес на кшталт `Полтава, Полтавська 3 · 3 підʼїзд`, `Полтавська 3 - 3 під'їзд`, `2п`, `подъезд 1`, `6й підʼїзд` розкладаються на route-safe address + detail. Додатковий pass 2 добирає випадки, де після під’їзду вже був окремий `кв/поверх` detail; production gate = 0 address-рядків із залишеним маркером під’їзду.
- Referral для клієнта з `preferred_contact = instagram` більше не показує Telegram як primary тільки тому, що Instagram username порожній.
- `Доставка по факту` більше не створює враження, що 9 доставок = весь sample: показує до 30 фактичних доставок і окремо coverage по ціні/маршруту.
- Користувацьке закриття дочірньої modal/card повертає в попередню картку/бронювання.
- **BOOK-005** — stale/double issue submit більше не показує `invalid_transition`: перед записом UI оновлює статус, а повторний `issued → issued` на backend є idempotent success.

### PRESERVED

- Невідомі historical delivery fee / route distance не вигадуються.
- Route calculation отримує тільки чисту адресу будинку; entrance/detail не входить у Maps route.
- Referral reward −100/−150, 150 днів, двоетапне підтвердження send та analytics не змінюються.
- VA HOME objects у спільному Supabase project не змінюються.

### TESTS

- `scripts/test-v4-2-29-admin-context-data.mjs`;
- `scripts/referral_modal_visual_qa.py`;
- `scripts/admin_typography_qa.py`;
- `scripts/admin_context_navigation_qa.py`;
- `scripts/pwa_visual_qa.py`;
- full static/build/browser/PWA/responsive QA перед production merge.


# 38. Change record — v4.2.30

### ADDED

- **FUN-001** — public та admin create мають opaque `clientRequestId`; retry/double tap не створює друге бронювання; DB unique index є фінальним guard.
- **FUN-002** — immediate public push і cron reminder ділять atomic `public:new:<bookingId>` dispatch key.
- **FUN-003** — peer admin push `new/issued/completed` має `peer:<event>:<bookingId>` dedupe key.
- **FUN-004** — reminder state містить лише активні бронювання й не росте безмежно.
- **FUN-005** — rental extension не імпортує pricing/config/settlement із pinned GitHub commit; stamp синхронізує локальні модулі з admin v4.
- **FUN-006** — referral send confirmation має short-window server idempotency для однакового phone/kind/channel/reward.
- **FUN-007** — active backend regression перевіряє `vacleaner-admin-bookings-v4`; v1/v2/v3 — тільки explicit legacy/rollback fixtures.

### CHANGED

- `vadym = Passat CC`, `anna = Fiesta`; labels нормалізуються за stable IDs.
- Canonical default бензину = 83 грн/л, LPG = 45 грн/л.

### FIXED

- Double create/retry, duplicate public push, concurrent reminder/peer push, unbounded reminder state, stale runtime GitHub imports, dead 15-delivery calculator, wrong v3 logger in active v4.

### PRESERVED

- Delivery tariffs, 4-leg fuel model, referral −100/−150, RETURN, settlement, address model та VA HOME objects.

### TESTS

- `scripts/test-v4-2-30-function-hardening.mjs`;
- `scripts/test-delivery-settings.mjs`;
- full static/build/browser/PWA regression.

# 39. Change record — v4.2.31

### ADDED

- **DELIVERY-ROAD-001** — `route_km` для собівартості означає дорожню відстань від бази до клієнта в один бік, а не пряму геодезичну відстань.
- **DELIVERY-ROAD-002** — картка бронювання показує `До клієнта X км`, повний пробіг `X × 4`, окрему оцінку Passat CC / Fiesta та середнє пальне.
- **DELIVERY-ROAD-003** — Finance показує середню відстань до клієнта як основну метрику; повний пробіг показується окремим поясненням `×4`.
- **DELIVERY-ROAD-004** — legacy `city/local/estimate/admin_backfill` не беруть участі у паливній собівартості, доки не перераховані по дорожньому маршруту. `manual_map` вважається валідною вручну перевіреною відстанню.
- **DELIVERY-ROAD-005** — у Finance Passat CC і Fiesta показуються окремими повноширинними рядками: назва/тип пального → `Пальне / доставка` → `Залишається після пального`; число та пояснення не злипаються, службові підписи regular/medium, суми мають стриманий акцент.
- **DELIVERY-ROAD-006** — технічні назви полів (`completed_at`, `route distance`) не показуються в інтерфейсі; користувацький текст пояснює `відстань до клієнта`, `повний пробіг ×4` і кількість маршрутів людською мовою.
- **QA-ROUTE-001** — new-booking request UUID має fallback для browser/CI context без `crypto.randomUUID()`, щоб modal не падав до рендеру.

### CHANGED

- `vacleaner-address-v1` використовує OSRM road route і всередині локальної зони Полтави; `road_city` відрізняється від старого `city`, який був прямою відстанню.
- Delivery vehicle cards у Finance на wide desktop йдуть окремими повноширинними рядками, без стиснення Passat CC / Fiesta в дві вузькі колонки.
- Технічні `completed_at` та `route distance` прибрані з користувацького тексту адмінки.
- Старі/відсутні маршрути можна перерахувати кнопкою; неоднозначні історичні адреси не підміняються вигаданими кілометрами.

### FIXED

- Занижена собівартість доставки через Haversine/straight-line `city` distance.
- `Пальне доставки: Не розраховано` для актуальної доставки з нормальною адресою: detail запускає автоматичне збереження дорожнього маршруту.
- Browser aggregate fail, де `#bookingForm` не відкривався через unavailable `crypto.randomUUID`.
- Navigation QA отримав deterministic wait на повернення parent detail після modal RAF.

### PRESERVED

- Формула поїздки = `відстань до клієнта × 4`: відвезти → назад → забрати → назад.
- Passat CC = А-95, 11 л/100 км місто; Fiesta = LPG, 10 л/100 км місто; траса = 7 л/100 км.
- Delivery fee, referral, settlement, promo/RETURN, address-detail separation та VA HOME objects не змінюються.

### TESTS

- `scripts/test-v4-2-31-delivery-road-truth.mjs`;
- `scripts/admin_context_navigation_qa.py`;
- `scripts/pwa_v424_focus_qa.py`;
- `scripts/glass_v4_qa.py`;
- `scripts/desktop_density_qa.py`;
- full static/build/browser/PWA regression + pre-commit visual screenshot/scenario audit before the single production commit.



# 40. Change record — v4.2.32

### ADDED

- **TYPO-010** — повний semantic typography contract для всієї адмінки: body/helper, labels/status, controls, values, section headings, page/modal headings мають окремі weight bands.
- **TYPO-011** — client loyalty header має окремі `level / completed rentals / discount` елементи замість одного суцільного meta-рядка.
- `scripts/test-v4-2-32-admin-typography.mjs` + розширений browser typography audit.

### CHANGED

- Загальний `strong/b` у admin shell знижено до 560; статуси, pills, field labels, secondary buttons і службові metadata — до 480–500.
- `Regular / VIP`, кількість завершених оренд та базова знижка в картці клієнта отримали окрему ієрархію, щоб важлива loyalty-інформація не губилась серед полів.
- `Основний канал` і `Під’їзд / поверх / домофон / орієнтир` в client card стали спокійнішими labels із чітким відривом від value/control.
- Booking settlement/deposit pills розділяють label і суму: текст regular/medium, сума semibold.

### FIXED

- `Видана`, `Попередньо повернути`, `Залоговий платіж … · отримано` та подібні operational labels більше не виглядають як однаково жирні CTA/headings.
- Прибрано blanket-bold ефект у bookings, calendar, upcoming, equipment, clients, campaigns, finances, analytics, chemistry, settings та client/referral/finance modals.

### PRESERVED

- Ключові суми, KPI, selected/primary actions і заголовки залишаються достатньо акцентними.
- Бізнес-логіка, delivery road-distance, referral, promo/RETURN, settlement formulas, Supabase schema/functions та VA HOME objects не змінюються.

### TESTS

- `scripts/test-v4-2-32-admin-typography.mjs`;
- `scripts/admin_typography_qa.py`;
- full static/build/browser/PWA regression + pre-commit visual screenshot/scenario audit before the single production commit.

# 41. Change record — v4.2.33

### ADDED

- **CLIENT-007** — desktop client card має окремий geometry contract: modal і внутрішній CRM-контент центровані, три wide-screen колонки незалежні по вертикалі.
- `scripts/test-v4-2-33-client-geometry.mjs`.
- Browser typography QA додатково перевіряє center offset client modal/grid на wide desktop.

### CHANGED

- На ≥1221 px секції client card згруповані у три незалежні вертикальні колонки: `Контакти + Приведи друга`, `Документ + Що робити далі`, `Історія + Бонуси + SMS`.
- Прихований scrollbar більше не резервує односторонній gutter у client editor.
- Mobile booking card ущільнена приблизно на 25–30 px за рахунок вертикальних paddings/flags/actions без зміни бізнес-логіки.

### FIXED

- Client card більше не виглядає зміщеною вліво на wide desktop, коли права history-колонка коротша за контакти/документ.
- GitHub `test:pwa` viewport-height regression для stacked booking card на 320/390 px.

### PRESERVED

- Typography hierarchy v4.2.32.
- Client data, referral, document privacy, history, promo/SMS logic.
- Delivery road-distance, settlement, promo/RETURN, Supabase functions/schema та VA HOME objects.

### TESTS

- `scripts/test-v4-2-33-client-geometry.mjs`;
- `scripts/admin_typography_qa.py`;
- `scripts/pwa_visual_qa.py`;
- full static/build/browser/PWA regression + pre-commit visual screenshot/scenario audit before the single production commit.



# 42. Change record — v4.2.34

### ADDED

- **PWA-007** — edge-to-edge standalone shell: контент проходить під fixed Liquid Glass search лише після скролу і продовжується під floating bottom navigation до фізичних країв viewport.
- `supabase/migrations/20260830164500_vacleaner_referral_phone_check_v4234.sql` — canonical phone validation для referral message journal без двозначного backslash escaping.
- `scripts/test-v4-2-34-pwa-referral-slots.mjs` — regression для PWA shell, settings time slots і referral confirmation.

### CHANGED

- **REL-001/002/003 + AI-RULE-004/007/012** — окрема QA-гілка більше не є обов’язковою. Робота й перевірки виконуються локально в release candidate; після кожного fix запускається targeted QA, а перед одним production commit — повний regression/browser/PWA/responsive gate, visual screenshot audit, user-flow/backend state і changed-file scope audit.
- Visual pre-commit audit тепер обов’язково генерує й **переглядає** контрольні скріншоти 320 / 390 / 430 / 768 / 1440; transient visual/test artifacts не входять у release ZIP.
- Standalone `.main` більше не резервує окремий чорний сектор над bottom navigation; safe-area доступність забезпечується scroll padding/content padding, а не обрізанням scroll surface.
- У referral flow після відкриття Instagram/Telegram confirmation control показує `□ Так, надіслано`; після успішного журналювання — `✓ Надіслано`.
- `referral_mark_sent` спочатку фіксує durable journal event, потім синхронізує customer/reward state; retry по вже існуючому event повторно доводить state без дубля журналу.
- Mobile settings time-slot editor використовує дві рівні колонки `З / До` замість пізнього чотириколонкового override, який стискав поле `З` до іконки.

### FIXED

- Чорний сектор під floating PWA navigation, внесений v4.2.22 правилом `pwa-standalone .main { bottom: calc(var(--mobile-nav-shell) + 8px) }`.
- Відсутність scroll-under-search ефекту у standalone PWA при fixed Liquid Glass top search.
- Валідні українські телефони `+380XXXXXXXXX` більше не відхиляються `vacleaner_referral_messages_phone_check`; помилка проявлялась як `Сервіс тимчасово недоступний` після `Так, надіслано`.
- Кривий mobile visual часових слотів у Settings, де перший time control міг схлопнутися до вузької іконки.

### PRESERVED

- Safe-area clearance для Dynamic Island / Home Indicator та keyboard-open behavior.
- PWA booking-card density v4.2.33 і 320/390/430 viewport contract.
- Referral reward: друг −100 грн на першу оренду, власник коду −150 грн після завершення; preferred channel та Instagram/Telegram routing.
- Referral send dedupe, booking idempotency, push dedupe, status flow, delivery/finance logic, VA HOME isolation.

### TESTS

- `scripts/test-v4-2-34-pwa-referral-slots.mjs`;
- `scripts/test-v4-2-22-admin-truth-ux.mjs` updated from obsolete reserve-above-nav assertion to edge-to-edge contract;
- referral UX + baseline compatibility regression;
- full static/build/browser/PWA regression + pre-commit visual screenshot/scenario audit before the single production commit.

# 43. Change record — v4.2.35

### ADDED

- `scripts/test-v4-2-35-finance-pwa.mjs` — static guard for desktop finance badge geometry and the direct PWA list/trailing-space QA contract.
- Wide-desktop browser assertions in `scripts/final_desktop_visual_qa.py` for compact deposit/margin information-block geometry.

### CHANGED

- Booking finance badges use one restrained rounded-rectangle language on desktop: settlement, deposit and preliminary margin are compact information blocks instead of oversized capsules.
- `test:pwa` no longer infers list density from the whole `.main.scrollHeight`; it validates the real `.booking-list` height from rendered cards + row gaps and separately verifies that the only trailing space is the intentional PWA safe-area padding.

### FIXED

- Desktop `Залоговий платіж` no longer renders as a large oval/capsule in the booking card. Amount is right-aligned, state remains secondary, and mobile geometry stays unchanged.
- GitHub Browser QA false-negative on `mobile-320: active booking list height follows the number of visible cards`, caused by font/layout metric drift of a few pixels around an indirect hard-coded whole-page threshold.

### PRESERVED

- v4.2.34 edge-to-edge PWA shell: initial content starts below search, scrolled content passes behind it, bottom content continues behind floating navigation.
- Referral confirmation/retry-safe journal, time-slot geometry, booking business logic, delivery/finance formulas, VA HOME isolation and all Supabase contracts.
- Pre-commit rule: targeted QA after each fix, then full static/build/browser/PWA/responsive regression plus reviewed visual screenshots and user-flow/backend checks before the single production commit.

### TESTS

- `scripts/test-v4-2-35-finance-pwa.mjs`;
- `scripts/pwa_visual_qa.py` direct list/trailing-space geometry;
- `scripts/final_desktop_visual_qa.py` finance badge geometry on wide desktop;
- full static/build/browser/PWA regression + reviewed screenshot audit before commit.



# 44. Change record — v4.2.36

### ADDED

- **ADDR-014** — legacy access-only comments such as `7 під’їзд` are treated as delivery access detail, never as a customer comment. Booking detail renders the access detail inside the delivery card under `Під’їзд / поверх / домофон / орієнтир`.
- `supabase/migrations/20260830154000_vacleaner_move_entrance_comment_v4236.sql` — conservative one-time backfill for delivery bookings where a pure entrance marker was stored in `customer_comment` and `fulfillment_address_detail` was empty.
- **REF-UI-006** — referral send state is visible next to the send controls: `○ Ще не надіслано` → `□ Підтвердіть відправку` → `✓ Надіслано · канал · час`.
- **REF-UI-007** — in installed iOS PWA, Instagram opens through the native `instagram://` app link without navigating VAcleaner into a blank browser sheet. The referral modal stays in the PWA and returns to the `□ Так, надіслано` confirmation state. Web/desktop keeps the regular Instagram URL.
- **SEARCH-UI-003** — global-search result rows are navigation lines, not glowing cards: desktop hover must not inherit the generic button halo, outline or horizontal movement; only a restrained surface tint is allowed.
- `scripts/test-v4-2-36-address-finance-referral.mjs`.

### CHANGED

- Mobile booking finance keeps settlement and deposit side by side when there is enough width, but deposit content is now an internal two-column information grid: label + nowrap amount, state on its own row. Words and `1 500 грн` may not split character-by-character.
- Referral status is duplicated at the action point so it remains visible even when the modal header is sticky and the scroll area is below the top summary.
- Booking edit/process payloads use the canonical access-detail fallback, preventing a legacy entrance-only comment from being saved back into `customerComment`.

### FIXED

- `7 під’їзд` no longer appears under `Коментар клієнта`; the affected production booking `VAC-260829-4489C` and matching customer profile were migrated to `fulfillment_address_detail` / `address_detail`.
- Mobile `Залоговий платіж` no longer breaks `Залоговий`, `1 500 грн` or the state into narrow character fragments.
- Referral modal no longer makes the manager hunt for the send checkmark after scrolling: confirmation/status is shown directly in the send block.
- Returning from Instagram no longer leaves an empty white browser sheet in front of the installed PWA; VAcleaner remains the preserved app surface.
- Global search no longer draws a bright rectangular halo/outline around result rows on pointer hover.

### PRESERVED

- Genuine customer comments remain untouched. The migration only moves a strict entrance-only value when booking detail is empty.
- Referral durable journal/dedupe and reward logic remain unchanged.
- v4.2.34 edge-to-edge PWA shell, v4.2.35 PWA list QA stability, delivery/finance formulas, status flow and VA HOME isolation remain unchanged.

### TESTS

- `scripts/test-v4-2-36-address-finance-referral.mjs`;
- full static/build/browser/PWA regression;
- reviewed 320/390/430 mobile screenshots for booking finance and referral action state;
- reviewed desktop global-search hover state and iOS standalone Instagram-launch contract;
- production DB verification for the migrated booking/customer.


# 45. Change record — v4.2.37

### ADDED

- **NAV-005 — exact return context.** Overlay routes preserve the full parent chain, not only the immediately visible entity. Canonical deep route: `Пошук → бронювання → клієнт → нова оренда/referral → назад → клієнт → бронювання → той самий пошук`.
- **SEARCH-004 — search snapshot.** Global search stores query, source view and `.main` scroll before opening booking/client/expense overlays. Closing the overlay restores the exact query and position instead of dropping the manager into `Бронювання`.
- Campaign search navigation gets an explicit `← До пошуку «…»` return control because campaign rows are full-page destinations rather than overlays.
- Mobile Settings tab rail exposes left/right overflow with a subtle fade cue and automatically reveals the active tab.
- `scripts/test-v4-2-37-admin-ux-polish.mjs` — static guard for deep navigation, search restore, calm hover and safe Instagram launch.

### CHANGED

- Client → booking routes now carry the original client options/parent context, so a booking opened from a client card can return to that card without losing the earlier booking/search parent.
- Saving a client card refreshes data without replacing the underlying route with a hard-coded Clients view; the same parent context remains available after save.
- Instagram contact actions in client card and booking processing use the same iOS standalone app-link launcher as referral, preventing VAcleaner from navigating into an empty browser sheet.
- Desktop hover language is intentionally calm: data rows/cards no longer move by `translateX/translateY`; secondary buttons use a restrained surface/border response; primary gold/green actions keep only a light depth cue.

### FIXED

- Global search `результат → detail → Назад` no longer clears the query or resets the manager to the default bookings list.
- Deep overlay routes no longer lose their grandparent context after `client → booking/new booking/referral → back`.
- Client-row chevrons and booking/upcoming cards no longer physically jump on pointer hover.
- Generic Glass button hover no longer adds a bright halo to every secondary control.
- Settings on 390px PWA no longer hides the existence of `Сповіщення / Система` with no visual affordance.

### UX CONTRACT

- `hover` may change surface/border/brightness, but must not reflow or translate information cards, list rows, search results or secondary controls.
- Every `×`, backdrop, `Escape` and explicit `← Назад` in a nested overlay moves back exactly one user-visible context unless a successful save/confirm action intentionally completes the flow.
- Global search is treated as a working context, not a temporary filter. Opening an overlay from search must be reversible without typing the query again.
- Installed iPhone PWA must keep VAcleaner as the preserved app surface when opening external Instagram actions.

### PRESERVED

- v4.2.36 address separation, referral sent-state and iOS Instagram referral launch remain intact.
- v4.2.35 finance badge geometry and direct PWA list-density contract remain intact.
- v4.2.34 edge-to-edge PWA shell, keyboard safe-area behavior, delivery/finance formulas, status flow, referral reward logic and VA HOME isolation remain unchanged.

### TESTS

- `scripts/test-v4-2-37-admin-ux-polish.mjs`;
- extended `scripts/admin_context_navigation_qa.py` with exact search restore and deep nested return route;
- `scripts/v4_2_37_route_smoke_qa.py` — fast real-browser breadcrumb smoke on 390px standalone PWA and 1440px desktop;
- full static/build/browser/PWA regression;
- reviewed interaction screenshots on desktop and 320/390/430 PWA before release ZIP.

## 45.6 PWA update prompt must never interrupt an operation

- Availability of a new service-worker build is secondary to the manager's current task.
- On mobile root views the update prompt sits **above** the floating navigation rather than on top of it.
- While any admin modal, booking detail layer, or software keyboard is active, the prompt is temporarily non-visible and non-interactive. It may reappear after the active task closes.
- An update prompt must never cover `Скасувати`, `Назад`, save/confirm actions, the iPhone Home Indicator clearance, or steal a tap from the current workflow.
- Regression coverage belongs to both the static v4.2.37 contract and real-browser route smoke.
- A nested client card uses an explicit `←` header control with the parent route in its accessible label. The unchanged mobile client card still does not waste height on a permanent footer.



# 46. Change record — v4.2.38

### ADDED
- Production history now has an auditable source-of-truth note for completed historical deliveries that used the confirmed 250 грн delivery tariff.

### CHANGED
- `scripts/admin_context_navigation_qa.py` no longer relies on a fixed 70 ms transition delay or positional `.chip:nth(...)` selection. It waits until the booking-detail shell is fully detached before interacting with the bookings list and targets the completed filter by `data-filter`.

### FIXED
- GitHub Browser QA flake where the hidden/closing `.detail-shell` could still intercept the click on the completed-bookings filter even though the navigation route itself was correct.
- Historical completed delivery records with missing `delivery_amount` were backfilled in production to the confirmed 250 грн tariff; the latest delivery profitability sample therefore uses 30/30 known prices and 29/30 matched price + road-route records.

### PRESERVED
- v4.2.37 context-navigation stability and 250 грн historical-delivery backfill remain unchanged.
- v4.2.37 deep route restoration, calm hover, iOS Instagram return flow, PWA safe-area behavior and all booking/client/referral business rules remain unchanged.

### TESTS
- `npm run test:admin-context-navigation` must pass with the detail shell fully detached before list interaction.
- `npm run test:v4.2.37-route-smoke` remains the canonical fast deep-route regression for PWA 390px and desktop 1440px.
- `npm run qa:static` and the canonical GitHub Browser QA aggregate remain release gates.


# 47. Change record — v4.2.39

### ADDED
- **UI-CONS-001 — shared admin period selector.** Analytics and Finance use one renderer for `7 днів / 30 днів / Місяць / Рік / Увесь час`, so identical controls cannot drift into different layouts.
- `scripts/admin_control_consistency_qa.py` compares the period controls across PWA and desktop viewports, including labels, height, radius and overflow.
- `scripts/test-v4-2-39-admin-control-consistency.mjs` guards the shared renderer and responsive geometry.

### CHANGED
- On PWA, the five period controls use one 3-column responsive grid in both Analytics and Finance; every visible period control keeps at least a 44 px touch target.
- On 1024–1320 px desktop, Analytics moves the shared period selector onto a full-width row before it can squeeze or overflow.

### FIXED
- Finance and Analytics no longer show visibly different `7 днів / 30 днів / ...` button geometry on iPhone.
- Analytics no longer creates horizontal overflow at 1024/1280 px when the title copy and five period buttons compete for the same toolbar row.

### PRESERVED
- v4.2.38 context-navigation stability and 250 грн historical-delivery backfill remain unchanged.
- v4.2.37 deep route restoration, calm hover, iOS Instagram return flow, PWA safe-area behavior and all booking/client/referral business rules remain unchanged.

### TESTS
- `npm run test:v4.2.39-admin-control-consistency`;
- `npm run test:admin-control-consistency` (94 geometry/style assertions across 390 / 430 / 1024 / 1280 / 1440);
- `npm run test:admin-control-consistency`;
- `npm run test:analytics-visual`;
- full static/build regression and canonical Browser QA remain release gates.

# 48. Change record — v4.2.40

### ADDED
- **PUBLIC-BOOK-UX-001 — progressive contact disclosure.** Public booking keeps only ПІБ + телефон on the default contact surface. Telegram / Instagram are hidden inside one optional `Зручніше в месенджері?` disclosure and appear only after a deliberate tap. Empty messenger input always falls back to phone; CRM fields remain supported in payloads.
- **RETURN-GIFT-001 — one Story reward policy in public booking and return flow.** At return, the manager can record the same reward promised on the website: Puzzi below 1 000 грн → 2 free Puzzi portions; Puzzi from 1 000 грн → choice of VA HOME 50 ml diffuser or 2 free Puzzi portions; non-Puzzi from 1 000 грн → VA HOME 50 ml diffuser; HOME RESET → 2 Puzzi portions because its diffuser is already included.
- **CLIENT-GEO-008 — mobile client card owns the full viewport.** On <=900 px no later tablet rule may reapply `calc(100vw - 28px)` to the client modal. Client content, quick actions, KPI and sections share one full-width content axis with symmetric safe-area padding.
- **BOOK-ACTIONS-008 — action rows consume their container.** Mobile booking-card action groups prioritize the current task: primary action spans full width; common secondary actions fill the next row; corrective/destructive actions are collapsed under `Ще`. Completed cards keep the two visible secondary actions 50/50 with no empty grid cell.
- **BOOK-FIN-009 — settlement stack.** Mobile completed-booking finance renders the deposit information block first and the refund/due block immediately underneath, both full width with the same geometry.
- `scripts/test-v4-2-40-booking-return-ux.mjs` protects the new UX/business contracts.
- **UI-CONS-002 — geometry-level consistency guard.** `scripts/admin_control_consistency_qa.py` now compares exact widths, relative x positions, parent fill, grid columns, gaps, radius, font size, border, background and active state across Finance and Analytics — not only labels/height/overflow.

### CHANGED
- Public local-address confirmation no longer exposes internal route distance from the VAcleaner base. For Полтава / Розсошенці / Щербані / Горбанівка the customer sees only successful address recognition, delivery-to-entrance context and the configured local tariff. Route km is still resolved and stored for internal logistics, fuel and margin analytics.
- Admin new/edit booking keeps Telegram, Instagram and preferred channel as CRM data, but moves them into `Додатковий канал зв’язку` progressive disclosure. The block automatically opens when an existing/repeat client actually has messenger data.
- Return finance now persists `extras.gifts.story` together with the finance calculation. A diffuser choice never reduces Puzzi chemistry; only `chemistry2` activates the two-free-portions calculation.
- Mobile finance status blocks use one full-width visual language instead of unrelated green/blue blocks of different widths.
- Finance period controls no longer inherit the old `justify-content: space-between` geometry. Up to 1320 px Finance and Analytics now resolve the same shared full-row grid; on phone both use the same 3-column wrap and on 901–1320 px the same 5-column row.

### FIXED
- Completed booking cards no longer leave a blank third action column beside `Приведи друга` and `Виправити статус`.
- The mobile client card no longer shifts left with a black gutter on the right due to the later <=1220 px modal-width rule overriding the full-screen phone contract.
- Client-facing address assistance no longer says `Локальний тариф; маршрут від бази 7,5 км`.
- Closing an eligible 1 000+ Puzzi rental no longer offers only the chemistry checkbox when the public booking promise is diffuser-or-chemistry choice.
- Finance no longer compresses the shared period selector to ~247 px while Analytics fills the row; the parent-context rule that caused that visual drift is neutralized.

### UX CONTRACT
- Public booking collects only data needed to complete the current task by default. Optional messenger channels are collapsed by default, not displayed as permanent fields or a permanent three-way selector.
- Internal operational data (route km, source diagnostics, margin inputs) must stay out of customer-facing copy unless the value changes the customer's decision or price.
- Repeated controls with the same role must share width, alignment, spacing, radius and responsive behavior; passing overflow tests is not sufficient when visual geometry is inconsistent.
- Mobile action groups may not leave accidental empty grid cells. Rare corrective/destructive actions must not compete visually with `Видати`, `Прийняти повернення`, `Розрахунок` or `Продовжити` and may live under one explicit `Ще` disclosure.

### PRESERVED
- Telegram and Instagram remain stored CRM attributes and remain editable in the full client card for referral/follow-up workflows.
- Delivery route km remains available to admin analytics; only its client-facing disclosure is removed for the fixed local tariff zone.
- Existing v4.2.39 shared Finance/Analytics period renderer, v4.2.37 navigation stack, referral journal, booking status flow, deposit formulas, delivery pricing and VA HOME isolation remain unchanged.


### CI HARDENING — wide desktop period controls
- On desktop widths >=1321 px Analytics and Finance must not rely on intrinsic text width for the shared period selector. The control rail is a deterministic 500 px, five-equal-column grid in both contexts, aligned to the right.
- This prevents browser/font-metric differences from changing the container width or relative button x-positions at 1440 px while preserving the full-row layouts on 901–1320 px and the 3-column PWA layout on <=900 px.
- `test:admin-control-consistency` remains a release-blocking browser gate; a 30/31 Browser QA result is **not** releasable even if static/build is green.

### TESTS
- `npm run test:v4.2.40-booking-return-ux`;
- `npm run test:booking-gifts`;
- `npm run test:v4.2.36-address-finance-referral`;
- `npm run test:v4.2.39-admin-control-consistency`;
- `npm run test:admin-control-consistency` (94 geometry/style assertions across 390 / 430 / 1024 / 1280 / 1440);
- full `npm run qa:static`, build and canonical Browser/PWA QA remain release gates.

# 49. Change record — v4.2.41

### ADDED
- **ADDR-RESILIENCE-001 — autocomplete assists, never blocks conversion.** A valid manual `street + house number` remains submit-able when OpenStreetMap/Photon misses the exact building or the provider is unavailable.
- **PROMO-UX-002 — visible optional promo entry.** Step 04 uses one full-width `Є промокод? / Додати` disclosure with a >=50 px target instead of a low-contrast text link.

- **BOOKING-UX-024 — financial summary alignment.** У desktop summary рядок `Доставка` є фінансовим рядком: назва завжди зліва, фактична сума/статус завжди справа на одній осі з орендою, передоплатою та залоговим платежем. Суму не можна склеювати з label зліва.
- **STORY-GIFT-STATE-001 — one selected reward, one source of truth.** For eligible Puzzi rentals from 1 000 грн, `diffuser50` and `chemistry2` are mutually exclusive states across UI, estimate, create payload, draft restore and return finance.
- `scripts/test-v4-2-41-address-resilience.mjs` protects address fallback, promo visibility and Story gift state.

### CHANGED
- `vacleaner-address-v1` no longer stops after Photon returns any unrelated numbered building. Suggestions are filtered/ranked against the typed street and search also tries canonical `вулиця ...` / `провулок ...` Poltava variants.
- If the typed Poltava street is relevant but the exact building is absent, autocomplete can offer the user-entered building as a manual candidate without coordinates. Manual/approximate candidates are never marked verified and never become route/fuel facts.
- Plain local addresses without an explicit settlement prefix (`Решетилівська 39а`, `Перспективний 10`) are treated as Poltava for the fixed local tariff. Explicit settlement prefixes still win.
- Availability requests now carry the active Story gift choice; the booking backend estimate echoes `storyGiftChoice` and `storyChemistryFreePortions` so async recalculation cannot drift from the selected reward.
- Draft restore replays only the checked radio option. An unchecked radio no longer dispatches React `change`, which previously could select the last gift option while restoring state.

### FIXED
- Selecting `Аромадифузор VA HOME · 50 мл` no longer shows `2 порції безкоштовно` in the Puzzi chemistry row and no longer falls back to chemistry after returning to the previous booking step / restoring the draft.
- Only `chemistry2` activates the free-chemistry copy and finance calculation. Diffuser selection remains a diffuser through availability refresh, booking creation and admin return flow.
- The Story summary has an explicit `Оберіть подарунок` state before a choice is made instead of visually pretending one reward was already selected.
- Searches such as `Решетилівська 39а` no longer tempt the customer with neighbouring house numbers, and unrelated results for inputs such as `Перспективний 10` are filtered out.
- Address-provider failure or no exact match no longer prevents booking: the customer can finish with a valid manual address and the manager verifies it before prepayment.

### PRESERVED
- Address source remains OpenStreetMap through Photon; OSRM remains the road-route provider. No proprietary address database is introduced.
- Poltava / Розсошенці / Щербані / Горбанівка remain the configured 250 грн local-delivery zone; explicit other settlements remain on route/agreement pricing.
- Manual address fallback never invents coordinates or route kilometres; internal delivery analytics still accept only verified route data as fact.
- v4.2.40 contact disclosure, return-gift policy, deposit/settlement logic, Finance/Analytics geometry, client-card geometry and referral logic remain unchanged.

### TESTS
- `npm run test:v4.2.41-address-resilience`;
- `npm run test:booking-gifts`;
- `npm run test:booking-cta`;
- `npm run test:v4.2.40-booking-return-ux`;
- `npm run test:v4.1.52-manual-address-fallback`;
- `npm run test:v4.1.53-address-provider-repair`;
- `npm run test:v4.1.54-local-zone-correction`;
- full `npm run qa:static`, build and canonical Browser/PWA QA remain release gates.

## v4.2.41 CI repair — canonical gate integrity

- `rishennia/textile/index.html` є обов’язковим public route artifact і не може бути порожнім або втрачатися під час release preparation.
- Manual-address fallback лишається non-blocking: валідна вулиця + номер будинку дозволяють завершити бронювання без вибору autocomplete; менеджер перевіряє адресу й підтверджує тариф до передоплати.
- Якщо Photon знає вулицю, але не точний будинок, manual suggestion може зберігати введений номер без вигаданих координат; `approximateCoordinates` не використовується як факт маршруту.
- Public booking CSS не додає новий `!important` debt; delivery summary geometry має працювати через нормальну specificity.
- Release не є готовим при будь-якому fail у `qa:static` або `qa:browser`; локальний focused PASS не замінює canonical aggregate gate.



# 50. Change record — v4.2.42

### ADDED

- `PUBLIC-BOOK-UX-003` — promo visibility contract for the Contacts step.
- `scripts/test-v4-2-42-promo-visibility.mjs` protects promo geometry, copy, open state and CSS ownership.

### CHANGED

- `Є промокод?` is now a full-width secondary action instead of a low-contrast text link.
- The collapsed control shows a clear title, short explanatory copy and explicit `Додати +` action.
- Promo geometry is owned by `assets/public-booking.css`; the legacy hardening stylesheet no longer owns a conflicting second design.
- Public asset build is `4242`, forcing cache-bust for returning browsers.

### FIXED

- Fixed the production case where promo behavior existed but its intended visual treatment was effectively invisible/low-contrast.
- Opening the control keeps the existing promo input, validation, loyalty comparison and auto-prefill behavior unchanged.

### PRESERVED

- Promo remains visually secondary to the primary booking CTA so users without a code are not pushed out of the funnel searching for discounts.
- Existing campaign/RETURN/referral promo validation and backend pricing are unchanged.
- Public contact progressive disclosure (phone first, optional messenger) is unchanged.

### TESTS

- `npm run test:v4.2.42-promo-visibility`.
- `npm run qa:static` must remain fully green before release.


### Astra delivery resilience contract — 4437 successor (candidate, no release yet)

- Exact and neighbour road geometry use the same finite coordinates, origin/end snap (50 m), distance and full geometry checks. A provider/geometry failure cannot become an exact road price. Existing explicit estimate-only status remains non-binding.
- A failed or malformed settings response must leave an explanatory calculator state with retry and manager contact. A confirmed OFF policy still hides automatic zones; no obsolete tariff is displayed. Exact and neighbour requests have one 12-second UI deadline with a manager alternative after 3 seconds; edits supersede stale responses.
- Delivery calculator shows both cycle and one-leg price; an explicit action transfers only address text once through same-origin session storage, expires after five minutes, re-resolves the route with the booking server, and never carries a price, coordinates or address in a URL.
- For v2, delivery analytics publishes only current identity-matched server-confirmed pricing evidence; pending has no numeric amount. Legacy mode remains unchanged; no customer address or contact goes into analytics.
- Demo OSRM host permits non-commercial use and max 1 request/sec per its published terms. Serial neighbours are only local mitigation; production requires a permitted provider and shared quota policy (Astra item 06 remains HOLD). No Visicom activation pending licensing (item 07).

## UI-DELIVERY-CARD-001 — booking card delivery axis

У картці бронювання блок `Видача` читається як фінансово-операційний рядок: `Доставка` / `Самовивіз` зліва, сума доставки справа на тій самій горизонтальній осі. Адреса/маршрут іде окремим рядком нижче. Не склеювати `250 грн · адреса` в один текстовий span. На mobile сума повинна бути візуально вирівняна по правому краю так само послідовно, як ключові суми у фінансовому блоці.


# 51. Change record — v4.2.43

### ADDED
- **CRIT-QA-001 — screenshot-targeted regression.** A screenshot-driven fix is only considered verified when QA checks the exact component and surface shown by the user, not a visually similar component elsewhere. This release explicitly guards `admin booking card → booking-delivery`, `return finance → story gift persistence`, and `public booking contact → promo toggle`.
- `scripts/test-v4-2-43-critical-booking-fixes.mjs` protects the three exact-surface fixes as one release gate.

### CHANGED
- **CRIT-BOOK-001 — admin delivery row geometry.** In the mobile booking card, `Доставка` / `Самовивіз` and its amount are separate siblings on one left/right axis; route-safe address is a separate row underneath. `250 грн · адреса` is no longer one text node.
- **CRIT-BOOK-003 — promo discoverability.** On public booking Contacts, promo entry remains a full-width secondary control with `Є промокод?`, helper copy and `Додати +`; it stays secondary to the booking CTA.
- Public/admin asset build is `4243`, forcing cache refresh for PWA and browser clients.

### FIXED
- **CRIT-BOOK-002 — story gift persistence end-to-end.** `storyMention` + `storyGiftChoice` is one contract between Return UI and `vacleaner-admin-bookings-v4`. For eligible Puzzi rentals from 1 000 грн, `diffuser50` persists to `extras.gifts.story.choice` and does not activate chemistry freebies; only `chemistry2` sets `extras.chemistry.story_mention`.
- Production `vacleaner-admin-bookings-v4` must run a source version that accepts `storyGiftChoice`, persists `extras.gifts.story`, and gives the free-two-portions calculation only to `chemistry2`.
- The exact admin booking-card delivery amount is right-aligned independently of the address, matching the financial reading axis.

### PRESERVED
- Delivery pricing, route distance, deposit rules, manual discounts, referral logic, promo validation and booking state transitions are unchanged.
- Existing completed bookings are not silently rewritten by the release. Historical financial corrections remain an explicit manager action.
- Address provider remains OpenStreetMap/Photon and route provider remains OSRM.

### TESTS
- `npm run test:v4.2.43-critical-booking-fixes`;
- `npm run test:v4.2.42-promo-visibility`;
- `npm run test:v4.2.40-booking-return-ux`;
- `npm run test:booking-gifts`;
- `npm run test:admin-return-gift-persistence`;
- `npm run qa:static`;
- canonical Browser/PWA QA remains a release-blocking gate.



# 52. Change record — v4.2.44 STABILIZATION / ACCEPTANCE

### ADDED

#### STAB-ACCEPT-001 — acceptance evidence outranks “code changed”

This release is a stabilization release with **no new business features**. The production v4.2.43 behavior is the baseline; only incomplete/incorrect recent UX implementation and its verification process are repaired.

A user-requested item can be marked `VERIFIED` only when the exact requested surface and state have been exercised. Static presence of a class, renderer or backend field is not enough.

For a screenshot-driven UI fix, QA must use the same component/surface and a representative viewport. For persistence behavior the required chain is:

`UI action → payload → backend → persisted state → reload → UI`.

If any link is not verified, the item is `CODE ONLY` or `NOT DONE`, never `VERIFIED`.

#### STAB-ACCEPT-002 — release acceptance scope

Before v4.2.44 can be handed off, acceptance covers the recent high-risk surfaces as one package:

- public booking 1→4, optional messenger disclosure and promo entry;
- address autocomplete + valid manual street/house fallback;
- Story reward policy and persistence;
- preliminary/final return settlement on PWA and desktop;
- admin booking delivery row and settlement blocks;
- client-card mobile geometry;
- booking-card action fill / overflow hierarchy;
- Finance / Analytics shared period controls;
- referral modal / client referral actions;
- production Edge Function parity for touched contracts.

The stabilization release must not change catalog prices, delivery tariffs, deposit rules, promo/RETURN/referral economics, availability capacity or VA HOME objects.

### CHANGED

#### STAB-UX-001 — desktop return-finance is a workspace, not a squeezed mobile grid

On desktop (`>=901px`) the preliminary/final settlement modal uses a purpose-built wide layout. The `Бонус за сторіс` block spans the full left data grid. Gift options are readable cards and may collapse responsively when there is insufficient width; labels must not be compressed into narrow columns or break into unreadable fragments.

The right `Підсумок` panel sizes to its content and may remain sticky while the central modal body scrolls. It must not be stretched to the full height only to create empty dead space. The footer actions remain visible inside the modal viewport.

The modal has one intentional central scroll area. No nested horizontal scroll, clipping or overlap is allowed at 1024 / 1280 / 1440 / 1648 desktop widths.

#### STAB-UX-002 — exact booking card delivery axis remains mandatory

In the admin booking card, `Доставка` / `Самовивіз` stays on the left and the monetary amount stays on the right on the same row. The route-safe address is a second row below. This is verified on the actual booking card, not the public booking summary.

### FIXED

#### STAB-DATA-001 — Story reward parity with production backend

For eligible Puzzi rental >= 1 000 грн:

- `diffuser50` and `chemistry2` are mutually exclusive;
- the selected choice is submitted as `storyGiftChoice`;
- production `vacleaner-admin-bookings-v4` persists it under `extras.gifts.story.choice`;
- only `chemistry2` may set `extras.chemistry.story_mention=true` and grant two free used portions;
- after save/reload/reopen the same selected reward is rendered.

Historical completed bookings are not silently rewritten; any historical correction remains an explicit manager action.

### PRESERVED

- Catalog prices, delivery tariffs, deposit rules, promo/RETURN/referral economics, inventory capacity, booking statuses and VA HOME objects are unchanged.
- Historical completed bookings are not silently rewritten.

### TESTS

#### STAB-QA-001 — v4.2.44 release gates

Mandatory targeted gates added by this release:

- `npm run test:v4.2.44-stabilization`;
- `npm run test:stabilization-acceptance-browser`;
- existing exact-surface v4.2.43 gift/delivery regression;
- client-card mobile browser QA;
- Finance/Analytics control-consistency browser QA;
- referral modal/browser QA;
- public booking resilience/browser QA;
- full canonical `qa:static` and `qa:browser` before production commit.

The final archive may be handed off only after the aggregate status is recorded with explicit PASS/FAIL counts and screenshot evidence from the stabilization acceptance suite.


# 53. Change record — v4.2.45 CLIENT CARD UX

### ADDED

- Read-first client card presentation: the default surface shows identity, loyalty, primary actions, KPI, contacts and recent rental history without presenting the profile as a large edit form.
- Progressive disclosure for `Бонуси й referral`, `Документ` and `SMS`; these secondary operational blocks are collapsed by default.
- Rental history shows the latest three records first with an explicit `Показати всі` action for older records.
- Settlement summary now explains `Отримано разом` as the sum of prepayment plus the factual deposit.

### CHANGED

- Desktop client card core layout is two columns: `Контакти` and `Історія оренд`. Secondary sections span the workspace below. Numeric section labels are removed from the card.
- Top actions are limited to operationally frequent actions: new rental, active/last rental, the preferred messenger when available, and phone call. Referral is no longer duplicated in the top action row.
- Contact data is read-only by default; `Редагувати` explicitly reveals the editable fields.
- Client benefits and referral data are presented as one secondary disclosure surface instead of competing cards; `Переглянути програму` keeps the full referral workspace reachable without duplicating it in the primary action row.

### FIXED

- Removed the information-density problem where contacts, document, referral, next-action, bonuses, SMS and rental history all competed simultaneously in the first viewport.
- Removed duplicated referral entry points from the client-card primary action layer.
- Preliminary/final settlement now states the actual received deposit again in the lower confirmation hint: `Отримано … · з них залоговий платіж … · витрати …`.

### PRESERVED

- Client data model, loyalty thresholds, referral economics, promo/RETURN rules, rental history, document storage, SMS consent/history and backend contracts are unchanged.
- Booking, pricing, delivery, deposit rules, availability capacity and VA HOME data remain unchanged.

### TESTS

- `npm run test:v4.2.45-client-card-ux` verifies the client-card hierarchy, progressive disclosure, history limit, referral de-duplication and settlement deposit explanation.
- Existing static regression suite remains release-blocking.
- Client-card desktop/mobile visual QA and the return-finance scenario remain mandatory acceptance surfaces for this release.


# 54. Change record — v4.2.46 FINANCE EXTRA BREAKDOWN

### ADDED

- A shared `extrasBreakdownText()` formatter for human-readable additional-item composition in settlement summaries.
- Targeted static and browser acceptance coverage for a 450 грн mixed-extra case.

### CHANGED

- In preliminary/final settlement, `Додатково` always explains the non-zero total on a second muted line, using operational categories instead of an unexplained amount.
- Premium SC 2 nozzles are grouped as `Насадки`; all other sellable extra products are grouped as `Засоби`. Example: `Насадки 200 грн + Засоби 250 грн`.
- If only one category exists, only that category is shown. If extra total is zero, no explanatory line is rendered.
- Desktop and PWA use the same `extrasBreakdownText()` source of truth.

### FIXED

- `Додатково` no longer shows an unexplained amount when paid extras exist.
- Desktop and mobile preliminary/final settlement now expose the same human-readable breakdown.

### UX / ACCEPTANCE

- The breakdown is visually subordinate to the `Додатково` label and amount, matching the hierarchy already used under `Отримано разом`.
- On 320 / 390 / 430 px the explanation may wrap but must not overlap the amount or create horizontal scrolling.
- Acceptance fixture covers `Насадки 200 грн + Засоби 250 грн = 450 грн`.

### PRESERVED

- Extras prices, selected-item storage, rental totals, discounts, deposit logic, chemistry logic and backend contracts are unchanged.


### TESTS

- `npm run test:v4.2.46-finance-extra-breakdown` verifies formatter/category/spec contracts.
- `npm run test:stabilization-acceptance-browser` verifies the exact desktop and mobile settlement UI with a 450 грн mixed-extra fixture.
- Full canonical `qa:static` and `qa:browser` remain release-blocking.


# 55. Change record — v4.2.47 CI PIPELINE HARDENING

### ADDED

- One data-driven suite registry: `config/qa-suites.json` owns canonical static/browser suites and the curated current-state contract map.
- `verify:artifact` validates the extracted Pages payload, source/artifact release coherence, deploy-only file boundary, local references and a deterministic SHA-256 digest before Browser QA starts.
- `.gitignore` for build, dependency, Playwright, screenshot, Python cache and generated QA summary artifacts.
- Versioned `.githooks/pre-push` plus `npm run hooks:install`; pre-push runs the canonical `npm run qa:static` gate locally.
- `config/qa-build-contracts.json` stores high-churn exact copy/structure contracts separately from checker code.
- Explicit security record of the current admin MFA state under `SEC-ADMIN-001/002`.

### CHANGED

- GitHub Browser QA downloads and extracts the exact `github-pages` artifact produced by `validate`. It no longer runs `stamp` or `build`; deploy consumes the same single uploaded artifact after Browser QA passes.
- `qa-full.mjs` reads suite composition from data, builds only in `static/full`, and always verifies `dist` before Browser suites.
- Historical `test-v*.mjs` files remain available as audit evidence through `npm run qa:legacy`, but canonical static QA runs a curated current-domain set through `test:current-contracts` instead of permanently appending every release test.
- Asset cache busting now covers every local `/assets/*.js|css` reference generically. Puzzi title/prices and chemistry labels are resolved from `seo-map.json` / `vacleaner.json`, not repeated as inline checker constants.
- Hidden nested test execution was removed from `check-build.mjs`; each current test is now visible in the suite registry and QA summary.

### FIXED

- Mobile booking E2E clicks the visible add-on label semantically with `extra_card.click()` and no fixed pixel coordinate.
- Removed the second unverified Browser-job build, eliminating the possibility that Browser QA and deploy use different `dist` trees.
- Removed Python setup from the static-only `validate` job.
- Generated `qa-release-summary.json`, `dist`, test results and caches no longer belong in release source/history.

### PRESERVED

- Public UI, admin/PWA UI, prices, catalog, delivery tariffs, deposit rules, availability, finance formulas, RETURN/referral economics, Supabase schema and VA HOME data are unchanged.
- Existing historical regression scripts remain runnable on demand; only canonical suite selection and execution architecture changed.
- Current MFA behavior is documented but not changed. MFA is not silently enabled or disabled by this release.

### TESTS

- `npm run test:ci-pipeline` verifies the one-artifact workflow, no browser rebuild, semantic E2E click, generated-artifact ignores, suite registry, pre-push hook and documented MFA state.
- `npm run test:current-contracts` runs 20 curated current-domain static contracts.
- `npm run qa:static` must build one verified Pages artifact; `npm run qa:browser` must consume a prebuilt verified artifact.
- `npm run qa:legacy` remains available for explicit historical audit and is not a release-blocking default gate.
- Full canonical `npm run qa:full` remains release-blocking before handoff.


### EXPERIMENTAL NATIVE UI TEST — паралельний FULL PWA-візуал

- Production-маршрут `/admin/bronuvannia/` залишається канонічним і не змінює свій UI/поведінку в межах цього тесту.
- Окремий тестовий маршрут `/admin/bronuvannia-native-test/` використовує `assets/admin-native-test.css` та `assets/admin-native-match.js` і має окремий manifest.
- Native test — це **повний мобільний UI-шар PWA**, а не демо кількох екранів. Одна візуальна система застосовується до `Найближчі`, `Бронювання`, `Календар`, `Техніка`, `Клієнти`, `Кампанії`, `Фінанси`, `Аналітика`, `Хімія`, `Налаштування`, глобального пошуку та `Ще`.
- Та сама система поширюється на робочі сценарії: створення/редагування бронювання, detail бронювання, картку клієнта, опрацювання заявки, видачу, попередній/фінальний розрахунок, продовження оренди, витрати, кампанії, SMS та інші modal flows.
- Візуальна мова: темний graphite shell, SF/Apple-like scale, пласкі surfaces без зайвого glass, gold тільки як primary/action accent, 44+ px touch targets, однакові radius/spacing/typography.
- У `Найближчі`, картках `Бронювання` та detail бронювання зберігається ліва статусна смуга; її колір відповідає стану, але не змінює бізнес-статус.
- Бізнес-логіка, booking actions, статуси, Supabase, доставка, залог, фінанси, RETURN/referral, availability, SMS contracts та дані клієнтів залишаються спільними з production. Test-layer не має власної альтернативної бізнес-логіки.
- На mobile filters/period controls можуть горизонтально прокручуватися, але контент PWA не має створювати horizontal page overflow.
- Перед перенесенням native UI у production обов’язкові screenshot/scenario QA на 320 / 390 / 430 px для всіх основних views і критичних modal flows, а також повний canonical QA.

### EXPERIMENTAL NATIVE UI · DEEP VISUAL QA v3.2

- Повний native test перевіряється не лише по primary views, а й по вкладених робочих маршрутах та modal flows.
- `Видача` і `Попередній/фінальний розрахунок` повинні зберігати читабельний booking context (техніка + клієнт) на mobile; context header не може стискатися до декоративної смуги.
- Calendar у native test показує одну читабельну дату; технічний ISO-дубль `YYYY-MM-DD` не дублюється поруч.
- SMS primary/step/history/bulk controls та Analytics segmented controls у native test мають мінімальний touch target 44 px.
- Видимий допоміжний текст на критичних native mobile surfaces не повинен ставати micro-copy менше 10 px.
- Ці правила є presentation-only: production route, бізнес-логіка, статуси, суми, тарифи, Supabase та workflow actions не змінюються.


### EXPERIMENTAL NATIVE UI V2 — cleanup pass

- `/admin/bronuvannia-native-v2/` is a second parallel test route; production `/admin/bronuvannia/` and Native V1 `/admin/bronuvannia-native-test/` remain available and unchanged.
- V2 fixes hybrid/double control shells in Settings, compacts slot/deposit editors, and preserves one-border-per-control geometry.
- Booking card action hierarchy is deterministic: one primary action, visible secondary actions, and corrective/destructive actions under a working `Ще` action sheet.
- Booking cards keep the left status rail and are vertically tightened without changing booking data or state logic.
- Selected filter state uses a quiet gold selection treatment instead of competing with the primary booking CTA.
- Client-card display normalizes all-caps names only in presentation; stored customer data is not rewritten.
- Booking detail removes duplicate date/time presentation and replaces temporary text glyphs with a consistent inline SVG icon set.
- Calendar summary is compacted; the technical ISO date remains hidden on mobile.
- V2 uses the same production business logic, Supabase actions, finance/delivery/deposit/referral contracts and booking state transitions.


### EXPERIMENTAL NATIVE UI V2.1 — component cleanup

- `/admin/bronuvannia-native-v21/` is a parallel test-only route layered on top of Native V2.
- V2.1 enforces the visual contract **one interactive component = one visible shell**. Search, composite money/packet controls, settings fields, checkbox/radio controls and modal action surfaces must not render a second nested border/background.
- Checkbox/radio inputs are exempt from the generic text-input card geometry and remain compact touch-state controls inside their parent choice/switch cards.
- Booking `Ще` remains a root-level action sheet with real actions; it must never expand into an empty/stretched card region.
- Settings save actions must be scrollable fully above the bottom navigation and safe area.
- Preliminary/final settlement keeps the same finance/story business logic but flattens presentation so outer decorative wrappers do not duplicate the borders of inner choices.
- Targeted V2.1 browser QA covers 320/390/430 px, all primary views, all Settings tabs and critical process/issue/finance/complete/extend/client/SMS flows.
- Production `/admin/bronuvannia/`, business logic, Supabase contracts, pricing, deposit rules, availability and referral/RETURN economics remain unchanged.


## Experimental Native UI V2.2 stabilization

- Parallel route: `/admin/bronuvannia-native-v22/`; production `/admin/bronuvannia/` remains canonical and unchanged.
- V2.2 is presentation-only stabilization over Native V2.1: flatter Settings, compact completed booking cards, deduplicated detail date/time, flatter process/issue/finance sections, safer bottom actions.
- Business logic, Supabase contracts, pricing, deposit policy, delivery economics, availability, RETURN/referral and VA HOME data are preserved.
- V2.2 may move DOM nodes only inside the test route for presentation; original event handlers and source values stay owned by `admin-v250.js`.
- Acceptance requires targeted 320/390/430 mobile browser QA, no horizontal overflow, 44px+ primary touch targets, no nested control shells, and unchanged production hashes before handoff.

### NATIVE-V23-PARITY-001 — Native V2.3 functional parity test

- `/admin/bronuvannia-native-v23/` is a parallel test route and does not replace `/admin/bronuvannia/`.
- V2.3 preserves all production booking status transitions and action handlers; visual proxies may change presentation but must invoke the canonical production controls.
- Booking Detail must expose booking audit history and the status/cancel `Ще` actions when those actions exist in production.
- Finance must expose expense category filtering.
- Compact completed/cancelled booking cards may reduce density but must retain deposit state and an explicit comment-presence cue when applicable.
- Native V2.3 uses a route-specific manifest and route-scoped service worker fallback/deep-link target so test PWA navigation does not intentionally downgrade to the production visual route.
- Production JS/CSS/SW/manifest, Supabase contracts, pricing, deposits, delivery, availability, SMS, RETURN/referral and finance formulas remain unchanged.

## NATIVE-V24 — Visual Polish RC (test-only route)

- Route: `/admin/bronuvannia-native-v24/`; production `/admin/bronuvannia/` remains canonical and unchanged.
- V2.4 inherits V2.3 functional parity and changes presentation only.
- Booking status filters scroll with the page on mobile; they must never float over or hide booking-card headers.
- Completed/cancelled cards keep deposit truth and comment presence but remove a redundant zero final-balance row and use historical-density spacing.
- Audit history remains available in booking Detail as a disclosure; expanded events use flat timeline rows and the reload control remains a 44px+ target.
- Booking `Ще` uses one action-sheet list with equal-height rows; danger actions remain visually distinct without nested button shells.
- Online/offline state is shown inside profile metadata on `Ще`, not as a detached floating row.
- Issue/finance booking context uses one thin shell with an internal divider; no framed-frame visual.
- Campaign, Analytics, Calendar, Settings and SMS microcopy receives a minimum readability polish without changing content or logic.
- Mobile PWA update notice is a compact system toast above bottom navigation and must not become a second full bottom panel.
- V2.4 has its own manifest/service-worker scope; offline fallback and push/deep links remain inside the V2.4 route.
- Pricing, delivery, deposits, availability, booking transitions, finance calculations, campaigns, referral, Supabase and production PWA files remain unchanged.


## NATIVE-V25 — Final Polish RC (test-only route)

- Route: `/admin/bronuvannia-native-v25/`; production `/admin/bronuvannia/` remains canonical and unchanged.
- V2.5 inherits V2.4 visual polish and V2.3 functional parity; it changes only the parallel Native presentation layer.
- `Найближчі` restores the proven operational rail: direction arrow, large time, `ВИДАЧА / ПОВЕРНЕННЯ`, and relative badge (`Сьогодні / Завтра / Прострочено`) remain visible at a glance.
- Process booking exposes private document-photo add/replace and view controls using the existing production `documentRequest()` document service; no document business/storage contract is forked.
- The profile card on `Ще` is informational only and must not duplicate the separate `Налаштування` navigation item.
- SMS RETURN header/body, recipient controls and fixed footer must remain non-overlapping and horizontally contained at 320 / 390 / 430 px.
- Analytics/Finance period controls and Clients segment/sort controls must fit fully inside the viewport instead of ending in a clipped horizontal rail.
- Settings fuel controls use exactly one visible shell per numeric field; nested framed-input presentation is prohibited.
- All five Settings tabs must remain fully reachable/visible on target mobile widths.
- Booking Detail keeps compact `Оновити`, visible `Ще`, audit history and canonical status actions.
- V2.5 has its own manifest/service-worker scope; offline fallback, local notifications and rewritten production deep links stay inside the V2.5 route.
- Production CSS/JS/SW/manifest, Supabase contracts, pricing, deposits, delivery, availability, finance formulas, SMS economics, RETURN/referral and document privacy rules remain unchanged.
- Acceptance requires primary/deep browser QA at 320 / 390 / 430 px, no horizontal overflow, no nested interactive shells, canonical static/build GREEN, artifact verification PASS and unchanged production hashes.

### Native V2.6 real-iPhone visual contract
- Parallel route `/admin/bronuvannia-native-v26/` inherits V2.5 functional parity.
- Detail `Оновити` and `Ще` must remain fully visible with 44px+ mobile targets at 320/390/430 px.
- RETURN SMS campaign title, `Журнал`, close action, sender metadata and footer must not overlap or clip; `Журнал` has a dedicated header row on mobile.
- V2.6 changes presentation only; production route and business logic remain unchanged.


### Native V2.7 Full Re-audit RC — visual safety contract

- Parallel test route: `/admin/bronuvannia-native-v27/`; production `/admin/bronuvannia/` remains unchanged.
- V2.7 is a visual/geometry hardening pass over V2.6. It does not fork booking, status, pricing, delivery, finance, SMS, referral, document-storage or Supabase business logic.
- Booking status filters on mobile must not render a half-cut control at the right edge; all statuses stay reachable and readable at 320 / 390 / 430 px.
- `Найближчі` keeps the left operational rail (direction arrow, time, issue/return, relative day); its action labels must not clip at supported mobile widths.
- Modal footers may not inherit desktop fixed minimum widths; every footer action must stay inside the viewport at 320 / 390 / 430 px.
- The PWA update prompt is deferred/hidden while a detail screen, modal workflow, or mobile keyboard is active so it cannot cover operational controls.
- Analytics/Finance five-period selectors use a balanced 3 + 2 mobile grid and never require horizontal scrolling.
- Delivery fuel analytics is visually flat: no redundant shell around the per-vehicle rows.
- V2.7 scoped service worker precaches every CSS layer used by the V2.7 route, including Native V2.5 compatibility CSS, and keeps notification/deep-link fallback inside the V2.7 scope.


### EXPERIMENTAL NATIVE UI V2.8 — Issue/Finance context row
- Parallel route: `/admin/bronuvannia-native-v28/`.
- `Видача`, `Попередній розрахунок` і `Закриття оренди` keep `Техніка` and `Клієнт` side-by-side on 320 / 390 / 430 px.
- Long product/customer labels may wrap to two lines but must not force the context into a vertical stack or create horizontal overflow.
- Business logic, Supabase, pricing, deposits, status actions and production route remain unchanged.


# 55. Change record — v4.3.0 NATIVE PWA PRODUCTION

### ADDED

- Approved Native mobile UI is promoted to the canonical `/admin/bronuvannia/` production route.
- Production process flow exposes private document-photo add/replace/view controls through the existing canonical document service.
- Header filter control opens a real status/scope action sheet on `Бронювання` and `Найближчі`.
- C3 mobile: Bookings offers direct All and New shortcuts, with other statuses, KPI and list mode behind Filters. New is restricted to pending rows with canonical public-form source `vacleaner_website`; show the gold count only above zero. The existing pending status filter remains unchanged. Upcoming keeps its three scopes in one row alongside search and filters. The loupe opens and focuses the existing search field inline; collapsing it cannot discard an active query. Both screens reduce only the extra space above the safe area; Upcoming centers its heading relative to the viewport without shrinking the bell tap target. Desktop and business rules are unchanged.
- Header bell is functional: it opens pending/new bookings when they exist and gives an explicit empty-state message when none exist.

### CHANGED

- Mobile `Найближчі` keeps the proven operational rail: direction arrow, time, `ВИДАЧА / ПОВЕРНЕННЯ`, relative day badge, then booking context and actions.
- Mobile `Бронювання` keeps four primary operational status filters visible without broken words; all historical/status filters remain reachable from the filter action sheet.
- Finance/Analytics period selector is a compact one-row five-option segmented control on current iPhone widths, with a small-width fallback that never clips the right edge.
- Issue / preliminary finance / final settlement keep `Техніка` and `Клієнт` side-by-side as compact context.
- The approved Native presentation layers are consolidated into production `admin-v430.css` / `admin-v430.js`; parallel Native test routes/assets/manifests/service workers are retired from the release tree.

### FIXED

- Fixed non-working bell and filter/settings controls in mobile `Бронювання` and `Найближчі`.
- Removed the 4-column status grid that split Ukrainian status labels across multiple lines.
- Removed the oversized 3+2 Finance/Analytics period layout introduced during test hardening.
- Preserved right-edge containment for filters, modal footers, SMS RETURN, Client controls and finance surfaces.
- Restored mobile manual-discount controls to the production touch/readability contract: choice buttons are 44px+ and the fixed-amount input stays at 16px+ on iPhone widths.

### PRESERVED

- Booking state machine, Supabase contracts, pricing, deposits, delivery, availability, finance formulas, SMS/RETURN/referral economics and document privacy/storage remain unchanged.
- Desktop admin and public-site business behavior remain owned by the existing canonical runtime.

### TESTS

- `npm run qa:static` remains release-blocking.
- Production mobile visual/user-flow acceptance covers 320 / 390 / 430 px: Upcoming, Bookings, Calendar, Equipment, Clients, Campaigns, Finances, Analytics, Chemistry, Settings, Detail, Process, Issue, Preliminary/Final finance, SMS and Client card.
- Explicit interaction checks cover header bell, filter action sheet, all booking filters/status handlers, document controls, modal footer containment and period-selector geometry.
- Mobile More browser E2E verifies all seven secondary destinations by stable `data-more-view` IDs, including Finances, instead of fragile exact-text matching.
- The PWA update notice is suppressed while any booking/detail workflow is active on both mobile and desktop, so an update prompt cannot cover operational controls.
- Version-floor regression contracts are semver-aware so v4.3 continues all v4.2 business/architecture guarantees; the admin shell freeze now explicitly allows the approved v4.3 production UI overlay while preserving canonical business runtime and PWA contracts.


# 56. Change record — v4.3.1 MOBILE CONTROLS + SMS SCROLL

### FIXED

- Mobile RETURN SMS recipient selection keeps the recipient list as the dedicated vertical scroll owner on iPhone/PWA widths; the fixed footer remains visible while the list scrolls independently.
- Mobile header filter control on `Клієнти` opens an actionable filter sheet with the canonical client Segment and Sorting controls instead of only scrolling the page.
- Mobile header filter control on `Фінанси` opens an actionable period sheet backed by the existing canonical Finance/Analytics period controls instead of only scrolling the page.
- Analytics period action-sheet behavior remains aligned with the same canonical period handlers.

### PRESERVED

- No booking, finance formula, pricing, deposit, delivery, availability, SMS sending, RETURN bonus, referral, Supabase or customer-data business logic is changed.
- Desktop admin behavior and the public site remain unchanged.

### ACCEPTANCE

- SMS recipient list must accept vertical touch scrolling with a long audience at supported mobile widths while the modal footer remains reachable.
- Clients and Finances header filter buttons must cause an actionable visible UI change and invoke the existing canonical controls.
- `npm run qa:static` and the canonical browser/PWA QA remain release-blocking before merge to `main`.


# 57. Change record — v4.3.2 MOBILE FINANCE LEDGER

### FIXED

- Mobile `Фінанси → Журнал витрат` uses a two-column expense row: category/note on the left and amount anchored on the right, with the date demoted to secondary metadata below the category.
- Long expense categories may wrap naturally; notes remain one-line ellipsized and must not push the amount outside the card.
- The desktop expense ledger layout remains unchanged.

### PRESERVED

- Expense data, category values, operating/investment classification, finance formulas, equipment payback, delivery profitability and Supabase write paths are unchanged.

### ACCEPTANCE

- At 320 / 390 / 430 px expense rows stay fully inside the viewport, category text does not collide with the amount, long category labels remain readable, and amounts remain right-aligned.
- The canonical PWA browser suite includes a production-layer finance-ledger geometry regression check.


# 58. Change record — UPCOMING EXTRAS PARITY

### CHANGED

- Mobile `Найближчі` shows selected extras directly under the equipment name using the same compact manager-facing labels as `Бронювання`.
- The generic `Дод. хімія` label is removed because extras may include equipment add-ons such as premium nozzles.
- Extra prices are not duplicated in the Upcoming identity summary; prices remain available in booking/detail/finance contexts.
- Multiple extras are shown as one compact names-only line separated by dots.

### PRESERVED

- Selected extras, prices, totals, chemistry accounting, issue/return settlement and Supabase data are unchanged.

### ACCEPTANCE

- At 320 / 390 / 430 px Upcoming extra names remain readable and contained inside the card.
- The old pseudo-label/icon are suppressed in the production Native layer.
- Static regression verifies Upcoming reuses the same compact extra-label resolver as Booking cards.


# 59. Change record — v4.3.3 MANUAL DATA REFRESH

### CHANGED

- Operational bookings and expense data continue to auto-refresh every 15 seconds while the admin is active, and also resync when the app becomes visible/focused again.
- Mobile `Ще` now includes an explicit `Оновити дані` action for a manager-controlled full refresh.
- Manual refresh reloads bookings, expenses, calendar, clients, campaigns and expiring referral rewards, then rerenders the current view without requiring an app restart.
- The refresh control explains the existing 15-second automatic sync so the manager knows the button is a fallback/force-refresh, not the primary data path.

### PRESERVED

- Booking state transitions, finance formulas, pricing, deposits, delivery, availability, SMS, referral economics and Supabase schemas are unchanged.
- Primary mobile screens stay uncluttered; manual refresh lives under `Ще`.

### ACCEPTANCE

- Static QA must verify the 15-second live-sync contract and explicit full-refresh export.
- Browser QA must verify the mobile refresh button exists, triggers bookings/calendar/clients/campaigns/referral refresh requests, and does not create horizontal overflow.
- Mobile `Найближчі` keeps the callable phone directly under the customer name and renders the `📞` handset immediately beside the formatted number on the same baseline.
- Mobile `Найближчі` delivery metadata uses a dedicated outlined van icon beside `Доставка`, replacing the ambiguous legacy location glyph while preserving the route link.
- While the mobile `Ще` sheet is open, the raised center `Нове` circle is lowered fully inside the bottom navigation so it cannot overlap the sheet; closing `Ще` restores the raised primary-action geometry.


# 60. Change record — v4.3.3 BOOKING DETAIL + RETURN UX

### CHANGED

- Mobile booking detail follows the manager workflow order: `Техніка → Додатково → Клієнт → Доставка → Фінанси`.
- The `HOME RESET` equipment row is an explicit disclosure control: tap/click or Enter/Space expands the four included units (`Kärcher Puzzi 8/1`, `Kärcher SC 2 Deluxe`, `Jimmy JV35`, `ABIR WD8`) in place without leaving the booking.
- The upper `Додатково` section is identity-only: selected add-ons are readable by name without duplicating prices.
- `Доставка` contains only operational information: navigable address, access/orientation text and one-way `Відстань до точки` from the stored route snapshot.
- The financial block owns the money and presents one right-aligned value axis in this order: `Передоплата → Залог → Оренда → Додатково → Доставка`.
- When a missing/stale delivery route is refreshed while the detail screen is open, the visible distance updates in place.
- The visible mobile client row is an explicit keyboard/touch target that opens the client card; tapping the phone number still starts a call instead.
- Booking source copy is explicit (`Джерело · …`) so values such as `Телефон` are not mistaken for missing client data.
- Issued-booking actions use one full-width primary return CTA followed by balanced secondary actions.
- In `Попередній розрахунок`, the complete money breakdown appears before the preliminary settlement result, the manual control is named `Знижка на оренду`, and the discount exclusion note is concise and scroll-safe above the footer.
- The finance breakdown always keeps `Додатково` visible, including a `0 грн` state, so the five-part money structure stays stable and predictable.\n- Mobile finance live-summary uses the short manager-facing deposit label `Залог`; verbose deposit wording must not replace or hide that row.

### PRESERVED

- Delivery tariff calculation, route persistence, finance formulas, extra prices, deposits, settlement, manual discount logic, booking state transitions and Supabase write contracts are unchanged.
- The delivery address remains directly navigable.
- `Прийняти повернення`, `Розрахунок`, `Продовжити` and corrective actions keep their existing business behavior.

### ACCEPTANCE

- At 320 / 390 / 430 px the mobile detail order is deterministic and all five finance amounts align to the same right edge without clipping.
- A known one-way route distance is visible in booking detail and updates after an in-place route refresh.
- Tapping the client row opens the client card while the telephone remains a separate call action.
- `Попередній розрахунок` shows the full breakdown before the refund/due result and its explanatory note is not hidden behind the fixed footer.\n- At 320 / 390 / 430 px the `Залог` row is present in both booking-detail finance and the live finance summary, and the center `Нове` action is fully inside bottom navigation while `Ще` is open.


# 61. Change record — v4.3.3 OPERATIONAL CTA HIERARCHY

### SYSTEM

- Mobile operational actions use one semantic hierarchy across `Найближчі`, `Бронювання` and booking detail flows.
- Neutral navigation/actions such as `Деталі` stay dark and restrained.
- Issue/confirmation actions use the amber primary treatment.
- Return completion uses the green success treatment and must never be neutralized by a generic secondary-button selector.
- Corrective/destructive actions remain secondary or behind `Ще`; they do not compete with the next required operational action.

### ACCEPTANCE

- At 320 / 390 / 430 px `Прийняти повернення` is visibly stronger than `Деталі`.
- `Видати техніку` and `Прийняти повернення` remain visually distinct from each other and from neutral actions.
- Future visual changes must preserve action meaning, not only button geometry.


# 62. Change record — v4.3.4 FINANCE CLARITY + SMS AUDIENCE SCROLL

### CHANGED

- Mobile booking cards never show an unlabeled headline finance amount. The headline amount is explicitly identified as `Разом витрати`.
- `Попередній розрахунок` is structured into three money-direction groups: `Отримано` → `Списується` → `Підсумок`.
- The preliminary/final summary contains an explicit result row: `До повернення клієнту`, `До доплати клієнтом` or a zero balance.
- Finance color semantics are restrained and directional: received money uses muted green, deductions use muted terracotta/red, and the final result uses a clear state treatment without changing any formula.
- The mobile finance breakdown is one visual surface; the redundant inner frame around the breakdown is removed.
- On mobile SMS recipient selection, audience controls, audience counters, the `Одержувачі` heading and the client list scroll together as one continuous step surface.
- The SMS audience list itself no longer owns a nested mobile scroll; the workflow footer stays outside that scroll surface and remains reachable.

### PRESERVED

- Finance formulas, deposit/prepayment values, rental/delivery/extras/chemistry calculations, discounts, settlement persistence, booking statuses and Supabase write contracts are unchanged.
- SMS audience eligibility, consent/cooldown logic, sorting, selection, SendPulse routes and send/preflight behavior are unchanged.
- Desktop SMS list scrolling remains unchanged.

### ACCEPTANCE

- At 320 / 390 / 430 px the booking finance headline explicitly says `Разом витрати`.
- At 320 / 390 / 430 px the preliminary finance breakdown visibly contains `Отримано`, `Списується`, `Підсумок` and an explicit refund/due result.
- The mobile preliminary finance breakdown has no redundant inner frame.
- At 320 / 390 / 430 px the SMS recipient step is the single vertical scroll owner; scrolling moves the audience controls and recipients together while the footer stays outside the scrolling panel.
- Full canonical static and browser/PWA QA remain release-blocking before merge to `main`.

# 63. Change record — v4.3.5 FINANCE SUMMARY CLEANUP

### CHANGED

- Mobile booking-card finance uses deterministic vertical rows: headline expenses, received total, deposit state, then preliminary/final settlement. Auto-placement must never put received and deposit content in the same grid row.
- Booking-card `Отримано` and `Разом витрати` remain explicit, but legacy hidden finance copy does not compete with the visible summary.
- In `Попередній розрахунок`, `Отримано` and `Списується` are section labels only; their amounts appear once in `Разом отримано` and `Разом витрати`.
- The final result appears once in the finance breakdown under `Підсумок`.
- Preliminary mode no longer renders the old second `Попередній взаєморозрахунок при поверненні` result card below the new breakdown.
- Final-close mode keeps only the settlement confirmation control below the breakdown; it does not duplicate the refund/due amount.

### PRESERVED

- Finance formulas, received/expense/refund/due calculations, deposits, prepayment, rental, delivery, extras, chemistry, discount behavior, persistence and booking state transitions are unchanged.
- SMS behavior from v4.3.4 is unchanged.

### ACCEPTANCE

- At 320 / 390 / 430 px `Отримано`, the deposit state and the preliminary/final settlement are contained in separate non-overlapping booking-card rows.
- At 320 / 390 / 430 px preliminary finance has exactly one received subtotal, one expense subtotal and one final refund/due result.
- Preliminary finance contains no legacy duplicate settlement card or `settlementHeadline`.
- The fixed footer never covers the final explanatory content.
- Full canonical static and browser/PWA QA remain release-blocking before merge to `main`.

# 64. Change record — v4.3.6 FINANCE FLOW CONSISTENCY

### ADDED

- `assets/admin-v436.css` — вузький production presentation layer поверх `admin-v430.css` для узгодженої фінансової ієрархії на mobile/PWA і desktop.
- `scripts/test-v4-3-6-desktop-finance-flow.mjs` — canonical static contract для структури, семантики кольорів, правої осі сум і відсутності вкладених finance-card shells.
- `scripts/finance_flow_v436_visual_qa.py` — exact browser regression для 390 px mobile/PWA та 1440 px desktop із screenshot evidence.

### CHANGED

- Mobile booking card використовує одну фінансову вісь: `Разом витрати` → `Отримано` → `Залоговий платіж` → попередній/фінальний результат. Залог і результат більше не виглядають як окремі картки всередині фінансового блоку.
- Mobile `Попередній розрахунок` / фінальне закриття використовує одну плоску структуру `Отримано → Списується → Підсумок`; helper-стан залогу відображається окремим рядком під label, а всі суми вирівняні по одній правій осі.
- Desktop settlement використовує ту саму semantic money-direction hierarchy: отримане — стриманий зелений акцент, списання — terracotta/red, фінальний refund/due/neutral — один явний результат.
- Фінансовий breakdown на mobile і desktop є однією surface: section separators замість redundant inner frame/background.

### FIXED

- Mobile `Залоговий платіж 2 000 грн · отримано` більше не рендериться як велика синя внутрішня картка.
- Mobile `Попередньо повернути / доплатити` більше не рендериться як друга велика зелена/червона внутрішня картка.
- У попередньому розрахунку `Залог` і `Отримано` більше не злипаються в один візуальний рядок.
- Desktop labels і amounts більше не злипаються у строки типу `Передоплата200 грн`, `Доставка250 грн` або `ПідсумокДо повернення…`.
- Фінальний refund/due amount залишається одним очевидним підсумком без дублювання.

### PRESERVED

- Finance formulas, received/expense/refund/due calculations, передоплата, залог, оренда, доставка, extras, chemistry, discounts, persistence і booking status transitions не змінюються.
- Supabase schema/functions/data, SMS/RETURN/referral behavior, availability, delivery pricing та service-worker behavior не змінюються.
- Public booking і VA HOME не зачіпаються.

### TESTS

- `scripts/test-v4-3-6-desktop-finance-flow.mjs` через canonical `test:current-contracts`;
- `scripts/finance_flow_v436_visual_qa.py` через canonical Browser QA — exact 390 px + 1440 px geometry and screenshots;
- `test:css-architecture`, `test:final-desktop-static`, artifact verification, PWA/browser suites і full canonical QA залишаються release-blocking перед merge у `main`.


# 65. Change record — v4.3.7 BOOKING FINANCE DEDUP

### ADDED

- `assets/admin-v437.js` and `assets/admin-v437.css` add a narrow presentation-only booking-card finance layer.
- `scripts/test-v4-3-7-booking-finance-dedup.mjs` and `scripts/finance_card_v437_visual_qa.py` guard exact normal/exception deposit states at 390 px and 1440 px.

### CHANGED

- Booking-card `Отримано` is the single primary received-money row.
- When deposit is normal/paid, its composition moves to subordinate helper copy under `Отримано`: `Передоплата … · залог …`.
- A pending deposit before issue is expected and appears only in helper copy as `залог … при видачі`.
- A separate deposit row is reserved for exceptional post-issue state where deposit is missing.

### FIXED

- Paid deposit no longer repeats `Отримано` as a second `Залоговий платіж … · отримано` row.
- The card no longer presents one fact (`received includes deposit`) as two competing successful states.
- Post-issue missing deposit remains explicit as `Залог не отримано` / `потрібна перевірка`.

### PRESERVED

- `f.received`, prepayment, securityDeposit, refund/due, expenses, delivery, extras, chemistry, discounts, persistence and booking status logic are unchanged.
- Detailed breakdown in `Розрахунок` is unchanged.
- Supabase, SMS/RETURN/referral, availability, service worker, public booking and VA HOME are unchanged.

### TESTS

- `scripts/test-v4-3-7-booking-finance-dedup.mjs` via canonical `test:pwa-static`.
- `scripts/finance_card_v437_visual_qa.py` chained into the canonical finance-flow browser gate at 390 px and 1440 px.
- Full canonical static/build/browser/PWA QA remains release-blocking before merge.



# 66. Change record — v4.3.8 SMS JOURNAL + TRANSPORT HARDENING

### ADDED

- `assets/admin-v438.css` repairs the mobile/PWA SMS journal viewport so history mode uses the full available screen and the last journal row is reachable.
- `assets/admin-v438.js` normalizes unsupported supplementary-plane pictographs out of the SMS composer before preview/preflight/send.
- `scripts/test-v4-3-8-sms-hardening.mjs` and `scripts/sms_v438_visual_qa.py` lock the transport and viewport contracts.

### CHANGED

- Mobile SMS journal no longer reserves hidden workflow-footer/bottom-navigation space after entering history mode.
- RETURN SMS generated from the current default template is transported without the `😊` code point that SendPulse currently renders as question marks on the active route.
- Cyrillic/Ukrainian copy, discount, promo link, 21-day activation and opt-out text remain intact.

### FIXED

- Removed the dead black strip below the mobile SMS journal.
- Eliminated `??????` in place of the RETURN smile by normalizing unsupported pictographs before SendPulse preflight/send.

### PRESERVED

- SMS audience selection, consent/legacy attestation, cooldown, SendPulse route choice, balance/preflight, dispatch persistence, promo activation, RETURN eligibility/economics and opt-out logic are unchanged.
- Supabase schema/functions, booking/finance, delivery, referral, public booking, service worker and VA HOME are unchanged.

### TESTS

- `scripts/test-v4-3-8-sms-hardening.mjs` via canonical `test:sms-campaigns`.
- `scripts/sms_v438_visual_qa.py` chained into canonical `test:campaign-sms-ux` at 390 px and 430 px.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge.


# 67. Change record — v4.3.9 SMS BRAND COPY

### ADDED

- `assets/admin-v439.js` adds a narrow RETURN-copy presentation/transport layer on top of the v4.3.8 sanitizer.
- `scripts/test-v4-3-9-sms-brand-copy.mjs` and `scripts/sms_v439_copy_qa.py` lock brand identity, supported-symbol preservation and the three-part Unicode SMS budget.

### CHANGED

- RETURN SMS now identifies the sender/service immediately: `VAcleaner — оренда техніки для прибирання у Полтаві`.
- The default RETURN copy may use up to three concatenated Unicode SMS parts instead of being constrained to the previous two-part target.
- Transport-safe BMP symbols such as `★`, `✓`, `—`, `%` and `−` remain allowed; unsupported supplementary-plane pictographs that SendPulse renders as question marks remain filtered by v4.3.8.
- The visible opt-out label is `Відмова`, with the same `vacleaner.pp.ua/s` opt-out route.

### FIXED

- A recipient can understand who is writing and what VAcleaner is without relying only on the sender ID.
- The copy no longer sacrifices clear brand/service identification merely to stay inside two Unicode SMS parts.
- The default discount copy uses a supported typographic minus and a transport-safe star instead of the provider-broken `😊`.

### PRESERVED

- Personalized RETURN link generation, 21-day activation, discount value/economics, audience eligibility, consent/legacy policy, 90-day cooldown, opt-out behavior, preflight/send route and dispatch persistence are unchanged.
- v4.3.8 SMS-journal viewport repair and supplementary-pictograph transport filter remain active.
- Supabase schema/functions, booking/finance, delivery, referral, public booking, service worker and VA HOME are unchanged.

### TESTS

- `scripts/test-v4-3-9-sms-brand-copy.mjs` via canonical `test:sms-campaigns`.
- `scripts/sms_v439_copy_qa.py` via canonical `test:campaign-sms-ux`.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge.


# 68. Change record — v4.3.10 CLIENT CARD EDIT DISCLOSURE

### ADDED

- `assets/admin-v4310.css` restores the authored hidden state for the client-card read/edit disclosures under the shared mobile `.fields` grid rule.
- `scripts/test-v4-3-10-client-card-edit-mode.mjs` and the expanded `scripts/test-mobile-client-card.py` lock the client contact view/edit state at 320 / 390 / 430 px.

### CHANGED

- **CLIENT-005 / CLIENT-006** — the client card shows one contact representation at a time: read-only contact summary in normal mode, editable form fields only after the explicit `Редагувати` action, then the read-only summary again after `Готово`.
- The repair is presentation-only and uses the existing `[hidden]` disclosure state from the canonical client-card logic; it does not introduce a second data/edit implementation.

### FIXED

- Removed the apparent duplicate ПІБ / phone / channel / address block in the mobile client card caused by the broad `.fields { display:grid!important }` rule overriding the HTML hidden state.
- Read-only and editable contact blocks can no longer be visible simultaneously.

### PRESERVED

- Client profile data, save/persistence flow, completed-rental count, document, rental history, bonuses, SMS, referral, booking creation and client lookup logic are unchanged.
- Supabase, SMS/RETURN, finance, delivery, deposits, service worker, public booking and VA HOME are unchanged.

### TESTS

- `scripts/test-v4-3-10-client-card-edit-mode.mjs` via canonical `test:pwa-static`.
- `scripts/test-mobile-client-card.py` via canonical `test:client-card-mobile` validates read → edit → done disclosure state and rejects duplicate visible contact blocks at 320 / 390 / 430 px.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge.


# 69. Change record — v4.3.11 PROCESS CONTACT BUTTON POLISH

### ADDED

- `assets/admin-v4311.css` normalizes link-backed contact actions in the booking-processing step so Instagram, Telegram and phone actions use one centered button geometry without link underlines.
- `assets/admin-v4311.js` replaces the manager-facing legacy call label `Подзвонити` with `Зателефонувати` while preserving the existing `tel:` target.
- `scripts/test-v4-3-11-process-contact-actions.mjs` and `scripts/process_contact_v4311_visual_qa.py` lock exact copy and mobile geometry at 390 / 430 px.

### CHANGED

- **UI-003 / BOOK-003** — in `Опрацювати заявку → Надіслати умови клієнту`, link-backed contact actions are presented as buttons, not raw underlined links.
- The phone action is labeled `Зателефонувати`; Instagram remains the primary preferred-channel action when appropriate, with its text optically centered inside the CTA.

### FIXED

- Instagram no longer renders with an underlined, top-left link label inside the gold button surface on iPhone/PWA.
- The process phone CTA no longer uses the less natural manager-facing wording `Подзвонити`.

### PRESERVED

- Instagram/Telegram URLs, preferred-channel selection, text-copy action, telephone number, booking-processing state, confirmation flow and contact persistence are unchanged.
- Supabase, SMS/RETURN, referral, finance, delivery, deposits, availability, service worker, public booking and VA HOME are unchanged.

### TESTS

- `scripts/test-v4-3-11-process-contact-actions.mjs` via canonical `test:pwa-static`.
- `scripts/process_contact_v4311_visual_qa.py` via canonical Browser QA validates centered/no-underline contact actions and `Зателефонувати` at 390 / 430 px.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge.


# 70. Change record — v4.3.12 ADMIN FLEX TIME + TWO-LEG LOGISTICS

### ADDED

- **BOOK-ADMIN-TIME-001** — менеджер в адмінці може вказати точний час видачі та повернення з точністю до хвилини, без обмеження публічними вікнами 08:00–10:00 / 17:30–20:00.
- **BOOK-ADMIN-LOGISTICS-001** — логістика адмін-бронювання має два незалежні напрямки: `На початку` (`Клієнт забирає` / `Доставляємо`) і `Повернення` (`Клієнт повертає` / `Забираємо`).
- `extras.delivery` зберігає `outbound_method`, `return_method`, `legs`, `factor`, `round_trip_amount` і `trip_multiplier`.

### CHANGED

- **Тільки адмінка:** точний час автоматично мапиться на існуючу тарифну/availability модель: час від поточної `eveningStart` (зараз 17:30) — `evening`, усе раніше — `morning`.
- Приклад: неділя 14:00 залишається вихідним тарифним моментом; будній день до 17:30 працює як поточний ранковий/будній момент, а чинна межа 17:30 зберігає існуючу логіку.
- Доставка рахується за кількістю напрямків VAcleaner: 0 напрямків = 0%, 1 напрямок = 50%, 2 напрямки = 100% поточного тарифу за адресою. Для локального тарифу 250 грн один напрямок = 125 грн.
- Паливна собівартість та повний пробіг використовують `×2` для одного напрямку VAcleaner і `×4` для двох.

### PRESERVED

- **Публічне бронювання на сайті не змінено:** клієнт і далі бачить і використовує поточні ранкові/вечірні слоти та чинну публічну delivery-модель.
- Каталог, базові weekday/weekend ціни, Friday/Saturday/Sunday tariff semantics, deposit groups, inventory half-day capacity model, SMS/RETURN, referral, VA HOME та public booking Edge function не змінені.
- Менеджер як і раніше може вручну скоригувати суму доставки, якщо автоматичний маршрут/тариф потребує погодження.

### TESTS

- `scripts/test-v4-3-12-admin-time-logistics.mjs` через canonical `test:pwa-static`.
- `scripts/admin_booking_v4312_visual_qa.py` через Browser QA перевіряє 390 / 430 px, exact-time control, дві логістичні картки та приклад 125 грн для одного локального напрямку.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge; production Supabase Edge deployment is allowed only after the green PR gate.


# 71. Change record — v4.3.13 ADMIN TIME PICKER UX

### CHANGED

- **BOOK-ADMIN-TIME-001** — visible admin exact-time selection now uses a VAcleaner-owned 30-minute grid across the full day (`:00` / `:30`) instead of the native iOS minute-by-minute wheel. This v4.3.13 UI contract supersedes the v4.3.12 visible minute-precision selector for new manager choices.
- Existing canonical `pickupTime` / `returnTime` values and the v4.3.12 tariff boundary mapping at `17:30` remain the source of truth for booking calculations and persistence.
- A legacy/stored off-grid time is preserved and may be displayed as the current value until the manager deliberately chooses a new time; a new selection is always on the 30-minute grid.

### FIXED

- On iPhone/PWA, tapping exact time no longer opens the native iOS wheel over the booking modal.
- The exact-time control remains inside the VAcleaner form, uses the product visual system and cannot offer minute-by-minute choices.
- Obsolete visible `Вікно видачі` / `Вікно повернення` labels are hidden while the exact-time admin control is active, removing duplicate time concepts from the same step.

### PRESERVED

- Public booking still uses the canonical morning/evening slot model and is unchanged by this release.
- v4.3.12 two-leg logistics, delivery factor/mileage logic, rental pricing, deposits, availability, booking status transitions, Supabase contracts, SMS/RETURN, referral and VA HOME are unchanged.
- No Supabase production mutation is required for this presentation/interaction repair.

### TESTS

- `scripts/test-v4-3-13-admin-time-ux.mjs` verifies the 30-minute selector, canonical change event and PWA asset contract.
- `scripts/admin_booking_v4312_visual_qa.py` verifies the exact mobile surface at 390 / 430 px, including 48 all-day `:00 / :30` choices, no native interactive time input, and canonical `pickupTime` update.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.

# 72. Change record — v4.3.14 ADMIN TIME BOTTOM SHEET

### CHANGED

- **BOOK-ADMIN-TIME-001** — the 30-minute admin exact-time selector remains canonical, but its visible choices move from an expanded panel inside the booking form to a dedicated VAcleaner bottom sheet.
- The booking form itself now shows only the selected exact time as one compact full-width control. Opening time selection must not increase the height of the booking form or push the return section downward.
- The bottom sheet owns its own vertical scroll, uses a three-column `:00 / :30` grid on iPhone widths, and closes immediately after a time is selected.

### FIXED

- Removed the heavy 48-button in-form expansion that visually stretched step 1 and displaced the return section.
- Removed the verbose manager-facing helper `Будь-який час · тарифний момент ... · межа вечора 17:30` from the visible booking form.
- The native iOS minute wheel remains disabled; the admin keeps one product-owned time picker instead of mixing native and custom controls.

### PRESERVED

- New manager time selections remain limited to 30-minute steps.
- Existing stored off-grid legacy times are preserved until the manager deliberately selects a new time.
- Canonical `pickupTime` / `returnTime`, the 17:30 tariff boundary mapping, two-leg logistics, delivery factor/mileage logic, rental pricing, deposits, availability, booking status transitions, Supabase contracts, SMS/RETURN, referral, public booking and VA HOME are unchanged.
- No Supabase production mutation is required for this presentation-only repair.

### TESTS

- `scripts/test-v4-3-14-admin-time-bottom-sheet.mjs` verifies the fixed overlay, 30-minute grid, canonical change event and PWA cache contract.
- Canonical `test:pwa-static` delegates the superseded v4.3.13 time entry to the current v4.3.14 contract.
- `scripts/admin_booking_v4312_visual_qa.py` verifies 390 / 430 px: fixed bottom sheet, three-column time grid, no form-height expansion, hidden legacy hint, canonical `pickupTime` update and preserved two-leg logistics.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.

# 73. Change record — v4.3.15 ADMIN TIME COMPACT SHEET

### CHANGED

- **BOOK-ADMIN-TIME-001** — the v4.3.14 bottom-sheet selector is reduced to a compact mobile surface capped at about 54% of the viewport instead of behaving like a near full-screen second page.
- The sheet header is fixed and contains only the contextual title `Час видачі` or `Час повернення` plus close control; the redundant `Крок 30 хв` subtitle is removed.
- Only the time-grid body scrolls. On open, the currently selected time is explicitly centered inside that scroll area so the manager lands near the active value rather than at the start of the day.

### FIXED

- The exact-time selector no longer occupies most of the iPhone display for a one-field choice.
- Opening the picker preserves the booking form position and height; the underlying modal is dimmed but not reflowed.
- The 3-column time grid remains touch-friendly while showing a smaller, focused window of nearby times.

### PRESERVED

- New manager selections remain restricted to 30-minute steps.
- Existing off-grid stored times remain preserved until a manager deliberately selects a new time.
- Canonical `pickupTime` / `returnTime`, 17:30 tariff boundary mapping, two-leg logistics, delivery factor/mileage, pricing, deposits, availability, statuses, Supabase contracts, SMS/RETURN, referral, public booking and VA HOME are unchanged.
- No Supabase production mutation is required for this presentation-only repair.

### TESTS

- `scripts/test-v4-3-15-admin-time-compact-sheet.mjs` verifies compact height, fixed header/scroll-body contract, centered current selection, 30-minute grid and PWA cache.
- `scripts/test-v4-3-14-admin-time-bottom-sheet.mjs` delegates the superseded v4.3.14 guard to the current v4.3.15 contract while keeping the canonical package chain stable.
- `scripts/admin_booking_v4312_visual_qa.py` verifies 390 / 430 px: ~54% viewport height, bottom anchoring, fixed header, centered 08:00, 3-column grid, no form-height expansion, canonical update and preserved logistics.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.


## Admin exact-time range — v4.3.16

### ADDED
- Admin exact-time bottom sheet exposes selectable times only from **07:00 through 21:00 inclusive**.

### CHANGED
- The existing 30-minute grid is constrained to the operational daytime window: `07:00, 07:30, ... 20:30, 21:00`.
- Previously saved exact times outside 07:00–21:00 remain visible as a legacy current value when editing, but are not offered as new selectable slots.

### FIXED
- Removes unnecessary overnight choices (`00:00–06:30` and `21:30–23:30`) from the admin/PWA picker.

### PRESERVED
- 30-minute step, canonical `pickupTime` / `returnTime` events, tariff mapping, public booking slots and v4.3.12 two-leg logistics remain unchanged.

### TESTS
- `scripts/test-v4-3-16-admin-time-range.mjs`
- `scripts/admin_booking_v4316_time_range_qa.py` at 390 / 430 px.


---

# 10A. RETURN / SMS — ISSUANCE VS ACTIVATION

## RET-008 — issued RETURN не зникає після закриття issuance window

`issuance_ends_at` обмежує тільки **видачу нових** персональних RETURN-пропозицій / SMS.

Якщо персональний RETURN уже був коректно виданий клієнту до `issuance_ends_at` і є доказ у `vacleaner_sms_dispatch_recipients` зі статусом `submitted` / `sent` / `delivered`, закриття issuance window не може приховати цей pending bonus у бронюванні і не може блокувати ручну активацію менеджером.

Pending/activation після закриття issuance window дозволені лише доки сама кампанія `active`, `starts_at` уже настала, `ends_at` ще не минула, promo не використаний і SMS issuance відповідає тому самому campaign/code/phone.

`RET-001…004` зберігаються: SMS sent ≠ active; менеджер бачить pending RETURN, ставить `Клієнт показав SMS`, після чого server-side activation фіксує `activation_source=admin` і застосовує залишок 21-денного строку, який рахується від фактичної відправки SMS.

# 72. Change record — v4.3.17 RETURN ISSUANCE WINDOW

### ADDED

- **RET-008** — окремий контракт між строком видачі нових RETURN-пропозицій і життєвим циклом уже виданого pending bonus.

### CHANGED

- `vacleaner-campaigns-v1.pending_bonus` та `activate_bonus` після факту валідного SMS issuance орієнтуються на `campaign.ends_at`, а не на `issuance_ends_at`.
- `campaignPromoContext` для нової SMS-видачі як і раніше блокується після `issuance_ends_at`.

### FIXED

- Уже надісланий RETURN більше не зникає з admin booking після закриття вікна видачі кампанії.
- Менеджер може підтвердити SMS та активувати такий issued bonus у межах активної кампанії.

### PRESERVED

- **RET-001** — факт SMS `submitted/sent/delivered` сам по собі не активує promo.
- **RET-002/003/004** — pending → activated → used, customer link і manager checkbox зберігаються; правило «21 день від activation» виправлене у v4.3.18 на «21 день від фактичної відправки SMS».
- Тарифи, доставка, referral, public booking, inventory і VA HOME не змінені.

### TESTS

- `scripts/test-v4-3-17-return-issued-window.mjs` — issuance window лишається gate для нових SMS, але не для pending/manager activation уже виданого RETURN.
- Canonical `test:sms-campaigns` включає цей regression guard; перед release обов’язковий повний static + browser/PWA QA.


---

# 74. Change record — v4.3.18 RETURN SMS 21-DAY WINDOW

## RET-009 — строк RETURN рахується від SMS, а не від активації

Персональний RETURN, виданий через SMS, має один незмінний строк: **21 день від фактичного `submitted/sent/delivered` SMS issuance timestamp**. Перехід за посиланням або підтвердження менеджером не створюють нові 21 день і не продовжують строк.

Є рівно два способи активації вже виданого RETURN:
1. клієнт переходить за персональним посиланням у SMS (`activation_source=sms_link`), після чого код можна використати на сайті;
2. клієнт показує / надсилає SMS менеджеру, а менеджер у бронюванні ставить `Клієнт показав SMS` (`activation_source=admin`).

В обох випадках `expires_at = sms_issued_at + 21 days`. Якщо на момент переходу або менеджерського підтвердження 21 день уже минув, активація та використання заборонені. Повторний перехід або повторне підтвердження ідемпотентні й не змінюють `expires_at`.

`issuance_ends_at` обмежує тільки **відправку нових RETURN SMS**. Для вже надісланого SMS джерелом строку є його власний issuance timestamp, а не `issuance_ends_at`, `campaign.ends_at` чи момент активації. Технічний `campaign.ends_at` може бути доведений лише до фіксованого `sms_issued_at + 21 days`, щоб не блокувати валідний код, але не визначає строк бонусу.

### FIXED
- усунуто регресію, де пізній клік по SMS або пізня галочка менеджера давали клієнту нові 21 день;
- pending RETURN у бронюванні показується тільки поки 21-денний строк від SMS ще чинний;
- старий active RETURN при lookup нормалізує `expires_at` до фактичного SMS + 21 день, тому старе завищене expiry не дає використати прострочений бонус;
- текст SMS прямо каже `Діє 21 день від отримання SMS`; менеджерська галочка — `Клієнт показав SMS`.

### PRESERVED
- SMS sent саме по собі не робить promo active;
- персональне SMS-посилання та manager checkbox залишаються двома шляхами активації;
- promo одноразовий і після redemption повторно не використовується;
- тарифи, доставка, referral, inventory, public booking pricing і VA HOME не змінюються.

### TESTS
- `scripts/test-v4-3-18-return-sms-window.mjs`;
- legacy v4.1.30 / v4.3.17 guards делегують до RET-009, щоб старий помилковий activation-timed контракт не повернувся.


---

# 75. Change record — v4.3.19 IPHONE LANDSCAPE BOOKING DETAIL

## PWA-LANDSCAPE-001 — phone-landscape booking detail bridge

Booking detail на iPhone-class landscape viewport зберігає компактну вертикально прокручувану геометрію, коли visual viewport має ширину 901–1024 px, висоту до 500 px і landscape orientation. Це presentation-only bridge для шва canonical Native breakpoint 900 px; він застосовується тільки до booking detail і не переводить увесь admin/tablet shell у mobile mode.

На **932×430**:

- booking detail є власником вертикального scroll і не має horizontal overflow;
- desktop hero photography приховується, щоб не створювати чорну/мертву зону;
- detail grids/panels мають auto-height без розтягнутих desktop minimum rows;
- корисний booking content починається вже в першому viewport;
- actions доступні після scroll і зберігають touch target не менше 44 px.

Tablet/desktop 1024×768 та звичайна global admin geometry залишаються поза цим bridge.

### CHANGED

- **PWA-LANDSCAPE-001** — додана вузька 901–1024 × ≤500 landscape geometry для booking detail без зміни canonical `max-width:900px` mobile breakpoint.

### FIXED

- iPhone landscape booking detail більше не повинен показувати гігантські чорні/порожні проміжки між `Техніка`, `Додатково` та operational actions через desktop grid/stretch rules.

### PRESERVED

- Booking, public booking, time picker, logistics, finance, RETURN/SMS, referral, Supabase та VA HOME business logic не змінюються.
- Normal tablet/desktop admin breakpoints не змінюються.
- Production Supabase не змінюється.

### TESTS

- `scripts/test-v4-3-19-admin-landscape-detail.mjs`;
- `scripts/admin_booking_v4319_landscape_qa.py` — exact browser regression на 932×430 із 1024×768 negative control;
- full canonical Static/build + Browser/PWA QA залишається release-blocking перед merge у `main`.

---

# 76. Change record — v4.3.20 UPCOMING STATUS ALIGNMENT

## UPCOMING-STATUS-001 — mobile status badge stays in the header

На mobile/PWA картка `Найближчі` тримає статус бронювання у верхньому правому куті заголовка незалежно від довжини назви техніки. Назва техніки займає ліву гнучку колонку й може переноситися, але не має права виштовхувати `Підтверджена` / інший status chip на окремий рядок під назву.

### CHANGED

- Заголовок mobile `Найближчі` використовує дві колонки: `minmax(0,1fr)` для назви техніки та `max-content` для status chip.
- Довгі назви на кшталт `Puzzi + Jimmy + робот` можуть переноситися тільки всередині лівої колонки.

### FIXED

- `Підтверджена` більше не падає під назву техніки у довгій картці й лишається вирівняною праворуч зверху, як у коротких бронюваннях.

### PRESERVED

- Дані бронювання, статусна машина, час, extras, клієнт, телефон, доставка, кнопки `Деталі` / `Видати техніку`, фінанси, Supabase, RETURN/SMS/referral, public booking та VA HOME не змінюються.
- Desktop/tablet layout поза mobile breakpoint не змінюється.

### TESTS

- `scripts/test-v4-3-20-upcoming-status.mjs` — static contract для двоколонкового title/status layout і PWA asset/cache.
- `scripts/admin_upcoming_status_v4320_qa.py` — browser regression на 390 / 430 px із довгою назвою `Puzzi + Jimmy + робот`.
- Full canonical Static/build + Browser/PWA QA залишається release-blocking перед merge у `main`.


---

## UI-009 — booking detail finance hierarchy

- Mobile booking detail separates factual money received from client from charges accrued by the rental.
- `Отримано від клієнта` contains factual prepayment and factual deposit only; a deposit is factual received money only after issue/completion, and a waived prepayment remains 0.
- `Нараховано` contains rental, paid extras and delivery.
- The summary exposes `Отримано`, `Витрати` and one final `До повернення` / `До доплати` result without changing settlement formulas.
- This is a presentation layer over existing booking finance data; it does not create a second pricing or settlement source of truth.

# 77. Change record — v4.3.21 BOOKING DETAIL FINANCE HIERARCHY

### ADDED

- **UI-009** — dedicated mobile booking-detail finance section with received/charged grouping and explicit final result.
- `assets/admin-v4321.js` / `assets/admin-v4321.css` and targeted static/browser regression coverage.

### CHANGED

- Mobile booking detail moves finance out of the generic information row into a dedicated compact finance surface.
- Received money is visually separated from rental charges: prepayment/deposit vs rental/extras/delivery.
- Summary hierarchy is `Отримано` → `Витрати` → `До повернення / До доплати`.

### FIXED

- Prepayment and deposit no longer visually read as part of rental expenses inside booking detail.
- The detail screen now gives the same clear settlement direction as the booking-list finance summary while preserving a fuller breakdown.

### PRESERVED

- Finance formulas, prepayment/deposit facts, rental/extras/delivery amounts, discounts, settlement persistence and booking statuses are unchanged.
- Supabase schema/functions/data, public booking, SMS/RETURN/referral, availability, delivery pricing and VA HOME are unchanged.
- Desktop admin is unchanged; this layer is scoped to mobile/PWA booking detail.

### TESTS

- `scripts/test-v4-3-21-booking-detail-finance.mjs`.
- `scripts/admin_booking_detail_v4321_qa.py` at 390 / 430 px with screenshot evidence and overflow checks.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.

---

# 78. Change record — v4.3.22 BOOKING DETAIL FINANCE POLISH

### ADDED

- `assets/admin-v4322.js` / `assets/admin-v4322.css` add a presentation-only polish layer on top of the canonical v4.3.21 booking-detail finance surface.
- `scripts/test-v4-3-22-finance-polish.mjs` and `scripts/admin_booking_v4322_finance_polish_qa.py` lock the approved mobile hierarchy at 320 / 390 / 430 px.

### CHANGED

- **UI-009** — the finance header no longer repeats `Разом витрати`; detailed charges and the summary remain the single visible sources for that amount.
- The mobile received group is labeled `Отримано`; the manager-facing deposit label is `Застава` with helper copy `повертається після розрахунку`.
- The compact two-column summary is `Отримано` / `Нараховано`; the final full-width result remains the canonical `Повернено клієнту`, `До повернення`, `Доплату отримано` or `До доплати` state supplied by the existing settlement source.
- Completed booking actions use a deliberate hierarchy: `Деталі розрахунку` full width, then `Приведи друга` and `Ще`; `Виправити статус` stays owned by the existing status-correction action and is reached through `Ще`.

### FIXED

- Removed the duplicated expense total and the nested green/red framed-card effect inside the finance card.
- Completed booking actions no longer render as an equal-weight vertical ladder.
- `Ще` does not create a second action implementation; it delegates to the existing `data-action="status"` control.

### PRESERVED

- All finance amounts/formulas, prepayment/deposit facts, rental/extras/delivery/chemistry values, discounts, refund/due math, persistence and booking status transitions are unchanged.
- Existing `data-action` handlers remain the only action source; v4.3.22 does not call backend endpoints or recalculate money.
- Supabase, public booking, SMS/RETURN/referral, delivery pricing, availability, desktop admin and VA HOME are unchanged.

### TESTS

- `scripts/test-v4-3-22-finance-polish.mjs` via canonical `test:pwa-static`.
- `scripts/admin_booking_v4322_finance_polish_qa.py` via canonical `test:admin-booking-flex` at 320 / 390 / 430 px with overflow and action-delegation checks.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.

# 79. Change record — v4.3.23 BOOKING STATUS FILTER POLISH

### ADDED

- `assets/admin-v4323.css` adds a presentation-only mobile/PWA polish layer for the booking status filter rail.
- `scripts/test-v4-3-23-booking-filter-polish.mjs` and `scripts/admin_booking_v4323_filter_polish_qa.py` lock the approved filter treatment at 320 / 390 / 430 px.

### CHANGED

- The booking status selector keeps the same four canonical filters but uses one calmer segmented surface with no internal vertical dividers.
- Count values stay visible and move into the normal inline flow instead of floating in circular corner badges.
- The active segment uses a restrained gold tint and subtle inset definition instead of a heavy outlined tile.
- Narrow mobile widths allocate more room to the longer `Підтверджені` label while keeping all four filters visible.

### FIXED

- Removed the visually noisy divider-and-badge treatment that made the booking filter row look like a table.
- Prevented the long confirmed-status label from feeling cramped on narrow iPhone widths.

### PRESERVED

- Filter labels, `data-filter` values, counts, click handlers, booking status semantics and list filtering remain unchanged.
- Booking finance, pricing, deposits, prepayment, delivery, Supabase, RETURN/SMS/referral, availability, VA HOME and desktop behavior are unchanged.
- Canonical package/build baseline remains `4.3.0 / 4300`.

### TESTS

- Static gate verifies v4.3.23 load order, service-worker cache inclusion, mobile scoping, inline counts and untouched filter semantics.
- Browser gate verifies all four filters stay visible and clickable at 320 / 390 / 430 px, with no page or rail overflow, no heavy active border and no circular count badges.

# 80. Change record — v4.3.24 DESKTOP BOOKING POLISH

### ADDED

- `assets/admin-v4324.css` adds a presentation-only desktop polish layer for the booking status toolbar.
- `scripts/test-v4-3-24-desktop-booking-polish.mjs` and `scripts/admin_booking_v4324_desktop_polish_qa.py` lock the desktop treatment and sticky-header safety.

### CHANGED

- Desktop booking filters keep all eight canonical statuses and the same `data-filter` behavior, but use calmer compact chips with inline counts instead of circular count badges.
- The active filter uses a restrained gold tint rather than the heavy filled treatment.
- The desktop sticky filter rail keeps an 8 px safe inset inside the scroll pane so it cannot tuck under the fixed top bar.
- The booking content pane keeps a small top safety offset and scroll padding so the operational cards begin cleanly below the fixed header boundary.

### FIXED

- Removed the visually noisy desktop count bubbles and oversized active filter treatment.
- Prevented the sticky booking filter rail from occupying the negative top offset used by the older desktop density layer.

### PRESERVED

- Filter labels, counts, `data-filter` values, click handlers, booking status semantics and list filtering remain unchanged.
- Operations-card actions and metrics remain unchanged.
- Mobile/PWA v4.3.23 filter treatment remains unchanged.
- Booking finance, pricing, deposits, prepayment, delivery, Supabase, RETURN/SMS/referral, availability and VA HOME are unchanged.
- Canonical package/build baseline remains `4.3.0 / 4300`.

### TESTS

- Static gate verifies desktop scoping, load order, service-worker cache inclusion, inline counts and untouched filter semantics.
- Browser gate verifies 1024 / 1280 / 1440 / 1648 px: all eight filters visible, no horizontal overflow, lightweight counts, restrained active state, operations row below the desktop scroll boundary and sticky rail below the fixed top bar.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.\n- Canonical QA is rerun from the documented release-candidate head before merge.

# 81. Change record — v4.3.25 PUBLIC BOOKING PUSH DELIVERY

### CHANGED

- Public website bookings continue to send an immediate Web Push from `vacleaner-booking-v5` using the canonical `public:new:<booking_id>` dispatch key.
- The admin service worker no longer suppresses the exact immediate payload titled `Нове бронювання VAcleaner`.
- `vacleaner-reminders-v1` remains the retry/fallback path and uses the same dispatch key, so a successfully delivered immediate push is not duplicated later.

### FIXED

- Fixed the failure mode where the backend successfully sent the public-booking Web Push and marked `public:new:<booking_id>` delivered, but `admin/sw.js` discarded that exact notification before calling `showNotification`.
- Because the reminder fallback saw the same event key as already delivered, the manager could receive no visible notification at all. The service worker now renders the immediate push instead of discarding it.

### PRESERVED

- Push subscription storage, VAPID keys, device limits, peer-admin issue/return notifications, reminder dispatch claims and booking deep links remain unchanged.
- Booking creation, pricing, availability, deposits, delivery, Supabase data contracts, RETURN/SMS/referral and VA HOME are unchanged.
- A failed provider send still leaves the dispatch retryable; a successful send remains deduplicated against the reminder fallback.
- Canonical package/build baseline remains `4.3.0 / 4300`.

### TESTS

- `scripts/test-v4-3-25-public-booking-push.mjs` verifies the worker no longer drops the immediate push and that direct/fallback paths share the canonical event key.
- Existing `test:process-metadata` and `check-build` guards now reject reintroduction of the service-worker suppression.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.

# 82. Change record — v4.3.26 EDITABLE CONFIRMATION MESSAGE

### ADDED

- The booking-processing modal now shows the generated customer confirmation message in an editable textarea.
- A `Відновити шаблон` action restores the generated message after manual edits.
- `assets/admin-v4326.css` provides responsive styling for the editable message area on mobile/PWA and desktop.
- Dedicated static and browser regression tests cover editability, reset behavior, copy-source behavior and viewport containment.

### CHANGED

- The generated message still updates automatically from booking/customer data until the manager starts editing it manually.
- Once the manager types into the message, later form changes no longer overwrite that manual text during the current modal session.
- `Скопіювати текст` now copies exactly what is currently visible in the editable field, including manager edits.

### PRESERVED

- Editing the outgoing message does not change booking dates, pricing, deposit, prepayment, customer data, processing flags, status transitions or backend payloads.
- The editable text is a per-send working copy only; it is not persisted into booking data.
- Existing generated template content, document rules, Telegram/Instagram contact actions and confirmation workflow remain unchanged.
- Canonical package/build baseline remains `4.3.0 / 4300`.

### TESTS

- `scripts/test-v4-3-26-editable-confirmation-message.mjs` verifies the integrated runtime contract and service-worker asset wiring.
- `scripts/admin_booking_v4326_confirmation_message_qa.py` verifies editing/reset behavior and no overflow at 320 / 390 / 430 / 1024 px.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.

# 83. Change record — v4.3.27 PENDING DOCUMENTS REMINDER

### CHANGED

- A new-client booking may be saved and confirmed after the 200 грн prepayment even when the identity document has not yet been received.
- Processing still requires that the manager has contacted the customer, sent the rental terms, and (for confirmation) recorded the 200 грн prepayment.
- Document completion is no longer a blocking condition for booking confirmation.

### ADDED

- Confirmed / waiting-payment / issued booking cards show an amber `Документи не отримані` reminder while a new client's document is still pending.
- The `Найближчі` issue row shows the same reminder before handoff.
- The issue modal displays a visible warning and a direct `Додати документи` action before equipment handoff.
- The process modal explains that documents may be collected after prepayment but should be completed before issue.

### DATA CONTRACT

- No new database columns are introduced.
- Existing `extras.processing.documents_required` and `extras.processing.identity_verified` remain the source of truth.
- For a new client, `identity_verified` becomes true only when the document checkbox is confirmed and a document number of at least four characters is present.
- Repeat / known clients are not marked as pending documents.

### PRESERVED

- Booking pricing, availability, delivery, deposits, prepayment amount, status transition API, Supabase tables, RETURN/SMS/referral and VA HOME remain unchanged.
- Existing editable confirmation-message behavior from v4.3.26 remains unchanged.
- Issuing equipment is not hard-blocked by the reminder; the manager sees the warning and can add documents from the issue flow.
- Canonical package/build baseline remains `4.3.0 / 4300`.

### TESTS

- `scripts/test-v4-3-27-pending-documents-reminder.mjs` verifies that document checks no longer block paid confirmation, that the processing metadata remains authoritative, and that reminders are wired into booking, upcoming and issue flows.
- `scripts/admin_booking_v4327_pending_documents_qa.py` verifies the reminder surfaces on mobile and desktop without horizontal overflow.
- Full canonical Static/build + Browser/PWA QA remains release-blocking before merge to `main`.



# 84. Change record — v4.3.28 PREPAYMENT PERSISTENCE

### FIXED

- In the admin processing flow, marking `Передплата 200 грн отримана` and pressing the save action now results in a confirmed booking instead of returning to `waiting_payment` with 0 грн received.
- While the 200 грн checkbox is active, the save action is explicitly labelled `Зберегти й підтвердити` so its effect is unambiguous.
- After the transition, the booking reloads with the real prepayment state and the finance block includes the 200 грн received.

### PRESERVED

- If the 200 грн checkbox is not active, a new processed request still moves to `waiting_payment`.
- Missing new-client documents remain non-blocking after payment: the booking is confirmed and the existing document reminder remains until the document is added and verified.
- The separate explicit `Підтвердити бронювання` action still requires the 200 грн checkbox.
- Pricing, deposit policy, delivery, RETURN/SMS/referral behavior, Supabase schema and VA HOME are unchanged.

### DELIVERY

- Admin service-worker source cache is bumped to `4328`; the standard release stamper may rewrite the cache namespace to the canonical package build during CI.
- `scripts/test-v4-3-28-prepayment-persistence.mjs` guards the paid/unpaid processing transitions and PWA delivery path.


# 85. Change record — v4.3.29 PREPAYMENT CACHE BUST

### ADDED

- Canonical build `4329` as a dedicated delivery boundary for the v4.3.28 prepayment-persistence fix.

### CHANGED

- Release stamping now produces fresh admin asset URLs, `PWA_BUILD`, service-worker registration URL and service-worker cache namespace from `4.3.29 / 4329`.
- Historical v4.3.x PWA regression checks accept the current canonical v4.3.x stamped build instead of freezing the release at `4300`.

### FIXED

- Installed iPhone/PWA clients no longer stay on the old `4300` admin runtime after the prepayment fix ships.
- The active runtime contains the v4.3.28 flow where `Передплата 200 грн отримана` saves the payment and confirms the booking.

### PRESERVED

- Booking finance logic, tariffs, deposit policy, delivery, RETURN/SMS/referral, Supabase schema/functions and VA HOME behavior are unchanged.
- Missing documents remain a non-blocking reminder after paid confirmation.

### TESTS

- Canonical Static/build QA must stamp and validate build `4329`.
- Existing v4.3.28 prepayment-persistence regression remains part of `test:pwa-static`.
- Full Browser/PWA QA remains mandatory before merge to `main`.

### RELEASE

- Canonical release: `4.3.29 / 4329`.


# 86. Change record — v4.3.30 HOME RESET EQUIPMENT DISCLOSURE

### ADDED

- Interactive HOME RESET equipment disclosure in the mobile booking detail.
- The expanded list shows the four operational units included in the kit: Kärcher Puzzi 8/1, Kärcher SC 2 Deluxe, Jimmy JV35 and the ABIR WD8 window robot.
- Keyboard-accessible toggle behavior with `aria-expanded`, `aria-controls`, Enter and Space support.

### CHANGED

- The existing chevron on the HOME RESET equipment row now represents a real action instead of a decorative affordance.
- Expansion happens inline, so the manager keeps the booking context and does not navigate away from the client/order screen.

### FIXED

- The HOME RESET chevron in mobile booking detail is no longer a decorative dead-end: it now opens the actual kit composition.
- Managers no longer need to leave the booking or remember the HOME RESET composition to verify which units must be prepared.

### PRESERVED

- Product pricing, booking contents, inventory resource mapping, deposits, gifts, delivery, finance and client data are unchanged.
- Non-HOME RESET equipment rows keep their previous behavior.

### TESTS

- `scripts/test-v4-3-30-home-reset-equipment.mjs` guards release wiring, the four-item kit and accessibility contract.
- `scripts/admin_booking_v4330_home_reset_qa.py` checks 390/430 px interaction, containment, keyboard toggle and non-HOME RESET isolation.
- Full Static and Browser/PWA QA remain mandatory before production merge.

### RELEASE

- Canonical release: `4.3.30 / 4330`.


# 87. Change record — v4.3.31 TELEGRAM BOOKING SOURCE

### ADDED

- Telegram as a first-class booking source in the admin create/edit booking form.
- Dedicated Telegram cohort in source analytics.

### CHANGED

- Booking source selector now shows: Instagram → Telegram → Телефон → Сайт → Інше.
- Source labels and source-performance analytics recognize `telegram` explicitly.

### FIXED

- Telegram-origin bookings no longer need to be saved as `Інше` or misclassified under another channel.
- Analytics no longer collapses `source = 'telegram'` into the generic Other bucket.

### PRESERVED

- Public website bookings still use `vacleaner_website` and appear as `Сайт`.
- Booking pricing, inventory, delivery, finance, referral, customer contact preferences and Telegram contact fields are unchanged.

### TESTS

- `scripts/test-v4-3-31-booking-source-telegram.mjs` guards selector, label and analytics mapping.
- `scripts/test-analytics-decision.mjs` covers Telegram as its own source cohort.
- Full Static and Browser/PWA QA remain mandatory before production merge.

### RELEASE

- Canonical release: `4.3.31 / 4331`.


# 88. Change record — v4.3.32 REACT HYDRATION AND CACHE CONSISTENCY

### CHANGED

- Canonical release: `4.3.32 / 4332`; HTML/RSC asset references, admin runtime and service-worker cache/registration share this build.

### FIXED

- `scripts/sync-public-hydration.mjs` synchronizes the retained static export with its client footer, home copy and gift link, booking empty state and consent, and server-rendered solution/package/process Flight sections.
- Booking add-on attributes are retained during hydration; existing pickup notes and related guides are no longer discarded by React recovery.
- The legacy compatibility stylesheet now mirrors the existing modular promo field grid span, keeping the initial booking markup consistent across both style bundles.

### ADDED

- Public DOM enhancements execute only after the owning React page commits, through `assets/public-hydration.js` and the `vacleaner:hydrated` event. Hydration errors are neither suppressed nor filtered.

### PRESERVED

- The approved final public layout and existing booking, pricing, contact, finance and PWA behavior remain the intended baseline; no CSS redesign is part of this release.

### TESTS

- Canonical browser QA includes `test:public-hydration`: sitemap routes on desktop/mobile, booking product selection and delayed client scripts, with runtime errors treated as failures.
- Production publication and live Supabase integration require separate verification; this change does not deploy backend functions.


# 89. Change record — v4.3.33 ADMIN ENTRYPOINT AND FINANCE CONSISTENCY

### FIXED

- GitHub Pages resolves `/admin/bronuvannia` to `admin/bronuvannia.html` before the directory index. This alias now serves the current canonical shell, including desktop finance styles and receipt deduplication, instead of the obsolete Glass-only export.
- Booking-card received totals and deposit explanations, preliminary settlement and rental completion use the approved current presentation at all three admin entrypoints.
- Desktop settlement summaries scroll with the form so a tall summary can reveal its final refund/due amount above the fixed footer; the existing sticky summary could conceal this amount on shorter windows.

### CHANGED

- Canonical release: `4.3.33 / 4333`; every local asset reference and PWA cache carries the release build.
- The v4.3 admin-shell contract requires both entrypoints to contain the current finance assets and to be byte-identical. The obsolete v4.1.63 HTML freeze remains applicable only to older release branches.

### ADDED

- Release stamping mirrors the fully stamped canonical `admin/bronuvannia/index.html` into its `.html` compatibility alias. Pages artifact verification also rejects missing or divergent entrypoints.
- Browser QA loads the complete deployed HTML with Pages-style extensionless precedence, opens both settlement forms and checks booking-card receipt deduplication, money alignment, query/hash preservation and unchanged refund examples on all entrypoints at 320 / 390 / 430 / 768 / 1024 / 1280 / 1440 / 1648 / 1920 px.

### PRESERVED

- Existing admin URLs, authentication/session handling, links, finance calculations, booking statuses, prices, deposits and backend functions are unchanged. The financial forms are not submitted against production during visual checks.
- The canonical approved visual design and the v4.3.32 public React hydration fix remain intact.

### TESTS

- `test:current-contracts`, `verify:artifact` and `test:admin-entrypoint-finance` guard source, deploy artifact and full-page browser behavior respectively. Browser evidence is retained in CI.
- Full canonical static and browser/PWA QA is required before the single production commit, followed by Actions/deploy and live checks of the extensionless route.


# 90. Change record — v4.3.34 ROLLING PUBLIC BOOKING CALENDAR

### ADDED

- Targeted static regression verifies the rolling date-bound contract in both public calendar source and hydration runtime.
- Browser regression opens the real custom calendar from stale static-export bounds and verifies that it lands on the current local month with the past-month arrow blocked.

### CHANGED

- Canonical release: `4.3.34 / 4334`; cache-busted public assets and release stamping move to build `4334`.
- Public booking date bounds now roll from the user's local current date while preserving the configured/static booking horizon instead of treating the export-day `min/max` as permanent values.

### FIXED

- Public booking no longer opens on **Серпень 2026** merely because the static export carried `min="2026-08-05"`. On 11 October 2026 an empty booking calendar opens on **Жовтень 2026**.
- A stale saved date outside the current allowed range no longer pins the calendar view to a past month.

### PRESERVED

- Rental pricing, weekend logic, availability/resources, delivery, prepayment, deposits, booking statuses, SMS/referral, Supabase functions and VA HOME are unchanged.
- A valid future date already selected by the customer still opens its own month; return-date `+1 day` behavior remains unchanged.

### TESTS

- `test:booking-date-default` guards source/runtime date rollover and horizon preservation.
- `test:public-booking` executes the stale-bound browser scenario and verifies current-month opening.
- Full canonical static + Browser/PWA QA remains mandatory before squash-merging the single production release commit into `main`.

# 91. Change record — v4.3.35 FINANCE CHARGES AND CHEMISTRY ABOVE EIGHT

### ADDED

### FIN-CHARGE-001 — positive manual charges
- The manager's issued/completed rental finance form supports a nonnegative fixed `+ грн` charge, with a required brief reason when amount is positive. Amount zero removes the charge.
- Persist in `vacleaner_bookings.extras.manual_charge = { amount, reason }` (or `null`), with amount validated server-side up to 100000 and reason sanitized to 160 characters. No table migrations.
- This is **not** a discount, a deposit, an advance payment, a referral credit or a delivery tariff. It is added only once to `extras_amount` and `total_amount`; it is never discounted by rental promotions.
- `save_finance` requests without manual charge fields (such as the issue flow) must preserve any stored charge. Explicit zero clears it, subsequent edit replaces it instead of incrementing; reload and reopen show persisted amount/reason.
- The existing extension action is the only means of changing reserved rental date/time and checking inventory conflicts. A fee reason such as "Продовження на 2 години" alone **does not** change reserved slots.

### CHANGED

### FIN-CHEM-001 — more than eight Puzzi packets
- Standard issued quantity is eight; after additional packets are physically provided, the manager may record actual use over eight, up to a protected maximum of 100. Backend, frontend and both active settlement modules must agree.
- Each paid packet is charged at `catalog.puzziPacketPrice` (fallback 50 грн). The existing **two free Puzzi packets** gift continues to deduct exactly two when eligible and explicitly selected; VA HOME diffuser gifts do not activate free packets.
- Non-Puzzi booking still has zero Puzzi chemical charge. Rental pricing, weekend tariffs, deposits, availability and other extras are unchanged.

### FIXED
- Older releases silently clamped ten actual Puzzi packets to eight and had no independent +UAH finance line.

### PRESERVED / INTEGRATION
- `settlementFromBooking` computes selected extras + actual chemistry + manual charge; `save_deposit_return` trusts the saved authoritative amount, and extension recalculation preserves charges.
- Prepayment 200 грн, deposits, delivery, discounts/referral, SMS, VA HOME and Supabase auth/schema are unchanged. No backend mutation is authorized without full QA and isolated VAcleaner-only deployment.

### TESTS
- `test:finance-additions` covers >8 packets, two-packet gift, independent positive amount, repeated save/replace/clear, extension agreement, discounts, non-Puzzi protection and source contracts.
- `test:admin-return-gift-persistence` checks manager entry, required reason, live calculation, submit, reload/reopen and persisted +150 грн/10-packet scenario.
- Full Static, Browser/PWA, regression, cache-version and production-deploy verification are mandatory.


# 92. Change record — v4.3.36 WAIVER-AWARE STATUS CORRECTION

### ADDED
- Regression coverage for status correction when a booking uses the approved no-prepayment waiver.
- Human-readable manager messages for payment-related status-correction rejections.

### CHANGED
- Status eligibility now evaluates a shared paid-or-waived prepayment prerequisite instead of checking only `prepayment_paid = true`.
- Canonical release moves to `4.3.36 / 4336` with the corresponding PWA/cache stamp.

### FIXED

### STATUS-CORR-002 — prepayment waiver counts as a valid prerequisite
- Manual status correction must treat an active `extras.prepayment_waiver.active = true` as equivalent to the satisfied prepayment prerequisite for status eligibility.
- A booking with an approved prepayment waiver may be corrected to `confirmed`, and may be corrected to `issued` when its deposit is actually recorded as paid.
- `completed → issued` rollback remains available for waived bookings: settlement completion/return-payment flags reopen, while recorded rental amounts, chemistry, surcharge, deposit receipt, history and audit data remain intact.
- This rule does **not** fabricate a 200 грн prepayment: `prepayment_paid` stays false and `prepayment_amount` stays zero for waived bookings.

### UX
- Status-correction errors must be presented as human Ukrainian manager messages. Raw backend codes such as `issue_payment_required`, `prepayment_required` and `deposit_already_received` must not be shown directly in the modal.

### PRESERVED
- Inventory conflict checks, referral rollback protection, actual deposit requirements, financial amounts, booking dates/resources, delivery and ordinary paid-prepayment bookings are unchanged.
- Status correction still cannot target `completed`; completion remains owned by the return/settlement flow.

### TESTS
- `test:status-waiver-correction` guards paid-or-waived prerequisite semantics, completed→issued settlement reopening and human error copy.
- Full canonical Static and Browser/PWA QA remain mandatory before production deployment.

### RELEASE
- Canonical release: `4.3.36 / 4336`.

# 93. Change record — v4.3.37 DELIVERY PERSISTENCE AND BACKEND PARITY

### CHANGED
- Candidate version/build and generated public/admin asset cache namespaces move to `4.3.37 / 4337` through the existing deterministic stamp; no public UI or price changes.

### FIXED
- **BOOK-ADMIN-LOGISTICS-002** — admin create/edit persists independent outbound/return methods, legs, factor and route trip multiplier. Zero/one/two VAcleaner legs use 0/50/100% of the round-trip quote; a positive manual delivery amount is already final and is never halved again.
- An older client omitting direction fields preserves an existing one-way choice when fulfillment is unchanged. Explicit switching to self-pickup clears delivery legs and charges. Existing delivery amounts remain preserved on legacy edits without a new amount or explicit directions.
- No historical booking is rewritten in the background; no schema migration or bulk finance recalculation is part of this release.

### ADDED
- `test:backend-logistics` executes the real TypeScript HTTP handler and generated JavaScript fallback against isolated Supabase I/O fixtures. It verifies create, reload, edit, idempotent retry, all four logistics choices, manual overrides, legacy edits, reservation failures, authorization and >8 chemistry packets/manual charges. It makes no production writes.
- `check:backend-live -- --snapshot=/path/to/connector-export.json` compares the authenticated live Edge Function export with repository source, recursively checking local dependency hashes, project, status and gateway JWT configuration. A green static inventory check is never a live deployment-parity claim.
- Production inventory refreshed from read-only Supabase metadata on 20 October 2026, including prepayment waiver and notification dispatch claims. Observed function metadata is updated only after live verification; a separate rollout checkpoint records the tested source commit and rollback reference. Frontend deployment is verified separately.

### RELEASE / QA
- Canonical candidate: `4.3.37 / 4337`. Separate branch, PR and full Static + Browser/PWA gates are required; production deployment requires the owner's approval of the reviewed candidate.
- Before the isolated admin backend deployment, save its current full bundle and verify the observed version/hash have not changed. Deploy only `vacleaner-admin-bookings-v4` and its reviewed local files; verify live dependency hashes afterwards before updating the production inventory.
- Branch/PR workflow supersedes the earlier optional-branch release wording.

### TESTS
- `test:backend-logistics`: real handler/source-fallback persistence tests plus drift-check negative controls, including stale snapshots and missing dependencies.
- Existing Static, finance, booking, public, Browser/PWA and responsive gates remain required; green fixtures do not claim a live database write or physical-iPhone verification.

### PRESERVED
- Public booking, tariffs, discounts, prepayments/waivers, deposits, settlement, resource reservation authority, SMS/referral, other Edge Functions and VA HOME are unchanged.
- Financial rules remain protected by existing finance/booking regressions; a stored fee reason does not extend reserved date/time.


# 94. Change record — v4.3.38 / PWA session recovery

### ADDED

- AUTH-001: shared authenticated requests and isolated session-recovery/browser/dispatch regression coverage.

### CHANGED

- Settings, documents, push and the waiver adapter use the existing session authority.

### FIXED

- Delayed 401 refresh churn, terminal refresh rejection loop and stale refresh overwriting logout/sign-in.

## AUTH-001 — one session recovery path

- Admin API, settings saves, private document requests, push management and the prepayment-waiver adapter use the same authenticated request helper and existing session storage. Public settings GET remains unauthenticated and never refreshes a missing/expired manager session.
- A known expired or near-expiry access token is refreshed before a protected request. Unknown legacy token formats retain the bounded 401 recovery path. Client-side expiry decoding schedules refresh only; server authorization remains authoritative.
- Concurrent refreshes share one promise and the existing persistent-session Web Lock. A late 401 carries the rejected access token, allowing the caller to reuse a token already refreshed by another request.
- A terminal refresh rejection (401/403 or a recognized invalid/revoked-refresh-token 400) reaches the existing sign-in path as 401. Network, rate-limit and server failures preserve the remembered session and the retry UI.
- An outstanding refresh cannot restore a logged-out session or overwrite a newly signed-in session. A changed session aborts the old request.
- Only an explicit 401 permits one replay. Network failures, 403, 429 and 5xx do not automatically replay booking/finance or other mutations.

### PRESERVED

- Trusted-device preference, 30-day idle policy, current-device logout, PWA update/cache behavior, all finance and booking formulas, prepayment waiver eligibility, inventory authority, SMS rules, Edge Functions and VA HOME objects.
- No backend deployment or production booking/finance writes are required for this frontend candidate.

### TESTS

- `scripts/test-admin-refresh-singleflight.mjs` retains concurrent refresh coverage.
- `scripts/test-admin-session-recovery.mjs` executes the real request/recovery code and adapters with isolated HTTP fixtures, including terminal auth errors, delayed 401s, logout/login races and no replay after uncertain mutation outcomes.
- `scripts/admin_session_recovery_qa.py` exercises the shipped admin artifact and real retry/sign-in UI with mocked Auth/API at 320/390/430/768/1440 px.

### REMINDER AUDIT — 20 October 2026

The isolated 503 at 2026-10-19 19:00:13 UTC has gateway error `SUPABASE_EDGE_RUNTIME_SERVICE_DEGRADED`; adjacent cron requests at 18:59 and 19:01 returned 200. The cron is active every minute. This is not evidence of a reminder-handler defect. Existing atomic dispatch leases prevent concurrent sends, delivered events stay deduplicated and unsuccessful sends remain retryable. Live reminder v9 has notification-label differences from the repository; dispatch/retry behavior is the same. No reminder deployment is included.

- `scripts/test-reminder-dispatch.mjs` executes the real reminder dispatch helper with isolated claim/provider fixtures for concurrency, delivered-event dedupe and failed-send retry. The same helper was checked against live v9; production sends were not triggered.


# 95. Change record — v4.3.39 / rental status guards

### ADDED

## STATUS-GUARD-001 — authoritative issue prerequisites
- The admin v4 `update → issued` path requires stored `deposit_paid = true` plus either stored `prepayment_paid = true` or `extras.prepayment_waiver.active = true`. Request fields cannot fabricate these facts.
- A waiver does not create a payment: false/zero prepayment fields remain false/zero. Existing correction prerequisites remain unchanged.
- An already-issued retry returns the stored booking without writing payments, timestamps, audit entries or notifications.

### CHANGED

## STATUS-GUARD-002 — one completion path
- General `update → completed` is rejected with `settlement_required`, including requests carrying refund/due confirmation flags. Completion belongs to existing `save_deposit_return` and its authoritative settlement calculation/confirmation checks.
- The manager receives a Ukrainian instruction to accept the return and confirm the final settlement. Issue prerequisite errors also have Ukrainian labels.
- Existing saved rentals are not rewritten. Prices, chemistry, manual fees, delivery, discounts, inventory, extension and status-correction behavior stay unchanged.

### FIXED
- Generic status requests can no longer bypass stored issue prerequisites or the final settlement handler.

### PRESERVED
- Existing prices, finance records, approved waivers, inventory and idempotent issue behavior.

### TESTS
- `test:rental-status-guards`: real TypeScript and generated deployment-JavaScript handlers with isolated Supabase I/O; payment/waiver/deposit matrix, no-write rejection, untrusted request flags, retry, completion bypass, refund and due settlement.
- `test:rental-status-guards-browser`: shipped assets at 320/390/1440 px, clear rejection, enabled retry, no automatic mutation replay or horizontal overflow.
- Full canonical static/browser/PWA gates and reviewed screenshots are required. Only admin v4 needs a backend deployment; no schema/data migration or other function deployment.


# 96. Change record — v4.3.40 / PWA startup and cache

### ADDED
- STARTUP-001: one shared initial/recovery data load. Settings and all five existing business reads begin together; settings settle before applying data, recalculating calendar slots or rendering the first working view.
- CACHE-001: exact same-origin `/assets/*.js|css?v=<worker build>` requests use the current worker cache first. A cache miss fetches and stores the resource; other versions, extra query parameters and unversioned assets retain network-first behavior.
- The deterministic build derives the worker install asset list from the canonical admin HTML, including every shipped JS/CSS layer. Fresh-install offline support must not depend on a second online launch; missing precache files fail the build.

### CHANGED
- Focus, pageshow, visibility and polling do not start a competing read while initial/full refresh is pending. Repeated starts bind one set of activation listeners and one 15-second interval. Later activation and manual refresh still read authoritative API data.
- Startup retry, online recovery and live first-load recovery use the same settings/data path. No dataset is deferred or shown as a fabricated empty financial result.
- HTML remains network-first with the existing offline shell fallback. Cache writes are tied to the fetch event lifetime; quota/unavailability cannot discard a successful network response.

### FIXED
- Activation events during startup no longer duplicate the initial settings/business requests. The initial fingerprint is established after loading, avoiding a redundant redraw of unchanged data.
- Reopening an installed manager can reuse release-addressed JS/CSS without fetching those bytes again.
- Runtime cache copies are created before any asynchronous cache operation, so the browser cannot consume the network response before it is cloned.
- Successful startup/recovery clears the loading accessibility state for every initial view, including mobile Upcoming.

### PRESERVED
- API requests, authentication, mutation replay rules, finance/booking/status guards, settings authority, push behavior and the user-controlled PWA update/skip-waiting flow. No Supabase deployment, schema migration, live booking writes or VA HOME changes.
- Cache storage contains static resources, not API responses or a second financial source of truth. Offline startup keeps the existing explicit retry/error behavior.

### TESTS
- `test:pwa-startup`: real startup/live functions and worker fetch handler with isolated I/O; parallel reads, coherent settings, single flight, failure/retry, activation listeners, exact build keys, offline misses, API bypass and cache quota failure.
- `test:admin-startup-browser`: shipped assets at 390/1440 px with controlled API delays, repeated timing samples and focus/pageshow during startup; later focus remains live.
- `test:pwa-cache-browser`: real worker lifecycle, warm resource reuse, network-first HTML, offline shell/API failure and waiting-worker update consent.
- Precache coverage and the first offline launch are checked before priming runtime caches; update fixtures serve coherent next-build HTML/runtime/worker URLs.
- Full canonical Static/build and Browser/PWA gates plus responsive screenshots. Lab timing does not claim production Core Web Vitals or a physical iPhone/Safari run.


# 97. Change record — v4.3.41 / PWA update lifecycle

### ADDED
- UPDATE-001: regression coverage executes the real worker registration function with an already-installing or already-installed worker, a waiting worker and an offline registration failure.

### FIXED
- Registration observes the current installing worker immediately, as well as future updatefound events. An installation event fired before register() resolves can no longer leave an installed update without its existing consent prompt.
- When an update check fails during offline startup, an existing exact `/admin/` registration remains the lifecycle authority. Its update listeners and online retry are still attached; no new worker is forced to activate.

### CHANGED
- Each worker is observed once. The existing prompt still checks controller/deferral state and remains hidden while a form or keyboard is active.
- Build 4341 gives the runtime fix its own immutable asset/cache identity, including devices that have already received build 4340.

### PRESERVED
- Version-addressed caching, complete first-install offline shell, network-first HTML, API/session authority, explicit skip-waiting consent, push/deep links, finance/booking/status logic, Supabase and VA HOME.

### TESTS
- `test:pwa-startup` covers missed updatefound ordering, immediate installed state, waiting state, duplicate observation, existing-registration offline recovery and no automatic activation.
- `test:pwa-cache-browser` retains the full first-offline/online/update sequence against real worker lifecycle at 390/1440 px; the update test is not bypassed by resetting the online page.
- Full canonical Static/build and Browser/PWA gates, finance/session regressions and visual review remain required. Physical Safari and live business mutations are not claimed.

# 98. Change record — v4.3.42 / Mobile forms and WebKit QA

### ADDED
- FORM-MOBILE-001: shipped mobile modal fields use at least 16 px text at the native mobile breakpoint and the existing phone-landscape bridge. Checkbox/radio controls retain their own appearance.
- WEBKIT-QA-001: a separate WebKit CI job verifies the same validated Pages artifact as Chromium. Pages deployment requires all three gates: Static/build, Chromium Browser/PWA, and WebKit.
- Read-only shipped-form regressions cover small/tall/landscape phone viewports, an iPhone browser profile and simulated standalone mode. Public hydration and startup single-flight also run in WebKit.

### CHANGED
- The mobile finance modal uses four explicit grid rows: header, rental identity, scrollable body and actions. The body ends above the action row; its padding no longer reserves space for an overlaid footer.
- The promoted Native client card preserves two-by-two KPIs, balanced quick actions, content-sized closed disclosures and readable history rows. Closed read mode does not reserve a disabled save footer.
- E2E checks exercise the actual independent outbound/return logistics buttons. The old injected fulfillment-select bridge is removed.

### FIXED
- The financial result can be scrolled fully into view on 844×390 without its lower edge being covered by actions.
- Legacy Native specificity no longer forces three KPI columns or leaves the last client action in half a row. Generic modal padding no longer inflates closed client disclosures.

### PRESERVED
- Completed-only client statistics, rental history, client contact/edit/save/navigation, amounts and financial formulas, chemistry and manual charges, prepayment/deposit guards, independent delivery legs and booking payloads.
- Session recovery, service-worker caching/update consent, authoritative APIs, current prices, Supabase/schema/business data and VA HOME. No backend deployment or live-data writes.

### TESTS
- `test:mobile-forms` and `test:webkit` load shipped HTML/assets with isolated read-only API fixtures; unexpected business mutations fail the run. No fixture CSS or compatibility DOM is injected.
- Cross-origin API fixtures supply explicit CORS and no-store headers instead of relying on browser-adapter inference. Public hydration failures retain failed-request diagnostics; assertions are not filtered or relaxed.
- Each public hydration case uses a fresh page with service workers blocked for routed API isolation. This avoids attributing a departing document's delayed-fetch cancellation to the destination page in WebKit (upstream Playwright #43120). Error-free hydration remains mandatory on every route; actual worker lifecycle remains in its separate network-backed suite.
- The new checks must fail against build 4341 and pass after the repair. Canonical Static/build and Browser/PWA gates, finance/booking/session regressions and screenshot review remain required.
- WebKit on Linux and an emulated iPhone/standalone flag are not a physical Safari/iPhone check. Native keyboard, hardware safe areas, installation and push delivery require a real device; existing Chromium worker lifecycle coverage remains required.

# 99. Change record — v4.3.43 / Client reads on demand

### ADDED
- Shipped-artifact request and interaction measurements for client disclosures in the mandatory Chromium and WebKit suites.

### FIXED
- Opening the client card previously issued four API reads for closed secondary disclosures, including a private-document view. Those reads now start only when the relevant disclosure opens.
- A disclosure permits one pending load, keeps its successful result within the current card and offers retry after failure. Detached-card responses cannot overwrite another card's SMS controls or download a private preview.

### CHANGED
- Canonical release/build: `4.3.43 / 4343`; the existing deterministic stamper provides a fresh PWA/static identity.
- Closed Benefits/SMS summaries use a neutral label until checked. Document metadata, contact editing, rental navigation, dirty-save controls and financial/business rules are preserved.

### TESTS
- `test:admin-read-performance` exercises shipped HTML/assets and real navigation in Chromium and WebKit at 390/1440 px in browser and simulated standalone mode. Read-only synthetic fixtures measure startup, view changes and client request counts; unexpected business mutations fail the suite.
- It covers closed sections, independent on-demand reads, pending/success deduplication, failed-read retry, fresh card instances and stale responses. The old build must fail the zero-read assertion.
- Existing Static/build, Browser/PWA, WebKit, booking/finance/session and actual worker-lifecycle gates remain mandatory. Laboratory timings are not physical iPhone or production network measurements.

### PRESERVED
- No backend deployment, schema/price changes, live booking/financial writes or VA HOME changes.

# 100. Change record — v4.3.44 / PWA idle rendering

### ADDED
- A whole-admin idle/render audit across ten views and detail, finance, client and booking forms using representative synthetic record volumes. It records application animation callbacks, DOM mutations and navigation timing in Chromium and WebKit; unexpected business writes fail the suite.

### CHANGED
- Canonical release/build `4.3.44 / 4344` supplies a new immutable static/PWA cache identity.
- Native presentation helpers update text and alert markup only when values actually change. Observers continue to handle newly mounted UI and live data.

### FIXED
- Continuous idle enhancement work caused by rewriting identical phone numbers, button/slot/SMS labels and alert markup.
- Conflicting Upcoming helpers repeatedly moved the same status between time and title areas. The approved final title placement now has one owner.
- Detail finance action normalization no longer removes/recreates text nodes when its approved label is already present.

### PRESERVED
- Visible layout, wording, icons, status placement, real DOM updates, click/save handlers and exact amounts. No financial or availability formulas, prices, API semantics, Supabase objects or business records are changed.
- Single-flight startup/live reads, session recovery, explicit worker-update consent, real offline caching, private documents, SMS consent and VA HOME isolation.

### TESTS
- `test:admin-idle` and its WebKit invocation test the actual shipped assets without fixture CSS. The previous build must expose continual idle work; the candidate must settle after render and react to later changes.
- Existing Static/build, Browser/PWA, WebKit, finance/booking/session and real-worker lifecycle gates remain mandatory, together with screenshot review and coherent version/build.


# 101. Change record — v4.3.45 / UI reliability

### ADDED
- A public load-recovery notice with retry and a manager telephone link, plus a shipped-artifact reliability suite for Chromium and WebKit.

### FIXED
- Competing booking total labels sustaining idle DOM work; repeated Smart Guide catalog reads; stale analytics build; keyboard focus escaping quiz/detail dialogs.

### CHANGED
- Public booking total label has one owner: booking-hardening presents «Вартість бронювання»; deposit-summary enhancement does not rewrite that label.
- Smart Guide reuses one in-flight catalog request and its successful result for the document lifetime. Failed/invalid responses retain the bundled catalog, suppress automatic duplicate reads for 10 seconds, and allow a later user-open attempt to retry.
- Booking analytics derives analytics_build from its stamped script URL.
- Quiz and admin booking detail dialogs contain keyboard focus, isolate the background and restore the launching focus when closing. Existing nested finance/client/booking modal return paths remain supported.
- React hydration/enhancement load failures and hydration stalls of 12 seconds expose a keyboard-accessible retry and manager telephone link. A late successful hydration removes a stall-only notice. No enhancement is started before hydration to recover from a failure.

### PRESERVED
- Prices, settlement, availability, catalog choices, quiz recommendations, promo/referral/SMS rules, backend functions/schema/settings and VA HOME are unchanged. Public analytics remains free of contact/document values. Existing explicit PWA-update consent and offline cache contracts remain required.

### TESTS
- test:ui-reliability runs shipped public/admin assets against isolated API fixtures: idle booking before/after selection, one catalog read, failure cooldown/retry, analytics build, keyboard containment/return, blocked chunk recovery and failed enhancement recovery.
- The same suite is part of the WebKit gate; existing static, public hydration, browser/PWA, finance, session and responsive gates remain mandatory.


- **PAGES-CI-001 / Deployment recovery, 2026-11-09:** production run `42670293611` finished all three QA gates successfully but created no `Deploy GitHub Pages` job and ended with workflow `failure`. Deployment condition now evaluates with explicit `always()` and requires `push` on `main` plus `success` from all three validation gates. It never deploys a PR/QA branch or after failed tests. No application code, build, Supabase, business logic or customer data changes.

# 102. Change record — v4.3.46 / Referral edit and truthful analytics

### ADDED
- REF-010: atomic service-role-only admin correction of a friend's referral code on an existing first rental, including attachment, replacement and removal.
- Explicit «Застосувати код друга» / «Прибрати код» buttons on eligible booking edits and human-readable backend errors.

### CHANGED
- Conversion from confirmed Instagram/Telegram program invitations remains an outreach-only KPI and funnel.
- The headline referrer, booking, completed and earned revenue KPIs now count all real referral uses in the selected period, including recommendations without a prior recorded invitation.
- Release/build 4.3.46 / 4346 and renewed iPhone PWA cache identity.

### FIXED
- Manager cannot add a legitimate referral code to an already-created booking; referral relationships are no longer only creatable during booking creation.
- «Привели друга» and booking KPIs previously appeared empty when actual recommendations lacked a prior CRM send event.

### PRESERVED
- Fixed −100 грн friend and −150 грн referrer reward (after completed), first-rental-only eligibility, non-stacking discount decision, source and messaging attribution, booking status guards, payments, deposits, delivery, inventory, chemistry, rental prices and VA HOME.
- Client/customer referral relationship and financial total update must be one transaction; no backfilling or reapplying a previously processed referral record.
- Попередньо враховані доплати за хімію, додаткові послуги та ручне `+ грн` не зникають під час зміни коду друга; коригується лише сума оренди.

### TESTS
- `test:referral-editor` statically guards UI action, authenticated backend, restricted database RPC and all-source-versus-outreach analytics.
- Full Static/build, Chromium Browser/PWA and WebKit gates must be green on the validated Pages artifact; production database migration and edge deployment require additional independent verification.
- WebKit CI runner is pinned to Ubuntu 24.04 (instead of moving `ubuntu-latest`/26.04): Playwright's bundled WPE browser requires ICU 74, absent from the upgraded GitHub Actions image. This is an environment compatibility fix, not a weakening of the browser gate.

## PAGES-CI-002 — evidence on failing Static/WebKit gates (2026-11-10)

- The deployment workflow `.github/workflows/pages.yml` runs all existing Static/build, Browser/PWA and WebKit gates before GitHub Pages publication. The `deploy` job remains forbidden for pull requests or unsuccessful QA.
- To diagnose WebKit startup failures in GitHub Actions, install Playwright WebKit and required runtime libraries on the supported Ubuntu 24.04 runner, with an explicit startup smoke step and diagnostic artifact even on failures. Restore the previously green Playwright WebKit cache step and cap install duration at 15 minutes; this avoids an indefinitely stalled dependency download without relaxing the mandatory WebKit QA.
- Static/build uploads `qa-release-summary.json` as `vacleaner-static-qa-failure` with `if: failure()`, when available, to surface the failing contract. This is evidence collection only and does not bypass a failed gate.
- Neither diagnostic change edits application behavior, service workers, prices, promotions, customer data or Supabase. Existing release/build stays **4.3.46 / 4346**.


# 103. Change record — v4.3.47 / Admin audit R1: reliable state and truthful metrics

### ADDED
- ADM-RELIABILITY-001: after a committed booking/finance/referral mutation, a failed subsequent read is a read-recovery state, not a failed mutation. The authoritative returned booking is applied locally; a persistent notice explains that changes were saved and its retry performs reads only. Never automatically replay a financial write.
- ADM-RELIABILITY-002: if the financial calculation was saved but settlement confirmation fails, keep the form, show the saved first phase explicitly, and reconcile against authoritative read data. A completed authoritative booking closes the flow without another settlement write.
- ADM-RELIABILITY-003: optional campaign/expiring-referral read failures retain the previous successful snapshot with an explicit stale/error notice and retry, rather than fabricating a successful empty state.
- ADM-RELIABILITY-004: booking customer lookups apply only to the current phone, current request sequence, and connected form. Removed forms dispose document-address and media-query listeners and pending lookup timers.

### CHANGED
- Settings localStorage contains only server-confirmed delivery/equipment values. Submitted drafts are normalized without persisting and remain editable on failure. No rollback overwrites later confirmed state.
- Generic admin dialogs derive their accessible name from the mounted heading. Explicit service-worker update waits until the current modal form is saved or closed.
- Referral editing remains a separate immediate atomic RPC operation. If other form fields have changed, save those first; applying a referral must not silently discard an unrelated booking draft.
- Financial results keep their existing arithmetic, but label incomplete expense accounting explicitly as based on entered expenses. Weekly copied reports carry the same caveat and actual date range. Unknown/null margins display a dash, not null%.

### FIXED
- REF-011: actual-period outside-cohort booking count comes directly from that set, not actual bookings minus a different invitation cohort. Late conversions remain part of the invitation cohort but cannot generate negative actual-period counts. Distinct referrers may overlap; categories are not an additive partition.
- Actual referral period labels use the referral-use creation/application date, not a claimed booking-creation date. Referral revenue remains the completed result of that use-created cohort, independently of completion-period revenue.
- Missing booking source remains unknown (Не вказано) rather than being assigned to the website, in both analytics and operational labels. Known source semantics remain unchanged.
- Stale lookup responses can no longer overwrite a different client's name/contact/document fields or download a document for a detached form.

### PRESERVED
- Rental/deposit/payment/settlement arithmetic, availability/resource rules, prices and delivery tariffs, discounts/loyalty, chemistry, manual charges, RETURN/referral reward rules, source data, SMS consent/send rules, API authorization, private documents and VA HOME isolation.
- Existing single-flight reads/auth refresh, explicit worker-update consent, no business-response cache, all navigation return paths, UI actions and mandatory release QA gates.
- No Supabase schema, RPC, Edge deployment or production business data changes. This candidate is prepared on qa/admin-audit-r1; main/deploy are not authorized by its preparation.

### TESTS
- test:admin-audit-r1 executes shipped helper logic with rejected/successful settings responses, late referral conversions, unknown sources, optional-read errors and committed-save refresh failures.
- test:admin-audit-r1-browser exercises shipped HTML/assets on local API fixtures at 390/1440: settings failure/retry, campaign read recovery, delayed client A/B responses, committed create followed by read failure and read-only retry. It runs in Chromium and the WebKit gate.
- All existing financial/status/booking/session tests, canonical static/build, Chromium/PWA and WebKit gates remain required. Physical iPhone validation remains separately necessary before production publication.


# 104. Change record — v4.3.48 / isolated Admin LAB (R2)

- LAB-001: stable production remains v4.3.46/build 4346 at commit `15bf61dc4da4cf63405a25887353e6ec7178dce8`. Branch `stable/v4.3.46-4346` and checksum-verified Pages archive retain the restoration point. Never roll back business records to roll back the frontend.
- LAB-002: synthetic LAB uses a separate private origin. Its own localStorage, manifest ID/name and `vacleaner-lab-` worker cache cannot access the stable origin. The normal Pages build excludes the whole `sandbox/` source directory and never loads LAB assets.
- LAB-003: LAB-only builder removes production API origins/keys, enforces same-origin CSP and installs its closed synthetic adapter before the admin runtime. Unsupported API actions fail explicitly. External messages, calls, documents and integrations do not execute. No production backend/schema migrations.
- LAB-004: test changes persist atomically in browser-local storage before success is returned. Reset/export affect only synthetic records. The permanent LAB banner identifies test data and links to the stable version. Error/latency controls support repeatable retry tests.
- LAB-005: compact booking list retains status, client, period, received funds, deposit/settlement, pending-document warning and all existing actions. A visible view toggle restores full detail. Detail keeps a primary action reachable at the bottom and discloses the complete ledger. Business action handlers and pure pricing/settlement functions are reused.
- LAB-006: simulation verifies local UI behavior only. Capacity, geocoding, referral RPCs, campaign dispatch, live auth, database persistence and atomic transactions require separate staging integration verification before production cutover. Unavailable actions must not report fake successful writes or real service health.
- LAB-007: keep stable and LAB in parallel until explicit acceptance/cutover. Do not merge main, deploy VAcleaner production or delete the old served version during this stage. After cutover retain the immutable archive; retiring a served UI is separate from destroying the recovery point.

### ADDED

- Separate synthetic LAB builder/adapter, private hosting identity, LAB-only component tokens and test controls.
- Frozen stable Pages archive manifest, safe verification/extraction script and staged rollout/rollback runbook.
- Closed-network, local persistence, lifecycle, failure/retry, responsive, idle and offline worker regression scenarios.

### CHANGED

- Only LAB loads compact booking presentation, full-view toggle, sticky detail primary action and ledger disclosure.
- Canonical QA includes LAB contracts and browser checks; production Pages explicitly excludes sandbox sources.

### FIXED

- Prevents shared-origin PWA/cache/data collisions between the stable app and its experimental copy.
- LAB reports unsupported integrations and quota failures explicitly, without pretending a production write succeeded.

### PRESERVED

- Production remains 4.3.46/build 4346. No main merge, production deploy, customer/finance mutation, database migration or integration dispatch.
- Canonical financial/status/discount rules and all normal admin business-action handlers; inherited R1 behavior.
- Existing vanilla JavaScript/CSS architecture and full booking actions. The synthetic adapter is excluded from production.

### TESTS

- `npm run qa:full`, `npm run test:webkit`, `npm run test:admin-lab`; LAB browser tests use its actual adapter without API routing mocks.
- Stable archive SHA and all 270 file hashes are verified and extracted into an isolated staging directory.
- Browser emulation is not physical iPhone approval or proof of production backend persistence; those remain transition gates.


# 105. Change record — v4.3.49 / LAB form safety and accessibility (R3)

### ADDED

- LAB-only shared form controller protects user-initiated close/navigation against dirty form loss. Confirmation retains the original connected form; accepting discard delegates to the original UI action. No draft is written to production or silently saved.
- Closing a form while its submitted action is still disabled/in flight is blocked with an explicit status message. A rejected save retains its draft and can be closed/retried deliberately.
- LAB fields share readable mobile input sizes, focus/error/disabled tokens and accessible inline validation feedback. LAB viewport permits user zoom. Keyboard-accessible summaries, labelled dialogs and background isolation preserve focus.

### CHANGED

- LAB More menus close on action, outside click and Escape, so an aborted cancellation cannot cover Details. This fixes the actual Chromium CI failure in R2 (job 129936212132); it is not hidden with forced clicks or looser assertions.
- A definite modal height below the LAB banner and viewport-aware layout keep scrollable form bodies separate from their actions.
- The canonical QA preparation continues to build LAB separately in each job. New form regression scenarios exercise unchanged forms, dirty close/keep/discard, pending/failed saves, field errors, keyboard focus and settings navigation.

### FIXED

- Loss of unsaved LAB booking/client/expense/catalog/settings drafts via close, Escape, backdrop or section navigation.
- Closed native dropdown cancellation overlay blocking later desktop actions.
- Mobile zoom restriction and incomplete keyboard access to summary/disclosure controls in LAB.
- Expense save/archive refresh may render Finances only while that section is still active. A delayed read must not replace a newer settings screen or its draft. Settings success emits a UI-only committed-form event after acknowledgement, never on rejected saves.

### PRESERVED

- Production main and vacleaner.pp.ua remain v4.3.46/build 4346. Its stable branch, archive and manifest are retained. No production Supabase or business-data writes, schema changes, real dispatches, financial formulas or status transition changes.
- LAB synthetic records, origin, manifest identity and reset/export behavior; R1 reliability and R2 actions. Canonical admin handlers remain the owners of saves and financial/status decisions.
- Generic browser unload warning is best effort; iOS OS-level dismissal, keyboard/safe-area behavior and VoiceOver still require physical device acceptance. No automatic save or persistent draft recovery is claimed.

### TESTS

- Existing static/Chromium/PWA/WebKit contracts plus actual LAB artifact tests and focused form safety tests. Explicitly test a clean checkout, confirmed and rejected saves, repeated open/close, menu cancellation and independent view navigation.
- Canonical finance/pricing/catalog bytes must match stable46; LAB code remains excluded from normal Pages artifact. Screenshot review includes portrait/landscape iPhone emulation and desktop; this is not physical iPhone approval.


# 106. Change record — v4.3.50 / LAB date-field focus baseline

### ADDED

- Reproduction against system Chromium and the official Playwright Chromium: the newer date-input fill path emits a second trusted focus event after the date changes but before its input/change events. The existing extension-form dirty-close assertion catches the lost baseline.

### CHANGED

- LAB pristine snapshots may follow automatic initialization only before the first trusted form interaction. A later focus event or observer hydration cannot adopt an edited date as the clean baseline. Successful acknowledged saves still reset the baseline explicitly.

### FIXED

- A second focus on a date input could overwrite the original pristine snapshot and permit closing an edited extension form without confirmation. Reproduced from Chromium CI job 130075140464; the same existing failing assertion is retained.

### PRESERVED

- Production 4.3.46/4346, financial/status rules, save ownership, LAB isolation and previous private Site versions. No production writes or deployments.

### TESTS

- Run the unchanged 77-assertion focused suite against official Playwright Chromium as well as WebKit, the actual LAB artifact checks, and independent canonical CI gates. Record the earlier 48/49 Chromium result honestly; a WebKit or local system Chromium pass does not certify another browser build.


# 107. Change record — R4 isolated backend preflight (no frontend release)

### ADDED

- Read-only catalog snapshot: 22 tables and 15 SQL functions with original RLS, policies, grants, constraints and indexes; deployed-source parity metadata for six core handlers. No business rows, Auth users, secrets or schedules are copied.
- A staging-only generator produces an empty-database bootstrap, declared synthetic resources/defaults and byte-identical canonical handlers behind an explicit outbound transport boundary. Production refs and output paths outside staging are refused.
- A concrete Free-project proposal and integration acceptance matrix in staging/README.md; real Auth/RLS/RPC, persisted read-back and two-device execution are explicitly pending target selection.

### CHANGED

- Canonical Pages excludes staging/; the independent artifact verifier also rejects it. New preflight checks include a deliberately contaminated artifact and verify the final clean artifact.

### FIXED

- Prevents newly introduced staging source, runtime files or credentials from entering a future normal Pages artifact.

### PRESERVED

- Production main/site 4.3.46/4346 and private LAB 4.3.50/4350. No production writes/deploys, financial/status logic changes, real dispatches or copied customer data. No new hosted resources are created before organization selection.

### TESTS

- npm run test:admin-staging-preflight: 17 checks; SQL syntax parsed independently with pglast 7.22. These are preflight checks, not live integration certification.
- Normal Pages remains 270 files. Local full Supabase startup was blocked by disk ENOSPC; no live Auth/RLS/RPC or persistence pass is claimed.


# 108. Change record — v4.3.51 / preserve modal input focus

### ADDED

- A deterministic delayed-frame regression holds the canonical initial-focus callback until a user has focused the campaign name field. The input must keep focus and accept text before dirty-close is checked.

### CHANGED

- Deferred initial modal focus runs only while its card is still connected, no control inside it already owns focus and no native confirmation dialog is open. Normal initial modal focus remains available.

### FIXED

- Initial requestAnimationFrame focus could steal focus between WebKit filling an input and inserting its text. Reproduced six of six times with the delayed frame; the field stayed empty and no dirty warning was expected by actual state. This matches the R4 WebKit CI failure at the campaign guard (job 130144442458). The existing guard assertion is retained and actual field value/focus is asserted earlier.

### PRESERVED

- Financial/status/backend behavior, canonical save owners, production main and deployed 4.3.46/4346. R4 hosted project selection is still pending; no real business records or external dispatch are introduced.

### TESTS

- Focused LAB Chromium/WebKit form suite with deterministic late-frame case, actual LAB artifact checks and canonical regression gates. Do not claim physical iPhone or live backend acceptance from these browser results.


# 109. Change record — v4.3.52 / user-owned scroll after navigation

### ADDED

- Deterministic late-navigation-reset test: release the original 60ms reset between pointerdown/pointerup on the confirmed booking's Issue button. The original scroll changed from 1934 to 0 and the issue form did not open. The new assertion checks retained scroll, actual form visibility and the expected booking code.

### CHANGED

- Each view-scroll reset has a view/version owner and captures the current trusted user-action revision. Its queued microtask, frames and timer retain their original initial-navigation behavior only while that context is current and no newer pointer/key/wheel interaction has occurred. Three passive capture listeners update one revision counter; no per-form timers/listeners are added.

### FIXED

- Deferred resets could override scrolling performed to reach a booking action and move the target before pointerup. This reproduces the missing issueForm symptom in WebKit CI job 130367322907; the modal focus repair's regression already passed in that run. The previous dirty-close assertions are retained.

### PRESERVED

- Initial navigation returns to the top, including the existing deferred resets needed by layout. New user intent takes precedence over older restoration work. Financial rules, statuses, API payloads and backend handlers remain unchanged. Production stays 4.3.46/4346; R4 hosted target selection is still pending.

### TESTS

- Focused form tests use pinned Playwright 1.61.0 / WebKit 2311 (Ubuntu 24.04 as CI), official Chromium, deterministic focus and scroll cases, actual LAB artifact checks and canonical CI. Syntax/preflight and browser tests do not certify live backend or physical iPhone acceptance.


# 110. Change record — v4.3.53 — LAB navigation safe-area geometry

### ADDED

- Simulated safe-area geometry assertions and failure-only Details diagnostics in the LAB artifact suite.

### CHANGED

- LAB navigation shell derives its height from the shared mobile navigation size and bottom safe-area token.

### FIXED

- The LAB mobile navigation uses one shell height: 82px controls area plus the current `--pwa-safe-bottom` inset. Previously the legacy fixed 82px height included a growing bottom padding; with a 34px inset its 56px minimum buttons extended into the reserved home area. The LAB component now owns `--mobile-nav` and derives its painted height from `--mobile-nav-shell`. Normal production CSS is unchanged.

### TESTS

- LAB artifact QA checks a flush viewport edge, painted shell height and minimum 44px controls outside simulated 0px/34px home areas in both engines and all mobile widths. These injected tokens verify layout mathematics, not physical iPhone safe-area reporting.
- A failed desktop Details click records viewport, document focus/visibility, button bounds/styles, open menus, animations and screenshot without retries, sleeps or forced clicks. The previous 4.3.52 WebKit CI failure at 1024px remains unresolved until the cause is established; local green is not full release acceptance.

### PRESERVED

- The iOS host sheet visible in the user's screenshot owns its own outer chrome. A website cannot certify removal of the host's black home-indicator strip in Linux emulation. Do not remove the safe inset or shift controls over it to hide that strip. Production remains 4.3.46/4346; hosted R4 is not created. No business logic, Supabase data, auth or dispatch changes.


# 111. Change record — v4.3.54 / LAB card actions and compact time choices

### ADDED

- LAB time picker period navigation: Morning (07:00–11:30), Day (12:00–16:30), Evening (17:00–21:00). The 29 canonical 30-minute choices keep their existing nodes and handlers. Period buttons only filter presentation; they never change input values. The initial group follows the current time. Existing off-grid times remain available and are not rounded or clamped.
- Picker-local Tab containment and Escape/Close focus return. Escape closes only the time sheet and leaves the parent booking draft open.

### CHANGED

- Compact card primary action owns a full row. Details precedes More in both DOM and visual order. More keeps its original summary/action-sheet handlers and accessible name; the icon-only target is 48x44px. Secondary actions and all original business actions remain reachable.
- One LAB owner defines action layout; previous duplicated flex overrides are consolidated. Status badges grow with wrapped copy and use 12px type, preventing clipped waiting-payment labels.
- Time sheet uses a natural-height flex layout capped by the viewport, a fixed header/group selector and a scrollable options area. The bottom padding and scroll-padding preserve the home area, including keyboard-driven scroll in short viewports.

### FIXED

- The former 44px More control squeezed three bullets and a text label. A fixed-height badge clipped longer status copy.
- The previous time grid required scrolling through all 29 options. Groups fit on ordinary phone viewports; short viewports retain a bounded scroller and accessible final row. The LAB grouping happens in the mutation batch before paint, avoiding a flash of the unfiltered grid.

### PRESERVED

- Canonical time inputs, time selection handlers, 07:00–21:00 range, 30-minute step, rental windows, pricing, statuses and financial calculations are unchanged. Selected times persist through the existing LAB adapter save/reload contract in extras.pickup_time / extras.return_time.
- Production/main remains 4.3.46/4346. Current published LAB at implementation start is 4.3.53 (Site version 5). Hosted R4 is still not created; no production Supabase or business-data writes, SMS, push or documents.

### TESTS

- Actual LAB browser QA covers the More touch target and unchanged action path, full waiting-payment label, all 29 slots across groups, unchanged inputs on group navigation/cancel, separate pickup/return inputs, legacy off-grid preservation, reopened selection, keyboard containment/Escape, simulated 34px safe area, short viewport scrolling and persisted times after failed-save/retry/reload.
- Existing form lifecycle/dirty-close and deployment isolation suites remain unchanged in their expectations. Chromium/WebKit and canonical CI gates are required before private publication. Linux geometry tests do not certify the physical iPhone or outer iOS host chrome.

# 112. R4 operational record — isolated hosted backend (frontend remains v4.3.54)

### ADDED

- Independently created staging project `jdthhqxzfpvosfdxwfem` in the user-selected VA Home organization, eu-west-1. `staging/hosted-r4-receipt.json` records target, migration, deployed bundle hashes and non-secret read-back; `docs/ADMIN-R4-HOSTED-ACCEPTANCE.md` records results and pending gates.
- Opt-in `scripts/admin_staging_live_qa.py` checks actual Auth/authorization, direct API/RPC denial, persisted rental lifecycle and exact times, concurrency, dropped real responses, settings/customer/expense persistence, private synthetic documents, referrals and separate attribution. Credentials stay outside the repository with mode 0600; production ref is refused.

### CHANGED

- R4 hosted state is now created, replacing the earlier historical target-selection/preflight status. All six canonical handlers and monetary modules are unchanged; exact-target/outbound transport isolation wraps them.

### FIXED

- Corrected two new integration-harness contract mistakes (audit response is entries; customer save requires originalPhone). Original red reports are retained; independent audit read and corrected persistence run are recorded separately. No server validation or assertion requirement was removed to make a run green.

### PRESERVED

- Production/main remains 4.3.46/4346, independently verified by GitHub ref and production release.json. Published LAB remains synthetic-local 4.3.54/4354. No frontend build bump or Site publication is part of this operational checkpoint. No production rows/Auth/functions/schema or provider dispatch were changed.
- The temporary stage identity provisioner is replaced by version 2 returning permanent HTTP 410; it no longer performs provisioning. Only synthetic .invalid accounts/rows exist in the new stage. Service-role credentials are server-only.

### TESTS

- Hosted Auth 51 assertions; two-manager persisted-state lifecycle, actual concurrent capacity enforcement, explicit retry after proxy-discarded real response, private signed document access and referral reward correction/claim/release were exercised on staging. The detailed record distinguishes original harness failures from corrected read/persistence results and does not label the whole release green.
- All 22 public tables have RLS. Direct privileged reservation RPC is denied to anon/authenticated roles; canonical pure slot-index helper remains public. Final server read-back: 8 synthetic bookings/8 customers/33 audit rows, 1 referral use/1 reward; zero SMS/push dispatch data or schedules; private document bucket with no objects after cleanup.
- Connected UI remains closed pending verified public-signup/mail policy and isolated entrypoint. Physical iPhone, remaining server-fault/promo matrices and the previously red WebKit PR gate remain open; server checks do not substitute for them.

# 113. Change record — v4.3.55 / isolated R4 hosted UI candidate

### ADDED

- Separate `/r4/admin/bronuvannia/` artifact, built from canonical Pages by `scripts/build-admin-staging-ui.mjs`. `staging/hosted-r4-client.json` contains only the exact new project ref/origin and public publishable key. No password, token, service-role key or server source is shipped.
- Boundary script loads before canonical application code, pins the exact R4 project and permits only six tested handlers plus password/refresh/local-logout/get-user Auth routes. Browser signup/invite/recover/admin/unknown/provider routes return explicit 503 with delivered:false without a network request. Cross-origin redirects are refused.
- Every stage-origin request waits for a fresh Auth settings response with disable_signup=true. Rejected/unavailable/unverified settings leave access closed; a saved session cannot bypass this guard. This client boundary supplements unchanged server Auth/RLS/allowlists, not replaces them.
- Targeted transport/storage/artifact tests are part of canonical static QA. They do not certify connected-browser interactions.

### CHANGED

- Generated stage scripts use prefix-scoped local/session storage while preserving canonical business strings and payload fields. Stage manifest ID/scope, asset paths and service-worker cache are isolated under `/r4/`; eviction only removes earlier stage caches. No foreign worker unregister or stage push handler is retained.
- LAB presentation/forms also opt into hosted stage mode. Hosted copy explicitly says server data, uses separate test accounts and excludes synthetic reset/export/fault controls. Original synthetic LAB behavior remains available; the published LAB54 files are not replaced by this candidate.
- Staging login maps manager-a/manager-b to existing synthetic .invalid accounts and labels their profiles as test managers. Production passwords and business identities are not reused.

### FIXED

- Cross-environment storage/cache collisions and accidental production/provider access are prevented in the generated stage artifact. Financial handlers, pricing/status rules and canonical normal-runtime logic are unchanged apart from coherent release stamps.
- Direct synthetic email login for manager B retains the same displayed actor as the manager-b alias; server authorization still uses the actual authenticated user ID. The generated actor expression is verified for both aliases and both emails.

### PRESERVED

- Production/main 4.3.46/4346 and published browser-local LAB54/4354 remain unchanged. Hosted backend remains the separately recorded canonical version-1 deployment sourced from UI54; this UI candidate does not redeploy it or change its data.
- Publication of the new stage path requires actual Auth policy read-back and native owner-private Sites deployment. Do not interpret the user's report of toggling a setting as verified server state. At initial follow-up the uncached R4 Auth API still returned disable_signup=false.

### TESTS

- Boundary/artifact tests cover exact target refusal, unchanged foreign storage, prefix-limited clear/enumeration, all six allowed handlers, production/external/provider/direct-REST/Auth-mail route rejection, password/refresh transport, redirect refusal, unverified-policy denial, bootstrap order, generated test-account binding, SW/cache/path/manifest isolation and hosted presentation separation.
- Original synthetic LAB static/persistence tests and Chromium/WebKit canonical suites remain required. Stage-specific connected-browser and physical iPhone acceptance remain distinct. Managed Sites browser preview is unavailable without cua_repl.js; do not bypass that with an improvised local browser path.
- Prior checkpoint 3748fa6 push run 43025892948 completed Static, Chromium aggregate and WebKit successfully; Pages deployment skipped. Earlier UI54 PR TargetClosed evidence remains retained; a successful later run does not establish its crash cause or certify this UI55 candidate.

# 114. R4 mobile viewport investigation — baseline UI55

- Physical iPhone screenshots show the R4 header, upcoming actions and detail/finance content clipped at the right edge. Existing document-overflow-only checks cannot certify child scroll owners when horizontal overflow is hidden.
- New remote CI renders the actual generated `/r4/` artifact after UI login, using four explicitly synthetic stage snapshots and mocked HTTP. No real Auth credentials or user tokens are exported; every external request is intercepted, and unknown/mutation requests fail.
- It records visual/layout viewport dimensions, scale, computed control fonts, actual scroll widths, critical element bounds and screenshots at 320/390/440/768/1440. The regression covers header/upcoming/detail/finance/action containment and mobile input font size >=16px without suppressing zoom or hiding overflow.
- Chromium/WebKit automation does not reproduce the physical iOS keyboard's native zoom. Baseline search CSS contains mobile 13.5–14px fonts; auto-zoom is a concrete risk, but its occurrence on the user's device remains to be confirmed. The original screenshot and baseline failures must remain evidence; no blind retry/forced click/sleep is introduced.
- This checkpoint adds only QA/fixture/workflow/spec; production46, LAB54 and the published R4 UI55 remain unchanged. A later presentation fix requires a coherent new version and focused verification before private publication.

# 115. Change record — v4.3.56 / R4 mobile content and input sizing

### ADDED

- Release-addressed staging-only mobile CSS with offline precache coverage. The existing LAB54 and normal production styles do not load it.
- A generated-R4 post-login layout regression records actual container overflow, critical element bounds, computed input fonts and viewport metrics in Chromium/WebKit. Remote calls are synthetic fixtures and never forwarded; physical iOS auto-zoom remains a distinct device check.

### CHANGED

- Known small R4 mobile search/select/settings controls and login fields use at least 16px to avoid the native iOS small-input zoom trigger. Existing larger money inputs are preserved. User zoom is not disabled or reset.
- The R4 banner has a shrinking content column and separate controls. Upcoming titles/statuses/client names and action labels can wrap; narrow phones stack the two existing actions. Detail header puts the full booking code below its title, and long information/money text wraps within existing containers.

### FIXED

- Presentation constraints address the clipped header, upcoming controls and detail content shown in physical iPhone screenshots. No global overflow hiding is added. The screenshot alone does not establish whether persisted browser zoom caused all clipping; the source's 13.5–14px search font and the stronger container checks are recorded separately.

### PRESERVED

- All booking/status/payment/referral/pricing rules, API payloads, server handlers and database rows are unchanged. Stage remains jdthhqxzfpvosfdxwfem; main/production46 and browser-local LAB54 remain untouched. Source changes outside the staging presentation/tooling/QA/spec are coherent version stamps only.
- Original baseline e80a698 and its CI run remain independent; a separate fix branch prevents cancellation of that evidence. No retry, forced click, sleep increase, assertion weakening or zoom-lock workaround is used.

### TESTS

- Stage boundary/artifact contracts include the new CSS URL/order/precache. The new remote layout suite exercises login, focused search, upcoming and issued detail using the same synthetic snapshots at 320/390/440/768/1440.
- Capture both baseline and fixed results and inspect screenshots before private publication. Canonical static/browser/PWA gates and the earlier intermittent WebKit TargetClosed finding remain distinct. No connected-server or physical keyboard success is inferred from fixture/emulation tests.

- Navigation follow-up: the user's stable46/R4 screenshots show the R4 bar raised. Stable CSS has 82px total height; LAB's 82px plus 34px home inset produced 116px. R4 now uses max(82px,48px+inset), a 44px minimum control row and a single home inset. The main scroll pane uses that same shell token; neither transform nor clipping hides the difference.
- Baseline and fixed remote jobs use the same official Playwright Python 1.61.0 noble image pinned by digest after the first baseline install failed on Azure Ubuntu DNS before tests. The reference46 build is immutable and only receives intercepted synthetic HTTP responses. The original not-run infrastructure failure is retained.


# 116. Change record — v4.3.57 / R4 stable46 navigation controls

### ADDED

- Immutable46 comparisons now measure every navigation button, icon, label, center plus and badge at 320/390/440px, in Upcoming/Calendar/More, with simulated bottom insets 0/21/34px. Geometry and synthetic screenshots are preserved for both reference and staging. No external API request is forwarded.

### CHANGED

- Stage owns only the 82px navigation shell token. Internal padding and button sizing inherit the unchanged canonical stable46 cascade, including its 6px top padding and 56px button minimum. The 4px top padding, 8px side padding and 44px minimum introduced in R4 UI56 are removed.

### FIXED

- The owner's physical screenshots showed matching shell borders but controls about 8 CSS pixels higher in UI56. The previous shell-height assertion did not establish matching visual content. The new oracle compares the full component geometry, including Calendar and More.

### PRESERVED

- Production/main46, browser-local LAB54, all business rules, API payloads, server handlers and database rows remain unchanged. UI56 is retained as a saved private Site rollback; only the private R4 presentation is updated.
- Prior UI56 and its tests/results remain independent evidence. Changes outside staging presentation/QA/spec are coherent version stamps only.

### TESTS

- Static and generated artifact/boundary gates remain mandatory. Capture both unchanged UI56 baseline and UI57 results in the pinned remote Chromium/WebKit environment before private publication.
- The former assertion that the entire 34px safe inset excludes touch targets also rejects immutable46 itself: the canonical 56px button bottom is 936 in a 956px viewport. That assumption is recorded as formerWholeInsetExclusion, and is superseded by exact reference control/glyph comparisons plus five >=44px targets within the viewport. This corrects the test oracle; native home-indicator interaction remains a physical-device acceptance check.
- Do not claim physical iPhone equivalence solely from emulation or a matching 82px outer box. No forced clicks, arbitrary waits, browser zoom locks or overflow hiding are introduced.


# 117. Change record — v4.3.58 / R4 bounded detail and booking scroll

### ADDED

- Generated-entrypoint regression covers detail at top/middle/end, actual hit testing of the last secondary action, all four booking wizard steps, and a populated synthetic 14-day calendar including its last selectable slot. Simulated top59/bottom34 safe areas remain explicit emulation limits. External requests are intercepted and never forwarded.

### CHANGED

- Hosted R4 mobile detail is a three-row layout: original header node, independently scrolling content shell, existing delegated primary-action dock. Header listeners and business handlers are retained; desktop restores the header to its original parent when crossing the responsive breakpoint.
- R4 booking form footer becomes an intrinsic grid row, following the existing finance form pattern. Scrollable fields stop before the footer. The LAB banner owns the top safe area once; form header avoids a second top inset. Existing keyboard viewport sizing is preserved.

### FIXED

- Physical screenshots show content behind the sticky detail title and secondary actions behind the fixed primary dock. Legacy detail padding was overridden by later important canonical styles, so a nominal bottom allowance did not establish reachability. Independent rows reserve actual header/footer height instead of guessing padding.
- Booking fields no longer scroll underneath an absolutely positioned footer. This is a presentation correction; validation, wizard sequencing and save owners are unchanged.

### PRESERVED

- Main/production46, frozen LAB54, all API payloads, server handlers, pricing/status/payment/referral rules and database data remain unchanged. UI57 saved Site version9 is the rollback. The UI57 navigation controls and exact reference comparisons remain unchanged.
- Shared source enhancement is guarded by hosted mode; synthetic LAB behavior does not reparent its detail header. No function is removed or replaced to obtain a cleaner layout.

### TESTS

- Preserve an unchanged UI57 baseline and the corrected generated UI58 in the pinned remote Chromium/WebKit jobs. Verify scrollport bounds and actual elementFromPoint hit targets, not just document width or full-page screenshots. No forced clicks, arbitrary sleeps or assertion weakening.
- Calendar is tested with 14 synthetic days; change calendar styles only if a reproducible overlap remains. Partial cards during a normal scroll are not by themselves proof that their final slots are inaccessible.
- Static and isolation/artifact gates remain required. Physical iPhone/native keyboard/PWA lifecycle acceptance is distinct from emulation and fixture tests.

- Populated-calendar baseline confirms the main scrollport still extended to viewport bottom under navigation despite compensating bottom padding. Non-keyboard R4 main views now end above the unchanged82px nav and use18px content clearance. Existing keyboard-open rules are preserved. This addresses the scroll boundary; it does not change availability, past-slot semantics or calendar calculations.

- Responsive regression exposed WebKit returning to mobile CSS before the staged header projection refreshed. R4 retains its MediaQueryList and schedules the same idempotent projection on viewport resize as well as breakpoint change. Strict geometry bounds remain unchanged. A later QA checkpoint records viewport/media/header state before and after awaiting the actual asynchronous responsive projection; two requestAnimationFrame callbacks alone do not establish resize delivery in WebKit. No unconditional sleep is used.


# 118. Change record — v4.3.59 / R4 consistent booking actions

### ADDED

- Read-only action regression covers all six statuses in Full/Compact modes at320/390/440/768/1440. Synthetic completed/cancelled examples are derived only in the HTTP fixture process; no records are created on any server. It verifies readable/touchable controls, canonical action preservation, correct Details navigation and reachable More actions with Escape/focus return.

### CHANGED

- Hosted R4 marks actual context-action count and More presence as presentation metadata, avoiding complex sibling selectors. Mobile cards use one two-column action grid. The canonical primary action spans the row. Context actions retain their labels/handlers; a lone context action uses the full row. Details and visibly labelled More share equal-width positions. Without More, Details uses the full width.
- Card action controls have a consistent48px minimum, wrapping labels,12px radius and visible keyboard focus. Per-card bottom safe-area padding is replaced by normal card spacing; the main navigation shell remains the sole bottom inset owner.
- Desktop layout is preserved. Its baseline menu actions were reachable, so no speculative overflow override is included.

### FIXED

- The inserted Details control could occupy the legacy issued-card44px third column, moving More into a separate row. Pending cards could likewise leave a large isolated More button. The staging-only grid overrides both legacy full/compact rules as one component; no action is removed or moved into a different business workflow.

### PRESERVED

- Production/main46, LAB54, previous R4UI58 saved Site version10, backend/API/financial/status/referral/pricing rules and database rows remain unchanged. UI58 navigation/scroll/booking-form corrections are retained. Outside presentation/QA/spec, changes are coherent release stamps only.

### TESTS

- Preserve the UI58 baseline and compare the same generated-entrypoint fixture suite in remote Chromium/WebKit before private publication. Trial actions check browser reachability without activating mutations; Details and menu open/close use normal clicks. No forced click, arbitrary delay or weaker geometry tolerance.
- Keep the existing navigation, detail-scroll, four-step wizard, short-viewport and responsive-return checks. Physical iPhone/native keyboard/PWA lifecycle acceptance remains distinct from emulation.

- The original UI59 monolithic WebKit run43167453059 passed all iPhone cases, then emitted PAGE_CRASH/TargetClosed at768 after several browser contexts. Its cause is unresolved. The same suite now also runs per viewport in fresh CI jobs, with unchanged assertions and cgroup memory diagnostics. Both full-session browser cases are retained in the matrix; no failure is retried or suppressed. Focused component results do not certify the unresolved long-session case.

# 119. Change record — v4.3.60 / R4 recovery and full verification

### ADDED

- Generated-R4 screen acceptance in remote Chromium/WebKit at 440 and 1440 CSS pixels: all ten sections, secondary client reads, referral sharing, catalog editors, finance/analytics periods, campaign forms, settings tabs, exact-time picker and explicit unavailable integrations. All remote responses are isolated synthetic HTTP fixtures, never forwarded.
- Behavioral regressions for failed-startup policy recovery, settings listener lifecycle, readable rejected-settings errors and zero-revenue margin labels. The existing full multi-viewport layout sessions remain a separate gate against immutable46.

### CHANGED

- A failed stage startup policy check is retried by the next allowed request. Concurrent callers share a single in-flight check. Only a successful exact-project policy response with boolean disable_signup=true permits stage transport. The test banner reflects recovery without reloading.
- Settings overflow cues use one global resize handler that queries the current rail, rather than retaining one detached rail closure per settings render. Catalog, slots and deposit save failures reuse the existing human-readable settings error mapper.

### FIXED

- Offline launch no longer leaves stage transport permanently blocked after connectivity returns. The fail-closed authorization and integration boundary are preserved.
- Repeated settings visits no longer accumulate resize handlers. A legitimate zero-revenue rental with known costs retains the financial result and omits the undefined percentage from its short label.

### PRESERVED

- Production/main46, published LAB54, previous R4UI59 and stable46 backup remain available. No production backend/schema/business data/provider dispatch is part of this work. Financial formulas, status transitions, pricing, discounts and referral business rules are unchanged.
- Campaign conversion attribution, report timezone consistency and rental-allocation edge cases found by read-only oracles are documented separately; they are not silently changed in a UI verification patch. This stage build is not a production release candidate.

### TESTS

- Negative baselines reproduce permanently rejected readiness, 20 retained settings resize callbacks after 20 mounts, raw settings error codes and the literal null% label. Corrected source is checked by the corresponding behavioral tests.
- Remote browser gates must use the generated /r4/ artifact and retain failures/screenshots. Canonical static/build/browser/WebKit gates remain required. API lifecycle verification uses only uniquely namespaced synthetic records on the exact stage project; it is recorded independently from fixture UI evidence.
- Browser control is unavailable in the current managed Site session. No substitute local preview/browser is started. Remote browser emulation, live API persistence and physical iPhone/PWA acceptance remain distinct evidence categories; an all-green fixture run does not certify the unavailable connected UI/device checks.

### R4 waiver acceptance and retained renderer failure

- The owner's blocked “Підтвердити без 200 грн” report exposed an incomplete test-environment dependency: the UI offered the canonical action, but the stage client function set and prepared Edge handlers omitted vacleaner-prepayment-waiver-v1. Add exactly this canonical route, not a wildcard or provider bypass. The deployed stage handler is byte-identical to production46, wrapped in the existing exact-stage/outbound-isolation module; its existing privileged SQL function/grants need no changes. Production functions and financial rules are untouched.
- Acknowledged waiver confirmation announces the existing form-saved event before its reload. LAB/R4 form policy clears submitted/clicked pending state only on that acknowledgement, so the successful reload is not rejected as a busy or unsaved form. Rejected writes retain the draft and retry controls. Generated-R4 UI tests submit this exact action, reject the first attempt, then verify the authoritative confirmed read after success without a beforeunload dialog or fake200 payment.
- New live stage waiver checks cover missing/invalid/outsider authorization, both managers, contact/terms/identity/document guards, confirmed state and zero prepayment read by managerB, idempotency and issuance only after an actual synthetic deposit. The first auxiliary test wrongly omitted the deposit precondition; its failed assertion and successful cleanup are retained, the deposit guard remains intact, and the corrected explicit-precondition case passes40checks. Synthetic waiver reservations are cancelled after verification; the owner's reported booking is not mutated.
- First full-screen run43183289829 on source4be5c7b has three screen jobs54/54 and both layout sessions459/459, but WebKit1440 has a WebProcess crash while capturing chemistry (52pass/1fail). No cause or fix is assumed. Preserve that red result. The common harness now retains before/after capture DOM/resource snapshots, crash context and traces; a separate comparison runs the same ten-section capture sequence three times on immutable UI59 and first UI60, recording every failure rather than retrying to obtain green.
- Controlled comparison43218211345 completed three section/capture iterations on both immutable products without a crash (37checks each); this does not resolve the intermittent failure. Its workflow remains available through manual dispatch, rather than replaying an unrelated baseline comparison for every subsequent test edit. The first connected fixture waiver test passed on both mobile engines but exposed a desktop test readiness race after the successful reload; wait for the actual mounted navigation before selecting the view, keeping the status/no-dialog/payload assertions intact.
- Canonical WebKit run43218928533 reached the LAB expense-pending test but observed the dirty-form leave dialog after its fixed700ms rejection delay. The pending request must remain pending until the pending-state assertions finish: hold that exact synthetic expense fetch with an explicit release gate, then release it through the original failing adapter and keep the rejection/draft/retry assertions. No production delay, form guard or error handling is relaxed; this makes the two tested states deterministic rather than extending a timeout.
- Keep both dedicated Chromium/WebKit LAB form-policy jobs alongside the generated R4 screen/layout jobs, so busy/rejected/acknowledged draft semantics are independently verified without depending on an elapsed-time assumption. Frozen published LAB54 remains untouched; these jobs build their own isolated artifact.

# 120. Change record — v4.3.61 / report contracts and release-candidate preparation

### ADDED

- Separate normal-path candidate builder compiles reviewed presentation/form-policy assets from the R4 sources into a canonical `/admin/` artifact. It preserves production API/Auth/storage/manifest/worker identity, every business JS byte and the public site; no R4 artifact/origin swapping. Test banner/tools/readiness/adapter and their reserved space are excluded. New assets are precached. This is a review/fixture-QA artifact, not authorization to install it on the private LAB origin or deploy production.
- Focus-intent, report-calendar, allocation reconciliation and campaign-attribution behavioral tests preserve negative baselines. Candidate static/remote browser acceptance remains distinct from R4 and from physical iPhone testing.
- A CI-only connected-stage harness performs actual UI logins and real stage persistence using two temporary `.invalid` managers. Its short-lived identity broker is restricted to the exact stage project and one signed GitHub OIDC issuer/audience/repository/actor/ref/SHA/run/workflow context. No public signup, owner passwords, service key exposure or mail/provider dispatch. Default config fails closed; provision creates only its own confirmed test identities, cleanup removes only their roles/users, and the deployed broker must be disabled after the run. Credentials remain in CI process memory; no trace/HAR/storage-state/secret artifacts.

### CHANGED

- MET02: day-based reports use Europe/Kyiv calendar dates for event timestamps, preserving ISO date-only and naive Kyiv rental/expense wall dates. Finance, Analytics, weekly reports, CRM and referral period filtering share that calendar. Current period controls use Kyiv today; 7/30-day subtraction uses calendar days through DST. Operational booking instants and monetary amounts are unchanged.
- MET03: a stored equipment allocation is accepted only when finite nonnegative integer amounts agree with the rental pool, optional recorded rental amount and known resources, including a zero pool. Present invalid snapshots are excluded with visible booking-code discrepancies; missing legacy snapshots remain explicitly labelled estimates. No historical records are rewritten. Estimated rounding cannot allocate more than the remaining rental pool.
- MET04: campaign conversion is distinct qualified converted phones divided by distinct eligible cohort phones. Repeated uses do not increase converted customer count. SMS cohort retains submitted/sent/delivered recipients; any SMS dispatch prevents silently falling back to assigned codes. Otherwise lifetime assigned-client cohorts include historical inactive codes and are labelled assignment, not activation.
- MET05: attributed use must follow the available immutable dispatch.sent_at anchor or code-created assignment anchor, campaign start, and precede actual campaign/code expiry. Issuance cutoff does not invalidate already issued bonuses. No arbitrary new attribution window. Missing timestamps or incomplete source rows produce null conversion plus reason/coverage metadata. Dispatch-start timing does not prove per-recipient delivery/causality. Actual redemption/revenue/discount and referral business rules stay unchanged.

### FIXED

- A delayed keyboard focus callback still measures the viewport, but does not override a later trusted wheel/pointer/key action. The existing trusted-action counter gates only stale automatic scrolling. No focus clearing, keyboard disablement, forced click or timeout extension.
- The short-viewport browser regression holds the actual old focus callback, performs a real trusted scroll, and releases the callback before the original strict hit measurement. This reproduces the relevant ordering explicitly instead of relying on timer speed.
- Campaign labels explain unique customers and incomplete metrics; older backend responses are marked as requiring server-definition update instead of silently receiving new semantics.

### PRESERVED

- Production/main46 and real business data, published private R4UI60/Site12 and its rollback points remain unchanged during preparation. No production deployment is included in this change. Pricing, discounts, deposits, prepayment, status/settlement and resource-availability rules are unchanged.
- All report-data changes are read-only calculations/coverage. Stage backend deployment requires reviewed source parity and actual stage readback. Provider integrations remain blocked; no fabricated production records or outgoing messages are used for acceptance.

### TESTS

- Report dates: actual Finance/trend/weekly/referral functions under Kyiv/UTC/NewYork/Tokyo/Kiritimati with midnight/month/year/DST boundaries. Allocation: exact conservation, zero pools, invalid snapshots, legacy estimates and visible warnings. Focus: no-new-intent assistance and newer trusted/untrusted interaction cases.
- Campaign metrics: actual HTTP handler plus pure helper, duplicate uses/phones, pre-dispatch uses, expired/issued codes, unknown times, capped query rows and unchanged amount fields/Auth/non-read branches. Exact-count coverage uses the same data queries; arrays are not silently treated as full.
- A separate immutable UI60 runtime diagnostic compares native Python3.12/3.13 and pinned official WebKit, immediate and finite-animation-settled captures. Original assertions/captures/failures are retained; no reruns-to-green or disabling render features. The cause of earlier TargetClosed/capture failures is not assumed.
- Canonical static/build/Chromium/WebKit, generated-R4 screen/form/layout, normal-candidate browser and connected-stage acceptance must be reported separately. A physical iPhone/native PWA is unavailable in the managed session; Linux emulation is not device certification.

- Controlled immutable-UI60 diagnostic43281790145 passed all six runtime/timing variants once. This does not establish the cause of historical sporadic renderer failures. Canonical WebKit now uses the immutable official Playwright1.61.0 Noble image for a reproducible supported runtime; original suites/assertions and every failed result remain retained.

- First candidate browser run exposed two harness assumptions: normal mobile chrome owns safe-top through padding while its scroll owner starts at0, and desktop keeps its expanded canonical finance panel. Acceptance now compares actual first-content spacing with canonical chrome and proves that an injected48px gap is rejected; desktop verifies labels and exact fixture totals while mobile keeps its ledger checks. Mobile WebKit uses a supported real trusted keyboard action instead of unsupported wheel protocol, retains phone focus and the original strict tail-hit measurement. First failed runs remain recorded.

- The first connected CI attempts failed in test setup: official-container checkout ownership, then a temporary-role insert missing the actual NOT NULL email column. Exact-checkout safe.directory and complete temporary role payload fix these without changing public signup or application authorization. The role mock now enforces the real schema, preserving the failing baseline. Running canonical acceptance is retained when a diagnostic follow-up is pushed instead of being cancelled.

- Follow-up acceptance waits for actual trusted input delivery before measuring its metadata. Connected checks require the real visible main/navigation rather than the mobile display:contents wrapper, distinguish unpaid nominal200/1000 terms from actual received money, and redact unrelated ARIA tree/screenshot content. Application code and business rules are unchanged by these harness corrections.

- Late customer-profile responses in process booking now autofill only untouched identity/contact fields. Manual names, addresses, document type/number, cleared values and explicit verification changes remain intact. Original-phone history is not applied to a changed phone; the UI requires manual verification, and detached forms cannot update the current modal. Existing repeat/document policy is preserved for the same phone. A visible note explains preserved manual edits. Actual openProcessBooking deferred-response VM regression passes14/14 versus4/14 on immutable old source; generated-R4 browser acceptance also holds/releases the actual profile request.

### Production promotion — 2026-11-14

- The owner explicitly authorized the production release on14November. Keep4.3.61/build4361 and the exact reviewed normal artifact; its13November metadata records the prepared build, while the actual publication timestamp is recorded in deployment evidence. The private R4 remains isolated and available.
- The canonical270-file artifact remains the baseline for existing broad regression/LAB suites. Production deployment must explicitly select the separate reviewed273-file `production-pages` artifact, including its three generic operational assets and worker CORE additions. Merely merging the QA branch or uploading canonical `dist` does not promote the reviewed UI.
- A pinned full artifact digest and per-file verification reject stale, altered, staged, missing or extra served files. The public site, original production API/Auth/storage/manifest/worker identity, pricing, discounts and status/settlement rules are preserved. No test banner, sandbox transport or CI identity broker belongs in the production frontend.
- Production depends on canonical static/Chromium/WebKit gates and four exact-production-artifact normal UI jobs. Actual-artifact mobile forms, public hydration, startup and real worker/offline/update tests run separately from fixture/LAB layers. The46to61androllback46worker checks use only isolated HTTP/API fixtures; business/Auth responses are never cached or fabricated offline. Linux/browser checks do not certify a physical iPhone.
- The canonical reporting handler/helper deploys separately from frontend packaging, with existing `verify_jwt=false`, auth.getUser and server admin allowlist unchanged. It remains compatible with frontend46 during rollout. Keep the actual production v18 source as the backend rollback; never deploy the stage isolation wrapper. No SQL migration or real business-data mutation is part of this release.
- Use one squash release commit in main only after the PR gates pass. Main's actual deployment gates must also pass. Confirm the live release, full production artifact hashes, manifest/worker assets and version coherence after publication. Retain the stable46frontend archive, actual backend rollback and privateR4rollback points until an explicit later retirement decision.

- Stable46 recovery has its own reviewed manual workflow, because the normal production receipt correctly rejects a46tree. PRs verify the immutable15bfsource using its original stamp/build and all270pinned hashes; they never restore. An actual frontend restore requires main, workflow_dispatch, exact case-sensitive ROLLBACK-4346 confirmation and restore_4346 mode, successful verification, and the Pages environment. Defaultverify_only is read-only. No backend/data/provider operation is part of this workflow. Manual artifact recovery may intentionally differ from main's latest61source; record the deployed stable source15bf and release46, rather than assuming main proves the live version.

- Production PWA acceptance must not use async predicates directly with Playwright waitForFunction's truthiness poller: Promise(false) can settle the first attempt instead of polling. The worker harness now awaits each asynchronous probe and exposes only a synchronous readiness flag under the original30s deadline. It requires the actual controller/active worker, exact manager cache and every required asset; an empty or34-of35 cache cannot pass. A ten-case behavioral regression includes the original false-readiness counterexample.
- Independent390/1440 audit cases use separate browser processes with all original assertions retained. Full-session idle, reliability and LAB suites remain mandatory. Failure lifecycle/resource/DOM/trace evidence is retained; this is test-process isolation, not a claimed fix for an unproven product/browser crash.

- Correct worker readiness polling exposed a real duplicate-update defect before production61was published: after a new worker activates through the old version-addressed script URL, re-registering another URL for identical worker bytes can install a second waiting worker. Reuse an existing canonical same-origin/admin registration across versions and call update(); create a registration only when no usable canonical worker exists. Preserve explicit update activation, draft protection, offline recovery and existing Auth/storage. The production artifact pin is re-reviewed after this narrow PWA fix; the earlier e082/b0b review artifacts remain superseded evidence rather than current release approval.


## Change record — v4.3.62

### ADDED

- Read-only booking detail freshness notices, recoverable delivery-route progress and explicit ambiguous-write reconciliation.
- Focused actual-function and browser regression checks for detail refresh, UI feedback, business calendar time, composite field focus, booking steps and route request recovery.

### CHANGED

Candidate4.3.62/build4362 prepares the following approved UI corrections:

- Owner confirmed on 2026-11-15 that two-finger pinch zoom in installed PWA must remain blocked. Preserve lockStandaloneZoom, the production viewport policy and regression coverage. Do not classify the approved behavior as a defect. Text, controls and financial values must remain readable at the agreed scale.
- Read-only booking detail must revalidate authoritative booking data after focus/visibility/pageshow and periodic live sync. An open dirty/busy form must keep its draft and save owner; a response arriving after navigation, session change or form opening must not overwrite it. A missing booking or failed read must show a truthful, recoverable notice without pretending current financial/status data is fresh. Preserve scroll/focus and read-only navigation.
- A delegated detail action created later by the shared presentation layer must inherit the canonical disabled/stale state, including after dock recreation. Successful read recovery restores its availability from the canonical action rather than leaving an active-looking blocked button or a permanently disabled clone.
- The operational calendar uses Europe/Kyiv for its current day and clock even when the administrator device uses another timezone. Existing configured slot ends, strict end-minute comparison, backend reservation checks, rental dates and all financial/status rules remain unchanged. Calendar card/slot bounds must fit the actual content width in portrait and landscape; root overflow alone is insufficient QA.
- Referral share must report the resolved clipboard result honestly, expose copyable fallback text on denial, keep native handoff within the user gesture and retain separate manual confirmation of actual sending. No automatic provider send or attribution mutation is added.
- Mobile More navigation owns one cleanup/focus lifecycle for toggle, Escape, outside interaction, navigation and modal replacement. Settings tabs have associated panels and keyboard navigation. Time triggers identify pickup/return and current time. Async login errors are announced. Booking status names/data stay canonical with consistent visual semantics across breakpoints.
- Shared form focus styling belongs to the entire composite input/unit wrapper. Inner input outlines must not be clipped into a second vertical blue stripe; retain a visible normal caret and keyboard focus. This applies to fuel prices/consumption and all equivalent Settings fields without changing values, input modes or save payloads.
- Booking steps1–4 retain their numbered active/completed states without inherited decorative connector/pseudo lines or an extra border below the stepper.
- Delivery-route refresh must have bounded visible progress, a recoverable end state and honest handling of an ambiguous save response. Preserve acknowledged progress and authoritative readback; never blindly duplicate a mutation after a lost response. Fuel/distance pricing formulas and server payload semantics are unchanged.
- Prepare and verify this candidate separately from main. Production61, the verified stable46 rollback, original Supabase project and real business rows remain untouched during implementation. Any eventual production publication requires the configured release gates, exact reviewed artifact and actual postdeploy readback.

### FIXED

- Open detail no longer silently excludes authoritative resume reads; asynchronous responses cannot replace a later form, booking or session, and body-mounted action sheets remain protected.
- Clipboard-denied feedback, departed-modal async callbacks, mobile More cleanup/focus and canonical status propagation through the mobile enhancers.
- Landscape calendar card containment, contextual time labels, Settings tabs and login announcements.
- Owner-reported clipped inner-input focus outline and inherited booking-step connector/border decoration.
- Route refresh unbounded waiting and rerendered busy buttons; confirmed route-only metadata is preserved without overwriting financial fields.

### PRESERVED

- Owner-required pinch zoom blocking, canonical price/discount/deposit/prepayment/status/settlement rules, backend authorization and original production Supabase.
- Explicit provider-send confirmation, dirty-form drafts, prior stable46 recovery and private R4 isolation. No SQL migration or production business-data write is part of candidate preparation.

### TESTS

- Actual-function regressions: test-admin-calendar-business-clock.mjs, test-admin-detail-live-refresh.mjs, test-admin-ui-feedback.mjs, test-admin-time-trigger-labels.mjs and test-admin-route-refresh-pending.mjs, plus the existing startup and current-contract suites.
- Exact-artifact browser checks: admin_detail_live_refresh_qa.py, admin_ui_feedback_qa.py, admin_calendar_controls_qa.py, admin_settings_focus_stepper_qa.py and admin_route_refresh_qa.py. Remote endpoints are intercepted; they do not certify native iPhone behavior or production writes.
- Canonical static/browser/WebKit, normal-artifact mobile forms and actual-worker46→candidate→46 gates remain required before publication.

## Change record — v4.3.63

### ADDED

- Public fulfillment regression coverage for exported markup, hydrated state, first delivery selection, address validation, pickup advancement and real pickup/delivery draft restoration on mobile, desktop and delayed JavaScript.
- Actual-function draft-bootstrap timing regressions include the frozen62 autosave counterexample, startup write protection, deferred replay and current-input ownership.

### CHANGED

- PUBBOOK-006 explicitly records the existing empty initial fulfillment state. Both exported choice buttons start unselected, matching the retained React form. The static hydration normalizer preserves this parity on every build.

### FIXED

- Public booking step3 no longer shows pickup selected while the actual form still requires a choice. Initial HTML's stale selected class also no longer creates two highlighted options on the first delivery selection or pollutes draft collection/restoration.
- Startup autosave no longer erases a stored draft before delayed restoration. A current trusted edit cancels pending/deferred replay so that older values cannot overwrite newly entered data.

### PRESERVED

- Explicit pickup/delivery choice, delivery address requirements, prices, deposits, availability, discounts, backend payloads and creation validation.
- Existing draft schema2/TTL/external preset priority and all entered customer/date/address fields. Old draft intent cannot be inferred retrospectively from its previously stored fulfillment value; no drafts are cleared or rewritten by a migration.
- All admin/PWA behavior, owner-required pinch blocking, original production Supabase, backend and stable recovery archives. Production4.3.62 is not changed by candidate preparation.

### TESTS

- scripts/public_hydration_qa.py keeps its full default public-route coverage and includes actual booking fulfillment/CTA/draft checks in desktop, mobile and delayed-JavaScript cases. --booking-only is a focused local mode and does not replace the required full CI suite.
- scripts/test-public-booking-draft-bootstrap.mjs exercises actual bootstrap/save/restore functions with controlled timers and no external API calls.
- Frozen production62 artifact reproduces the mismatch; fixed artifact must pass while all external traffic remains intercepted and no booking creation is requested.
- Canonical static/browser/WebKit and exact normal-artifact operations gates remain required before publication.

## Change record — v4.3.64

### ADDED

- NAV-006: shared header Back with one icon,44px touch target and safe-area anchor across details and modal forms.
- Browser coverage for all4wizard steps, nested parent chains, dirty exit, referral, finance/extension/process/issue/expense forms, campaigns and SMS drill-down on320/390/440portrait,956landscape and1440desktop.

### CHANGED

- Booking header Back returns one step while retaining inputs; at step1 it exits through the existing form guard.
- SMS header Back returns recipients → journal → prior SMS step, retaining text, audience and route without sending or preflight.
- Nested client uses shared Back at left and an explicit Close at right. Existing return callbacks retain the exact parent chain.

### FIXED

- Inconsistent navigation positions: booking detail at left, nested client at right, wizard only in footer.
- New header exit controls participate in the current dirty/pending protection; internal step return is distinguished from leaving a form.
- Shared Back retains the exact parent-route accessible name. The sticky detail header stays below the mobile safe area after a long scroll, and SMS keeps its compact desktop header.

### PRESERVED

- Financial formulas, availability, discounts, statuses, API payloads, public fulfillment/draft fixes and source attribution.
- Owner-required pinch blocking, backend, original production identity and all recovery archives. Candidate preparation does not change production4.3.63.
- Existing Escape/backdrop/cancel/save behavior and lifecycle disposal. No new global listeners or observers.

### TESTS

- scripts/admin_back_navigation_qa.py runs against the exact supplied normal artifact with intercepted read-only fixtures in canonical Chromium, pinned WebKit and all4production-artifact operation jobs.
- Regression also checks a visibly painted Back icon and Close bounds/overlap with the title and Back, in addition to coordinate equality and actual return actions.
- Route smoke and CRM regressions inspect the arrow's accessible name and exercise the shared Back control. Existing safe-area and short-desktop SMS density limits remain unchanged.
- The full existing static/browser/WebKit/worker gates remain required. Physical iPhone behavior is not certified by emulation.

### CI runtime follow-up for v4.3.64

- A repeat main run recorded a native WebKit page crash during the LAB viewport sweep. Preserve that failed run and all diagnostics; do not treat it as an application assertion failure or bypass the release gates.
- Evaluate matching Playwright 1.65.1 and the digest-pinned official Python image against the previous 1.61.0 runtime on unchanged 63/64 sources. Each controlled pair runs the existing public and LAB suites twice, with failures retained and no browser features disabled.
- The runtime candidate changes CI requirements, the official image and its identity guard only. Every existing application assertion, timeout, canonical suite, exact-artifact operation gate and main-only deploy condition remains required. No delivered application file or release pin changes.
- This QA-only follow-up retains version 4.3.64 / build 4364 and the reviewed 273-file artifact. Publication still requires all gates on the final main commit and actual live readback.

- The controlled comparison also retained an access-control failure in Playwright 1.65.1, so a runtime update alone is not called a complete fix. The public draft test now waits for a completed availability response matching its current product, dates, fulfillment, phone and delivery address, with no pending API reads and a measured 500ms quiet interval, before its deliberate reload. The application debounces this read by 320ms while draft save is 180ms. All pageerror/validation assertions remain active; this adds a readiness precondition rather than filtering an error or changing application behavior.
- Record before/actual-reload request-ledger snapshots. Controlled diagnostics must compare the original scheduling and settled scheduling with identical instrumentation and preserved failures; full route coverage remains mandatory in CI.

## CAT-SCROLL-001 — каталожні ціни у мобільній PWA (candidate 4.3.65)

- Модальне вікно «Техніка → Редагувати ціни» є трирядковим grid: фіксований header, внутрішній незалежний scroll, фіксований footer. Відсутність скролу до «Пакетик хімії Puzzi» — UX-дефект, а не очікувана поведінка.
- На iOS/standalone останнє поле можна прокрутити **над** кнопками «Скасувати»/«Зберегти ціни», включно зі зменшеним visual viewport після відкриття клавіатури. Нижня панель не перекриває ціни.
- Єдиний back-control із кандидатного v4.3.64 лишається в лівому верхньому куті із safe area, існуючими parent routes, dirty/pending guard та без втрати введених значень.
- На PWA WebKit перевіряти геометрію останнього поля на 320, 390, 440px та landscape 956px; якщо scroll заблокований, реліз заборонений.
- Зміна CSS не торкається тарифів, замовлень, Supabase, збережених знижок чи доступності техніки.

### ADDED
- WebKit/Chromium перевірка досяжності останньої ціни та поведінки після зміни висоти екрана.

### CHANGED
- .catalog-form отримує відокремлений scroll-контейнер, зберігаючи header/footer.

### FIXED
- Зникає перекриття останньої ціни нижніми кнопками.

### PRESERVED
- Усі чинні ціни, каталожні форми, єдина Back-навігація 4.3.64, логіка збереження та системні контракти.

### TESTS
- test:catalog-scroll-visual, Chromium/PWA, WebKit, Static і release proof; production тільки після зелених результатів.

## FLEET-001 — фізичні одиниці техніки та доступність (candidate v4.3.66)

- Головний розділ «Техніка» містить «Парк і стан», «Тарифи», «Вартість і окупність». Існуючі тарифи й форми редагування цін залишаються доступними; фінансова вкладка веде у наявні налаштування початкової вартості, не дублює їх.
- Фізичні одиниці обліковуються окремо у vacleaner_equipment_units зі стабільними ID, порядковим номером і станом ready / repair / retired. Історію статусів зберігає vacleaner_equipment_unit_events.
- Кількість у vacleaner_inventory.capacity — тільки кількість справних одиниць (ready). Фінансове поле equipment_baselines залишається історичною закупівельною вартістю, воно не керує місткістю.
- Переведення справної одиниці у «Ремонт» або «Списана» атомарно зменшує capacity; повернення у «Справна» — збільшує. Нуль доступних одиниць дозволений і блокує бронювання, в тому числі в комплектах.
- Спільне блокування vacleaner-slot-reservation-v1 з vacleaner_apply_reservation і перевірка пікового одночасного попиту не допускають перебронювання при зменшенні capacity. При накладенні підтверджених/виданих або активних hold-заявок операція відхиляється до вирішення конфлікту.
- Оператор після автентифікації в admin_users використовує окрему Edge Function vacleaner-equipment-admin-v1. Тільки service_role має прямий доступ до таблиць та RPC, ані anon, ані authenticated — ні.
- Додавання фізичної одиниці збільшує доступну кількість, але не змінює історичні фінансові вкладення автоматично.
- Перший імпорт створює одиниці за чинною складською місткістю. Несправні одиниці потрібно явно позначити repair. Міграція не змінює історичні клієнтські бронювання або фінансові рядки.
- Існуюча єдина навігація «Назад» v4.3.64, календар, тарифи, SMS, застави, реферали й розрахунки залишаються недоторканними.
- Production тільки після окремих SQL/RLS/Edge перевірок, Static, Chromium/PWA, WebKit і підтвердженого Pages SUCCESS.

### ADDED
- Поштучний стан парку, журнал змін і ізольований адміністративний API.

### CHANGED
- Розділ «Техніка» має три підрозділи без дублювання бізнес-джерел.

### FIXED
- Відсутність механізму вимкнути несправний Jimmy із доступності бронювань.

### PRESERVED
- Історична вартість, клієнти, платежі, статуси, календарні правила та комбінації техніки.

### TESTS
- test:equipment-fleet, SQL/revoke/RLS/runtime, WebKit, Chromium і Static.


### Browser QA runtime provisioning (2026-11-17)
The aggregate browser QA workflow installs both Chromium and WebKit, because catalog-scroll and other cross-browser checks invoke WebKit from the aggregate gate. The browser cache key covers both runtimes. This is a CI-only correction; production booking behavior is unchanged.


## Change record — v4.3.67

### ADDED
- Integrated PR #74–77 release: per-unit equipment state, protected fleet API and next-action booking order.

### CHANGED
- Matching pinned Playwright client/container, real API-read synchronization before deliberate draft reload; catalog body scrolls above its footer.
- Issued bookings sort by return date/time; unissued bookings sort by pickup date/time, retaining urgency, new-request and completed-history rules.

### FIXED
- CI contract recognizes the explicit validated artifact dependency chain. Catalog final fields remain reachable at mobile sizes.
- Null and malformed fleet requests fail explicitly before privileged mutations.

### PRESERVED
- PR #73 shared Back navigation, stable46 recovery, production63 recovery, original Supabase, payments, prices, referral and financial calculations. Owner-required pinch zoom blocking remains.
- Fleet migration imports current capacity without changing bookings, customer rows or financial settings; old frontend remains compatible.

### TESTS
- All canonical static/browser, pinned WebKit and exact production artifact operation/worker gates remain mandatory.
- qa-equipment-fleet-staging.sql requires isolated stage identity and rolls back every fixture; checks grants, atomic conflicts, adjacent slots, active/expired holds, overdue returns, actual booking RPC at zero capacity and shared mutex.
- Production publication requires actual Pages deploy and live artifact/version verification; PR merge alone is not deployment.

### Equipment mutation retry safety (4.3.67 integration)
- Each add-unit intent owns a persistent client UUID that becomes the unit ID. The service-only RPC serializes creation and returns the existing unit for the same intent; retries cannot increase capacity or duplicate its event. Missing request IDs are rejected.
- After a lost mutation response the UI reads authoritative fleet state. If that read also fails, the error remains visible and the retained intent UUID is reused on retry. Successful acknowledgement clears it.
- Isolated SQL and actual UI tests cover a committed addition with lost response, failed refresh and retry. No existing booking or financial RPC is changed.
- Fleet requests use the existing 15-second UI deadline. Entering or refreshing the equipment workspace re-reads stock; mutation controls wait for its authoritative refresh. Unknown mutation outcomes are shown as unconfirmed, never as proof that nothing changed.


### Integrated release WebKit gate diagnostics (2026-11-17)
The WebKit mobile forms CI step is bounded to 20 minutes and uses unbuffered Python output, so a stuck worker or browser check surfaces a specific diagnostic and terminates rather than occupying the release gate indefinitely. The mandatory gate remains enabled and cannot be skipped for production promotion.


### Equipment workspace and booking finance presentation (PR #79)

- The **Техніка** workspace opens on **Парк і стан** for new sessions and groups physical unit status, rental tariffs and original purchase investment in its three tabs. The equipment purchase baseline editor belongs to **Вартість і окупність**, not **Налаштування**; saving it must preserve the existing global baseline persistence contract and must not change rental capacity or unit statuses.
- Booking cards distinguish **Вартість послуг** (`calc().expenses`) from **Отримано коштів** (`calc().received`, currently prepayment plus received security deposit). The latter is not a full cash-flow ledger or final revenue. Refund and additional payment are separate settlement estimates; never describe received deposits as earned revenue or expenses as profit.
- Tests must assert these current labels and routes alongside their data-preservation and mobile navigation behavior. Changes to visible admin behavior require a matching system-spec and regression-test update in the same pull request.


### Admin PWA cache recovery (PR #82)
The admin service worker fetches version-addressed JavaScript and CSS from the network first, including when a deployment unintentionally reuses the same build number. Successful responses refresh the offline cache; if the network is unavailable, the cached asset remains the fallback. This prevents an installed PWA from indefinitely serving outdated business logic after a same-build hotfix. The release pipeline must still assign a new build identifier for every normal production change, review the exact production artifact receipt, and test upgrades from the previously installed worker before promotion.


## CI diagnostic inventory — 2026-11-19

The CI validation job runs `node scripts/test-ci-diagnostics.mjs` followed by `node scripts/ci-diagnostics.mjs` after the canonical static QA gate. These are read-only checks of the QA suite registry, npm script ownership heuristics, identical command strings, and potential duplicated invocations. The diagnostics must not change application behavior, financial calculations, booking rules, or production data. The canonical static gate remains mandatory and fail-fast; no browser, WebKit, operations or deploy gate may be bypassed. A diagnostic report is not a substitute for passing canonical QA or production release verification. The fixture regression test must pass before this CI workflow change can be accepted.


## CI-SCOPE-001 — Roadmap PR scope metadata (PR #87)

- A separate PR-only workflow validates roadmap phase/bullet and test evidence for newly created PRs; historical PRs #84–86 are exempt to avoid retroactive failures.
- Process roadmap PRs must not modify product/runtime or Supabase files; P3 is documentation/backlog only.
- This metadata/path check does not prove semantic scope or user approval and cannot replace release regression gates.


### CI-SCOPE-002 — Process-only enforcement

The roadmap scope guard enforces process-modernization metadata and forbids product/runtime changes only for PRs labeled `Initiative: process-modernization` or touching protected process-audit files. Ordinary product PRs are not blocked by this temporary process policy. Mixed process/product PRs are rejected; regression fixtures verify both cases. This check does not authorize product changes or replace release QA.

## CI-BASELINE-001 — QA duration instrumentation (PR #85)

- Static QA timing reporting reads the existing `qa-release-summary.json` results, reports slowest executed suites and the blocking test, and must not treat partial runs as complete baseline.
- Workflow prints timings even after static QA fails. No acceptance gates are skipped or weakened.
- Fixture tests cover missing/invalid timing input and ordering; baseline is diagnostic only.


## CI-P2-SELECTIVE-001 — docs-only PR feedback (process-only)

- On pull requests, a separate classification job obtains the complete changed-file list from the GitHub API (including pagination). Only ordinary `docs/**/*.md` changes may qualify for fast docs-only feedback; System Spec, roadmap, CI diagnostics, renames, source/config/workflow files never qualify.
- Missing, malformed or inaccessible change metadata fails the classifier job; it must not silently mark the PR docs-only. GitHub's pull-request files API has a 3000-file cap: at 3000 or more listed files, classification fails closed to `docs_only=false` (full PR QA), because the list may be truncated. Regression fixtures cover 2999/3000 boundaries.
- For confirmed ordinary docs-only PRs, the full static/browser/WebKit/operations jobs are skipped **on the PR only**, and the classification fixture/contract checks remain mandatory. This is fast feedback, **not release approval**.
- Every other PR retains the complete static, Chromium, WebKit and production operations matrix. On `main` push, classification always reports non-docs-only, all full QA jobs must succeed and Pages deployment still depends on their success. No product or backend behavior is changed.
- Regression protection: `scripts/test-classify-pr-changes.mjs`, `scripts/test-selective-pr-ci.mjs`, `scripts/check-build.mjs`. Release checklist: require full GREEN on the exact merge commit and verify deployed artifact/version/PWA separately. Do not infer full coverage from a docs-only PR check.


## QA-WEBKIT-RETRY — process-only regression contract (P2)

- Public hydration WebKit may repeat the **entire** `/bronuvannia/` journey once in a fresh document only when the first journey returned HTTP 200, has no Python assertion failure, no pending enhancements, no unexpected create calls, and **all** page errors match the known access-control cancellation signature.
- Other browsers/routes, unrelated or mixed page errors, HTTP failures, failed assertions, pending enhancements, or create attempts must remain hard failures without a retry.
- The second journey must satisfy every original assertion; its errors and result are retained in `retryEvidence`. A second failure must fail CI, never be silently accepted.
- The fresh retry page must initialize its own `ApiReadTracker` before running the booking journey; draft-reload readiness assertions depend on `page._vac_reads`. The WebKit recovery and fail-second integration fixtures verify this instrumentation in the real second journey (regression from CI run #44998041816).
- Controlled browser journey injection (QA-only, local fixture server; never live bookings): `python scripts/public_hydration_qa.py --root dist --browser webkit --booking-only --retry-injection recover --artifacts /tmp/webkit-retry-recover` and the same command with `--retry-injection fail-second --artifacts /tmp/webkit-retry-fail`. Both commands must exit 0 only when the expected retry contract is observed; `fail-second` intentionally records failed route cases and checks that they remain failed. Injection occurs after the real booking journey and cannot mask a prior assertion failure. These are additional integration checks, not substitutes for the unmodified full release QA.

- Deterministic predicate regression: `python -m unittest discover -s scripts -p 'test_public_hydration_retry.py'`. This runs as a dedicated step in the WebKit workflow before expensive browser suites; it does not replace the full Static, Browser, WebKit and Production Operations release gate.
- This contract changes only QA eligibility logic; it does not authorize booking, finance, database, or product behavior changes.


## PWA-ACTIVATION-001 — activation-safe controller reload (v4.3.68)

Change record 4.3.68 / 4368, 2026-11-23: owner explicitly authorized this separate PWA fix and its release after full QA. It does not expand or reorder the process-modernization roadmap.

- A requested update may reload only when the explicitly chosen worker is both `activated` and the current controller and no editor form is open. Different, missing, transitional, redundant or late workers cannot acknowledge an unrequested or expired attempt.
- Preserve the existing waiting-worker `statechange` handler, explicit update choice, dirty/pending form protection, Later behavior, bounded fallback, registration identity, offline cache and session behavior.
- The CI WebKit reproduction observed activation in the outgoing document while a document navigated too early retained `activating` until the strict readiness deadline. Controller-event deferral passed ten isolated control runs; this sample is not proof that all native/browser failures are eliminated.
- Regression: `scripts/test-pwa-registration-reuse.mjs` executes the actual callback with transitional/activated/missing controllers and retains the 4.3.67 failing callback fixture. `scripts/pwa_cache_qa.py` retains all existing checks and adds a journal asserting activated-before-reload for the outgoing current candidate in the immutable 4346 → candidate → 4346 scenario. Full Browser, WebKit and four Operations gates remain mandatory.

# Change record — v4.3.68

### ADDED

- Historical 4.3.67 controller callback fixture and lifecycle-event behavioral cases; migration artifacts retain outgoing-document controller states.

### CHANGED

- Owner-authorized PWA controllerchange reload requires an activated current controller. Version/build and generic cache-busted references advance together to 4.3.68/4368.

### FIXED

- Requested updates cannot reload immediately from an activating controllerchange event, the ordering observed in the isolated WebKit rollback failure.

### PRESERVED

- Waiting-worker activation listener, bounded fallback, update/Later controls, dirty/pending draft protection, original registration identity, session/offline behavior and immutable stable46 recovery.
- All booking, customer, finance, pricing, discount, deposit, delivery and equipment rules; all release gates. No backend deployment or production business-data mutation.

### TESTS

- `test:pwa-registration-reuse`: baseline failure plus transitional/activated/missing controller cases and existing reuse/offline contracts.
- `test:pwa-worker-wait`, canonical static QA, normal-candidate and production-promotion contracts.
- Full Browser/PWA and WebKit gates; all four Operations variants, including immutable 4346 → 4368 → 4346 update/rollback, retained strict readiness and activated-before-reload journal.

## BOOKING-FINANCE-VISIBILITY-001 — compact amounts and purchase save (v4.3.69 candidate)

- Separately requested product follow-up to the P3 finance/UX backlog; the approved process-modernization roadmap remains unchanged.
- Compact bookings expose the canonical **Вартість послуг** (`calc().expenses`) as their primary amount, separately from **Отримано коштів** (`calc().received`), the security-deposit state and the preliminary/final settlement. The compact and full modes must show the same service amount. Received funds include a received deposit; neither this total nor the deposit is profit. Service charges exclude the deposit and are not net profit after operating expenses.
- Pending/confirmed bookings do not acquire a final refund/due merely because a service amount is visible. Issued bookings retain preliminary settlement labels. Actual payment, cancellation, discount, chemistry and settlement rules are unchanged.
- The purchase-baseline editor has one full-width **Зберегти вартість** action, at least48px high, with an unbroken label at supported mobile widths. It retains the existing global persistence contract. A rejected save preserves entered values and the last acknowledged cache; a successful retry survives reloading from server state and changes no unrelated settings.
- Regression coverage: connected-manager checks in `scripts/admin_staging_connected_qa.py` target the explicit received-funds row and retain their zero/1200 payment assertions. `scripts/admin_release_candidate_qa.py` checks all four fixture booking states and rejected/successful/reloaded purchase saves on the exact normal artifact in the existing four Operations jobs. Explicit supplementary local fixture mode preserves complete request interception and does not certify native iPhone behavior.

# Change record — v4.3.69

### ADDED
- Visible compact service total, separate received/deposit/settlement rows, and behavioral coverage of purchase-save retry/reload.

### CHANGED
- Single purchase-baseline action spans its form and uses a concise label. Generic release/cache metadata advances to4.3.69/4369 for this candidate.

### FIXED
- Compact mode omitted the service amount even though the full booking card contained it. The lone purchase-save button inherited a two-column action grid and wrapped its long label.

### PRESERVED
- Canonical finance calculations, prices, deposits, discounts, status transitions, financial persistence, equipment capacity, PWA activation guard, recovery46 and every mandatory release gate. No backend deployment or production-data mutation is included.

### TESTS
- Canonical static/build and finance regressions; normal artifact contracts/provenance; Browser/PWA, pinned WebKit and four Operations gates; visual inspection of compact bookings and purchase-save action at320/390/430/768/1440. Record actual execution results before accepting this candidate; this change record does not assert publication.
- Source/artifact/version coherence and independent post-deployment HTTP readback remain required before reporting release completion.

## CI-P2-BROWSER-RUNTIME-001 — deterministic browser preparation (2026-11-24)

- Process-only P2 follow-up: fast deterministic feedback without reducing mandatory coverage. The Browser aggregate uses the same reviewed immutable Playwright Python 1.65.1 Noble container as WebKit and Operations on `ubuntu-24.04`, instead of installing system libraries and browser binaries on a floating host distribution. `requirements-ci.txt` must match the image; no application version or served product files change.
- Before canonical QA, deterministic failure fixtures run and a startup check launches **both** Chromium and WebKit, opens `about:blank`, logs actual runtime versions and closes each browser. A mismatched client, missing engine/library or failed page remains a hard failure. This check is an extra prerequisite, never a substitute for application QA.
- Keep the complete canonical browser registry, mandatory WebKit coverage, four Operations variants, exact validated artifacts, provenance and main-only deployment gates. IP-04 explicitly replaces serial Browser→WebKit scheduling with the native `engines` matrix: exactly `canonical` and `webkit`, `fail-fast: true`, independent `needs: [classify, validate]`, the same immutable runtime and isolated checkouts. Serial downstream skip becomes parallel native sibling cancellation; literal old launch order is no longer required. All original per-lane commands, timeouts, setup/cleanup and evidence remain required. Operations retains its four variants and `fail-fast: false`.
- IP-03 session recovery remains the **first browser registry entry**, `test:auth-recovery-browser`, with one registry-owned invocation per canonical engine instance after `verify:artifact`. There is no standalone duplicate or hidden suite selection. Preserve its early fail-fast purpose. No test, assertion, retry eligibility or release gate is removed or weakened; both complete engine lanes must pass for a successful release.
- Equivalence boundary: both former invocations use the unchanged npm command `python scripts/admin_session_recovery_qa.py`, default canonical `dist` artifact, pinned runtime and isolated Auth/API fixtures. Each process creates its own server/browser/contexts, blocks service workers and closes its resources; no separate late-execution contract or shared warm state is required. Retain all10 terminal/outage scenarios at320/390/430/768/1440 and all50 existing checks. Normal production and immutable46 worker artifacts remain separate coverage, not deduplication candidates.
- `config/qa-suites.json` remains the only suite-membership/order authority. The unchanged `qa-full.mjs` verifies the artifact before dispatch and stops on the first failure. Auth failure must return nonzero, record `blockedBy=test:auth-recovery-browser`, preserve failure evidence and dispatch no later browser suite. An artifact failure must dispatch no browser suite at all. Do not replace this with a conditional/no-op consumer, an out-of-registry smoke, retries or hidden selection.
- Same-change regressions: `test-ci-pipeline-contract.mjs` accepts early single ownership and rejects missing/duplicate/late auth, standalone calls and missing/duplicate/wrong-lane/no-op Browser consumers with job-scoped negative fixtures. `test-qa-fail-fast.mjs` executes the real runner in child processes against canonical registry data with fake npm, proving full ordered dispatch, exactly-once auth, artifact/auth/later failure propagation and truthful summary/exit status. Both run automatically in canonical static QA; configuration fixtures do not substitute for the pinned full Browser/WebKit/Operations gates. Compare base/head membership (68 static/52 browser), frozen auth sources and actual hosted invocation/results before independent exact-head review.
- `scripts/ci-browser-runtime-policy.mjs` is shared by build validation and CI contract tests. Negative fixtures reject floating hosts, mutable/missing/wrong image pins, client mismatch, missing/late startup checks and runtime reinstallation. `scripts/test_ci_browser_runtime.py` checks real preflight control flow with injected failing engines/pages.
- Compare completed equivalent full runs using GitHub timestamps: container initialization plus client/fixture/startup preparation, Browser job total, WebKit total and workflow wall-clock. Include image-pull time and report individual observations; do not claim general code-PR acceleration from docs-only runs or assumed download savings. Physical iPhone acceptance remains a separate check.

### IP-04 — actual outcomes and performance evidence

- Each engine instance has an unconditional `engine_witness` after its complete QA path. Workflow-bound `matrix.lane`, `job.status` and `toJSON(steps)` feed `engineOutcomeErrors` in the existing shared runtime policy. Use `job.status` in step environment bindings; GitHub status functions such as `cancelled()` are used in `if`, where supported. All common and lane-specific mandatory steps must have actual `outcome: success`; a successful `conclusion` after `continue-on-error`, a missing/skipped/neutral step, unknown lane, non-success/missing job status or cancelled execution is never acceptance. Only the opposite lane's intentionally skipped steps are irrelevant. Preserve always-upload evidence for the correct lane.
- The runtime policy is consumed by build and automatic CI fixtures. It requires exact two-lane membership, native fail-fast, independent validated-artifact dependencies, pins, step commands/order/timeouts and actual witness bindings. Pipeline fixtures execute the real workflow witness in child processes, reject unsafe configuration mutations and kill always-green, zero-exit and conclusion-for-outcome mutants. No new framework, dependency, watcher, retry or `actions: write` permission is introduced.
- `engines.result == success` means both mandatory native matrix instances passed. Native failure cancels unfinished siblings; cancelled or incomplete work cannot certify full coverage. Scheduler cancellation timing is not a zero-delay guarantee and may interrupt a sibling's evidence upload. Without an executed hosted synthetic rehearsal, sibling cancellation remains documented native semantics, **NOT RUN as direct hosted evidence**. Real successful overlap and complete QA must be observed separately.
- Preserve the historical program baseline **24m45s** and target **≤19m48s** reaffirmed by the owner; do not replace them with later measurements or invent a historical run ID. Post-IP03 comparable baselines are PR [45787181045](https://github.com/VAcleaner-washing/pl/actions/runs/45787181045) **24m15s** and main [45792987544](https://github.com/VAcleaner-washing/pl/actions/runs/45792987544) **27m03s**. Compare PR→PR and main→main separately. Record queue/provisioning, engine overlap, job duration, workflow wall-clock, aggregate runner occupancy and first-attempt failures/cancellations; do not sum parallel Operations durations as critical path or treat elapsed runner occupancy as billing.
- A single successful run can establish overlap/coverage and an individual timing observation, not a general acceleration claim. Use at least three naturally occurring comparable runs per workload before generalizing. Do not trigger extra full CI solely for statistics. No merge, production/device acceptance or speedup is pre-certified by this contract.

## CI-P2-READINESS-001 — additive fail-closed merge readiness (IP-02A)

- `Release readiness` is one non-matrix check with an unconditional `always()` job condition. IP-04 direct dependencies are exactly `classify`, `validate`, `engines` and `operations`: the two mandatory engine results are now one native matrix aggregate, while all four Operations variants remain their existing aggregate. This changes dependency grouping, not mandatory engine coverage, artifact checks or event/lane/cancellation admission. No test selection, product version or runtime behavior changes. Deployment requires validate/engines/operations success and retains the same actual main-push-only predicate and exact `production-pages` selection without rebuilding.
- `scripts/check-merge-readiness.mjs` reads the runner's actual event name, ref, repository and event JSON plus workflow-bound needs. The decision step is status-gated by `!cancelled() && success()`; a final `always()` assertion fails on cancellation or any missing/unsuccessful decision. Only existing push, pull_request and workflow_dispatch event types are supported. PR number/ref/base and repository must match the runner; the reviewed workflow branch filter determines eligible PR targets (production stays main-only).
- Docs-only acceptance requires a real eligible pull_request, classifier success, exact string docs_only=true and all three heavy aggregates (validate/engines/operations) skipped. Main/qa push and dispatch require docs_only=false and every heavy aggregate success, including both engine instances. Missing/extra or stale pre-IP04 dependency keys, malformed context, failed/cancelled/skipped full-code gates, neutral/unknown results and missing/unknown classifier flags are hard failures. Main push can never obtain docs-only acceptance.
- Explicit workflow cancellation rejects otherwise green results. The CLI returns0 only for acceptance and1 for rejection, with no neutral exit, lane/event override, retry or signal-swallowing success fallback. Scheduler cancellation may terminate/prevent a job; cancelled/missing evidence is not acceptance. Ordinary docs-only skipping must not skip readiness. If a real cancellation probe yields skipped/neutral readiness, native activation safety remains BLOCKED, not GREEN.
- `node scripts/test-merge-readiness.mjs` runs automatically in classify before classification/expensive gates for both CI lanes. Fixtures cover both decisions, event/ref/payload consistency, classifier/result/cancellation errors, real CLI failure exits, an always-green evaluator mutant and unsafe readiness-workflow mutations. Hosted integration must separately verify actual full/docs-only scheduling and controlled cancellation; fixture GREEN alone does not prove those outcomes.
- IP-02A activates no Ruleset. IP-02B remains separately blocked pending owner approval. A PR can modify its own workflow/evaluator/fixtures and manufacture green; GitHub Actions producer binding is not source integrity or independent review. In the proposed Solo Owner model native approval count0 does not enforce mandatory procedural independent exact-head review; document this boundary in the existing IP02 proposal.
- Keep independent review, self-review, local fixtures, full/docs-only CI, controlled cancellation, main deployment and device evidence separate. IP-04 native matrix implementation does not authorize G09 repair, another package or an unmeasured speedup claim. Regression entry points: adapted readiness/selective/pipeline contracts, unchanged classifier and per-suite fail-fast fixtures, full gates and artifact provenance.

## CI-P2-PROMPT-TRANSITION-001 — route smoke waits for observable UI state

- The canonical route smoke must verify that every waiting-update prompt exists, immediately stops intercepting input while a booking form is open, and reaches `visibility:hidden` within a bounded1000ms deadline. It must observe the existing120ms CSS visibility transition rather than require its completion in the same tick as form insertion.
- This is a test synchronization correction, not permission to change the application or hide a failed journey. Do not add whole-journey retries, remove the deferral assertion or accept an absent/permanently visible/interactive prompt. Other exceptions remain hard failures.
- The same canonical script executes browser fixtures before the original mobile/desktop journeys: reproduce the obsolete immediate assertion, accept a completed controlled transition, and reject permanently visible, pointer-active, partially active multiple and missing prompts. All22 original route checks, suite membership and release gates remain intact.
- Evidence: main run45367294251 attempt1 failed on the desktop deferral assertion after PR#93 passed full QA. Its skipped downstream WebKit/deployment is not GREEN; preserve this first failure in timing/flakiness records. A source-CSS reproduction records `visible/none` immediately and `hidden/none` after the120ms transition. Revalidate the correction with full PR and main QA before accepting deployment.


# Change record — v4.3.70

### ADDED
- UX-01 / ANA-003: one accessible compact period dropdown per report, gold outline icons and native disclosures retaining every existing Analytics/Finance section. The approved final visual reference owns composition; fixture numbers are not runtime defaults.

### CHANGED
- Analytics emphasizes the existing operating profit above a compact secondary KPI grid and actual revenue/rental trend; mobile uses real line/area points. Finance groups profit, revenue, operating expenses and margin into one summary, with the incomplete-accounting warning always visible.
- Release/cache metadata advances to4.3.70/4370. The normal stamp includes only the release-version constant in ten generated backend configuration files; configuration values, source hash, handlers and deployed Supabase remain unchanged.

### FIXED
- Owner-requested mobile refinements: the two report sections use one existing safe-top inset plus8px content padding (previously26px), tighter section/search spacing with44px controls, a120px plot (previously150px,20% reduction) and compact finance summary. The complete default390×844 trend must be above native bottom navigation at scrollTop0; accounting warning, chart controls/labels, search/filters and all disclosure functions remain. Desktop composition and global header/navigation are unchanged.
- The same mobile overview bound covers absent-cost onboarding and existing loss/zero-revenue fixtures. Preserve the native «Додайте витрати» row; compact the trend card padding/header/summary spacing rather than removing onboarding, warnings, controls or financial values. Retain the first hosted unknown-cost overflow evidence and unchanged geometry thresholds.
- Oversized and uneven dashboard surfaces and repeated explanatory headings. UI disclosures preserve open state, the dropdown preserves keyboard focus, and section actions do not leak into native global search.

### PRESERVED
- Financial formulas, recorded-cost/unknown distinction, real negative profit, deposits, investment separation, prices, data sources and business writes. Native expense creation/edit/archive access, category filters, search/return, period/calendar selectors, payback and delivery detail retain their original handlers.
- Global PWA header/navigation, public footer (separate UX-02), registry membership, dependencies, CI/CD, release gates, Ruleset and Roadmap. G09 remains unresolved; this package does not repair or close it.

### TESTS
- Existing finance/deposit/analytics/date and presentation-isolation contracts; canonical Analytics visual regression plus scripts/ux01_dashboard_qa.py through the existing four normal Operations variants. Positive and negative fixtures cover unknown/investment-only/loss/zero-revenue states, native search/filter/edit access, focus, SVG stroke, disclosure state and a deliberately invalid touch target.
- Actual normal-artifact screenshots at phone/tablet/desktop widths are required for independent visual/exact-head review. Full static/build, pinned Browser/WebKit, all four Operations, Release readiness and separate post-merge provenance/live/device acceptance remain mandatory; this record does not claim those pending results.


# Change record — v4.3.71

### ADDED
- Owner-approved physical-iPhone corrective scope; the five visual refinements preserve the existing UX-01 composition.

### CHANGED
- FINTRUTH-003: a successful empty expense read shows recorded operating costs0 грн and explicitly provisional profit/margin from the single canonical financialSummary. Unknown/unavailable financial data remains unknown; investment-only records do not confirm operating costs; losses and undefined zero-revenue percentages remain honest. Booking-margin estimates and rental/deposit/pricing formulas are unchanged.
- The owner approved this narrow report-presentation exception to Functional Freeze. Finance/Analytics and their existing weekly report use the same canonical values/status. No second calculator, new source or API/write change.

### FIXED
- Replace the large no-expense onboarding card with the summary warning «Витрати не внесено. Прибуток і маржинальність попередні». Retain the existing + Витрата action; remove repeated no-expense messages. The empty ledger is one compact information row while its counter/category filter remain usable.
- Category selector retains16px text, native disclosure arrow and44px target with sufficient width; narrow screens may use a separate row. Remove the redundant visible Місяць caption while preserving the period dropdown, month picker, previous/next controls and accessible name.
- Finance and Analytics use one semantic class from the canonical summary: positive green, loss red, zero neutral, unavailable neutral. Provisional status remains explicit regardless of amount color. Preserve the approved dashboard composition, every detail section and period/search/filter behavior.

### TESTS
- Same-change regression extends existing financial control and browser helpers with empty/explicit-zero/positive/loss/zero-revenue/unavailable cases, canonical equality, color/filter/empty-row negative controls and month-control access. Preserve all current registry membership/release gates. Before/after screenshots use identical synthetic read-only fixtures; browser WebKit/emulation is not physical iPhone acceptance.

### PRESERVED
- Standard release/cache stamping4.3.70/4370→4.3.71/4371 includes generated backend VERSION constants only, no backend deployment. Footer#104 and Equipment#105 remain separate; persistent-update-banner diagnosis/repair remains exclusively#106. No Ruleset, CI, dependency or Roadmap change. Independent exact-head review and production/device acceptance remain required.


# Change record — v4.3.72

### ADDED
- WEB-002A: the owner's approved black/gold public footer, actionable verified contacts, four native navigation categories and separate VA HOME banner. The decorative diffuser SVG reuses the approved illustration, without product/price claims.

### CHANGED
- One canonical markup source now generates the retained SSR exports and all three React footer components. Mobile categories initialize closed after hydration and open their links in two columns; desktop/tablet retains four columns. Footer-scoped CSS preserves the original logo, typography hierarchy and compact reference proportions.
- Standalone exports without a retained React contact-event owner receive one idempotent footer-only same-schema adapter. Hydrated pages keep the original owner. CTA thresholds, booking controls and global navigation remain unchanged.

### FIXED
- Contact information is available as actual clickable phone/Instagram/delivery links in the footer, rather than an unclickable bottom-line number. The ecosystem is its own compact linked banner instead of a fifth navigation column.

### PRESERVED
- All thirteen original navigation links/texts, brand description, copyright, verified phone/Instagram/VA HOME destinations and external link attributes. No invented address, opening hours, legal claim or commercial term.
- UX-01 #103 and its owner-approved iPhone corrective #107 are accepted in baseline main b06aadf3. No additional Analytics/Finance behavior changes; financial/deposit/auth/PWA logic and all canonical sources remain unchanged apart from the ordinary coherent release/version stamp.
- CI/CD, registry membership, Ruleset, required contexts, Roadmap and dependencies are unchanged. No Supabase operation/deployment, no G09 repair and no PR96 change. This is not production/device acceptance.

### TESTS
- Existing public visual contract checks exact canonical SSR footer parity across all listed routes; existing Chromium/WebKit hydration QA invokes the UX-02 footer helper for native click/keyboard disclosures, preserved links, contact events without duplicates, art loading, containment and final-content clearance. Existing slow hydration/booking assertions are retained.
- Local responsive evidence covers 320/390/430/620/768/1024/1280/1440/1648, no-JS and a declared CSS simulation of a 34px bottom safe inset. Physical iPhone/WebKit acceptance and full native main-target CI remain separate requirements; screenshots do not certify them.

## UI-EQUIPMENT-TABS-001 — stable shared equipment navigation (UX-03)

- The Equipment page keeps its existing shell heading, subtitle and search, followed by the shared fleet/pricing/finance tabs. The existing catalog toolbar and its pricing-only `Редагувати ціни` action follow the tabs. Contextual text wrapping or button visibility must not move shared navigation: at identical viewport, scroll and shell state, tab-bar top positions across all three tabs differ by at most1 CSS px.
- Preserve all three views, selected-tab persistence, original product photos/descriptions/prices, catalog editor/open/close, fleet Refresh and unit actions, purchase editing and every financial warning. Do not clone handlers, insert empty spacers, hide overflow to mask the defect or change business calculations/data access. This bounded fix does not restyle the full equipment workspace or global shell.
- `admin_equipment_fleet_qa.py` exercises actual tab clicks, selection/visibility, touch bounds, no horizontal overflow, unchanged acknowledged caches and pricing open/close; geometry covers320/375/390/430/768/1024/1440/1648. Snapshot the live connected, visible, selected tab bar atomically after responsive rendering; a detached/hidden zero-size node is not geometry evidence. Retain the existing bounded wait deadline and every geometry assertion. A reversible12px DOM displacement must fail alignment, and hidden tabs must not be accepted as a live measurement. The existing conflict/lost-response/idempotent-retry/reload cases remain intact. `admin_release_candidate_qa.py` reuses this geometry/action contract on normal N in all four existing Operations variants, without changing registry membership or CI selection. Existing pricing rejection and purchase acknowledgement/reload scenarios remain required.

# Change record — v4.3.73 (UX-03 candidate, not deployed)

### ADDED
- Shared C/N tab-position regression with a displaced-DOM negative control; no new product function.

### CHANGED
- Existing equipment markup order and standard release/cache metadata for the local candidate.

### FIXED
- Shared Equipment tabs precede contextual catalog actions. Previously the pricing button narrowed/wrapped the toolbar above the tabs, shifting their vertical position. Only existing markup order changes; no CSS padding compensation or architecture refactor.

### PRESERVED
- All functions, navigation, financial methodology, tariffs, data sources, inventory status/capacity and access rules. Accepted UX-01, UX-02 and Governance are preserved.

### TESTS
- Same-change C/N geometry/action regressions and displaced-DOM negative control; old-artifact failure evidence; existing equipment/static/artifact and full release gates. Local browser results, hosted pinned CI, independent exact-head visual review, deployment/live readback and physical iPhone verification remain separate evidence. No production acceptance is asserted by this change record.


## Equipment acquisition and finance (FLEET-002)

- Each physical unit may have a purchase cost, purchase date and provenance. Legacy baseline estimates retain unknown dates and do not create cash expenses. Historical baseline is read-only in the admin UI and Settings API.
- Recorded acquisitions link one active equipment investment expense to the unit. New-unit acquisition and capacity change are atomic; recording an existing unit does not increase capacity. Identical retries return the existing result. Linked expense edits and archival are rejected pending an audited correction workflow.
- Acquisition uses the existing reservation mutex. Public booking contracts and status/capacity guards remain unchanged. Retired units retain historical cost. Historical summary adds linked acquisitions to the initial baseline once; operating profit excludes investment expenses, and result after investment is shown separately. Revenue coverage is not net ROI.
- Release requires verified historical reconciliation, schema before Edge API before PWA, staging HTTP and concurrent booking checks, and canonical QA. No production backfill is implied by this specification.

# Change record — v4.3.74

### ADDED
- Per-unit acquisition and linked investment expense.
### CHANGED
- Historical baseline read-only; acquisition summary includes linked purchases.
### FIXED
- Capital recovery denominator and separate after-investment result.
### PRESERVED
- Public booking, reservation mutex, capacity guards and VA HOME isolation.
### TESTS
- Staging rollback SQL checks passed; exact candidate static, browser, concurrent booking and artifact verification remain mandatory.

### Candidate QA and release approval
Build once; run static and both browser engines plus all operations lanes before final receipt approval. A PR candidate is unapproved until the exact tested production-pages tree matches the reviewed receipt in Release readiness. Never approve a hash solely from a CI log: independently inspect the archive and verify its digest. Main deployment requires successful readiness and all mandatory gates; no rebuild, bypass or production data mutation. Update workflow contract tests and negative controls in the same change as workflow edits. Run targeted local tests before pushing; report unavailable checks explicitly.


### FLEET-003 — Equipment Management 4.3.75 (candidate)

- Four sections: overview, physical fleet, tariffs, resource utilization. Tariffs and booking formulas remain unchanged. Physical models Jimmy JV35 and BX 7 Pro share resource `jimmy`.
- Physical acquisition cost is the sum of per-unit `purchase_cost`, including retired units once; active cost excludes retired. Linked financial expenses represent the same event and are never added again. Repairs and improvements remain separate. Unknown or unreconciled acquisition data is disclosed and payback withheld where incomplete.
- Atomic batch acquisition with stable unit IDs, actual acquisition date, one linked expense per unit; existing purchase reconciliation links existing expense rather than duplicating it. Pending reconciliation never fabricates a date or expense. Repair uses shared reservation mutex, checks active bookings, and may record an actual operating expense atomically. Retirement is terminal and keeps history.
- Resource utilization uses persisted resource quantities and half-day booking slots; no per-unit utilization assignment or historical capacity estimate from current inventory. Explicitly disclose missing historic denominator.

# Change record — v4.3.75

### ADDED
- Four equipment sections, separate physical models, atomic batch acquisitions, contextual reconciliation, event history and optional repair expense.
### CHANGED
- Physical unit costs replace editable aggregate baselines as the acquisition authority. Payback excludes duplicate linked expenses and discloses incomplete reconciliation.
### FIXED
- Jimmy/BX identity and approved reconciliation procedure; unavailable historical capacity is not fabricated.
### PRESERVED
- Shared resource codes, catalog, tariff and booking rules, financial settlement, booking mutex and VA HOME isolation.
### TESTS
- Isolated staging SQL: acquisition, reconciliation, repair, full approved nine-unit fixture; candidate JavaScript calculations verified. Full CI and independent artifact review required.


## Equipment metadata — 4376 candidate (not production yet)

- A physical unit, including an archived unit, can have owner-entered model, cost, date and note. Missing dates stay unknown; no automatic ledger insertion. Model choices must preserve the canonical rental resource.
- Metadata writes require authenticated admin, service-only RPC, optimistic `updated_at` check, idempotent retry and before/after history. Capacity and expenses remain unchanged. Linked financial purchases cannot be silently edited by metadata RPC; dedicated financial correction remains a release acceptance requirement.
- Compact fleet rows preserve 44px controls. Pending/unknown amounts must not be presented as fully reconciled capital.
- Staging rollback regression covers initial metadata, repeat edit, date validation, invalid model, stale revision, actor validation, duplicate audit and linked-purchase rejection; browser regressions exercise real editor and reload.


# Change record — v4.3.76

### ADDED
- Authenticated physical-unit metadata editor, including historical/archived records, with audit history and optimistic revision check.

### CHANGED
- Compact mobile fleet unit rows and known/unknown acquisition cost summary.

### FIXED
- Historical purchase metadata is editable without inventing a financial expense. UI confirms the saved values by rereading the fleet.

### PRESERVED
- Booking resources and capacity, pricing and all tariff logic, immutable linked financial expenses, existing purchase/repair/status operations and VA HOME isolation.

### TESTS
- Staging metadata regression passed with rollback (initial edit, repeat edit, stale revision, invalid dates/models, permissions, event history, unchanged expenses and capacity, linked purchase guard). Browser tests added, awaiting CI. Linked-acquisition corrections remain incomplete and must not be treated as accepted.


### 4376 visual refinement
- Single full-width 44px+ tap row per unit; Ukrainian purchase date, explicit unknown cost, compact state chips, group-level known capital, stable model order, compact archive, one primary editor and separate destructive action. No inferred availability for individual devices. Metadata editor loading and error feedback; successful readback reopens the current unit with enabled controls. Existing financial protection remains unchanged.


### 4376 capital analytics
- Physical model capital groups show known active and retired costs, unknown prices, estimates and pending reconciliation. Resource-level lifetime rent revenue, repairs, improvements and payback use the existing finance authority; Jimmy/BX revenue is not split by device. Period controls govern utilization only. Compact finance payback includes all four resources. Tests cover exact capital totals and incomplete data; Edge metadata validation includes optimistic revision and linked-record conflict.


### Linked purchase metadata proposals
- A linked purchase exposes editable model, cost, optional date and mandatory correction reason. Saving creates a separately persisted proposal and audit event; it does not rewrite the recorded expense, existing association, canonical purchase metadata, capacity, or status. Both recorded and proposed values are visibly distinguished. Pending proposals block a definitive resource payback claim. Reconciliation of the actual historical financial association remains a separate acceptance requirement; the proposal is not a substitute for an approved correction.

- Staging linked-proposal regression passed (all fixtures rolled back); browser test now covers archived linked correction, distinct recorded/proposed dates, history, unchanged canonical cost and form persistence after reload.

### 4376 explicit linked acquisition confirmation
- A saved proposal with an actual date may be reviewed in a second confirmation form. The owner explicitly accepts the change to the existing investment expense; the backend applies only the exact stored proposal and revision, with validated admin identity and a single linked expense. Old and new model, amount and date, reason and actor are retained in the unit event history. No new expense or unit is created, status and capacity are unchanged, and the ordinary direct expense mutation guard remains in force.
- The UI verifies both the authoritative unit and its linked expense after the write, including when the response is ambiguous. An unverified result is not shown as success. No offline financial write queue is used.

# Change record — v4.3.77

Candidate 4377 — owner-approved equipment/finance visual refinement. Not production acceptance.

### ADDED
- Readable, escaped audit-event fields with old/new values from persisted evidence; distinct acquisition/repair/retirement/correction treatments; unknown history remains unknown.
- Ukrainian date display with native date input, optional clearing and repeat-read verification unchanged. Single-model resources use their one permitted model; Jimmy/BX retains the model selector and shared-resource label.

### CHANGED
- Scoped unit detail, edit/note/correction surfaces: standard header back, no duplicate X, full-width single close, compact purchase facts and note; primary edit and understated protected retirement.
- Normal finance presentation in sandbox/ui.js and sandbox/ui.css: one period frame, separate investment/result row and consistent icons, thinner margin meter, compact navigation and secondary method disclosure. Canonical generator remains the single promotion path.

### FIXED
- У «Фінансах» за наявності лише інвестицій повідомлення уточнює, що не внесено операційних витрат; без записів або за недоступних даних текст лишається незмінним. Суми й формули не змінено.
- Мобільний фінансовий підсумок зберігає чинний ліміт висоти 235 px при 390 × 844; компактність досягається відступами, а не зменшенням тексту чи зон натискання.
- До відповіді сервера історія одиниці показує лише завантаження; порожній стан з’являється тільки після успішного читання без подій.
- Form entry resolves the current fleet unit by identity rather than using a stale captured record. History omits unchanged audited fields and uses Ukrainian date formatting.

### PRESERVED
- Archive remains terminal; acquisition confirmation, repairs, financial correction proposals and audited confirmation retain existing backend and readback safeguards. No production data changes, no altered tariffs, booking/availability, referrals, delivery, chemistry, financialSummary, deposits, prepayments or VA HOME changes. No new migration.
- PWA Update Recovery follows 4377 production acceptance; C1–C8 then follow the existing execution tracker with functional freeze. Existing accepted design and components are retained; no repeated redesign or separate roadmap. C6/C7 close only confirmed remaining defects. Physical iPhone acceptance is separate from browser evidence.

### TESTS
- scripts/admin_equipment_fleet_qa.py: existing synthetic write and readback journey, historical correction, archive note, current value on reopen, Ukrainian date/clear, unchanged model suppressed, actual modal screenshots, 320/390/440/1440 widths.
- Existing static, normal artifact, finance regression and Chromium/WebKit operations gates remain required. Candidate review and production receipt pending; no claim of native iPhone acceptance.


# Change record — v4.3.78 (PWA update recovery candidate)

### ADDED
- An installed waiting worker reports its real build from its stamped cache identity. Suppress an offered build only when it matches both the loaded app and its controlling worker; remember «Пізніше» for the identified build, not for a registration URL reused across releases.
- Show the loaded app version and build in mobile «Ще», including offline, without adding a new interactive control or request.

### CHANGED
- An update reload requires the selected worker to be activated, the actual controller, and no open edit form. Accept an already-active target only by an explicit retry.

### FIXED
- On activation failure or expiry, re-read the actual waiting worker before restoring actions. A superseded prompt is replaced without auto-activating its successor; if no usable target remains there is no stale retry. An already activated controller still requires explicit acceptance. Duplicate taps cannot reach a business action underneath.
- The visible update banner follows the existing typography limits while retaining the original button sizes and action emphasis.

### PRESERVED
- Preserve form input, registration, caches, session, and all booking and finance rules. Older workers without build evidence retain a usable prompt without claiming version identity. Frontend-only; no data changes.

### TESTS
- Keep all offline/upgrade/rollback checks. Verify real waiting-worker identity, post-update banner, delayed native activation and retained input, and deterministic duplicate/same-build/different-build branches. Physical installed-iPhone acceptance remains separate.

# Change record — v4.3.79 (C1 mobile forms candidate)

### ADDED
- Normal artifact QA exercises the expense form in a simulated keyboard viewport, including panning without resizing and retention of the amount and note.

### CHANGED
- A shared header reuses its close button as Back rather than rendering two header exits. The booking wizard retains distinct previous-step and exit controls; the legacy SMS workspace retains its navigation. Keyboard-only header/footer compaction retains the existing touch-target sizes.

### FIXED
- The modal overlay follows the keyboard visual viewport height and offset, including offset-only panning in the normal production shell. The focused control scrolls within its own form above the footer; the primary action stays tappable. A compact landscape expense layout reserves separate scroll and action space when the keyboard is open.
- Keep the keyboard layout latched until the viewport recovers, even when focus blurs first.

### PRESERVED
- Existing form data, modal navigation, background scroll position and normal layout. No booking, finance, backend or PWA update rules change.

### TESTS
- Mandatory mobile forms QA: expense amount and notes, offset-only changes through 100 px, short landscape with 168 px visible, visible and tappable submit, one Back, background scroll and retained input after keyboard dismissal. Browser emulation is not physical iPhone evidence.

# Change record — v4.3.80 (C2 design-system candidate)

### ADDED
- The normal artifact regression checks one visible focus outline around the expense amount and its currency, with no inner outline.

### CHANGED
- The shared admin header adds the existing VA | CLEANER POLTAVA wordmark. On mobile, the section title uses a quieter size and the same header row; the brand gap is 26 px, or 20 px on narrow screens. Section titles remain semantic, desktop branding stays in the sidebar and modal navigation is unchanged.
- Focus is indicated on the whole amount control; the input remains the active, editable element.

### FIXED
- Avoid the clipped blue focus stripe next to «грн» observed on the installed iPhone.

### PRESERVED
- Native input caret, amount and currency layout, keyboard viewport handling, finance rules, persistence and PWA update policy.

### TESTS
- Normal-artifact mobile forms QA verifies branded headings and existing bell hit targets in Bookings and Upcoming across the existing viewport matrix.
- Check the computed focus styles and currency containment; retain the C1 portrait, offset-only panning, short landscape, and value-retention assertions.

# Change record — v4.3.81 (C3 compact booking and upcoming)

### ADDED
- Mobile search toggle delegates to the existing global search input on Upcoming and Bookings.
- Mobile Bookings places New beside All, with a gold count of pending public-site applications only.

### CHANGED
- Upcoming and Bookings use a compact first row; Bookings retains its canonical statuses, list mode and operational metrics through Filters.
- Reduce excess mobile header padding on both screens and center the Upcoming title independently of the logo and bell.

### FIXED
- The mobile first viewport no longer permanently reserves space for the search input and full booking toolbar.

### PRESERVED
- Existing search, booking status, chronology, list preferences, actions, finance and desktop behavior. Device safe area and the bell touch target remain intact.

### TESTS
- Production Operations QA verifies heading geometry, scope delegation, search focus and query retention, and access to both list modes.

# Change record — v4.3.82 (C3 mobile heading and list controls)

### ADDED
- Direct access to the existing compact/full booking display on the main mobile list.

### CHANGED
- Mobile admin page titles center against the viewport, keeping logo, actions and safe area intact.
- Booking list mode sits between New and Search where space permits, and on a separate visible row at narrow widths.

### FIXED
- No need to open Filters to change the booking display. The current mode remains visible and persists after reload.

### PRESERVED
- Existing booking actions, business logic, status filter rules and desktop layout.

### TESTS
- Production Operations verifies title geometry and direct list mode across relevant widths; LAB verifies mode persistence.


# Change record — v4.3.83 (C4 mobile calendar)

### ADDED

- Normal mobile operations (up to 900 CSS px): the same 14-day availability horizon is displayed as two pages of seven consecutive dates. Page one contains Kyiv today through today + 6; page two is today + 7 through today + 13. The previous arrow cannot reach past dates and the next arrow cannot reach a third page. “Сьогодні” returns to the first date. The horizon rolls with the Kyiv date when the app is open or resumes; if the cached calendar is stale, use the existing read-only calendar refresh. The selected day and the following day are both shown if they belong to the current page, with one card on its last day. Desktop and R4 retain the original list.

### CHANGED

- Selected date is gold. A separate mint dot and matching label indicate booked capacity: at least one occupied canonical slot, not merely a resource with zero configured capacity. The UI reads canonical computed availability and does not maintain another calculation of stock. Jimmy and BX use one existing resource and one row. Past/unavailable slots remain disabled.
- Keep the global search accessible via one calendar header button on mobile. Status buttons retain at least 44 px height, with the visual badge inset from the hit target. Tapping an available slot uses the unchanged booking form with its existing date, product and window preset.
### FIXED

- Mobile calendar slot badges are visually smaller (inset 5 px vertically and 7 px horizontally), without dimming their colors or reducing tap targets. Day-card outlines are unchanged.

### PRESERVED

- Desktop and isolated R4 calendar remain on the existing list. No changes to availability calculation, booking/financial policies, authentication, production records or release gates.

### TESTS

- Candidate browser Operations verify two consecutive cards, real booked/unbooked markers, both seven-date pages, no past/15th date, Kyiv rollover, today, booking form prefill, compact search, responsive containment and separated 44 px targets at 320/390/440 px. Desktop verifies all 14 days on fresh load and after resizing from mobile. Physical iPhone evidence and exact artifact acceptance remain separate.


# Change record — v4.3.84 (C5 clients)

### ADDED

- in the normal admin client card, explain that the displayed completed-rental spend excludes refundable deposits; no change to arithmetic or payment state.
### CHANGED

- approved mobile directory uses compact cards, with tappable phone, completed count, amount and last completed date. Search, segment and sorting remain in the same flow. Contacts sit side by side when there is space, the preferred channel is shown once, and the rental history begins earlier in the same card.
### FIXED

- apply Ukrainian plural forms to client count, rental counts and history entry count, including global search. Keep the displayed figures unchanged.
### PRESERVED

- native list/search and booking-detail entry points, direct rental opening and return to the client card, phone/booking actions, editing, documents, bonuses, referrals, SMS, and desktop directory structure. No backend, data, booking, pricing or icon changes.
### TESTS

- normal-path browser Operations covers the same completed-rental spend with returned deposit, uncompleted rental excluded from totals, plural forms, mobile geometry and list → client → rental → client return. Calendar Operations verify the Today accent on initial selection, after selecting another date, and when returning from the second week. Physical iPhone acceptance remains separate.

# Change record — v4.3.85

Candidate 4385 — C6 equipment residual QA.

### ADDED
- No new user workflow.

### CHANGED
- Use label-first counts for the park and status summaries in Equipment.

### FIXED
- Eliminate incorrect Ukrainian count forms in the overview, park and equipment analytics.

### PRESERVED
- Counts, statuses, purchase costs and dates, availability, shared Jimmy/BX resource and tariff actions remain unchanged. No production data changes.

### TESTS
- Fleet browser QA checks displayed counts and labels with synthetic ready, repair and archived units at 320, 390, 440 and 1440 px, alongside the existing operational journeys.


# Change record — v4.3.87

Candidate 4387 — C8 first package, approved mobile new-booking presentation.

### ADDED
- A distinct completed-step checkmark and one current step in the mobile new-booking wizard.

### CHANGED
- Keep one header Close, a full-width Next on step one, and footer Back on steps two through four. Compact existing date/time, optional extras and logistics controls; keep existing fields and full-size tap targets.

### FIXED
- Remove duplicate header/footer navigation from the new-booking wizard; prevent the active and completed steps from looking identical.

### PRESERVED
- Existing edit workflow, desktop form navigation, date/time and tariff logic, customer lookup, extras, two-leg logistics, deposit/prepayment/discounts, field validation, return targets and unsaved-changes confirmation. Existing preliminary settlement remains unchanged. No business writes during local tests.

### TESTS
- Normal-path back navigation QA verifies a single 44px Close and one completion state per step, full-width Next, step-back draft preservation, discard confirmation and return to the parent. Existing mobile form tests retain real logistics and input assertions. Physical iPhone acceptance is separate.


# Change record — v4.3.88

Candidate 4388 — C8 Campaigns, normal mobile admin presentation only.

### ADDED
- One named 44px search disclosure reuses global search and focuses its existing input.

### CHANGED
- Compact mobile campaign header and summary, aligned result metrics and direct actions. Explain normal conversion and campaign type in an accessible details control. Display localized names for exact, recognized generated names only; do not rewrite stored or user-entered names. Mobile global search matches both the displayed alias and the original name, and shows the alias on the result when available. Desktop keeps the original matching and labels, including when an active search is resized.

### FIXED
- Keep incomplete or unknown metric warnings immediately visible, distinct from recorded zero; ordinary conversion methodology remains one tap away.

### PRESERVED
- Existing desktop layout and labels, campaign lifecycle, creation, codes, SMS, global search sources, attribution and conversion definitions, authorization and all production data. No backend calls added and no deployment from tests.

### TESTS
- Normal artifact Operations verify breakpoints, 44px targets, finite/unknown values, custom names, global search focus and real results, explanation and codes, and desktop resize/fresh desktop. Synthetic LAB keeps its original Campaigns search, does not initialize the compact controls and must report no uncaught errors after opening Campaigns. Physical iPhone acceptance is separate.

## Change record — v4.3.89

### ADDED
- Normal mobile Upcoming shows the current scope and its live count beside search and filter.

### CHANGED
- The filter reveals the existing All, Today, and Overdue choices directly under the toolbar. Selecting a scope applies the canonical handler, collapses the row, and returns focus to the trigger. The existing compact/full mobile Booking modes are rendered as two adjacent, separately outlined buttons; only the active mode receives the accent. Final rental closure keeps one explanation of the fixed chemistry gift, labels the secondary action «Назад», and shows the existing charged portion count and amount. Preliminary settlement copy, gift choices and all monetary formulas and writes are unchanged.

### FIXED
- The mobile filter no longer opens a lower sheet or obscures the list. Escape collapses the row, and opening search closes it without deleting input.

### PRESERVED
- Desktop and LAB retain their existing controls. Event counts, urgency, filtering rules, saved list mode, and booking data remain unchanged.

### TESTS
- Normal-artifact Operations cover 320/390/440px, 44px targets, canonical all/today/empty-overdue results, keyboard focus and Escape, independent search, and resize to and from the original desktop controls. Booking modes cover separate borders and hit targets plus one- and two-digit new-request badges at 320/376/390/402/440px. Final closure tests compare no-bonus, fully covered and partially covered chemistry with unchanged refunds, and verify unchanged preliminary settlement.

## Change record — v4.3.90

### ADDED
- Inside the revenue detail for 7- and 30-day reports, show the previous date range and previous → current revenue and completed rentals on the existing reporting basis.
- Inside utilization detail, show occupied and available slots for the park and per resource using the existing tallies.

### CHANGED
- Mobile Finance and Analytics group the existing collapsed reports into compact rows; each report still expands directly with one tap. Finance keeps the journal first. Analytics groups are Money, Equipment, and Customers and demand.

### FIXED
- Visually distinct report icons and disclosure indicators make the collapsed lists easier to scan. Preserve open state and focus when switching between mobile groups and original desktop layout.

### PRESERVED
- KPI header, graph, date selector, report drivers, formulae, actions, content and desktop report order. No backend or accounting changes.

### TESTS
- Verify all five Finance and thirteen Analytics disclosures, grouping, one-tap open, expanded content across resize, 44px minimum controls, comparison data and capacity context on synthetic normal-path artifact.

## Change record — v4.3.91

### ADDED
- No new feature; improve the existing keyboard, time, calendar, Clients and reporting controls.

### CHANGED
- Slightly larger mobile calendar text and add-on prices; compact graphite time sheet with 180 ms opening motion or no motion when requested.

### FIXED
- Before the final step, the new-booking navigation footer no longer competes with the open keyboard. Mobile Clients no longer show a duplicate filter. Mobile month/year lists open directly below the date, and changing the report period by touch does not refocus the replaced select.

### PRESERVED
- Booking values, prices, drafts, final Save, canonical time choices, existing segment and sort, calendar date rules, reporting formulas and desktop routes. No backend or data changes.

### TESTS
- Normal-artifact tests verify targeted keyboard footer state and drafts, readable calendar and add-on labels without overlap, keyboard/touch period selection, reduced motion, existing times and Clients filters.

## Change record — v4.3.92

### ADDED
- A read-only «Архів» group shows elapsed issuance windows, completed campaigns and campaigns already archived in storage.

### CHANGED
- Count only started campaigns with an open issuance window as active. Identify scheduled and paused campaigns separately. Global search shares the same badge and opens the archive for archived results.

### FIXED
- A deterministic `campaign_inactive` audience response shows the known reason and a return to Campaigns rather than a retry. Sorting applies only to an acknowledged audience and cannot replace loading or errors. Empty audiences and other errors keep their distinct states.

### PRESERVED
- No stored campaign status or dates, previously issued codes, history, metrics, consent, SMS backend or production data changes.

### TESTS
- Check archive ordering and read-only actions, code details, inactive/real-error/empty states, inactive reason and return after all sorts, existing alias searches and opening an archived result in normal-artifact Operations.

## Change record — v4.3.93

### ADDED
- No additional setting or permission.

### CHANGED
- Push status distinguishes browser permission from whether this device has notifications enabled. The existing toggle names the action it performs.

### FIXED
- The delivery summary adopts confirmed values after save, without replacing Settings panels, clearing another draft, or changing the summary on a rejected save.

### PRESERVED
- Existing routes, settings persistence, delivery and booking calculations, push subscription behavior, production data and backend contracts.

### TESTS
- Operations exercises all four Settings tabs with intercepted APIs, the enabled/disabled toggle, a rejected and acknowledged delivery save, and preservation of an unrelated draft.

## Change record — v4.3.94

### ADDED
- The two mobile report details identify their data scope and place the existing methodology under «Як рахуємо».

### CHANGED
- «Окупність техніки» places the existing percentage beside each model. «Доставка по факту» places fuel cost and net result side by side for each vehicle.

### FIXED
- Keep risk and missing-data notices visible independently of the explanation; preserve readable rows without horizontal overflow on mobile.

### PRESERVED
- Existing lifetime completed-rental and latest-30-completed-delivery datasets, monetary values, formulas, period selectors, headings, desktop layout and actions. No persistence, API, schema or production-data changes.

### TESTS
- Normal-path synthetic fixtures check labels, unchanged values, empty and partial data, methodology disclosure, narrow viewport containment and desktop restoration.

## Change record — v4.3.95 / build 4395

- ADDED: Admin install icon checks at 180, 192 and 512 px.
- CHANGED: Admin Home Screen icon only; owner-approved cream VA and gold CLEANER / ADMIN on a dark tile.
- FIXED: Admin icon is clearly distinguished from the public site icon.
- PRESERVED: Public icon assets, admin favicon, manifest identity and routes; no business or backend changes.
- TESTS: PWA install asset references and dimensions, exact approved PNG hashes, static and production artifact checks. Installed iPhone shortcut refresh remains a physical-device check.

## Change record — v4.3.96 / build 4396


### C8 follow-up — finance and acquisition date fields
- Expense payment and actual equipment acquisition display a left-aligned `DD.MM.YYYY` at the same size and inset. Keep a single accessible native date input, ISO payload, existing maximum and required/readonly constraints; no change to defaults or calculations. The date display follows input changes and acquisition expense-link mode.

### C8 follow-up — mobile admin header baseline
- The ten primary admin sections share the Bookings/Upcoming safe-area and heading row. Finance and Analytics keep their existing overview capacity. Narrow, short mobile Analytics reclaims inter-card spacing instead of shrinking the chart or tap targets; desktop and secondary screens retain their own controls and spacing. The archive/menu routes do not acquire new actions.


### C8 — мобільні меню дій у бронюванні й кампаніях

«Ще» в картці бронювання та «•••» в картці кампанії відкривають меню «Інші дії» поруч із відповідною кнопкою: нижче, а коли бракує місця — вище. У шапці меню одна кнопка закриття. Іконки декоративні, зона натискання не менша за 44 px. Наявні дії, підтвердження скасування та список дій на desktop не змінюються. Закриття повертає фокус на кнопку, яка відкрила меню. Нижня вкладка «Ще», фільтри та розкривні секції форм не змінюються.

- ADDED: Regression checks for date presentation, header geometry and anchored action menus.
- CHANGED: Mobile presentation only.
- FIXED: Inconsistent dates and header positions; action menus no longer open far from the trigger.
- PRESERVED: Desktop controls, native date entry, amounts and existing record actions.
- TESTS: Date display and ISO submission, ten heading baselines, Finance and Analytics overview budget, mobile and desktop action layouts, keyboard focus and dismiss-before-write coverage.

## Change record — v4.3.97 / build 4397

- C8: У мобільних деталях бронювання одне натискання «Історія бронювання» відкриває наявний журнал. Є один заголовок, керування з клавіатури та наявне «Оновити»; desktop, дані, запити й правила бронювання не змінюються. Перевірка на 320 і 440 px захищає один заголовок і відкриття записів за одну дію.

## Change record — v4.3.98 / build 4398

- Дзвіночок у мобільній адмінці показує лічильник лише якщо є очікувані заявки. Лічильник і перехід до списку очікуваних, як і раніше, враховують усі джерела; «Нові» лишається окремим фільтром заявок із сайту.
- У «Бронюванні» фільтр «Активні» (раніше «Усі») так само виключає повернені/завершені та скасовані записи. Їх можна знайти в окремих фільтрах. «Усі» в «Найближчих» не змінюється.
- «Оновити» у відкритій мобільній історії за натисканням, Enter або пробілом завантажує записи повторно, не згортаючи історію. Enter і пробіл на заголовку й надалі розгортають та згортають історію.
- Публічне онлайн-бронювання, дані та API не змінюються. Перевірки на точному артефакті: нуль/ненульовий бейдж, склад «Активних», незалежність фільтра сайту, клавіатурне й сенсорне оновлення історії.

## Change record — v4.3.99 / build 4399

- Мобільна шапка звичайної адмінки має той самий верхній відступ із safe area вже у стані завантаження після холодного відкриття, зокрема після оновлення PWA. Логотип, заголовок і дзвіночок не зміщуються після відповіді API. Desktop, меню, механізм оновлення та онлайн-бронювання не змінюються.
- Startup QA затримує відповіді fixture API і порівнює вертикальні координати трьох елементів попередньо й після завантаження на 390 px із симульованими 0/59/62 px safe area. Linux WebKit не замінює перевірку встановленої PWA на iPhone.


# Change record — v4.3.100 / 4400 (mobile calendar spacing)

### ADDED

- Responsive extra space for the date titles, booked label and legend in the two-day mobile calendar.

### CHANGED

- On tall portrait mobile widths when two dates appear, increase only date header height and visual spacing, including the gap between cards. Equipment rows and slot buttons keep existing sizes.

### FIXED

- Unused space below two day cards on tall screens is allocated to the header and spacing, not oversized slots.

### PRESERVED

- Compact geometry on short or narrow screens, single-day view, and desktop. No change to booking availability, 14-day horizon, date/slot actions, backend, or release gates.

### TESTS

- `scripts/admin_calendar_controls_qa.py` tests tall and compact geometry, resizing, booked labels, single-day fallback, all 14 dates, containment and slot hit heights. Full release gates remain mandatory.
- Historical cache/asset regression fixtures accept the 4400 build namespace; current release and worker markers remain checked against the exact release build by the canonical build gate. No functional assertions removed.

# Change record — v4.3.101 / 4401 (Desktop 01)

### ADDED

Спільна геометрія звичайної desktop-адмінки починається з 901 CSS px. Погоджений план і критерії приймання наведено у [Desktop Refinement](DESKTOP-REFINEMENT.md).

### CHANGED

Бокова панель і верхній рядок мають ширину/висоту 216/64 px. При висоті до 700 px включно ці розміри становлять 208/60 px. Заголовок 28 px, підзаголовок 13 px, навігація 42/40 px, пошук 40 px. Для сенсорного вказівника елементи керування оболонки мають висоту щонайменше 44 px.

### FIXED

На низькому ноутбуці навігація починається від логотипа. Останній пункт доступний прокручуванням навігації, а вміст — прокручуванням основної області. Пошук поступається шириною кнопкам верхнього рядка.

### PRESERVED

Звичайні маршрути, склад і порядок «Найближчих», дії, фінансові правила, дані та мобільна PWA до 900 CSS px включно.

### TESTS

Operations перевіряє геометрію оболонки, видимість та доступність керування, перехід через поріг 900/901, фокус, прокручування й повернення до desktop.

# Change record — v4.3.102 / 4402

### ADDED
Вимірювання доступного простору у звичайному мобільному календарі.

### CHANGED
У портретному режимі від 390 px дві картки отримують до 18 px додаткової висоти заголовка з пропорційним інтервалом і відступом легенди. Межа враховує основну область, навігацію, видимий viewport і запас 18 px.

### FIXED
Проміжні висоти можуть використати вільний простір після зміни розміру та завантаження шрифтів.

### PRESERVED
Одна картка, вузький та горизонтальний екран, desktop, клавіатура, слоти й 14-денний горизонт.

### TESTS
Normal Operations порівнює компактну геометрію та доступний простір при зміні висоти й safe area.

# Change record — v4.3.103 / 4403

### ADDED
Після повернення до PWA, прокручування видимого viewport або дотику поза полем застосунок звіряє поточну висоту, якщо клавіатура залишилася позначеною як відкрита.

### CHANGED
У мобільному звіті Аналітики «Окупність техніки» модель і відсоток розташовані в одному рядку. Під ними відображаються оренди, виручка та залишок.

### FIXED
Якщо фінальна подія resize пропущена, після відновлення висоти нижня навігація повертається. Після blur виконується також обмежена повторна перевірка.

### PRESERVED
Поки viewport зменшений після blur, нижня панель залишається прихованою. Джерело сум, стани та попередження звіту спільні з Фінансами.

### TESTS
Operations перевіряє відновлення навігації без події resize та розміщення назви й відсотка у відкритому звіті.

# Change record — v4.3.104 / 4404

### ADDED
Менеджер може додати, змінити або очистити додатковий коментар до активної прив’язаної закупівлі в журналі Фінансів. Ліміт — 500 символів після обрізання пробілів. Журнал і пошук читають актуальну ревізію.

### CHANGED
Для прив’язаної витрати форма показує реквізити, первинний коментар та одне редаговане поле. Зміни суми й дати проходять через пропозицію та підтвердження у картці одиниці.

### FIXED
Збереження коментаря має власну авторизовану операцію з перевіркою ревізії, ідентичності закупівлі й менеджера. Кожна ревізія зберігає автора, час, попередній та новий текст. Повтор тієї самої операції після втрати відповіді повертає збережену ревізію. Застаріла чернетка не перезаписує новіший текст.

### PRESERVED
Первинні реквізити закупівлі, охорона фінансової історії, повторне оформлення тієї самої закупівлі, формули та звичайна форма неприв’язаних витрат.

### TESTS
Ізольована SQL-перевірка охоплює послідовні ревізії, дозволи, відхилені зміни, аудит та повтор закупівлі. Браузерна перевірка відкриває запис із журналу на синтетичних даних.

### Порядок випуску та відновлення
Спочатку застосувати версійну міграцію в ізольованому staging, перевірити RPC та зв’язок PostgREST, потім розгорнути vacleaner-admin-data-v1 і перевірити list та запис із тестовою сесією. Для production потрібне окреме рішення щодо SQL і Edge до випуску PWA. Для відкату повернути сумісний frontend та попередню Edge-функцію, зберігши таблицю ревізій. За потреби вимкнути новий запис відкликанням EXECUTE у service_role. Старі версії не залежать від додаткової таблиці.

# Change record — v4.3.105 / 4405

### ADDED
Для бронювання у статусі «Очікує передплату» дія «Підтвердити оплату» відкриває коротке підтвердження фактично отриманих 200 грн. Відсутність повторних галочок про зв'язок, умови або документи не змінює їхніх збережених значень; для опрацювання й документів лишаються окремі дії.

### CHANGED
У списку й деталях основна дія очікування передплати відповідає «Найближчим». У редагуванні неоплаченого бронювання, яке очікує оплату, явна галочка змінює напис кнопки на «Зберегти й підтвердити»; після збереження виконується наявний статусний перехід. Для нової заявки опрацювання передує підтвердженню; вже зафіксована оплата не скидається через редагування.

### FIXED
Загальне редагування не може показати успішне підтвердження оплати після збереження лише реквізитів. Успіх передплати потребує повернутого або повторно прочитаного бронювання зі статусом підтвердження, 200 грн і часовими позначками. При конфлікті доступності показуємо відмову; при неоднозначній відповіді спочатку читаємо стан, не повторюємо запис автоматично. Подвійний тап не створює паралельного підтвердження. Якщо після редагування неоплачене бронювання лишається в очікуванні, повідомлення відокремлює збереження даних від оплати та вказує дію в «Найближчих» лише за фактичного отримання 200 грн. Прострочений резерв явно названо на кроці оплати й після збереження; успішний запис даних не поновлює резерв. При невдалому окремому підтвердженні оплати вказано перевірити стан у «Найближчих»; конфлікт слота не приховується.

### PRESERVED
Чинний серверний перехід і транзакційна перевірка доступності, умова узгодженого тарифу доставки, первинні реквізити, формули, звичайне редагування без позначки оплати, опрацювання нової заявки, отримання документів, існуючий режим без передплати через «Опрацювати заявку», публічна форма бронювання і VA HOME. Дія «Підтвердити оплату» не змінює адресу, тариф або збережену відстань; жодних змін Supabase чи міграцій у цьому пакеті.

### TESTS
Normal Operations на точному candidate запускає `admin_payment_confirmation_qa.py` на Chromium/WebKit: коротке підтвердження, відміна, окремий статусний запис, конфлікт, втрачена відповідь після commit, збереження інших реквізитів без неявної оплати, повторне читання та перезавантаження, інструкція після звичайного редагування з чинним, простроченим і щойно вичерпаним резервом, невдала оплата після успішного edit через конфлікт, втрату відповіді або невдале контрольне читання. Окреме незалежне рев'ю точного артефакту, чинні mandatory gates і фізичний iPhone залишаються окремими перевірками.

# Change record — v4.3.106 / 4406

### ADDED
- DEL-004/005/011/012: окремий bounded structured route lookup, точний будинок/населений пункт, тільки road/road_city для нового backfill.

### CHANGED
- Деталь бронювання показує розрахунок/невідому відстань і повторну спробу; фінансовий backfill зберігає частковий прогрес та read-only reconciliation.

### FIXED
- Захист route snapshot від втрати на незміненій адресі та CAS за updated_at і extras на save_delivery_route. Нова адреса не успадковує підтвердження попередньої. Деталь і фінанси спільно відстежують пізню відповідь на запис після тайм-ауту. RPC vacleaner_admin_edit_booking атомарно зберігає резервування та редагування під чинним блокуванням; підтверджений road/manual_map на незміненій адресі має пріоритет над застарілою чернеткою. Конфлікт іншої зміни повертає 409.

### PRESERVED
- Без змін тарифів, фінансових формул, публічного бронювання або структури даних; новий RPC має доступ лише service_role.
- Production rollout: після staging та точного незалежного рев’ю спочатку застосувати migration 20261214130000_vacleaner_atomic_booking_edit_route.sql, перевірити й розгорнути три Edge functions (address-v1, admin-data-v1, admin-bookings-v4), потім frontend. Старі клієнти можуть читати бронювання, але route-only save без expectedAddress відхиляється до оновлення PWA; бізнес-операції не змінені. Rollback — сумісні попередні функції та Pages artifact після перевірки; route metadata не переписувати масово.

### TESTS
- Синтетичні route provider, authenticated save/CAS, edit persistence, timeout/reconciliation та negative controls. SQL regression (scripts/test-delivery-route-atomic-sql.mjs; PGlite 0.6.3, VACLEANER_PGLITE_MODULE) перевіряє обидва порядки запису, road/manual_map, нову адресу, конфлікт, атомарний rollback і права RPC; обов’язкові CI gates та незалежне рев’ю exact candidate.
- Physical iPhone acceptance remains separate.

# Change record — v4.3.107 / 4407

- Public booking payload: keep settlement resolution in the same closure as the request enrichment; a manually entered address no longer silently skips the idempotency key, separate address detail and verified-only distance fields. Actual intercepted submit regression checks the payload and single in-flight submission.

### ADDED
- DEL-012 / issue #149: authorized, exact Poltava municipal registry fallback for historical delivery route resolution. Photon remains primary; the historical lookup is admin-only and the website has a separate opt-in autocomplete limited to a Poltava street or complete house address. Reject nonmatches, wrong settlement/type, ambiguous or invalid coordinates; no estimates are persisted. Attribution link in existing delivery notes.

### CHANGED
- Historical admin resolver has a bounded 22 s address request and 12 s quote within 36 s lookup; existing 15 s write/read and 60 s batch budgets retained.
- Public autocomplete uses one debounced request, a 2.4 s Photon deadline for eligible Poltava addresses, up to 11 s municipal fallback and a 24 s client ceiling (allows measured staging cold-start responses of ~18 s without holding booking navigation). Partial street hints have no coordinates; exact address results require one matching building. Concurrent identical registry calls coalesce, four per instance max; only street hints use a small 5-minute memory cache. Manual entry never waits for lookup/quote; input changes cancel stale searches and route results. The quote has a 6 s client ceiling. Public request payload omits absent numbers rather than converting null to zero.

### FIXED
- Distinguish a lookup miss from provider failure; continue after one explicit unavailable address, stop after two consecutive failures. Exact hyphenated and Latin/Cyrillic house suffix comparison. No unconfirmed writes.

### PRESERVED
- Public tariff formulas, booking availability, contact/consent, draft persistence, creation and idempotency remain unchanged; old public route_search and autocomplete callers remain compatible. Save CAS/reconciliation, financial calculations and data unchanged. No new database migration or mass data rewrite.
- Rollout: independent exact-candidate review, staging/runtime verification, reviewed address-v1 Edge deployment (existing auth/old route contract remains compatible), matching receipt, mandatory gates, protected merge and live verification. Rollback to previous compatible address-v1/Pages artifact.

### TESTS
- API and fake-clock regressions cover authentication, privacy, strict matching/suffixes, ambiguity, primary success, non-city/legacy clients, fallback timeout, delayed response, partial progress and circuit break; public exact/partial registry, origin and data-minimization guard, cache and manual fallback. Browser fixture verifies authenticated route lookup from actual finance and booking surfaces; public check covers address selection, stalled requests, editing and draft/submit continuity. Public/synthetic fixtures only in CI; no client data in the repository.

# Change record — v4.3.108 / 4408

### ADDED
- Shared client/Edge address parsing and exact-building-first matching with suburban regression coverage.

### CHANGED
- Provider filtering and manual settlement handling for public and admin delivery search.

### FIXED
- DEL-002/011/012: public and admin delivery search no longer equate an unqualified street or neighborhood with Poltava. Preserve an explicitly typed settlement in prefix/suffix form, including nearby villages; display the actual settlement of provider matches. Normalize street/type and house suffix consistently in the frontend and both booking/address functions. For a complete address request building results before generic hints, reject points of interest sharing the house number and reject ambiguous house coordinates or wrong settlement/type. No private apartment/entrance/phone details forwarded to geocoders.
- Unknown manual settlements require a delivery quote by agreement; manual entry remains available without waiting for search or route response. Existing local-settlement tariff amounts, route-tier formulas, historical financial calculations and confirmed route metadata are unchanged. Null route distance is not zero. Historical route repair requires explicit settlement and confirmed road distance.
- Explicit settlement/house uses structured building lookup first; exact public address request provider budget up to 9.5 s, with existing bounded municipal fallback reserved for eligible city queries; public exact-house input debounce 420 ms, partial 600 ms, stale-response guards and manual booking unchanged.

### PRESERVED / ROLLOUT
- Photon and approved municipal registry remain in use; Visicom is not enabled (commercial/durable data usage rights not confirmed). No new paid dependency, SQL migration or bulk data update.
- Stage and validate address-v1 and booking-v5 compatibility, independently review exact hosted artifact/Edge sources, deploy reviewed compatible Edge functions before Pages, require matching receipt and all mandatory gates, protected merge, verify live. Physical iPhone acceptance remains separate.

### TESTS
- Added exact-address synthetic provider cases, ambiguous and POI results, wrong settlement/street type/house suffix, unknown manually typed settlement, privacy, parser parity across client/Edge, route-quote null safety and history scope. Browser QA exercises suburb selection, delayed unavailable provider, manual submission with separate entrance and no guessed locality; existing booking and route regression groups retained.


### 4.3.108 — local exact suburban building lookup (DEL-002/011/012)

- The public and admin address endpoint bundles a bounded, versioned OSM address index (20 km around Poltava; 7,349 validated building/house address rows, including 986 in Rozsoshentsi). The public dataset and reproducible generator are in this public repository under `supabase/functions/vacleaner-address-v1/osm-address-index.json` and `scripts/generate-osm-address-index.py`. Data © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); [attribution](https://www.openstreetmap.org/copyright) is displayed by the existing address UI. Source snapshot 2026-12-14, publisher PBF MD5 verified using the exact .pbf.md5 endpoint; independent OSM France extract 2026-12-13 verified against its own MD5 and produced all 7,349 identical strict rows, including exact coordinates and OSM identifiers. The generator records SHA-256 and source in the dataset. No customer records or POI names are included.
- Complete exact suburban addresses use the bundled dataset without calling a geocoding provider. It matches street type/name, exact house suffix and explicit settlement; a bare exact address displays locality choices, never silently adopts a locality. Mapped ambiguous distinct coordinates are never selected or used for historical route resolution. Missing buildings, incomplete queries, and city-only lookups retain existing provider/municipal fallback and manual continuation. Explicit Poltava lookup retains its current path. Data is not complete; no claim of universal address coverage.
- Local geocoding supplies building coordinates only. Road kilometers still require the existing real OSRM road response; tariffs, financial calculations, booking and route-write semantics unchanged. A provider miss or timeout never blocks manual booking or creates invented distances. No scheduled extra provider calls; refresh the index with a reviewed checksum-verified source, regenerate, run exact/negative tests, then stage and deploy through normal review.
- Targeted tests exercise source rows, two verified public Rozsoshentsi houses in multiple query spellings, explicit/historical lookup, unqualified choices, ambiguity, street-type and suffix rejection, fallback on unknowns and no forwarding of private details. Existing provider tests run with an empty index fixture to preserve their independent fallback coverage. Cold/warm staging timing, exact candidate CI and independent review are required before production.

### 4.3.108 — independent review P1: settlement tariff parity

- Canonicalize exactly the four configured local settlement aliases (Poltava, Rozsoshentsi, Shcherbani, Horbanivka) in the address provider, public quote, admin current quote, analytics event, booking-v5 and admin-bookings-v4. Apply the same explicit locality parser to admin Edge, including prefix/suffix and optional locality prefixes. Do not infer a city from a bare street, accept partial settlement matches, or use a null road distance as zero.
- Existing configured tariff amounts, financial formulas and historical booking classification/snapshots are preserved. The previous historical-only inference path is intentionally unchanged. No database migration or historical rewrite. Generate deployment JS from the exact TS source.
- Regression cases cover Cyrillic and Latin names, capitalization, prefix/suffix, manual and verified quotes, all four local settlements, unknown and non-local routes, provider normalization and both Edge deployment fallback variants.


# Change record — v4.3.109 / 4409

### ADDED
- Explicit failure count for historical deliveries missing a settlement.

### CHANGED
- Historical-only city-index lookup and a single estimate retry; public address lookup and price contracts unchanged.

### FIXED
- Owner-approved DEL-005/DEL-011/DEL-012 product repair, independent of the P0–P3 development-process initiative: the historical route resolver can use the existing checksum-verified 5,128 Poltava entries in the bundled public OSM building index, but only for a uniquely matched explicit settlement, exact street/type and house number. Ambiguous city entries retain the existing strict provider path; public address search is unchanged.
- An explicit estimate from a successful road quote triggers at most one further quote for the same exact point within the existing 36-second per-address/60-second batch cancellation limits. Both failed attempts remain unavailable; neither estimate is saved. No automatic duplicate writes.
- Historical deliveries without an explicit settlement are reported separately from unmatched addresses and unavailable route services; the resolver, Finance and booking detail share the same historical address normalization/classification (including legacy notes such as “(двір)”). No silent default to Poltava, no inference of customer locations, no modification to original address, tariff, financial formulas or historical data.

### TESTS
- Same-change deterministic tests cover local exact city match, wrong suffix/type, ambiguous fallback, public parity, missing locality; one bounded retry after estimate, repeated estimate rejection, distinct failure category including legacy notes in Finance and booking detail, and retained write reconciliation. Existing mandatory gates and exact independent candidate review remain required.

### PRESERVED / ROLLOUT
- Compatible address-v1 Edge source and Pages release. No schema migration, new provider, paid service or bulk historical writes. Rollback to the preceding compatible Edge and Pages versions; never restore customer records or guessed km.


# Change record — v4.3.110 / 4410

### ADDED
- Completed-booking mobile spacing and touch-target regression.

### CHANGED
- Mobile history/action separation only.

### FIXED
- Owner-reported mobile booking detail spacing, a product UI correction outside the P0–P3 process initiative. Keep the completed booking history and financial details action visibly separate (10 CSS px) with history collapsed or expanded at 320/390/440 px. Preserve the one-tap history and 44px action target. No changes to desktop, calculations, status, API, backend or public booking behavior.

### TESTS
- Exact normal-artifact Operations regression opens the specific completed synthetic booking from the client history, checks both disclosure states at all three widths, border-to-border separation (8–12 px), touch hit testing, no horizontal overflow and screenshots. Existing canonical gates, exact independent candidate review and release receipt remain mandatory.

### PRESERVED / ROLLOUT
- Desktop, existing mobile actions and data contracts unchanged. Roll back to the preceding compatible Pages artifact; no data migration.


# Change record — v4.3.112 / 4412

### ADDED
- Mobile booking detail parity regression on the normal Operations entry.

### CHANGED
- Mobile booking Details (≤900 px) shows the same request source and origin as the booking card, the applied discount label, and separate customer and manager notes when present. User-authored text is rendered as text, with note line breaks retained. Existing permissions and actions remain unchanged.
- “Склад розрахунку” reflects the canonical booking rows, including rental before and after discount, the discount amount and reason, extras, and any manual charge with its reason. Cancellations retain the original explanation and identify retained prepayment as retention, not service expenses.

### FIXED
- Booking Details no longer omits the customer note when a manager note is present, or drops canonical discount and manual charge breakdown rows.

### TESTS
- Exact normal-entry Operations fixture covers a synthetic website booking with a quiz discount, both notes (including literal markup), original and discounted rental, and manual charge. The existing release gates and independent artifact review remain required.

### PRESERVED / ROLLOUT
- No change to financial calculations, desktop presentation, API contracts, stored bookings, backend, or online booking. Rollback is the preceding compatible Pages artifact; no data migration.

# Change record — v4.3.113 / 4413

### ADDED
- Synthetic normal-entry mobile detail geometry, retry target and promo text regression.

### CHANGED
- Mobile delivery labels show the generic “Уточнення адреси” for the existing free-form address detail, with no assumptions about its contents. Route status and retry share a compact row; retry keeps a 44px target.
- Quiz origin displays the matching applied benefit once. Unrelated discounts retain their own row and canonical ledger.

### FIXED
- Removed repeated percentage in mobile details when origin and applied discount describe the same quiz benefit.

### TESTS
- Normal Operations: narrow 320/390/440 portrait and short landscape; check overflow, retry target, preserved source/finance and desktop baseline.

### PRESERVED / ROLLOUT
- No data migration, public booking, backend, finance formula or desktop detail change. Roll back the Pages artifact if required.

# Change record — v4.3.114 / 4414

### ADDED
- У мобільній адмінці свайп по смузі дат перемикає два наявні семиденні періоди календаря (CAL-001).

### CHANGED
- Оновлено номер збірки PWA, щоб встановлений застосунок отримав актуальний календар.

### FIXED
- Для перемикання тижнів на телефоні більше не потрібно тиснути лише на стрілки.

### PRESERVED
- Тап по даті, стрілки, «Сьогодні», вертикальна прокрутка, межа 14 днів і вигляд на ПК збережені. Дані бронювань, розрахунки та API не змінювалися.

### TESTS
- Перевірка відступів після зміни розміру у WebKit чекає фактичної геометрії, не послаблюючи мінімальний відступ та обмеження прокрутки.
- 14 локальних сценаріїв жестів, кнопок і настільного вигляду. Мобільний браузерний тест охоплює свайп у двох напрямках, межу дат і вертикальний жест. Фізичний iPhone не перевірено.

# Change record — v4.3.115 / 4415

### ADDED
- Свайп по картках днів, не лише по смузі дат.

### CHANGED
- Горизонтальний жест розпізнається під час руху. Вертикальний рух браузер прокручує як раніше.

### FIXED
- Підтверджений свайп перемикає тиждень навіть тоді, коли браузер не дозволяє скасувати подію завершення дотику.

### PRESERVED
- Тап по даті й слоту, «Сьогодні», стрілки, межа 14 днів, щипок і десктопний календар. Бізнес-правила та дані без змін.

### TESTS
- Локальні сценарії дотику й WebKit-перевірка несумісної з cancel події завершення; повторна перевірка на фізичному iPhone ще потрібна.


# Change record — v4.3.117 / 4417

- На мобільному екрані «Найближчі» під час початкового завантаження зберігається компактна панель; кнопки пошуку та фільтра діють після отримання списку. Замість загальних плиток показується одна заглушка події.
- Маркер клієнтського коду та версія URL `/admin/sw.js` мають збігатися зі збіркою 4417. Без цього перевірка зупиняється до тестів. Випадок меню без стилів на iPhone: до завантаження основного CSS не показувати сирі елементи мобільної навігації. Для точної версії CSS при HTTP 5xx або підміні відповіді HTML використовувати лише збережений CSS цієї ж версії; не замінювати відмову 403 та не підмінювати інші версії. Фізичний iPhone ще потребує перевірки.
- Десктоп, «Бронювання», календар, помилки завантаження і бізнес-логіка без змін. Релізна збірка потребує штатних перевірок та незалежного приймання точного артефакту.

# Change record — v4.3.116 / 4416

### ADDED
- Регресійні перевірки переходу по днях через обидві зони свайпу.

### CHANGED
- Один горизонтальний свайп на мобільній смузі дат або картках вибирає один сусідній день. Смуга переходить на іншу семиденну сторінку лише на межі.

### FIXED
- Свайп з останнього дня першої сторінки переходить на перший день другої без пропуску дат, і навпаки.

### PRESERVED
- Стрілки гортають по сім днів, «Сьогодні» повертає до поточної дати. Межі 14 днів, вертикальна прокрутка, щипок, тапи, десктоп і бізнес-правила без змін.

### TESTS
- Обидві зони свайпу, перехід між сторінками, обидві межі, відсутня дата, вертикальний жест і нескасовуваний touchend.

# Change record — v4.3.118 / 4418

### ADDED
- Внутрішній комплект Puzzi + SC 2 + ABIR (погоджене доповнення 2026-12-22).

### CHANGED
- Новий внутрішній код `puzzi_sc2_abir`, назва «Premium Clean», спочатку лише для адміністратора. Це не HOME RESET і не Puzzi + Jimmy + робот.
- CAT-001 / TECH-002 exception: 1700 грн за один будній тарифний момент, 1800 грн за один вихідний момент, 2900 грн за повні Сб+Нд; усі три тарифи редагуються адміністратором; діє чинна rentalBase/slot модель. Три resources: Puzzi ×1, SC 2 ×1, ABIR ×1; група застави general (чинні правила, суми не змінюються). Оренда, доставка, хімія, знижки, застава й передплата рахуються чинними окремими правилами.

### FIXED
- Внутрішній каталог зберігає незмінні склад техніки та службове визначення при оновленні глобальних цін; нові тарифи зберігаються, старі бронювання не переписуються. Редагування примітки, контактів або точного часу в межах того самого тарифного слота не переоцінює збережену оренду: за незмінного SKU, дат і тарифних слотів використовуємо base_before_discount або збережену суму плюс знижку. За тих самих комерційних умов збережені суми/знижки/додаткові позиції не змінюються через обновлення каталогу чи CRM; явно змінені дати, SKU або умови знижки/додаткових позицій перераховуються за чинним контрактом, а блокування залогу/передоплати зберігаються. Попередній розрахунок адміністратора має відповідати серверній ціні. Кожна залишена додаткова позиція зберігає фактично записану назву, кількість і загальну суму (у тому числі нуль та історичні неактивні позиції); нова активна позиція додається за актуальним тарифом. Раніше додані неактивні позиції видно лише при редагуванні їхнього бронювання; видалення потребує явно знятої позначки, старий клієнт, який не показує ці позиції, їх не видаляє. Змінений час одного кінця не переміщує незмінний другий кінець через глобальну зміну межі слота; лише змінений день/час переоцінюється за чинним правилом. Насадки SC 2 доступні за чинною ціною. Бонус за відмітку в Stories використовує чинний поріг від 1 000 грн і ознаку ресурсу Puzzi: на вибір або дві використані порції хімії без оплати, або аромадифузор VA HOME 50 мл, без одночасного застосування. Публічний каталог, Smart Guide, карточки сайту і Next.js presets залишаються без нового коду. Website API та DB trigger відмовляють у прямому публічному бронюванні внутрішнього коду.

- Захищений GET settings?scope=admin повертає 401 для недійсної сесії, 403 без ролі адміністратора, 503 без успішного читання нового SKU; клієнт використовує спільний механізм refresh/retry. Відповідь без ознаки scope admin або неповний каталог не замінює кеш, редактор цін не дозволяє запис до успішного захищеного читання. Публічні GET без scope незмінні.
- Старий клієнт, що не передає SKU, не змінює його тарифи навіть при повторному INSERT ON CONFLICT DO UPDATE; початкове заповнення відбувається лише при справжньому INSERT або міграції.

### PRESERVED
- Після окремого погодження публічної фази: узгодити canonical public name, description, presentation, booking product button + availability, quiz recommendation text+steam+windows (без Jimmy, коли нема запиту на сухий догляд), public product mapping/aliases, SEO і тестовий booking funnel. Лише одночасно з видаленням admin-only бар'єрів для цього одного SKU.

### TESTS
- Міграція 20261222101550_vacleaner_admin_puzzi_sc2_abir_bundle.sql не застосована до production. Перед релізом — перевірка на ізольованому PostgreSQL/Supabase, відсутність змін попередніх каталогів/бронювань, QA всіх обов'язкових lanes, незалежне рев'ю exact candidate і погодження власника. Не видаляти визначення SKU після першої броні: data/finance/readback можуть від нього залежати.

# Change record — v4.3.119 / 4419

### ADDED
- Перевірка внутрішньої назви нового комплекту.

### CHANGED
- Внутрішня назва комплекту `puzzi_sc2_abir` у спільному admin-resolver: «Puzzi + SC 2 + робот» за аналогією з рештою.

### FIXED
- Одна назва за складом у виборі, картках, історії та аналітиці.

### PRESERVED
- Код, назва каталогу та клієнтський бренд Premium Clean, попередні записи бронювання, усі тарифи і бізнес-логіка, БД, Edge Functions, публічний сайт та квіз не змінюються.

### TESTS
- Регресія admin-resolver і браузерні сценарії вибору, редагування, історії, аналітики та тарифів із попередньою збереженою назвою.

# Change record — v4.3.120 / 4420

### ADDED
- Окрема публічна фаза Premium Clean (погоджено власником 22.12.2026). Канонічний код `puzzi_sc2_abir`, публічна назва «Premium Clean», Puzzi ×1 + SC 2 ×1 + ABIR ×1. Без Jimmy. Тарифи 1700 грн за будній тарифний момент / 1800 грн за вихідний / 2900 грн за повні Сб+Нд; актуальні редаговані ціни застосовуються однаково на сайті, у квізі та на сервері. Чинна група залогу general: 2000/3000 грн; передоплата 200 грн. Використовується єдиний публічний запис бронювання з перевіркою одночасної доступності усіх трьох ресурсів.
- Smart Guide підбирає цей комплект для текстилю, кухні/ванни і вікон без запиту на сухе прибирання Jimmy. Інші рекомендації і тарифи лишаються незмінними.
- Stories: чинний вибір одного подарунка (дві використані порції хімії або аромадифузор VA HOME 50 мл), без одночасного застосування. Окрема знижка на аромадифузор не замінюється і не змінюється; не додавати автоматичний подарунок HOME RESET.

### CHANGED
- Canonical shared config і клієнтські сторінки/React hydration доповнені одним комплектом. Public settings та booking API дозволяють Premium Clean лише при підтвердженій серверній активації.

### FIXED
- Нові публічні додаткові позиції зберігають `quantity` і `unitPrice` в існуючому snapshot `selected_items` разом із загальною `price`: це дозволяє адмінці 4418+ показати та зберегти обрану кількість без переоцінки. Історичні рядки не змінюються; активні сумісні позиції та їхні тарифи лишаються чинними, неактивні/невідомі коди не додаються новим публічним запитом.
- Ціни публічних карток і бронювання використовують той самий canonical catalog; старі адміністративні клієнти не можуть повернути приватність або переписати встановлені тарифи через неповний/застарілий каталог.

### PRESERVED
- Попередні бронювання, тарифні та фінансові snapshot, склад комплектів і історія не переписуються. Адміністративне відображення «Puzzi + SC 2 + робот» залишається окремою короткою назвою у робочому процесі, canonical customer-facing label — Premium Clean. Публічна фаза не поширюється на `puzzi_jimmy_abir`.

### RELEASE / ROLLBACK
- Перевірити ізольовану схему і реальний поточний SKU, не замінювати настроєні власником тарифи. Розгорнути fail-closed backend перед зміною прапорця доступності; до activation публічне створення має відмовляти. Після транзакційної активації перевірити settings, availability/booking, потім опублікувати лише точний незалежно перевірений frontend. Прямий обхід через старий приватний SKU заблокований. У разі rollback спершу прибрати можливість нового публічного додавання без видалення SKU/ресурсів та без зміни наявних публічних бронювань; заборонено переписувати історію або відновлювати весь каталог зі старої копії.

### TESTS
- Actual public handler TS/deploy quote, availability, create, idempotency, Stories, settings auth/activation; isolated PostgreSQL forward & rollback; browser flows across mobile and desktop, static QA and independent exact candidate review.


# Change record — v4.3.121 / 4421

### ADDED
- Візуальна регресія єдиної назви PREMIUM CLEAN на головній, комплектах, у Smart Guide та публічному бронюванні, включно з результатом квізу і зведенням вибору.

### CHANGED
- Єдина клієнтська назва PREMIUM CLEAN у серверному HTML/RSC, hydrated компонентах і публічних presentation мапах; попередній напис Premium Clean залишається розпізнаваним alias.

### FIXED
- Різний регістр публічної назви між плитками комплектів, квізом та бронюванням. Клієнтський текст для Telegram і шаблон підтвердження також відображають PREMIUM CLEAN, не змінюючи `product_label` збереженої броні.

### PRESERVED
- Canonical shared catalog label Premium Clean, код `puzzi_sc2_abir`, admin label «Puzzi + SC 2 + робот», tariffs 1700/1800/2900, ресурси, знижки, застави, схема, історичні бронювання та бізнес-логіка не змінюються. Нова версія frontend; backend deployment/migration не потрібні.

### TESTS
- Статичні public label/SSR/hydration contracts; synthetic public journey homepage → packages → quiz → booking з mixed-case live catalog fixture, тарифи, PIDBIR5, Stories та payload; independent exact artifact review and hosted CI before separately authorized publication.

# Change record — v4.3.122 / 4422

### ADDED
- Регресія: `npm run test:route-refresh-pending` включає `test-admin-address-municipal.mjs` (17 сценаріїв з імітаторами).

### CHANGED
- Для безпечного повного запиту з номером будинку в Полтаві або без явно введеного населеного пункту адмінка використовує наявний обмежений адресний пошук з резервом муніципального реєстру. Явні інші населені пункти та неповний пошук лишаються на попередньому шляху.
- Один запит, не більше 24 секунд очікування клієнтом; ручне оформлення не блокується. Дані клієнта й окремий під’їзд не передаються в резервний пошук.

### FIXED
- Вибір точного будинку зберігає під’їзд/орієнтир і не замінює адресу сусіднім будинком. За неоднозначності або збою — ручна адреса без вигаданих координат.
- Оцінювання відповідності вулиці застосовує наявну Unicode-нормалізацію для «вул.»/«вулиця»; тип вулиці, населений пункт і номер будинку перевіряються як раніше.

### PRESERVED
- Ціни доставки, історичні маршрути, доступи, міграції, дані й бронювання не змінені. Розгортання server-side address Edge і Pages потребує окремого погодження.

### TESTS
- 17/17 targeted offline checks, including exact lookup, stale response, separate entrance, manual fallback, conflict and overflow. Existing route, index, parser and tariff fixtures; independent exact artifact review. Hosted CI, live provider and physical iPhone verification remain separate.

# Change record — v4.3.123 / 4423

### ADDED
- Регресії для часткової назви вулиці, підказок типів вулиця/провулок і точного альтернативного написання.

### CHANGED
- Адмінка пропонує вулиці за початком назви та просить ввести номер будинку після вибору.

### FIXED
- Пошук за «Гулака» та альтернативним написанням повної назви; підказки без номера не видаються за точну адресу.

### PRESERVED
- Без змін тарифів, бронювань, права доступу, схеми БД чи міграцій.

### TESTS
- Незалежне офлайн APPROVE точного R2: 29/29 цільових, 21/21 індекс, 22/22 передмістя, 128 тарифних випадків. Повна CI та перевірка живого релізу окремо.

# Change record — v4.3.124 / 4424

### ADDED
- У «Закриття оренди → Фактичні дані» після отриманого залогу — незалежні галочки «Доставили» та «Забрали». Початкові значення з напряму бронювання (0/1/2); при повторному відкритті — фактично збережені значення. Зміна відразу оновлює доставку та повернення/доплату у фінансовому блоці.

### CHANGED
- Сервер визначає фактичну суму за погодженим знімком тарифу: 0 / 50% / 100%; зафіксований односторонній тариф не ділиться повторно. Наприклад, двосторонні 250 грн → 125 грн за одну сторону → 0 грн за самовивіз. Старий тариф не замінюється поточними налаштуваннями. Якщо узгодженого тарифу не було, новий напрямок потребує явно введеної узгодженої суми за два напрямки, не вигадується автоматично.

### FIXED
- Фактичні напрямки, сума та незмінний початковий знімок зберігаються в extras.delivery.actual; актуальні delivery_amount, legs/factor/trip_multiplier і fulfillment відображають виконану доставку. Раніше збережений маршрут не перераховується. Фінансовий розрахунок не підтверджується автоматично, якщо серверні суми відрізняються від перевіреного прев’ю. Зміни дозволено лише для виданої, незакритої оренди. Підтвердження повернення/доплати прив’язано до незмінного знімка розрахунку: зміна суми, фактичного напрямку або іншого фінансового поля скидає галочку. Під час збереження поля заблоковані, а закриття вимагає збігу суми, фактичних напрямків і версії збереженого розрахунку. Без однозначної відповіді — тільки читання актуальних даних, нове явне підтвердження перед повтором.

### PRESERVED
- Оренда, хімія, бонуси, інші позиції, фактично отриманий залог, знижки, наявність техніки та логістика створення/редагування бронювань без зміни правил. Жодної міграції БД та автоматичного переписування історії. Старі клієнти без полів фактичної доставки не змінюють логістику звичайної оренди. Якщо зафіксовано фактичну доставку, застарілий клієнт не може змінити розрахунок або закрити оренду без актуальної версії та точних підтверджених сум; застарілий запис відхиляється без побічних дій.

### TESTS / GATES
- HTTP fixture для TypeScript і JS fallback: 0/1/2 напрямки, 250/375/500 грн повернення, повторне збереження, узгоджений старий ручний тариф, самовивіз без вигаданих сум, відмова після закриття. Перевірка паритету клієнтської й серверної формули та браузерні тести точного close form. Фактичний CI, окреме незалежне рев’ю, дозвіл на Edge/Pages rollout та live readback — окремо.

# Change record — v4.3.125 / 4425

### ADDED
- Перевірки геометрії вкладки «Ще» на великому й малому мобільному viewport.

### CHANGED
- Лише адаптивні вертикальні відступи та висоти рядків вкладки «Ще».

### FIXED
- Вкладка «Ще» встановленої портретної PWA: компактніша вертикальна висота рядків і відступів, щоб на великому iPhone меню, вихід та версія вміщались без зайвого скролу. На малих екранах залишено overflow:auto та доступність кнопок без обрізання. Нижню навігацію, інші екрани й обробники не змінено.

### PRESERVED
- Фактична доставка та всі фінансові правила 4424, дані, auth, API і схема БД без зміни поведінки. Зміна лише CSS меню, тестів і детермінованих version stamps.

### TESTS / GATES
- Browser QA Chromium/WebKit на production shell: 440×956 standalone з емуляцією safe-area; відсутність зайвого vertical overflow, версія і logout видимі, touch targets ≥44px. 320×568: прокрутка збережена, logout доступний. Локальний статичний preflight; фізичний iPhone, CI, точний release artifact review та публікація окремі.

# Change record — v4.3.127 / 4427

### ADDED
- Спільний розрахунок точної одночасної зайнятості для календаря та бронювань; ізольовані SQL-регресії у CI.

### CHANGED
- Ресурсна доступність у клієнті, API і атомарній SQL-перевірці використовує фактичні години.

### FIXED
- Повернення о 16:00 більше не показує весь наступний ранок вільним; точна межа передачі дозволена.

### PRESERVED
- Ціни, залоги, бізнес-правила тарифів, дані, наявні права, атомарність та UI 4425. Реліз 4426 / PR #170 не входить у кандидат; production 4425 не змінюється без окремого погодження.

### TESTS
- Локальні регресії календаря, public/admin API і SQL (PGlite); один hosted CI і незалежне рев’ю окремо. Деплой, міграція production та live readback окремі.


# Change record — v4.3.128 / 4428

### ADDED
- Прямий шлях «Без передоплати · за домовленістю» з діалогу підтвердження оплати до опрацювання заявки, без надсилання запиту фактичної оплати.

### CHANGED
- У явному режимі без передоплати Save має назву «Зберегти й підтвердити без 200 грн» та викликає той самий спеціальний RPC через існуючий endpoint, що й Confirm. Відсутні кроки видно поряд із перемикачем; недійсні дані не обходять перевірку.

### FIXED
- Асинхронне завантаження профілю не скидає готову явну дію без передоплати. Після відкриття відновлюються справді збережені контакт/умови; канонічні булеві значення важливіші за старий текстовий маркер. Документ перевірений відновлюється тільки за збереженою перевіркою відповідного профілю з тим самим документом; зміни імені, номера телефону або документа вимагають нової перевірки.

### PRESERVED
- Звичайне підтвердження фактично отриманих 200 грн, перевірка документів та фактична видача/залог, точний резерв доступності, старі бронювання, тарифи, права доступу і дія активного backend залишаються без змін. Немає міграції або бізнес-правил backend у цьому релізі.

### TESTS
- Портретна/ландшафтна synthetic browser waiver QA, тест профільного race/перевірки документа, відновлення збережених позначок, real-handler issue guards, ізольована точна SQL-перевірка waiver (неоплачений нуль, handoff, прострочений hold, конфлікт).


# Change record — v4.3.129 / 4429

### ADDED
- Регресія геометрії схваленого меню на 320/390/440.

### CHANGED
- Перенесено раніше схвалене преміальне меню «Ще»: 2×3 плитки, компактне об’єднання профілю та оновлення, повноширинні налаштування, вихід та читабельна версія над нижньою навігацією. CSS і тест геометрії точно з PR #170.

### FIXED
- Попереднє одноколонкове меню замінено схваленим компактним макетом.

### PRESERVED
- Точна логіка доступності 4427 та підтвердження без передоплати й збережені перевірки 4428, всі наявні дії меню, тарифи, бізнес-логіка та активний backend.

### TESTS
- Геометрія реального меню на 320/390/440 та regression 4428; повні обов’язкові CI і release readiness перед публікацією.


# Change record — v4.3.130 / 4430

### ADDED
- Прямі перевірки фізично погоджених пропорцій меню: висота плиток 105–115px, налаштувань 60–66px, відступи та проміжок під версією 35–65px на tall-phone 440×956, без кліпінгу.

### CHANGED
- Лише CSS «Ще»: лінія біля РОЗДІЛИ та більші плитки, відступи і типографіка на високому портретному екрані. Системні safe area та реальна навігація не змінені.

### FIXED
- Прибрано надмірний порожній простір під версією, який був на фізичному iPhone у 4429.

### PRESERVED
- Всі існуючі обробники, менші екрани, 4427/4428, тарифи, бронювання і активний серверний backend.

### TESTS
- Actual Operations emulation at 320/390/440, exact approved reference comparison; required CI before publishing.


# Change record — v4.3.131 / 4431

### ADDED
- Регресія реальної геометрії More на 440×894 CSS webview із зовнішнім статус-баром 62px і safe-top=0 поряд із попереднім 440×956, в обох браузерних режимах справжнього production Operations артефакту.

### CHANGED
- Високий макет залежить від фактичного content box фіксованого меню, не від media height усього екрана. Пропорції 4430 збережені.

### FIXED
- Відтворено фізичний iPhone 4430: при CSS viewport 440×894 min-height:900 блокував корекцію; новий container query працює на обох viewport, із запасом для компактних.

### PRESERVED
- Системна safe area, навігація та всі обробники, 4427/4428, тарифи, бронювання й серверний backend.

### TESTS
- Actual Operations emulation including reduced status-bar layout, compact viewports and approved proportional checks. Physical device verification remains pending.


# Change record — v4.3.132 / 4432

### ADDED
- Read-only детальна квитанція із фактично збереженого розрахунку. Синтетична Operations UI QA для 320/390/440/1440, legacy fields і фокуса знижки.

### CHANGED
- Одне позначення грн, фокус навколо wrapper поля ручної знижки. Компактні секції квитанції та зручна кнопка Закрити; акцент фіналу лише за збереженим позитивним refund із підтвердженням (зелений), позитивною доплатою (бурштиновий) або нейтральним нулем/відсутніми даними. «Загальна вартість» є лише підписом збережених витрат.

### FIXED
- Без дубльованої валюти, синього focus outline і зайвого обводження. Відсутні збережені поля явно Немає даних, не виводяться реконструйовані суми.

### PRESERVED
- Усі бізнес-розрахунки, чинна оплата, тариф, історичні дані, read-only межа та відсутність мутації закритого розрахунку; активний backend незмінний.

### TESTS
- Actual Operations synthetic receipt/legacy/discount screenshots and geometry checks; CI candidate only.

### 4432 · compact completed receipt detail (R2 candidate)
- Render the stored discount source and reason, selected item labels and prices, chemistry quantity/rate and saved amount, and actual delivery on the immutable completed receipt. Missing or inconsistent breakdown preserves authoritative totals; unknown amounts are never derived. Escape saved text. Compact layout remains scrollable on narrow screens; final outcome and close stay accessible. No settlement logic, API, or historical booking changes.

# Change record — v4.3.133 / 4433 (R1 candidate; not deployed)

### ADDED
- Версійна тарифна політика за підтвердженою автомобільною відстанню; тестова п'ятизонна сітка, погодження невідомих маршрутів, статична карта й калькулятор на /dostavka/, фактичний пробіг із журналом.

### CHANGED
- Тарифні налаштування, клієнтське бронювання, backend public/admin, SEO та фінансове відображення використовують узгоджений контракт. Відображення статичної карти залежить від відповідності діючим межам зон.

### FIXED
- Захист від застарілої квитанції або зміни тарифу під час запису, від блокування клієнта помилковою ціною, від передоплати непогодженої доставки та від повторного розрахунку історичної ставки.

### PRESERVED
- Legacy/OFF за замовчуванням, реальні бронювання й оплати, підтверджені історичні суми та чинна модель доступів; main/production не змінюються до окремого погодження.

### TESTS
- Static QA, ізольований SQL та Chromium/WebKit Operations на точному кандидатові; лише фактично завершені перевірки вважати PASS. Обов'язкове незалежне рев'ю, повний CI та фізичний iPhone як окремі гейти.

### R1 delivery zones · isolated test implementation

- The default runtime continues to read the legacy tariff. The isolated test environment can set `VACLEANER_DELIVERY_ZONES=test`. Only a validated version 2 policy in `vacleaner_settings.delivery_fee.deliveryZonesV2` provides test rates. Config carries the proposed five-zone grid. The authorized settings action updates only the staged grid using the record revision. The test flag and staged grid require a coordinated rollout decision.
- Test quotes match a canonical house through the server-owned address resolver and price only a confirmed one-way road route, rounded to one decimal place. Missing routes, estimates, invalid grids and distances over 15 km require agreement. The private resolver ignores coordinates supplied with booking requests. The bounded per-instance cache holds confirmed routes, with five-minute expiry and request coalescing.
- Website creation re-resolves the route and re-reads the tariff before insert. Changed prices require new acceptance. Pending quotes carry an explicit unknown delivery price in the estimate, while the existing storage schema still holds the rental subtotal. Administrative progression through the v4 update action requires agreement. Financial settling uses the recorded full cycle when present.
- The settings, booking and admin changes are local development evidence. Release acceptance requires review of all payment entry points, a database-atomic tariff check, pending reservation/quote behavior, current PWA rollout, complete visual and browser matrices, and independent review.

#### R1 delivery quote write protection and mileage

- Isolated R1 verification applies the delivery quote write-guard migration before enabling the test flag. The API binds explicit acceptance to the active settings revision as well as amount, address and directions. PostgreSQL locks the tariff row during a new quote write and compares the revision and pricing policy in the same transaction. It removes the compare payload and retains the agreed version and receipt. A changed tariff requires a fresh quote. A saved quote remains valid for unchanged delivery terms.
- An unresolved v2 quote cannot enter payment, confirmation, issue, or completion through a booking write. The guard also checks recorded prepayment and payment waivers. The customer frontend suppresses numeric delivery preview when settings are unavailable and recovers on reconnect without replaying the booking write.
- Actual mileage at return is an optional manager-reported total across delivery trips, validated and stored with the recording actor and timestamp. It is separate from the priced route. Reported total mileage does not establish a city/highway split. Fuel costs remain estimates and never mutate the agreed charge.
- Rollback disables the test flag and uses the verified compatible Edge/Pages versions. Keep the database guard and stored v2 receipts while existing v2 bookings are open. Verify compatibility before switching live functions, and do not use a stale inventory as a rollback receipt.

- Delivery page map: approved fixed 4/6/8/10/15 km contours from the measured roadmap, with price-free legend and attribution. Start hidden; show only when the returned v2 policy matches every map zone ID and distance limit. A price-only change leaves the map valid; if distance limits change, keep the current live settings table and hide the old map. No precise pickup address is displayed. Accessible zoom link and responsive image dimensions; the image is illustrative, not the authoritative quote.
- Production read-only reconciliation 30 Dec: v3 deployed source predates the repository exact-time availability correction and newer catalog defaults; candidate extends the reviewed repository version with v2 client-upgrade guards, not the outdated live slot algorithm. Extend-rental active index and pricing match the base; its older settlement module has the common settlement functions, while the repository adds actual-delivery helpers and R1 protects historical one-way amounts. The extension entrypoint remains byte-identical and spreads saved extras. Keep current active function snapshots/permissions for rollback. No cloud changes occurred during this reconciliation.


#### R2 candidate 4433 — independent HOLD remediation (30.12.2026)

- UI sends a delivery override only for genuine manual entry in v2 (including existing v2 records while OFF); automatic and pending quotes omit it. A legacy echo matching the existing sum without a reason preserves the accepted snapshot. A changed v2 delivery while OFF is blocked explicitly, never downgraded. Pending delivery is an inquiry, not a reservation or authorization to collect a prepayment; normal reservation follows price agreement.
- Zonal settings save the grid and separate fuel fields atomically with a compare-and-set on the existing settings row. The actual route origin stays server-owned at the approved coordinates; its label is visible but deliberately not editable in v2 until a verified origin change is implemented and approved. Legacy/OFF writes preserve the stored v2 policy and reject unverified origin changes. Fuel never enters the customer tariff.
- Apply both isolated migrations before enabling v2: quote write guard, then route quote identity. A new accepted quote must retain its own road distance instead of inheriting a prior same-address route. Static contacts/equipment/hydration copy uses the address-based tariff.
- Receipt is an exact candidate artifact digest, **not** independent approval. No merge, deployment or production mutation until full exact-head CI, independent Claude review and device acceptance.

#### R3 candidate 4433 — settings readback
- Compare the returned v2 policy after strict normalization; PostgreSQL jsonb key ordering is not a tariff change. Missing, invalid or genuinely changed tariffs still fail confirmation, and fuel must match the saved response.
- Planned OFF rollback: resolve outstanding pending v2 quote inquiries before switching OFF. While OFF, unchanged v2 snapshots may be edited without recalculation, but agreeing a pending quote or changing its price/terms is blocked. Leave both database guards installed. Apply migrations in order 20261230150000 then 20261230153000 before enabling the test flag.
- Candidate verification checks artifact bytes, not the review verdict; do not merge or deploy until the independent APPROVE, exact-head CI and owner release authorization are recorded.


#### R4 candidate 4433 — remediation from full independent audit (31.12.2026)
- Public create now commits booking, resource rows, customer registry, and promo/referral writes together through service-role-only `vacleaner_public_create_atomic`. Only a committed receipt can be a successful same-key retry; historical requests without proof fail closed with an actionable manager-contact prompt. Pending requests do not reserve inventory. Valid +380 referral phone checks replace double-escaped regexes (active constraint metadata and zero invalid historical values verified read-only).
- Extension commits exact date/resource reservation, incremental agreed price, settlement and history/audit in one service-role-only transaction. Preserve all stored amounts, actual issued resources, deposits, prepayments, delivery and prior discounts; add only extra paid-day moments at current day tariffs. Apply previously earned percentage to newly added days only; no fixed/referral reward reuse or re-bundling. The new preview and Edge share one quote helper, submit expected revision and exact amounts, and reject stale/legacy clients instead of charging a different sum.
- Pending v2 delivery notifications explicitly distinguish the subtotal from delivery awaiting agreement. QUIZ positioning and exact extension regressions are part of the canonical static suite; the isolated SQL lane exercises both new transactions. No price, map geometry, or zone thresholds changed.
- Delivery UI: accessible address field, clear result/zone/full cycle, compact mobile table, price and distance never collide; five admin rows fit a compact panel. Acceptance includes actual visual inspection of 320/390/440×894 and desktop screenshots, not merely absence of horizontal overflow, plus independent full product code and UI/UX audit.
- Rollout HOLD: apply migrations in order 20261230150000, 20261230153000, 20261230235400, 20261230235500 in isolated verified database before new Edge. Deploy compatible Edge before new Pages (4432 extension clients fail closed with refresh instruction, no silent repricing). Keep DB guards and committed receipt history on rollback; do not reactivate an unsafe old extension or partially writing public create endpoint just to make old UI work. Verify exact live schema/Edge parity, flags OFF, hosted CI, independent full audit and physical iPhone. No merge/deploy until separately authorized.

#### R5 candidate 4433 — preserve the agreed price and informed confirmation (31.12.2026)
- After an atomic rental extension, saving or closing finance with unchanged manual discount type/value must preserve the recorded rental base, discount/reward and extension history. A reason-only edit does not recalculate; only an explicit changed manual discount type/value recalculates against the saved gross amount under the existing best-benefit contract. Browser, LAB and both Edge variants share the same decision. Regression covers extension → save → reopen → close and fixed/percent/reward rounding.
- The extension quote, including incremental amount and resulting payment due, remains visible beside the confirmation action on narrow phones; missing or invalid quote blocks confirmation. In QUIZ at widths up to 360 CSS px, use a single column so full labels and checkboxes never overlap. No commercial tariff or zone changes.
- Register the extension finance regression and real narrow-screen quote/QUIZ scenarios in canonical Chromium and WebKit lanes. R4 HOLD superseded by R5 candidate; no release until the exact R5 receives review, hosted CI and the prior rollout gates.

### 4433 R6 — immutable settlement and minimized public loyalty estimate
- `save_finance` rejects both completed bookings and any already-returned deposit with HTTP 409 (`settlement_already_completed`) before writes. Existing explicit audited status correction remains separate. A legacy ordinary successful-close retry may return a validated saved receipt read-only; it must never recalculate/write completed finance. Actual-delivery and revision-aware stale closing requests remain fail-closed.
- The first recorded finite nonnegative numeric `extras.chemistry.price_per_packet`, including zero, is authoritative on the same rental. Subsequent finance recalculation, preview and extension preserve that price despite catalog updates. Only missing/invalid rates fall back to the current/default catalog. The active TypeScript, JS fallback, extension and LAB use the same rule. No historical finance migration or automatic record rewrite.
- A direct status update checks the saved status and revision in its write, reporting HTTP 409 (`booking_edit_conflict`) if the row changed after the read. A losing write does not produce audit/notification/referral side effects.
- Public availability/promo estimates expose the applicable loyalty tier/discount, not the exact number of another customer's completed rentals. The existing separately IP- and phone-rate-limited `loyalty_lookup` retains progress display; creation preserves its existing rate limits.
- R6 static regressions exercise real TS and JS handlers against isolated database fixtures: closed pickup re-save, changed catalog, repeat-close readback, status/revision race, extension preserving recorded chemistry and availability/promo lookup privacy. Physical iPhone, live data and release approval are separate gates.

### 4433 R6 — release artifact and approval
- Candidate receipt pins the **normal Operations artifact** from `build-admin-release-candidate.mjs`, not the canonical regression `dist`. The R5 run 52855387731 failed readiness because the canonical receipt had 276 files but production intentionally adds three Operations assets and modifies the two admin shells plus service worker (279 files). Independently downloaded CI archive and rebuilt all 279 files byte-identically. Never replace a mismatching digest without investigating actual files.
- PR readiness verifies exact artifact bytes even when the candidate review is pending. Main-push readiness additionally fails closed unless the independent exact-candidate receipt records overall, CODE and VISUAL APPROVE and matching source commit/tree identifiers. This does not authorize a merge or a release; physical device acceptance and owner authorization remain separate. Operations/browser acceptance must exercise the same production artifact, not substitute canonical or mock presentation.
- Exact source approval uses a second SHA-256 over the committed Git tree records (`git ls-tree -r -z HEAD`), excluding only `config/admin-production-release.json`. Both the receipt and independent review must bind this digest to the checked-out main tree. A backend/SQL/CI-only edit cannot reuse a prior APPROVE merely because Pages bytes are unchanged. A receipt-only commit deliberately retains the source digest.

### 4433 R7 — atomic manual correction (STATUS-CORR-002)
- The dedicated status correction Edge remains administrator-only. A current admin modal submits the displayed status and booking revision. The service-role-only `vacleaner_correct_status_atomic` checks the exact expected booking row under the existing reservation advisory + row locks, rechecks the permitted manual transition/quote/payment prerequisites, and applies reservation, financial flag correction, related referral rollback and audit attribution in a single database transaction. A concurrent edit yields HTTP 409; a downstream failure rolls everything back, including audit and resources.
- Issued → confirmed resets the received/returned deposit flags without changing agreed sums. Completed → issued reopens the saved settlement/return-payment status, leaving existing amount, chemistry, discount, extension, delivery and other history facts intact; an already-used referral reward blocks correction. Returning to confirmed preserves a legitimate waiver without manufacturing a prepayment receipt. No general status correction writes a completed state.
- Regression executes the actual Edge handler + isolated PostgreSQL migration with injected failures at deposit, referral and audit writes; also checks stale UI/state, permissions, immutable financial facts and safe retry. R6 baseline fails the same deposit rollback assertion. Apply `20261231070600_vacleaner_atomic_status_correction.sql` after prior R6 migrations and before deploying the revised correction Edge; no production migration or release has occurred.

### 4433 R7 — durable in-flight public booking identity
- Before any public creation POST, the browser durably records only an opaque UUID and salted SHA-256 digest of the normalized meaningful booking payload (no raw customer details, contact, address, or booking fields in storage). A full reload/identical retry uses the same UUID. Refreshed route/quote evidence may be changed within one intent; server quote acceptance remains mandatory. A changed logical payload must be explicitly confirmed as a new booking, otherwise no POST and the original unresolved identity remains. Unavailable storage or digest fails closed before creating a booking.
- Clear only the matching identity after a verified committed success containing a booking code, or explicit new intent. A network loss, malformed result, historical unverified response, or unsuccessful request cannot silently mint a second ID. Concurrent same-tab sends reuse the in-flight request; Web Locks serialize storage changes across tabs when supported. Existing database atomic create/unique key remains the server authority. Clearing site storage, using another device, or cross-tab races in browsers without Web Locks are outside this guarantee.
- The exact public wizard regression simulates a server committing a request before losing the response, then performs a complete reload and re-enters identical inputs; Chromium/WebKit require one booking/one UUID. R6 reproduces two bookings. Existing PostgreSQL atomic-create, quote change, resilience and sensitive-data gates remain unchanged.

### 4433 R7 — monetary amount/currency layout
- The issue summary reserves intrinsic amount width (labels wrap normally). Package-rate digits and грн remain one group with non-breaking spaces in HTML/Flight and edited-catalog runtime. No changes to pricing, fonts/brand, or unrelated layouts. Reproduced baseline splitting; verify actual Operations and public package screens at 320/390/440/1440 in Chromium and WebKit. No claim of physical-device or untested UI coverage.

### 4433 R12 — physical iPhone UX correction
- The delivery calculator uses one address field, with broad Poltava/suburb public address-only suggestions. Select a street with its settlement, add the house number, select a verified canonical building, then request the server-confirmed quote. The mobile suggestion list uses visualViewport to stay above the keyboard when space permits and inside the visible viewport; no modal clipping or forced locality. Unknown, ambiguous, approximate or changed addresses remain pending before prepayment. Do not infer a price from text, coordinates, or an illustration; legacy/OFF and the existing delivery pricing and write protections remain unchanged.
- Keep the delivery calculator directly after the concise hero, followed by the grouped live map and tariff table (map first on mobile, adjacent on desktop), compact delivery/payment terms, FAQ and booking CTA. Show prices only from the active policy; no fixed new tariff in OFF. The existing agreed prepayment/deposit terms remain unchanged.
- When opening the payment waiver path from a payment-only confirmation, focus and reveal the unchecked waiver control, preserving saved processing checks. Focusing does not approve a waiver or record payment; explicit confirmation and existing backend guards still apply.
- The opened mobile menu and header are opaque and meet without gaps, with an equal-height centered booking/Instagram action pair and original destinations. Closed header behavior remains unchanged. The public sticky action pair uses matching concise labels and icon style across the site; all existing destinations are preserved. No arbitrary offset is applied for host-browser chrome.
- R12 targeted real browser cases cover focus/no-write, address selection and pending behavior, responsive copy/FAQ and open menu geometry; final physical iPhone check and exact candidate receipt approval remain required. No CI, live release or flag activation without separate authorization.

### 4433 R13 — external review corrections
- Delivery pricing calculator and zone guide are hidden by default; expose together only after a complete valid active v2 policy. OFF, unavailable or malformed settings keep existing ordinary delivery/terms/FAQ content available without an empty interactive card.
- Refocusing an unselected complete calculator address, or pressing Calculate/Enter without a choice, reopens exact-building suggestions. Only a confirmed explicit selection may request the server quote; no guessed fallback price. Registry-only Poltava addresses use the existing bounded authenticated internal historical fallback with independent exact settlement/street/house identity, distinct coordinates, and road-only routing. Ambiguous/mismatching/offline addresses remain pending.
- Waiver eligibility uses the current saved delivery state at Edge precheck and under the RPC row lock: unresolved legacy delivery without a positive agreed amount, or any unresolved v2 delivery, cannot be confirmed. Explicitly agreed delivery and self-pickup may still confirm without 200 UAH. Reject a stale changed delivery snapshot under that lock with HTTP 409; preserve current delivery and financial metadata (merge only waiver and processing), capacity checks, recorded zero prepayment, idempotent prior waiver, and service-role-only execution. Apply new migration before the updated Edge. No production write, deployment or approval.


# Change record — v4.3.134 (4434) — address keyboard anchor + live source parity

### ADDED
- Actual Operations admin wizard regression on Chromium and WebKit at 320/402/440 widths. The synthetic panned visual viewport (offset 58 to 110) and nested modal scroll exercise a body-fixed offset reproduction, close/selection, exact street and house suggestions without recording a booking. The ordinary hosted browser matrix now runs it against the **built** artifact.
- Preserve the already-applied historical `20261213160223_vacleaner_batch_reminder_reads.sql` in source control, byte-for-byte from the live migration history; the RPC is invoker, service-role only. No migration replay. Whole-handler fixture validates pending v2 notice, resolved/legacy amounts, auth and deduplication dispatch.

### CHANGED
- 4434 cache stamps apply only the standard release version/cache-bust and generated config version; no changed delivery rates or booking logic.
- Source reconciliation matches already-active `vacleaner-address-v1` v24 (SHA-256 `e046ceb4659cf8b2784408b244d0b4926553adb9e5f7bc9a64caaa8cefdf97d1`), `vacleaner-reminders-v1` v14 (`60e5f6038759f473233c9ae83f094958f418dddb02c14cee56f5661ff99ab259`); index unchanged, existing JWT policy unchanged. Reminder preserves live compact product labels, batch reads, pending quote wording and prior event claims. These are source-only parity, not instructions to redeploy or apply SQL.

### FIXED
- With iPhone keyboard active, admin address options live in the same positioned modal card as the anchor, not a body-fixed portal. Use real measured coordinate origin and the visible scroll area, prefer above with 6px gap, below when available, constrain scrollable height and restore on nested scroll; hide only if offscreen/insufficient space. Keep ordinary desktop and public surfaces, existing selection and canonical address/quote safeguards. The owner accepted the isolated physical iPhone preview of the exact JS/CSS candidate.

### PRESERVED
- Five-zone tariffs stay active; existing bookings, prices, finance, real customer records and all production Edge/DB/settings are unchanged by this frontend release. Source reconciliation does not trigger a new backend deployment. No new provider, access, or payment.

### TESTS
- Baseline reproduces 216px wrong gap; corrected actual modal 6px, street and 3-А selection. Local shared keyboard viewport tests Chromium/WebKit 18/18; actual modal tests on both engines; exact hosted CI and independent source/artifact approval remain separate required release gates. Physical acceptance is limited to the exact private test candidate.

# Change record — v4.3.135 (4435) — complete address keyboard lifecycle

### ADDED
- Actual public booking and delivery-calculator keyboard regressions in the existing normal-operation CI matrix, with synthetic isolated I/O, real wizard controls and both browser engines.

### CHANGED
- Public suggestion cards retain the existing premium warm palette with a stronger gold border, readable text and active/focus states. Public booking guidance and optional detail placeholder use readable contrast; the fixed summary is temporarily hidden while the address/detail keyboard is active, then returns on blur.

### FIXED
- In mobile admin bookings, select the street while keeping address focus; select the exact house without automatically focusing another field or jumping to passport data. Restore the same modal scroll position and full-height footer after keyboard dismissal, including stale Safari visualViewport, within a bounded blur-only recovery. Preserve deliberate user scroll/focus and Back/Next.
- Public booking and calculator options use a measured document-absolute portal while the mobile keyboard is open. The selected building is not lost when tapping its option, and the public booking form does not automatically move to the optional entrance field.

### PRESERVED
- Delivery zone policy, quote verification and unknown/ambiguous manual pricing remain unchanged. Sobornosti 45 has duplicate OSM objects; without authoritative exact coordinates, do not invent a route, auto-price or change data. No runtime Edge deployment, SQL replay, tariff change, or customer write. Standard generated version markers and cache invalidation only.
- Physical iPhone test preview v9 is owner-only; actual device acceptance and owner authorization remain pending.

### TESTS
- Baseline reproduction: automatic entrance focus and short modal after stale viewport. Local browser QA of exact candidate assets: actual admin 6/6, shared keyboard 18/18, actual public calculator 4/4, public booking 2/2, municipal 28/28. Test fixtures model keyboard pan and stale dimensions, not native iOS. Repeat targeted actual built checks; hosted CI and independent exact artifact acceptance are separate release gates.


# Change record — v4.3.136 (4436) — manager quick delivery calculator

### ADDED
- Manager quick delivery calculator from mobile More and desktop next to New Booking. Explicitly selected exact address uses the same existing read-only server quote; shows both-way and one-way tariff, copy-ready text, and manual agreement for unverified or unavailable routes. No reservation or financial writes.
- Actual built Operations browser regression in existing Chromium/WebKit CI jobs at 320/402.

### CHANGED
- Admin address status distinguishes confirmed canonical address from unresolved address and from separate route confirmation. Editing clears green immediately. Standard release stamps only.

### FIXED
- Quick calculator is opaque and full-height on mobile; gold accessible focus persists. The scoped viewport session restores full-height CTA following native Done, lost focusout and stale visualViewport, without changing the existing booking wizard flow.

### PRESERVED
- Active five-zone tariffs, historical bookings, public quote protocol and backend functions unchanged. No new Edge deployment, SQL replay, settings change or customer write.
- Physical owner accepted private preview v11; deployment approval remains separate.

### TESTS
- V10 failure reproduced in both engines; v11 actual artifact 320/402 in Chromium/WebKit 4/4 PASS; original booking wizard 2/2. PWA107, stabilization183, focus7, municipal28, menu30 and static908 PASS. Final source digest, independent stamped parity and required hosted CI separate release gates.

### 4436 R2 — CSS architecture gate
- Preserve the existing admin specificity budget (5 declarations). Remove all 48 newly introduced priority overrides from the calculator styles. The existing native and Operations modal rules consume scoped layout/background/focus tokens with exactly their previous defaults; only the quick delivery form sets the new tokens. This keeps the approved opaque overlay, full footer and gold accessible focus without competing cascade owners. No business logic change, no relaxed test policy.
- Local regression includes the canonical static suite, actual normal built quick-quote browser entry point and prior booking-modal keyboard flow. Physical preview v11 was previously accepted; compare actual screenshots with R2 before release.

### 4436 R3 — desktop keyboard acceptance
- Hosted R2 static/build succeeded; desktop D1 acceptance retained the pre-calculator Tab order and failed expecting New Booking immediately after Logout. The approved quick-delivery button intentionally occupies that keyboard position. Expand the desktop acceptance contract to hit-test the new control at all existing desktop widths, retain the minimum tap target and verify Tab → Quick Delivery → Enter opens the real modal → Escape closes and restores focus → Tab to New Booking. Preserve the previous new-booking behavior and every existing assertion. No runtime/artifact change; no test bypass.

### 4436 R3 — compact installed-phone More
- Retain the approved quick-delivery first row, all existing sections, two-column grouping, profile/refresh, settings, logout and readable version. A new row cannot fit with the prior 110px tall-phone tile height. Compact only the tall installed-phone ordinary tiles and small vertical gaps, including intrinsic wrapped subtitle sizes. On the exact 440×956 and black-status 440×894 viewport, verify no scrolling, fully visible logout/version, all labels contained, minimum 44px touch targets and the same 35–65px footer breathing room. Targeted measured six tiles 84–89px, settings63px, gap10px, footer43.97px, zero overflow on both engines. Compact and landscape viewport scrolling remains accessible. Main calculator/form geometry unchanged.
- The WebKit injected fail-second fixture intentionally reports three failed journeys; its fail-closed verification requires those failures and returns success. Do not change public retry policy.

### 4436 combined — public booking price, stable progress and short More scroll
- Customer booking shows the confirmed delivery tariff immediately below the selected address; pending/unverified routes remain shown as agreement, never a guessed total. The mobile total opens an itemized bottom sheet using existing authoritative summary values, with rental/extra/delivery breakdown and prepayment and deposit explained separately. Existing desktop summary retains the actual total. No monetary arithmetic or booking write path is introduced by presentation.
- Public address suggestions stay anchored during fast mobile typing and keyboard pan; selecting an exact house blurs address without unexpectedly focusing the detail field. Wizard progress stays visible and hit-testable below the real sticky header at natural transitions without a queued second scroll. Keep current verified delivery quote/revision unresolved when authoritative availability disagrees, including during date changes; only a fresh consistent authoritative response resolves it. Local route and stale policy do not overwrite availability disagreement.
- New callout is an independently created DOM element constructed with explicit nodes, not a rewrite of React-owned availability-card. Existing ownership and specificity guards remain unchanged. Extend existing normal browser matrix with actual public total-sheet flow in both engines; municipal selection fixture tracks actual public blur and no detail autofocus.
- Owner accepted compact More v12. On shorter embedded webview (440×780/402×760/402×650), retain reachable real scrolling instead of forcing impossible all-on-one-screen layout: logout and 12px+ version above fixed bottom nav. Added exact short viewport tests, Chromium real wheel and WebKit real scrollport movement; full tall 440×894/956 still fits without scrolling.
- Existing admin quick delivery calculator, pricing and booking guard contracts preserved, no live customer or configuration writes. Final combined release requires independent exact approval, owner physical public test and separate explicit single hosted CI permission.


# Change record — v4.3.137 (4437) — exact address coverage

### ADDED
- OSM snapshot dated 2026-12-31, publisher MD5 verified, 7,774 tagged building/address point records. Explicit standalone address points supplement only keys without primary building records; distinct candidate points remain ambiguous. Source https://geo2day.com/europe/ukraine/poltava_oblast.pbf, © OpenStreetMap contributors, ODbL 1.0. No derived or guessed house numbers.
- Poltava-only exact spelling, abbreviated and historical street aliases, checked against the public city GIS street names and fresh OSM street tags. Old Zygina is city-specific (city council decision no. 121, 19.05.2023); do not apply to Tereshky. No general fuzzy house match.

### CHANGED
- Address lookup accepts glued locality abbreviations, type prefix/suffix and documented aliases in frontend and Edge. For known municipal street types, an untyped registry record cannot resolve a street/lane conflict. A bare address may have multiple localities; require an explicit selection.
- Delayed, bounded parallel official city lookup after the local index misses; cancel an unstarted fallback when a fast exact primary result wins. Same exact-house and coordinate checks; confirmed route fallback overlaps the official lookup with Photon and accepts only a live OSRM road result.

### FIXED
- The exact-building result in the municipal registry is no longer lost when the typed address has a suffix street type or a glued abbreviation. City alias matching applies to the candidate's settlement. Corrected the village-prefix frontend filter and restored precise address results.

### PRESERVED
- Existing tariff policy, route origin, active settings, bookings, financial records, personal data and UI composition unchanged. Address provider failure or actual missing building stays unresolved, not a guessed coordinate or amount. No new external provider, billing or customer write.

### TESTS
- Local actual handler and frontend filtering, independent real address/road providers: all 40 historical delivery records return a current valid tariff (one original locality-ambiguous record required selecting Poltava). This is candidate-only evidence, not a production result. Additional distinct control address absent from OSM and public municipal registry remains manual. No historical addresses stored in repository. Added synthetic alias, suffix, locality, ambiguity and delayed-fallback regressions. Independent CODE/VISUAL review, exact hosted CI and deployment/readback remain required.

### 4437 R2 — fail-closed address identity and touch lifecycle
- Explicit street type is part of address identity. An untyped municipal point is not proof of a typed street/lane unless an independent local catalogue uniquely confirms that type. Distinct conflicting exact provider points remain ambiguous across suggestions and confirmed-route lookup; an unresolved address must never produce road kilometres, a tariff, or confirmed-address state. The same rule holds for a manually entered Zayachyi Lane house: a range-interpolated or missing result is manual only, with no external Google provider integration or retained Google coordinates.
- Normalize locality abbreviations and glued city/village prefixes consistently in the frontend, address Edge, and booking Edge TS/deploy JS. Preserve exact settlement and explicit street type in index identities and avoid silently discarding an independent typed point during secondary merge. Reproducing the retained 2026-12-31 public PBF with the corrected generator preserves all 7,774 R1 rows and adds 20 distinct previously suppressed entries (7,794 total), with the same publisher MD5/SHA-256 and no network download. No inferred house numbers, cross-locality guesses, or changes to tariff settings.
- Bound concurrent provider requests; a losing fallback is detached and cancelled only when no remaining caller needs it. Keep exact response validation, stale-response protection, manual continuation and bounded deadlines. No live customer lookups are part of R2 verification.
- Mobile suggestion selection supports an actual completed tap without relying on an emulated click, avoids double selection and scrolling/drag false positives; restore the public CTA only after the address/detail keyboard actually closes (including emulated missed focusout/stale viewport), and display the full canonical address in the admin quick calculator without truncating the house number. Keep the existing visual hierarchy and confirmed/pending tariff separation.
- The previous 40/40 historical aggregate is R1 evidence only. R2 is evaluated on synthetic exact, ambiguous, miss, parser, index and mobile browser regressions; do not assert that private historical addresses were reverified. Emulated touch/WebKit is not physical iPhone acceptance. Exact independent CODE/VISUAL approval, authorized hosted CI, owner physical acceptance and explicit publication are separate gates.


### 4437 R3 — separate neighbour-based delivery estimate (local candidate)
- Preserve R2 exact-house identity, ambiguity, tariff, finance and manual booking contracts. At owner request, a missing exact address may additionally offer a **display-only** estimate. This is not a quote for the typed building and never provides target coordinates, verified state, exact routeKm, quote_id, a booking amount, an automatic booking confirmation or a finance/history write.
- Only an explicit user calculation for Poltava, a typed street/lane class, a unique matching OSM street identity, and a simple integer house number. Any exact or conflicting target row, unknown/ambiguous type, suburb/no locality, suffix/composite target, malformed or unavailable required source, or unproven missing result is manual only.
- Separate read-only address action neighbor_estimate checks clean exact miss from structured and free Photon and official municipal registry. It then uses two distinct genuine OSM source buildings bracketing the house number within 2 each, no inferred target point; nearest conflicting anchor group rejects the estimate. Maximum pairwise straight-line distance 250 m; only verified OSRM route geometry with endpoint snaps <=50 m; spread <=0.5 km, outward tenth-km interval padded by 0.5 km each side. Geocoder/registry deadline 5 s and routing 5.5 s, maximum 5 provider requests for eligible miss, no persistent cache, coalesced identical in-flight and max two distinct estimate operations per isolate. Any uncertain response leaves the address and price manual.
- All three entrypoints (/dostavka, public booking, manager quick delivery) use the same strict response parser and current v2 tariff policy. The result is clearly labelled ОРІЄНТОВНО, with approximate one-way distance, round-trip and one-way prices/ranges for the intersecting zones, and manual agreement before prepayment. Outside 15 km/invalid policy no price is fabricated. Separate transient display state invalidates on edit, exact selection, tariff change, pickup, close or failure; never added to addressMeta or the authoritative availability/create payload.
- Zayachyi Lane house 5 remains missing in exact R2 index. Buildings 4 and 6 are distinct real OSM anchors (not target coordinates); synthetic tests use supplied neighbour route distances 6.77/6.75 km to verify a padded 6.2–7.3 km estimate and display 350/175 UAH under the existing policy; live source availability and actual route for 5 are not asserted. No Google, external paid call or live customer address query in R3 QA.
- New tests are incorporated in existing static/address selector and paired Chromium/WebKit browser delivery gates; no hosted CI launched. Physical iPhone and independent CODE/VISUAL approval are still required before any separately approved deploy. R2 archive/checkpoint remains independent.

### 4437 R4 — narrow estimate-evidence and viewport correction (local candidate)
- Preserve R3 estimate-only architecture and finance separation. A house/building response with incomplete or malformed house-number evidence cannot certify a clean miss for the target when identity is relevant or unknown. Genuine street-only provider results remain eligible; ambiguity and uncertainty remain manual. Inclusive distance limits are 250 m geodesic anchor separation and 500 m road spread, checked in metres (before km conversion), with one micrometre numerical-error-only tolerance for geodesic and fractional native OSRM subtraction. No expansion beyond the existing thresholds.
- The public delivery calculator must read and validate current tariff settings before an explicit estimate, update the visible grid and invalidate stale results if the policy changes during calculation or cannot be confirmed. Keep the confirmed quote path server-authoritative and do not reuse an estimate as a confirmed sum.
- Public booking estimate result must remain readable after the single initiating action, including narrow 320/402px screens with sticky header/stepper and CTA, without manual recovery scrolling; preserve existing normal-flow narrow CTA, keyboard lifecycle and the pending authoritative summary. Estimate-only responses never change the booking, coordinates, payment or financial payload.
- Independent R3 findings and their synthetic reproductions are retained; R4 local verification uses both browser engines and precise boundary/race/viewport checks. No live providers, Google, paid API, hosted CI, publication, or physical iPhone acceptance is implied.

### 4437 R6 — narrow server-only estimate evidence (local candidate)
- Preserve the exact-address, manual agreement, current v2 tariff and financial contracts. The only behavior change is for the explicit read-only `neighbor_estimate` action. A capped (16-row) ranked Photon page is not evidence that a target building is absent. It may be accepted as non-contradictory evidence for an estimate only when every row in both structured and free results is a genuine, explicitly different, complete building in the requested locality, with a valid positive house number, named non-placeholder street independent of the target name, and bounded coordinates. Any conflicting, partial, malformed, ambiguous or unavailable evidence remains manual.
- The capped exception additionally requires the independent municipal registry to return a clean miss with interpretable Poltava settlement, street identity, positive house number and in-area coordinates. Reject malformed, placeholder, wrong-locality, out-of-range and out-of-area records. Ordinary exact lookup and uncapped miss behavior remain unchanged. Existing two OSM neighbours, bracketing, road geometry, distance limits, time bounds and estimate-only rules remain mandatory; no calculated target coordinates or automatic tariff/booking confirmation.
- No changes to UI, published version, booking, finance, settings, tariffs, data or any external paid provider. A synthetic estimate is not proof of live source availability. Targeted regression: capped unrelated results and fail-closed municipal/Photon negative controls, exact lookup and existing response parser. The same independent artifact/source review and hosted CI gate remain required before deploying only the address function. TomTom is not included.

# Change record — v4.3.138 (4438) — public discount privacy

### ADDED
- DISC-004: explicit public discount/loyalty DTOs and synthetic request-handler controls for both Edge source variants.

### CHANGED
- Public contact section explains the tier, discount and general thresholds without showing personal rental counts.

### FIXED
- Removed referrer phone, internal campaign/promo/reward IDs, private reward expiration and exact rental history from public quote, create, lookup and conflict responses.

### PRESERVED
- Server-only referral/loyalty calculation, transaction metadata, rewards, booking idempotency, authorized manager history, delivery and existing financial rules. No schema or configuration changes beyond release stamping.

### TESTS
- Actual-handler synthetic TS and deploy.js cases, public contact DTO browser regression, loyalty copy and full static gate. Hosted CI and physical iPhone acceptance remain separate release requirements.
### ASTRA 4437 — public offer, metadata, readability and immutable receipt presentation
- Homepage minimum shown with the existing weekday SC 2 offer explicitly named; no claim that Puzzi costs this minimum. Jimmy is available only within a package. General/PREMIUM CLEAN deposit group label is shared; values from existing settings stay authoritative.
- Package and Smart Guide booking routes use canonical trailing slash and preserve query parameters. Eight canonical pages previously missing OG images use existing brand media with no new destination or redirects.
- Short viewports retain primary action/price reachability and readable dark-surface secondary labels; no reduction of touch target sizes. Completed receipt shallow viewport has a short read-only totals snapshot sourced only from saved settlement (unknown remains unknown); full itemised receipt stays reachable below, without a new save path. Pending and website-origin filters retain their existing predicates/counts while labels are distinct.
- Regression: static-copy/package-language, public SEO, public visual browser matrix and completed receipt browser check on normal release candidate; physical iPhone and independent visual review remain separate.

### ASTRA 4437 — delivery economics evidence (local candidate)
- Modelled delivery costs use the existing settings and actual service direction multipliers, not an unconditional four-trip assumption. The separate manager-reported mileage/saved estimated fuel snapshots view shows data completeness and grouped car/zone values only for persisted delivery records; missing values stay unknown, fuel is an estimate and excludes time/wear. No defaults, tariffs or historic settlements change.
- Owner-model sensitivity is a separate synthetic test, not a settings update. Actual 28-day operating data remains an owner collection process; no factual margins can be asserted without those measurements.
- Public 390px solid-background contrast regression uses actual Chromium rendered styles, with synthetic delivery settings and external traffic blocked. Gradient/image/translucent surfaces and VoiceOver remain a separate accessibility acceptance boundary, not an asserted WCAG certification.
- A direction multiplier must be an explicit 0/2/4, or derived from an explicitly recorded 0/1/2 legs. Missing/null/blank/invalid data are not zero or a presumed round trip. A known zero remains zero in estimates; unknown directions are excluded from modelled mileage/fuel and the corresponding matched denominators, separately flagged from road-route coverage. Recorded manager mileage and saved fuel snapshots are not recalculated.

### Own road-provider experiment (local candidate, OFF by default)
- Separate server-only test mode `VACLEANER_ROUTE_PROVIDER=own-cache-test`; unset or any other value preserves the existing accepted address/route behavior. No environment changes or production deployment authorized. Explicit independent reviewed cache and graph pins must both be supplied in server state; missing, invalid, changed or expired pin stays manual. Cache generated from the public Dec 31 OSM snapshot, no vendor or customer data. Native own graph and route certificate validation are offline; no live router, provider URL, credentials or external requests in the experiment.
- Existing `confirmed_house_route` service-role action remains the authoritative resolver for website delivery quote, booking and admin v2. Re-resolve explicit canonical address against the exact local OSM index on every own-mode call, require unique source ID plus matching E7 coordinates; no client-specified source IDs/coordinates or amounts. Ambiguous/missing/snap-rejected records and unavailable/expired generation return `route:null`. Existing price policy and historical accepted quotes unchanged. Legacy coordinate-only quote cannot certify address identity: own-mode response is manual (null distances); no external demo fallback. In own test mode autocomplete/route_search operate locally and neighbour estimates remain unavailable; do not enable in production before proving equal-or-better user journey and coverage.
- Each use rechecks trusted server generation, graph/cache digest and current time; a retired instance cannot resurrect. Pin includes index, PBF, profile, origin and validation version; strict route shape, max distance, geometry length and endpoint-snap checks. No price stored in certificates. Dataset and ODbL attribution/provenance in `docs/OWN-ROAD-CACHE-OFF.md`; maintain as separate public derivative, do not add proprietary data.
- Visicom is mock-only with no handler connection; actual supplier use requires written licence, own-routing rights, data processing and separately approved verification. Current baseline is 33/40 exact live vs 26/40 cached, with one paired price delta −50 UAH; no production cutover, no claim of 40/40. Verify 40/40 or explicitly accepted manual coverage, price-boundary review, source rights, actual Edge bundling/quota, physical iPhone, independent review and a separately authorized release before activation.

### ASTRA 4437 — confirmed fuel settings for internal finance-model estimates
- The authenticated `vacleaner-settings?scope=admin` response alone exposes `deliveryFuelConfirmed` (boolean). It requires the existing stored delivery settings to normalize successfully and raw fuel values to be finite positive numbers, two distinct canonical vehicles with correct fuel types and numeric consumption, and multiplier 4. Normalization defaults and public responses cannot certify fuel settings. There is no settings mutation, new access grant, or change to public pricing.
- The finance model uses an in-memory, valid, confirmed admin response for at most 15 minutes. Missing/failed/unconfirmed/partial reads, expiry, older in-flight evidence, all overlapping or uncertain settings mutations (certification requires a new GET begun after all writes finish), and clock reversal do not authorize modeled fuel cost or modeled delivery margin. A new successful authenticated read restores the model; a page reload requests it without lingering cache proof. Existing settings inputs/cache semantics, customer tariffs, rental/deposit/discount/settlement calculations and immutable historical saved estimates remain unchanged.
- Recorded mileage and stored estimates continue to appear when model settings are unavailable; actual liters, time and wear are not established. A paired settings Edge/client release is required: older Edge responses without proof leave the model unavailable without affecting normal booking. Synthetic tests cover exact full settings, missing/invalid/zero/partial and public exclusion, failed/stale/late evidence, and recorded-source stability.
- Tariff-only settings saves preserve the raw stored fuel property (including absence or partial data). Explicit complete valid fuel submission requires the fuel section confirmation and private write marker fuelConfirmed=true. Legacy payload carrying identical previously valid raw fuel is treated as tariff-only, differing or unknown old payload returns 409 requiring refresh; public prices and settings validation remain unchanged. Existing invalid stored raw fuel is not silently corrected.
- Fuel form looks up the Passat CC/petrol and Fiesta/LPG profiles by their stable IDs and fuel types, independent of persisted array order; explicit inputs use strict positive decimal parsing (comma or dot), never stripping signs or unrelated characters.


# Change record — v4.3.139 (4439) — Astra delivery resilience, UX and finance model safeguards

### ADDED
- Separate OFF-only own-road provider experiment with pinned route certificates, strict fail-closed checks and Visicom mock-only contract. No provider activation. Existing route default remains unchanged.
- Authenticated fuel-settings provenance, explicit fuel-write confirmation, vehicle identity matching and strict numeric parsing; documented model-only evidence and coverage limits.

### CHANGED
- Improved explicit address/tariff handoff, resilient delivery settings states, authoritative booking analytics and canonical package/guide routes, offer wording, solid-background readability, completed receipt presentation and desktop finance grid fit.
- Finance model respects actual service directions, unknown direction/price/fuel evidence and fresh authenticated fuel settings. Historical reported mileage and saved estimates remain visible and unchanged.

### FIXED
- Delivery calculator failure feedback, authoritative route endpoint validation, analytics amount/distance drift, narrow readable finance metrics and source provenance.
- Strict public estimate geometry readiness test now waits for the entire real estimate card and its edge hit targets with the same existing timeout, in addition to all original text/edge assertions. Native More readiness correction preserved from 4438.

### PRESERVED
- Stage 1 discount privacy, tariffs, customer prices, settlement/finance history, active provider and existing settings defaults. No Visicom call, customer data, paid API, new deployment or automatic own-router activation.
- Findings #06/#07 provider/licence/coverage and #15 approved testimonials remain HOLD; model sensitivity is not actual operating costs. Physical iPhone acceptance, complex contrast and VoiceOver remain separate from browser evidence.

### TESTS
- One final local static suite, focused synthetic handler and normal-path Chromium checks on exact artifact, independent exact source/artifact review and hosted CI remain required before separate release approval. Settings Edge/client must be paired; address Edge remains OFF (do not enable own route provider). Actual fuel/settings and confirmed-model finance geometry regressions run in the existing Chromium 440 Operations lane only; other existing paired-engine gates remain. The fuel form script is Chromium-specific; physical iPhone and WebKit-specific new fuel-form acceptance are not claimed. No production changes.

### 4439 R2 — mobile public delivery calculator address suggestion recovery
- Physical iPhone embedded WebView report: typing a street or exact house without locality produced a valid suggestion hint/attribution but hid the actual selectable rows. The provider/mock returned results; stale native viewport coordinates suppressed the rendered list. This is separate from address coverage or tariff computation.
- Only the canonical public calculator on narrow phone widths trusts focused editing even when both viewport height measurements shrink together. Use an alternate page-relative origin only when the focused field is directly hit-testable and intersects it; the zero-relative fallback additionally requires the field to be within 28 px of the reported top edge. Never reinterpret a distant offscreen field. If coherent reported bounds are slightly behind actual panning, allow a bounded local above-field anchor only within 28 px of the bottom edge and only when a complete tappable option fits inside the reported viewport. No scrolling or focus change to fabricate visibility; genuinely above/below/horizontally offscreen, too-small or clipped options remain suppressed and recover on viewport change. Preserve admin/booking behavior, exact address/route evidence and selection/blur/edit invalidation.
- Actual artifact synthetic regression covers both no-locality queries, opposite and both stale origins, screenshot-like near-edge case, true offscreen and tiny viewport suppression/recovery, touch selection, miss and blur. Physical iPhone remains unaccepted until the owner sees the corrected exact preview; browser proof is not a device claim.

# Change record — v4.3.140 (4440) — live customer review excerpts and delayed booking total

### ADDED
- Two owner-provided direct Instagram Highlights on the reviews page, with exact URL parameters, separate-tab navigation, possible sign-in note and a local equipment selection link.
- Two dated, anonymized, verbatim customer review excerpts supplied by the owner; no raw screenshots, personal identifiers, customer images, invented ratings or inferred before/after material. Publication requires separate owner approval.

### CHANGED
- Reviews evidence appears before the long process/examples grid. Text cards use existing graphite and gold visual language, responsive across 320/390/440/1440 px.

### FIXED
- Test-only delivery handoff availability race: wait for confirmed date-step completion and explicit 'До отримання' CTA, then verify the next active step; keep actual handoff actions and all original route/address assertions. No product runtime change from that test-only correction.
- Public v2 booking holds its existing availability/promo read for the same selected or freshly transferred house while its authoritative route is pending, bounded independently at 17 seconds. Upon route settlement, only the latest still-owned request may be enriched using current metadata; stale address edits or superseded requests never use a newer house's route. Optional entrance/orientation edits do not cancel a valid price read; current details are retained. Match the original request to current product, dates, slots, fulfillment, rendered extras (React code/quantity), Story selection, promo and loyalty phone before sending or accepting an estimate. Changed pricing inputs invalidate the prior generation before React's debounce; unchanged input events and non-pricing contact details do not. No replay, automatic extra availability call, local basket arithmetic or change to creation/settlement. A failed route remains a manual quote; the confirmed current server estimate alone provides the booking total.

### PRESERVED
- The global menu, SEO metadata, canonical redirects, admin booking logic, public booking business rules, addresses, routes, tariffs, finance and delivery policy. No new Edge behavior, migration, route/provider activation, paid API request or production data access.
- Astra address source/licensing and coverage issues remain open. Physical iPhone acceptance, independent review and hosted CI remain distinct release gates.

### TESTS
- Exact excerpt/date/source and complete original URL contract; local responsive screenshots and actual link navigation with intercepted external requests only. Run full static suite, actual handoff and delayed-route regressions in Chromium/WPE (including one latest read after route, stale/error/timeout and immediate promo/date/extra/slot changes), with canonical and normal-path artifact hashes. New receipt, independent review, hosted CI and separate final publication approval remain pending.

### 4440 — явне підтвердження одиночного вибору в підборі
- На кожному single-choice етапі підбору варіант показує галочку лише після вибору; інший варіант замінює попередній без автоматичного переходу. Кнопка «Далі» доступна лише після вибору і тільки вона відкриває наступний етап або результат. Повернення зберігає відповідь, багатовибір, правила безпеки хімії та рекомендації лишаються незмінними.
- Реальний браузерний тест усіх п’яти типів одиночних запитань, повторного вибору/Назад/Далі та клавіатури; Premium Clean сценарій явно підтверджує вибір перед результатом.

### 4440 — іконки публічних CTA
- Навігація всередині сайту використовує стрілку вправо; зовнішній перехід — діагональну, Instagram — брендований значок. Якорі прокрутки зберігають стрілку вниз. Спільний CSS охоплює серверну й гідратовану розмітку, не дублює значки мобільного меню та нижньої панелі. Домашній CTA підбору веде до /pidbir/ і має стрілку вправо; URL, текстові назви, дії бронювання та цінова логіка незмінні.

# Change record — v4.3.141 (4441) — associatedStreet source-wide address + guarded native route candidate (OFF / local only)

### ADDED
- Public Dec31 OSM source index now includes only rigorously evidenced house member geometry from named/type-compatible associatedStreet relationships; explicit locality, house number and unique object identity preserved; existing 7794 rows retained. 9849 source objects (+2055); relation metadata and canonical point bound by exact public index digest. No customer-address-specific patch, guessed coordinate, cross-locality merge or proprietary/manager data.

### CHANGED
- Rebuild independent native stock-car directed OSRM certificate dataset from the same public PBF/graph. 8933 usable exact public records (8772 inside current 15km tariff zones), 757 ambiguity exclusions and 159 extra snap rejects. Provider pins exact expanded index/cache/graph/profile/engine/identity/validation/resolver provenance, freshness/active generation per use; same existing strict 50m endpoint/full geometry and central price policy. No stored price, public or browser route authority. OFF remains unchanged provider control flow except broader exact local OSM suggestions; own-cache-test remains OFF until explicit approval, no external demo fallback in own mode. Visicom mock disconnected.

### FIXED
- Authorized privacy-minimized local 40-control replay (not distributed with source): 37 exact native+cache, 3 missing; previous33 exact31 retained, previous7 manual6 recovered. Paired31 old tariffs30 same/one −50 грн (existing distance4.2→3.2 crossing); do not reprice historic accepted quotes or accept crossing automatically. No 40/40 claim, no production verification. 3 missing must be independently resolved or explicitly manual. Local native and synthetic handler measurements are not a hosted Edge bundle proof.

### PRESERVED
- Proposed handoff point/manual review: selected public road marker route is estimate/manual only; never interpolate or auto-price from nearest road vertex. For genuinely missing identity manager-assisted exact coordinate evidence requires separate privacy authorization and private native receipt, not public ODbL artifact/customer record. This proposal does not implement manager writes, map feature or supplier activation. Source-wide public derivative license and reproduction docs in OWN-ROAD-CACHE-OFF.md.

### TESTS
- Preserve immutable accepted route/policy snapshots, no changes to tariffs, payments, CI/release metadata or external provider settings. Actual staging bundle size/quotas, physical UX, independent review and owner acceptance of remaining coverage/price-crossing before separately approved activation; no paid fallback. Native public demo commercial license unresolved; no new use/activation authorized.


### Local next-candidate evidence — scoped OSM old-name search / explicit settlement parsing (not released)

- Additive OSM `old_name` / `old_name:uk` catalogue generated from the already verified 2026-12-31 public PBF, 171 old-name spellings in 16 indexed settlements. A named highway must be wholly within the same named settlement polygon as the indexed current street; retain exact PBF way IDs, polygon IDs and tags per old spelling. A competing rename target (including unindexed and crossing roads), old/current collision, incompatible street type or overlapping locality does not authorize an alias. Current authoritative building rows are not edited and no coordinates are manufactured.
- The ON-only resolver may show a canonical current street/building for an exact scoped old-name match; incomplete old-name text may show a canonical street suggestion. A bare old name produces explicit locality choices and cannot authorize a route until a concrete settlement is selected. Exact street type, canonical number/suffix, unique map object and pre-existing road certificate remain necessary. The public/admin browser filter recognizes only server-provided OSM alias evidence and retains the canonical address for the server-authoritative quote. No client-provided aliases, coordinates, prices or provider identity become authority.
- The synchronized explicit-settlement parser in browser, address-v1, booking-v5 and admin-bookings-v4 recognizes the names of all 27 indexed settlements (and existing compatibility names), including Гожули and Мильці, longest name first. No guessed/default locality from a street-only query; private entrance/contact details remain separate. OFF retains existing provider/route behavior and does not consult the new old-name catalogue; the locality parser fix applies consistently in both modes.
- Alias evidence is part of the exact SHA-pinned public address index. Rebinding the route certificate manifest requires the trusted prior cache/index/resolver digests, verifies all original rows and metadata unchanged, updates the exact resolver/index/cache SHA pins, and preserves original route rows, graph, origin, geometry validation and expiry (2027-01-30 UTC). Different server pin must be separately reviewed and activated only after compatible staging and independent review, not by this local candidate. No production writes, finance/tariff changes, external calls in ON, paid service, customer record use, or historical rewrite.
- Local 331 identical preselected audit queries: 55/60 city explicit, 54/60 city bare, 35/40 suburb explicit, 35/40 suburb bare (27 previously), 22/30 old-name automatic quote (1 previously), 15/15 safe negative, 28/64 independently sampled municipal address labels (unchanged), 9/20 prior problem-street municipal labels (unchanged). No previously priced case lost or changed tariff/distance. Old-name example Овочева 5 recovers canonical public building and original road certificate, while Театральна 1 remains a true missing house-number case; this partial candidate does NOT close coverage. Independent broader address source, fresh holdout, exact hosted review + CI, compatible browser/Edge rollout and physical-device test are still open.


### 4442 local candidate — explicit street-road orientation when house is not confirmed
- ON own-route generation only: existing explicit read-only neighbor_estimate user action can return a distinct street_estimate_only envelope (only kind, outward one-way distanceMinKm and distanceMaxKm). Never an exact house, coordinates, verified state, authoritative routeKm, quote ID, booking amount, payment/prepayment authorization or historic mutation. Exact confirmed-house route wins and no hint replaces it. OFF retains existing R3/R6 neighbour evidence behavior and eligibility; new eligibility requires capability advertised by a successful current ON address-search response.
- Derive the public range source locally from the same verified Dec31 PBF/native stock-car graph, engine, profile and dispatch origin. Settlement polygons resolve exact locality; reject competing normalized type/identity, detached distant same-name road sections, unknown streets, impossible/malformed numbers and any failed sample. Every vertex and interval <=100m of eligible named car road geometry sampled with strict <=50m endpoint snaps and full geometry/direct-distance checks. Artifact pin covers all rows, source/graph/engine/profile/origin, generator hash and ordered sample evidence digest; expiry follows the existing exact generation, no extension. No private records or vendor coordinates and zero external traffic; no exact address inferred from road samples.
- Distance is an illustrative *roadway sample range*, rounded outward with a 500m conservative display buffer; it is not a proved bound for an arbitrary missing building. Each of the three existing explicit estimate entrypoints labels it "Орієнтир за вулицею · будинок не підтверджено". Numeric illustrative range uses current server tariff zones only; if the entire displayed interval cannot be priced (including >15km), show "За погодженням" without any numeric amount. Manager confirms final sum before prepayment. Edit, selection, policy change and timeout invalidate stale results; no automatic lookup/booking/finance change.
- Reproduction: scripts/street-range-repro/build.py with verified PBF/native graph, followed by scripts/test-street-range-offline.mjs and actual public page synthetic browser tests. Independent exact combined source/artifact review, mandatory CI, owner physical-device acceptance and explicit deployment/activation still required. No source license beyond public OSM derivative and no additional paid provider is implied.

### Official-address label fallback (disabled unless explicitly enabled)
- The official CEC / State Voter Register [address directory](https://data.gov.ua/dataset/0c2e49b0-5420-4ae0-9c6a-b633108cdfab), CC Attribution, is a separate label-only source, not a geocoder. The public documented SOAP API returns geographic identifiers and street/number/corpus labels; public address fields only were collected. Keep sources separate; display linked attribution. No voter, election, contact or coordinate fields.
- Source data covers three Poltava districts and ten surrounding settlements; hashes and 30-day expiry are pinned; stale, corrupted or disabled -> manual. OSM exact resolver remains first. DRV lookup is ON only when own-route ON and `VACLEANER_DRV_LABEL_PROVIDER=local-registry-test` is explicitly selected server-side. Legacy OFF is unchanged.
- A registry-only address is explicitly selectable without coordinates; its status says address found in registry, tariff requires approval. A separate street-wide illustrative estimate (if available, on explicit request) cannot authorize any route, quote, payment or booking finance. All previous accepted amounts are immutable. Conflicting street types, settlements, aliases, repeated numbers/corpus and stale artifacts fail closed.
- Full candidate requires independent review, one exact-SHA CI, staging verification in both mode paths, and owner approval before production. Record label coverage, exact tariff coverage and approximate range coverage separately.

- Offline OSM alias generator geometry fixture: `npm run test:osm-alias-repro` with pinned local Python osmium 4.3.0/Shapely 2.1.2; hosted static checks verify generated source evidence, runtime, expiry and exact route cache. No new runtime dependency.
- N1 (Astra 4441): Unicode contact-token boundaries are shared by address, browser, booking and Operations parsers; legitimate descriptive street names such as Телефонний must parse. Contact text, phone numbers, apartment/entrance/floor notes and ambiguous inputs do not authorize a route. Six parser variants and mass exact matching are regression-tested.

# Change record — v4.3.142 (4442) — public address identity and safe estimate (local candidate)
### ADDED
- Pinned public CEC/DRV official label-only opt-in, separate CC Attribution source and expiry; public OSM street-range display-only estimates from verified native own OSRM road samples.
### CHANGED
- 171 verified OSM old-name aliases and explicit locality parsing for suburbs; address hints retain unambiguous canonical identity. New exact source/cache pin, unchanged native route rows and expiry.
### FIXED
- Astra N1: privacy token parsing across six runtime variants distinguishes legitimate street names from phone/contact details. N2: explicit estimate available in ON on calculator, booking and Operations; no fake price or quote fields.
### PRESERVED
- Exact OSM route and tariff precedence, immutable historical booking totals, default manual fallback and no unapproved external provider, schema, finance or production changes.
### TESTS
- Local 8772/8772 eligible public routes; 299/301 independently sampled DRV address labels (60 exact price, 150 illustrative ranges, 8 distance-only, 83 manual). Synthetic Chromium/WebKit on public pages and Operations; full local static suite completed in split runs. Independent review, one hosted CI, isolated staging/iPhone and separate production approval pending.
