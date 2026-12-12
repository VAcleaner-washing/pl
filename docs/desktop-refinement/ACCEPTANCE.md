# VAcleaner Desktop Refinement — погоджені візуальні еталони
2026-12-12. Owner acceptance recorded in the engineering conversation. This package is a design specification, **not production code or release approval**. All 12 images are normal-entry-point renders with isolated synthetic data, CSS viewport 1280×640. Exact bytes are listed in SHA256SUMS.txt.

## Release sequence and ownership
1. Finish separate approved public SEO workstream; verify final main and production publication.
2. Synchronize existing mobile calendar PR #139 (4.3.100 / 4400) once with final main, preserve both sitemaps, all valid URLs and tests. Independently review exact artifact/receipt and verify publication.
3. Desktop 01 (D1 only), then Desktop 02, 03 and 04 serially. No parallel product PRs. Recheck main, production, AGENTS.md, engineering standard, system spec, roadmap, CI diagnostics and selective validation before branching. Select current next free version.
4. Codex implements accepted visual with same-change tests/docs; Alice tech lead, UX/UI, independent reviewer and release manager. Owner visual acceptance is separate from exact independent review, all mandatory CI, matching receipt, green readiness and production readback. No self-approval.

## Shared visual contract (D1)
- Existing logo, black/charcoal/gold identity. Low height (<=700 CSS px): sidebar 208px and topbar 60px; standard 216/64. Main padding 20–24px, title 28–30px, subtitle ~13px, nav 40–42px, search 40px, primary and coarse-pointer controls >=44px. Reference colors charcoal #111517, surface #171d20, raised header #1d2529, border #303a3d, gold #d7ad72; preserve contrast and existing semantic statuses. Positive profit green only when positive; negative, zero and unknown appropriate existing states.
- Meaningful section grouping, no unnecessary nested frames. Adapt to short laptop workspace without shrinking text beyond readability. Preserve keyboard focus, existing row hit targets, labelled «Деталі» / «Ще», anchored menus, status/action mapping and native scroll owner. D1 is shared chrome only; individual composition starts D2.
- Desktop normal presentation >=901 CSS px; <=900 PWA frozen. Do not change public site, online booking, backend, database, functions, business rules, financial formulas or data. Preserve real interactions not wired in conceptual previews.
- Test actual 1280×640 and 1366×600, plus 1280×720, 1366×768, 1440×900, 1536×864, 1920×1080, 2560×1440, 901px and zoom/reflow. Compare same-data PWA 320/390/440 and short landscape. Long/missing/empty/error states, keyboard, mouse, resize, hit areas, no horizontal overflow, everything reachable. No repeat global audit.

## Accepted screens and criteria

| Reference | Package | Acceptance |
|---|---|---|
| 01-upcoming.png | D2 (Desktop 02) | Keep date grouping, time rail, composition and actions. Issue headline = existing rental base + selected priced supplies; exclude deposit, prepayment, delivery. Green paid-reservation text only if actually paid. Unpaid clear. Existing return settlement unchanged. Fixture 700 + 100 = 800 plus independent nonzero deposit/delivery/prepayment. Test issue/return, paid/unpaid, PWA baseline. |
| 02-calendar.png | D2 | Rolling 14 days from Kyiv today, two pages of seven. Week navigator and three separate date cards (selected date plus next days within range), no 14-day scroll. Existing slot availability/action and Today/selection, week/last day boundaries. No dates beyond horizon. |
| 03-bookings.png | D2 | Final v4 table with right «Потребує уваги» (not rejected wide v3). Attention counts from current data and actual filter/navigation; table filters, separate «Стисло»/«Повністю». Existing primary action per row; equal-width labelled «Деталі» and «Ще» dropdown, not tiny arrow/ellipsis. Preserve filters, search, new website requests, zero badges, statuses, modes, actions and zero states. |
| 04-booking-detail.png | D3 | Context/progress left, full financial block right, existing primary action. Customer, delivery, comments, extras/history/fees/deposits remain. Test booking states and long data; footer cannot overlap fields. |
| 05-clients.png | D4 | Clean table, segment/sort/search, phone links, stats and «Відкрити». Initials decorative, row click/keyboard semantics retained. No new metrics. |
| 06-client-card.png | D4 | Summary, contacts, history readable; current quick actions, one-tap history, totals exclude deposits. Preserve edit/save/close, focus and draft/discard. |
| 07-equipment.png | D5 (Desktop 03) | Value and historical acquisitions separated; existing availability values, models and shared resources side by side. Archive, details, forms, tabs, repairs/purchases/retirement and Jimmy/BX contract. Nine units and all values synthetic. |
| 08-finances.png | D6 | Focal profit metric with conditional color, separate revenue/opex/investment/result; date period in header, journal/reports side by side. All five reports, same amounts, missing/zero/negative warnings, period filters/forms. |
| 09-analytics.png | D6 | Fully visible wide graph left, indicators right, 13 detailed reports in accessible grid, period in header. Preserve average, margin, comparisons, utilization, formulas and definitions. No fabricated zero. |
| 10-campaigns.png | D7 (Desktop 04) | Compact summary/table, distinct metrics, SMS, codes, «Ще». Archive/sort/active and unknown data warnings remain. |
| 11-chemistry.png | D7 | Rules and readable price catalog, current edit actions, unchanged prices and rules, reach long descriptions. |
| 12-settings.png | D7 | Four tabs, time slots and all four deposit categories together at 1280×640; both save/reset controls visible. Distinct forms/values, all tabs and device status behavior retained. |

## Implementation and QA
- Desktop 01 implements shared shell and tokens in normal-presentation ownership (sandbox/ui.css compiled into assets/admin-operations.css, existing authoritative base if needed). Never paste fixture overlay or mock JS into product. Before/after screenshots; D2+ separately.
- Same-change contract/regression tests, local targeted/static/build/candidate, mandatory Chromium/WebKit + all four Operations, exact archive independent review/receipt, final Release readiness, normal deployment and live version/URLs verified. No production writes for QA.
- After each package: version/build, PR/head, visible changes, local and hosted results, separate review, verified production and unresolved device checks. Physical iPhone separate from emulation.
