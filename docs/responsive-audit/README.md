# Frontend Responsive Audit

## Outcome

All 19 routes pass at 320, 375, 430, 768, 1024, 1366, 1440 and 1920 CSS pixels: **152 route/viewport cases, 840 final screenshots, zero detected major layout failures, zero execution errors, zero failed covered interactions and zero undersized enabled touch targets**.

The audit inspected the frontend TS/TSX/CSS sources and exercised the actual React application with synthetic, populated API responses. The unchanged baseline is commit `5950dc3`; the fixed application is the local working tree. Backend changes already present before this task were preserved, not modified or deployed.

## Exact Device Sizes

Additional verification on 2026-10-31 used the requested width **and height**, rather than the original audit's default heights. Every route and covered dialog/tab/wizard state passes at all eight pairs:

| Device | Width x Height | Result |
| --- | --- | --- |
| Small phone | 320 x 720 | Pass |
| Standard phone | 375 x 812 | Pass |
| Large phone | 430 x 932 | Pass |
| Tablet portrait | 768 x 1024 | Pass |
| Tablet landscape | 1024 x 768 | Pass |
| Laptop | 1366 x 768 | Pass |
| Desktop | 1440 x 900 | Pass |
| Large desktop | 1920 x 1080 | Pass |

This separate run covers **152 cases and 840 screenshots**, with zero detected major layout failures, execution errors, failed covered interactions or undersized touch targets. No additional application changes were required.

- [Exact-size summary with viewport dimensions](device-sizes/summary.json)
- [Exact-size results and screenshot filenames](device-sizes/results.json)
- [320 x 720 requirement wizard](device-sizes/requirements-320-wizard-review-4.png)
- [1024 x 768 stock dialog](device-sizes/inventory-stock-1024-dialog-10.png)

The screenshots are full-page captures; recorded viewport heights and modal/footer checks use the actual requested browser height. These remain synthetic-API, local-frontend results, not live-production or physical-device certification.

```powershell
node frontend/tests/responsive/audit.mjs --phase device-sizes --widths 320,375,430,768,1024,1366,1440,1920 --heights 720,812,932,1024,768,768,900,1080
```

## Results

| Measurement | Before | After |
| --- | ---: | ---: |
| Route/viewport cases | 152 | 152 |
| Indexed screenshots | 768 | 840 |
| Snapshot states with major layout failures | 260 | 0 |
| Cases with execution errors or missing API fixtures | 0 | 0 |
| Failed interaction observations | 233 | 0 |
| Undersized touch-target observations | 4,400 | 0 |

Observations are not counts of distinct defects: the same issue can appear in multiple states and widths. More after states are available because previously unreachable baseline controls interrupted some dialog sequences. Baseline failures are intentionally retained.

- [Complete before/after screenshot index](screenshot-index.md)
- [Before summary](before/summary.json) and [before metrics](before/results.json)
- [After summary](after/summary.json) and [after metrics](after/results.json)
- [Source inspection and style constraints](after/source-inspection.json)
- [19 mobile/desktop functional spot checks](after/functional-results.json)

The evidence validator checked every indexed PNG, every expected route/width pair, unique case coverage and the exact pixel width of all after screenshots. Representative phone, tablet and desktop screenshots were also visually reviewed. Only indexed captures are final evidence. The PNG files (about 170 MB) are not committed; regenerate them with the commands under Run Locally, and the index links resolve once they exist.

## Fixes

| Area | Fix |
| --- | --- |
| Login | Constrained the card and fields to fit the narrowest viewport. |
| Navigation | Added a permission-filtered mobile drawer, overlay dismissal, Escape handling, focus trapping/return, background inertness and scroll restoration. Desktop navigation remains available and independently scrolls vertically. |
| Header | Retained navigation, tabs, search, profile and sign-out in a compact two-row phone layout. Mobile-only buttons stay hidden on desktop. |
| Grids | Used bounded tracks and wrapping for page actions, KPI cards, metadata, fields and collapsible headings. |
| Tables | Kept complete tables in local, labeled, keyboard-focusable horizontal scroll regions. No columns or records were removed. |
| Modals | Bounded widths and dynamic viewport heights; preserved scrolling bodies and reachable, wrapping footers. Corrected nested wizard-form sizing. |
| Stock and BOM editors | Reflowed line fields, including adjustment cost, with accessible input/removal labels. |
| Material editors | Preserved readable item, unit, quantity and remark columns with local scrolling instead of squeezing or clipping them. |
| Calendar | Preserved all seven day columns in a local mobile scroll region and wrapped its navigation toolbar. |
| Attachments | Prevented Download buttons from shrinking beside long filenames and metadata. |
| Touch controls | Provided 44px minimum targets on narrow screens, including short tabs and checkbox labels. |

