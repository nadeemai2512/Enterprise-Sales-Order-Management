# BlueEyes Sales Management

Enterprise sales-order management built with **SAP CAP (OData v4)** + **SAPUI5**.
Credit-risk-aware order capture, multi-level approval workflow (L1 Sales Manager →
L2 Finance Director), live pricing preview, stock reservation and S/4HANA /
SAP Build Process Automation integration (mock adapters for local dev).

## Run it locally

```bash
npm install            # @sap/cds 7.x, sqlite3, express
npm run deploy         # create db/blueeyes.db + load seed CSVs (once)
npm start              # cds-serve on http://localhost:4004
```

Open the UI (CAP serves it directly — no approuter needed for local dev):

```
http://localhost:4004/salesorder-ui/webapp/index.html
```

The SAPUI5 app boots from the SAP CDN, calls the OData V4 service at
`/odata/v4/sales/`, and every value on every screen comes from the backend.
A pre-deployed `db/blueeyes.db` ships with the project, so `npm start` works
immediately; delete it and run `npm run deploy` for a fresh seed.

## What was broken and what this revision fixes

The backend model, service and business logic were solid (verified with 26
end-to-end HTTP tests). The defects were all in the wiring between the SAPUI5
frontend and the CAP service — which is exactly why the UI showed no data.

| # | Root cause | Fix |
| --- | --- | --- |
| 1 | **CAP 7.9 rejects quoted `Edm.Guid` key predicates** (`Customers("fa44…")` → HTTP 400). The frontend built every key path with `JSON.stringify(id)` → every detail page, approval lookup and master-data read failed with 400. | All key predicates are now built unquoted: `Customers(${id})`, `SalesOrders(${id})`. Action parameters in JSON bodies stay quoted strings (CAP converts them). |
| 2 | **`this.getRouter()` is not a Controller method** — the Create-Order submit crashed *after* the order was created, so the success navigation never happened. | All navigation goes through `this.getOwnerComponent().getRouter()`. |
| 3 | **User model left every role `false`** when no approuter JWT exists (always the case locally), hiding all navigation entries and admin buttons. | `createUserModel()` now falls back to the local-development role set; the backend remains the security boundary. |
| 4 | **`oCtx.getBinding().submit()` does not exist** on the OData V4 list binding, and `Context#delete({groupId})` is invalid in current UI5 (`delete(sGroupId)`). Customer/Product updates and deletes silently failed or threw. | Writes run through an explicit `changes` batch group (`groupProperties: {changes: {submit: "API"}}`, table bindings with `$$updateGroupId`) + `oModel.submitBatch("changes")` with promise-based error handling and `resetChanges` rollback. |
| 5 | **`xs-app.json` rewrote `/odata/(.*)$` → `$1`**, stripping the `/odata/` prefix before forwarding to the backend — all approuter-proxied OData calls 404ed. | Target is now `/odata/$1`. |
| 6 | **`sap.m.ProgressBar` no longer exists** in the current UI5 (CDN 404) — Inventory and Credit-Risk views failed to load. | Replaced with `sap.m.ProgressIndicator`. |
| 7 | `getOrderApprovalHistory` returns `{value:[…]}` (detail view unwraps both shapes); `sap/ui/core/routing/History` (was `sap/base/routing/History`) for back navigation; `Context#delete(sGroupId)` signature; `sap/ui/core/ValueState` pseudo-module deprecation. | Fixed. |
| 8 | `sap-icon://monitoring`, `sap-icon://price`, `sap-icon://add-sales-order` are not registered icons (runtime errors). | `sys-monitor`, `sales-quote`, `sales-order`. |
| 9 | VizFrame `FeedItem.values` cannot be an i18n *binding* (expects an array literal); `wrap="Wrapping"` is not a `FlexWrap` value; `<=` must be `&lt;=` inside XML expression bindings; Edm.Date arrives as a plain string so `sap.ui.model.type.Date` needs a source pattern (replaced with formatters). | Fixed throughout. |
| 10 | One controller attached to *both* approval routes (double loading); L2 reused the controller via a module id that does not exist (`Approval` vs `Approval.controller`). | `ApprovalL2.controller.js` extends the `Approval.controller` module and overrides route/status/level. |
| 11 | Missing screens. | Added **Inventory** (stock overview + order reservations), **Pricing** (rules + per-product price points + tier aggregation), **Credit Risk** (portfolio with utilization bars + credit-summary dialog), **Notifications** (pending approvals, failed syncs, low stock — all derived from backend entities). |

## Architecture

```
db/schema.cds        7 entities + enums + action parameter types
srv/service.cds      OData V4 service at /odata/v4/sales + 9 actions
srv/service.js       CRUD hooks + action handlers (pricing, approval routing,
                     stock reservation, credit exposure, S/4 sync)
srv/handlers/        pricing.js, workflow.js (SBPA), s4hana.js
srv/utils/           validation.js, calculations.js, constants.js
app/salesorder-ui/   SAPUI5 app (13 routes, manifest.json, views, controllers)
app/router/          SAP BTP approuter (xs-app.json)
mta.yaml             CF deployment: srv + UI deployer + approuter + XSUAA + HTML5 repo
xs-security.json     scopes/role templates matching srv/utils/constants.js SCOPES
workflow/            SBPA workflow definition
```

## Screens (all routes deep-linkable + browser-refresh safe)

Dashboard (KPIs + status/risk charts + recent orders) · Create Sales Order (live
pricing preview + approval recommendation) · My Sales Orders (server-side filter,
search) · Level 1 / Level 2 approval inboxes · Order Detail (items, pricing,
approval history, reservations, S/4 logs, cancel/retry/submit-draft) · Customers
(create/edit/block/delete + credit summary) · Products (create/stock/active/delete)
· Inventory · Pricing · Credit Risk · Notifications · Integration Monitoring.

## Data refresh guarantees

- Create/Update/Delete go through CAP OData V4 operations and are persisted in
  SQLite (`db/blueeyes.db`) — data survives browser refresh and server restart.
- After every successful operation the affected bindings are refreshed, the
  dashboard KPIs recompute on the next `dashboard` route match, and a toast
  confirms the backend result. Failures show the backend error and roll back
  (`resetChanges`).
- Draft → submitted → approved → synced status transitions, stock reservation /
  release and credit exposure are all computed server-side.

## Auth

Local dev runs with CAP's mock basic auth (anonymous user) plus the configured
mock users in `package.json` (`admin@blueeyes.test`, `manager@blueeyes.test`,
`finance@blueeyes.test`, `rep@blueeyes.test`). In production bind an XSUAA
instance (`xs-security.json`) and deploy via `mta.yaml`; the UI then reads the
approuter JWT and the service enforces SalesRep / SalesManager / FinanceDirector /
Admin.

## Verified

- 26/26 backend end-to-end tests: entity CRUD, `calculateOrderPreview` (tier +
  volume discounts + tax), `submitOrder` (AUTO → S/4 sync and L1/L2 routing),
  `approveOrder` L1→L2 advance, `rejectOrder` (stock + exposure restored),
  `cancelOrder` (DRAFT allowed, SYNCED_S4 forbidden), `retryS4Integration`,
  `getCustomerCreditSummary`, `getOrderApprovalHistory`.
- Headless-browser checks on all 13 routes: zero console errors, real data in
  every table/chart/tile, deep-link + browser refresh, create/block/delete of
  customers, create + submit + approve of orders, navigation after submit.
