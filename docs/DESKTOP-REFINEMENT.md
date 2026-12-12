# VAcleaner Desktop Refinement — D1–D8

Owner-approved programme: 2026-12-12. Desktop 01 is in **design preparation**, not implemented or released. Product Owner approves the visual direction; Alice owns Product/CTO/UX/independent QA and release coordination; Codex owns implementation, local tests, screenshots and PR. Never self-approve. Use [Engineering Standard](ENGINEERING-STANDARD.md), [System Spec](VAcleaner-SYSTEM-SPEC.md), [process roadmap](DEVELOPMENT-ROADMAP.md), [CI diagnostics](CI-DIAGNOSTICS.md), [selective CI](CI-SELECTIVE-VALIDATION.md), [tooling](TOOLING.md). D1–D8 is a separately owner-approved **product** programme, not an expansion of P0–P3 process modernization. No process-modernization marker on product PRs.

## Current entry condition

2026-12-12 inspection: main `0b77c82ae7f30dc768796eed2a665719854a45bf` (#138, diagnostic TXT sitemap); production readback 4.3.99/build 4399. PR #139 (mobile calendar 4400) is pending final CI/release, receipt-only head `9c67a4e92da8c015dd5c9e325522e2451ce55f90`, run 48951636003. Finish and independently verify that release first. **Do not merge this documentation PR or start a desktop implementation PR while 4400 is in flight.** Recheck main/production/open PRs immediately before branching for implementation; assign the next free version then. Preserve both sitemap files. No global audit: only changed surfaces and relevant regression baselines.

## Roadmap and serial packages

| Package | Stages | Scope |
|---|---|---|
| Desktop 01 | D1 | Shared desktop design system: shell, logo, sidebar, topbar, workspace bounds, type, buttons, filters, borders, spacing, scrolling, low-height layout. |
| Desktop 02 | D2–D4 | Booking list/calendar (composition of Upcoming preserved), booking detail financial/client/delivery/extras/actions layout, client directory and client card. |
| Desktop 03 | D5–D6 | Equipment overview/fleet/rates/analytics/history/forms and Finance/Analytics dashboard/report layout. No formula/data changes. |
| Desktop 04 | D7–D8 | Campaigns, chemistry, settings, search, booking form/modal/action and system states; final cross-screen and PWA parity acceptance. |

Only one current package may enter implementation. Next pack after prior release is verified; D2–D8 pending, not authorized to start concurrently. Document independent exact artifact review and owner visual acceptance separately.

## Unified concept — Compact premium operations

Keep existing black/charcoal/gold brand and logo. Restrained dark surfaces `#10171b`, `#141c21`; near-black background `#070b0e`; existing text `#f4f1eb`, muted `#92999d`, gold `#d6a45f` / `#efc77f`; existing semantic green/red/blue values unchanged. No new icon language, gradients, giant hero blocks or advertising badges. Gold for primary action and active navigation, not every border. Keep titles, subtitles, actions, data order and keyboard semantics; no new information architecture.

Desktop reference, prepared by Alice on synthetic existing admin at CSS 1280×640 and 1440×900, **not a production change**. Example screen Chemistry illustrates shared shell; its internal cards are deliberately unchanged until D7. Baseline source `assets/admin-v250.css` min-width 901 uses sidebar 236px/topbar 80px, main padding 22/24/54, title 32px. Proposed desktop targets:

| Token | Desktop standard | Low-height (CSS viewport <=700px) |
|---|---|---|
| sidebar | 216px | 208px |
| topbar / logo row | 64px | 60px |
| content left/right / top / bottom padding | 20 / 16 / 32px | 20 / 12 / 32px |
| page heading / subtitle | 28px/1.15 and 13px/1.4 | same |
| title block margin / padding below | 14 / 10px | same |
| nav row / gap | 42px / 4px | 40px / 4px |
| search | 40px, max 480px, flexible min-width | same |
| primary action & logout | preserve readable labels; 44px target minimum | same |
| shared spacing / radius | 4/8/12/16/20/24 rhythm, card 14–16px, control 10–12px | remove excess whitespace first |

Navigation anchors to top; don't distribute items across full height. Sidebar and main may independently scroll when necessary, but no double document scroll. Main remains the existing scroll owner; keep fixed header, sticky offsets coherent with that owner. Every nav item reachable even with Windows/browser UI, zoom or long labels. On wide screens use space without stretching readable form fields; no arbitrary universal content max that squeezes calendar/table. Preserve existing main content grids; package-specific layouts belong to later packages. For coarse pointer keep 44px interactive heights. Layout may gracefully reduce gaps or wrap search near the 901px boundary without hiding search/profile/logout/new booking or overlapping controls. No change to the existing <=900 px PWA boundary.

## Codex task — Desktop 01 / D1 only

**Start after owner approves the visual reference and after 4400 production verification.** Work from verified current main, not the temporary concept overlay. Use High reasoning if available. Read AGENTS.md and linked documents, check release.json in main and public URL, scope/CI/open PRs. Expected output: coherent existing normal desktop shell with more vertical space on compact notebooks. No new admin entry point or shared business state.

1. Capture baseline normal-path production artifact screenshots in synthetic, read-only mode at 1280×720 and actual content viewport 1280×640 (also 1366×600, 1366×768, 1440×900, 1536×864, 1920×1080, 2560×1440; 901px boundary and 100/125/150% effective zoom). Capture PWA 320/390/440 portrait + short landscape at same data. Use actual CSS viewport and record CSS pixel dimensions, not only monitor resolution.
2. Consolidate desktop-only chrome CSS at the authoritative normal-presentation source: `sandbox/ui.css` is compiled into `assets/admin-operations.css` by `scripts/build-admin-release-candidate.mjs`; base `assets/admin-v250.css` contains shell variables. Inspect generated cascade. Prefer `html[data-admin-ui="operations"]` and `@media(min-width:901px)`; no editing generated files or opening an unapproved LAB site. Use minimum coherent rules, do not change <=900px or R4/classic. Keep native scroll owner and existing keyboard/scroll/reset functions. Verify special no-global-search state.
3. Implement target shell, consistent existing control typography, focus, button primary/secondary, status badges, borders, spacing. Apply only shared components: no details/card/table redesigns, no new features, no data or formula changes, no public site changes. Upcoming content composition, sections, order and actions stay intact (shared chrome only). For width 901–1100 make topbar fit by reducing gaps/flexible search, ensure no lost actions or clipping. On 1280×640 show all 10 nav items or scroll to them without losing logo/action; Settings remains reachable. Min 44px for primary and coarse-pointer targets; preserve keyboard focus and text readability. No universal CSS shrink of every card.
4. Same-change regression test additions in existing desktop/operations test suite (see `scripts/desktop_density_qa.py`, `scripts/final_desktop_visual_qa.py`, `scripts/admin_calendar_controls_qa.py`, `scripts/admin_control_consistency_qa.py` and canonical registry before picking exact suite). Test bounds/topbar: no overlap (including long text and search), nav and last content reachable, main scroll only, no horizontal overflow, real hit-tests of new booking, search, profile/logout via fixtures (never real writes), sticky filters, focus/keyboard traversal, no clipped popovers, zoom/resize desktop→mobile→desktop. Preserve status/counts. Record actual positions at 1280×640; first content starts ~150px vs prior ~207px on Chemistry reference; no exact arbitrary pixel demand if accessible dynamic text wraps. At standard 1440×900 sidebar 216±2, topbar64±2; low-height 208±2/60±2; all controls visible or reachable. Include deliberately broken overflow/hidden-nav negative control. Do not relax legacy tests; adapt only assertions demonstrably tied to the approved geometry and retain behavioral invariants.
5. PWA protection: compare unchanged non-versioned DOM/style/geometry of all critical mobile chrome/screens against baseline using same synthetic data; viewport 320/390/440 plus short landscape and 900/901 boundary. Measure header, tabbar, Today/calendar, compact/full mode, navigation, new request badge, no surprise horizontal scroll/focus; existing public booking and business guard tests unchanged. Mobile screenshots and physical iPhone acceptance distinct. No live data mutation.
6. Local targeted regressions, full static/build and artifact; capture before/after synthetic screenshots for shell with Upcoming, Booking/Calendar, Chemistry and one report. Post PR with same-change docs/spec & regression impact, risks, exact head and run; only required CI/independent artifact review + matching receipt + green final readiness + protected merge plus full main Pages and live verify complete the package. Do not claim approval from self-review. Alice independently compares exact ZIP digest/tree and renders candidate; no merge before that. If main changes, preserve new main, repeat exact-candidate review (as with sitemap.txt). Record physical device limitation and protected pending checks honestly.

**Exit Desktop 01:** Owner-approved visual implemented, all required gates green, exact independent approval + final reviewed tree and normal deployment confirmed; no PWA regression, Upcoming composition unchanged, actual 1280×640 and short viewport evidence. Only then prepare Desktop 02 task; no parallel package.

## Reporting

After each package: version/build, PR/head, what changed visibly, local / hosted / separate-review evidence, deployment/live evidence, physical iPhone pending if not tested and next milestone. Significant blockers/progress reported without repeated owner reminders. Use normal release approval rules and preserve evidence of first failures.