No document-level horizontal overflow suppression was added. Local table/editor/calendar scrolling is intentional, measured and tested. Existing colors, typography, workflows, field requirements and permission checks were retained. Playwright was added only as a development dependency; runtime libraries were not replaced.

## Coverage

Routes: `/login`, `/dashboard`, `/projects`, `/projects/:projectId`, `/requirements`, `/planning`, `/clients`, `/employees`, `/inventory/items`, `/inventory/stock`, `/inventory/warehouses`, `/inventory/suppliers`, `/inventory/production`, `/inventory/requests`, `/inventory/purchase-orders`, `/shipment`, `/profile`, `/core`, `/settings`.

Covered states include mobile navigation, available page tabs, record details, create/edit dialogs, requirement wizard review/back, planning workspace tabs, expanded material sheets, custom materials, stock receipt modes/issue/transfer/adjustment, BOM/work-order creation/completion, material-request shipping/procurement dialogs, PO draft/ordering/rejection, transport dispatch/documents, password reset, project artifacts/timeline/calendar and plan-entry forms.

Checks include document overflow, off-viewport content outside bounded scrollers, overlapping controls/editor columns, clipped labels, modal and footer fit, enabled control target size, native required-field validation, local horizontal scrolling and ArrowRight keyboard table scrolling. Fixtures use long project/client/item/file labels and multiple document statuses.

Functional spot checks cover anonymous-route protection, permission-restricted routes/navigation, logout, expired-token restoration, API-401 logout, client create/edit request payloads, stock-line validation, PO submit requests, and drawer keyboard/overlay behavior at 320px and 1440px.

Regression verification: **53 existing frontend tests passed; frontend TypeScript checking passed; production Vite build passed**. Editor diagnostics and `git diff --check` are clean. The High/Critical npm audit gate passed; 11 Moderate findings and the existing large ExcelJS chunk warning remain.

## Limits

- No critical or major responsive failures remain in the covered matrix. This is not a claim about every possible data combination or every business workflow.
- API calls, including writes, were intercepted. Client/PO request assertions do not prove database persistence. No staging or production data was changed.
- No live signed-in account or credentials were used. Real authenticated backend workflows, storage upload/download round trips and production behavior were not reverified.
- Coverage uses Chromium desktop/mobile viewport sizes, not physical-device or cross-browser testing. It is not a full accessibility audit.
- `/core` and `/settings` remain their existing placeholders. Existing visual surfaces include branding, avatars, KPIs, progress bars and the calendar; no new chart/image features were introduced.
- The 11 Moderate dependency advisories and ExcelJS bundle-size warning are separate from responsive behavior. No unrelated dependency migration was attempted.
- Released to production as commit `1eaf877` on 2026-12-02. Live files were hash-verified against the release; the audit itself ran against the local frontend with intercepted APIs, not production.

## Run Locally

The fixed frontend is available at **http://localhost:5173**. Normal use requires its existing backend and a valid account. Audit fixtures are confined to isolated Playwright contexts and are not injected into normal browser tabs.

From the workspace root, with the existing frontend server running:

```powershell
node frontend/tests/responsive/audit.mjs --phase after --base-url http://localhost:5173
node frontend/tests/responsive/audit.mjs --phase after --checks-only --widths 320,1440
node frontend/tests/responsive/audit.mjs --report-only
./frontend/node_modules/.bin/tsc.cmd --noEmit --project frontend/tsconfig.json
npm --prefix frontend test
npm --prefix frontend run build
```

Use `--widths 320,768` and `--routes /planning,/inventory/stock` for a focused run. `--resume` retains only fully passing checkpoints and reruns failed/incomplete cases; do not use it after changing the frontend or fixtures, when fresh screenshots are required. Focused runs overwrite that phase's result JSON, so regenerate the complete matrix before regenerating the final index.

The before screenshots came from an isolated `git archive HEAD frontend` baseline, served on port 5174. On Windows, use a canonical long path for a temporary Vite root rather than a `HIMANS~1` alias, which can fail Vite's serving allow-list check. The harness rejects failed route documents and unexpected redirects before taking valid page evidence.