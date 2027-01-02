# Candidate 4442 · official DRV reference labels only

**Status: local implementation and targeted checks; integration/review, CI, rollout and physical iPhone acceptance NOT performed.** The artifact cannot produce a route or a price. Existing exact OSM / own-OSRM results retain priority. The separate server-only opt-in `VACLEANER_DRV_LABEL_PROVIDER=local-registry-test` (only while own-route mode is enabled) is OFF by default; no secrets or runtime calls to the registry.

## Provenance and reproduction

- Source: [Адресний реєстр ЦВК / ДРВ — Creative Commons Attribution](https://data.gov.ua/dataset/0c2e49b0-5420-4ae0-9c6a-b633108cdfab); public [SOAP documentation](https://www.drv.gov.ua/xcli/addrreg.html), service `GetAdrReg`.
- Sanitized 2027-01-02T06:57:03.087900Z snapshot: 13 ATOs (three Poltava districts and ten core delivery suburbs), 1,558 geonyms / 32,197 unique building IDs. Source receipt digest `010da8f8c510827264b247de3be2081aa54f346640bbea38f38710d6f0b6db56`; original XML not retained as part of the application. Only public address labels, stable geonym identifiers and building-number/corpus labels are in the generated artifact; no coordinates, electoral metadata, voters, customer data or external API credentials.
- Generation: `python scripts/generate-drv-label-index.py <sanitized-label-receipt.json> supabase/functions/vacleaner-address-v1/drv-public-label-index.json`. Compact 1,501 safe typed streets / 31,754 records. Source special-purpose/mixed-type rows omitted; no guess for corpus/unsupported numbers. Artifact SHA-256 `2bbba524e50f949fb8088f16c0cf5e7a9875a6cb6d12696222bcde7f92cf77c3`; runtime independently pins exact compact JSON + LF, source dataset and schema. 30-day validity; expires 2027-02-01T06:57:03.087900Z. Refresh requires a new source receipt, generated artifact, updated pinned hash/count, exact regression and rollout authorization. Never silently fetch new live source data. Current registry may omit recent renamings; current OSM exact proof takes precedence.
- Independent artifact separate from ODbL OSM data. Visible selected/hint attribution links to official CC Attribution source. No source-derived coordinates or mixing into ODbL geospatial route evidence.

## Contract

Explicit user selection of a government street/house label, not geolocation; returned `drv_local_label_index` has `manualAddress=true`, `approximateCoordinates=true`, `lat/lon/distanceKm=null`, no verified flag, amount, quote ID or route metadata. Source street hints use `drv_local_street_index`, no point or house. Old names must have unique official current typed identity, no competing current name or alias, exact requested number; ambiguous types, repeated house identity/corpus, malformed and unknown addresses fail closed to existing manual fallback. Identical typed names across city districts may resolve a unique official house record only, never merge their geographies; duplicate number/corpus across them is not selectable. No inferred city for bare queries; explicit click supplies locality. Selection preserves manual route/finance semantics. Independently verified OSM after selection may still resolve under existing route contract; the label itself never authorizes an amount. No modification to `confirmed_house_route`, price/booking/settlement or route search logic. Integration with separate street-estimate feature must remain display-only.

## Evidence

`node scripts/test-drv-label-only.mjs` (repository-contained public fixtures, no network):
- 301 independent stratified DRV labels: 299/301 selectable building labels after fallback (60 unchanged OSM exact suggestions + 239 official label-only), 2 manual due unsupported mixed street types; no claim of 299 exact locations or tariffs.
- 64 independently sampled municipal labels: 28 unchanged exact OSM + 21 official label-only = 49 selectable; direct registry verified 41; remaining 15 manual. All 15 negative controls refused official label; no outbound.
- Artifact hash tampering, expiry/corrupt/feature-OFF, warm revocation, duplicate number/corpus, wrong street type, unknown number/settlement/privacy text and actual old name tested. Театральна 1 has label-only, authoritative route null; Овочева 5 absent in registry (OSM alias candidate handles separately).

Source-overlay 4441 on actual public calculator and mobile booking 402px: Chromium `PLAYWRIGHT_CHROMIUM_EXECUTABLE=<browser> python scripts/drv_label_ui_qa.py chromium` passed explicit tap, label/source visible, unverified, null route/coords, no quote request, editing clears selection. This is not final integrated artifact or hardware evidence. Physical iPhone, WebKit and full mandatory CI still need verification.

## Integration

Copy provider/artifact/generator/tests/fixtures/documentation, apply only delta from original index.ts and address-autocomplete.js on integrated candidate (parallel alias/street estimate edits must merge carefully). Existing exact route resolver code pin/source certificate manifest needs consolidated repinning after ALL deltas, not separate repins; no route values/coordinates changed by this patch. Existing synthetic VM fixtures stripping imports need inject DRV provider/data only when its gate is enabled; OFF fixtures must not reference the provider/data. Rollback gate OFF is sufficient to suppress official labels, retaining current exact OSM provider.
