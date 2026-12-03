# Test report

## Revision 2 — roles & permissions, integration redesign, UI redesign (29 Nov 2026)

Environment: Windows 11, Node 24, PGlite 0.6.1, Vite 5, built-in browser pane. Upgrades `0008_rbac` and
`0009_audit_view_role` were applied to the existing browser database **without a rebuild** (records created
earlier were kept).

### Automated — `npm test`: 68 / 68 passed

36 engine unit tests, 19 workflow tests and **13 role/permission tests** (`tests/integration/rbac.test.ts`), run
against base migrations → seed → upgrades, exactly as the app builds its database:

| Role / area | What is asserted |
|---|---|
| Navigation | Each demo account's effective permissions (Sales Executive lacks approve/audit/users/reports; admin has users, audit, integrations, buyer edit; PPC and Finance sets) |
| Sales Executive | Cannot approve; cannot edit an order not assigned to them; cannot record a feasibility decision against the recommendation (Sales Manager can) |
| Approvals | A manager cannot approve an order they created |
| Sales Manager | Allocation override applies directly with a recorded reason |
| PPC / Production | Sees only assigned orders, no enquiries/quotations/costing; cannot change commercial terms, buyers or quotations; can update production completion estimates but not commercial milestones |
| Finance | Updates credit and payment status; cannot change production data or quantities |
| Escalations | Sales raises; only the receiving department responds; Finance cannot answer for Production |
| Administration | Users and role permissions managed by admin, with lock-out protection |
| Audit | Entries carry user **and role** (table and `v_audit` view); visible only to auditors; update/delete refused |
| Integration | Health and event logs are administrator-only |

Typecheck (`tsc --noEmit`) clean.

### Browser walkthrough per demo account

| Account | Checked | Result |
|---|---|---|
| Arjun Mehta (Sales Executive) | Navigation without Reports/admin; Approvals shows no *Decide* actions | Pass |
| Kavita Nair (Sales Manager) | Full sales + planning + monitoring + reports navigation; 6 approvals waiting with *Decide* | Pass |
| Vikram Das (Sales Administrator) | Users & roles list, Integration health (modules, last sync, freshness, pending/failed), Audit log with filters, role column and the Finance change below | Pass (after fix 3) |
| Anita Joshi (PPC / Production) | Lands on Control tower; navigation = Sales orders, Control tower, Department inbox; responded to ESC-2026-0003 with status *in progress* and expected date 3 Dec — thread and status stepper updated; no value-at-risk figure | Pass (after fixes 1, 4) |
| Meera Iyer (Finance) | Navigation = Dashboard, Buyers, Sales orders, Department inbox, Reports; updated Ashby & Lowe credit limit to $950k with reason; orders read-only on all tabs; no *New enquiry* | Pass (after fixes 2, 5) |
| Phone width (375 px) | Control tower, no horizontal scroll, drawer fully hidden | Pass (after fix 6) |

### Defects found and fixed in this revision
1. Switching account from the account menu could leave an empty navigation and a different saved user: in
   development React mounted the start-up effect twice and opened **two** database instances on the same browser
   store. The database is now opened once per page.
2. Credit dialog title read "Update creditEdit" (rename slip) → fixed.
3. Audit log showed no role: `v_audit` was created with `a.*` before `actor_role` existed → rebuilt in `0009` with
   an explicit column list (stored audit rows untouched).
4. PPC saw *Value at risk* (USD) in the Control Tower → replaced by *Open escalations* for roles without commercial access.
5. Finance saw *New enquiry* on buyers and empty *Pipeline*/approval-request tiles on the dashboard → gated by permission.
6. A sliver of the closed navigation drawer showed at phone width; Materials table overflowed its card → fixed.
7. Supabase new-user trigger (0007) assigned the retired `management` role (would break sign-up after 0008) →
   new users now get no role until an administrator assigns one.
8. *Users & roles › Roles & permissions* showed an empty matrix: `useRows` returned a new empty array on every render
   while loading, so the matrix's state effect re-ran endlessly (React "maximum update depth"). It now returns one
   shared empty array; the matrix shows all 50 permissions.
9. The Approvals list offered *Decide* based on approval rank only; it now also requires the approve/reject
   permission (the database already enforced this).

### Not verified in this revision
- Supabase mode (0007–0009 not run against a Supabase project).
- Head of Sales and Manoj Kumar accounts in the browser (covered by automated tests only).
- Every screen at every width; the walkthrough covered the screens listed above.

---

## Revision 1 (28 Nov 2026)

### Automated — `npm test`: 48 / 48 passed

**Engine unit tests (`src/domain/domain.test.ts`, 30):** knit consumption hand-checked (10 444 cm² → 0.20303 kg/pc);
largest-remainder split keeps totals; grading and dye uplift; costing formula, suggested FOB achieves target margin,
impossible margin rejected, `fobForMargin` inverts `quoteMarginPct`; required minutes; changeover allowance; forward-fill
completion and slack; shortfall; displacement takes latest ex-factory first; ECDF interpolation and bounds; probability
monotonic in slack; feasibility: accept, allocate to other factory, split, negotiate delivery with earliest date, reject
on credit HOLD, conditions on credit breach, **credit exactly at limit is not a failure**, renegotiate on loss-making
price, material from stock → POs → new procurement; zero quantity; allocation excludes incapable factories; simulator
quantity/ratio/SAM changes and validation of ratio totals and past dates; risk severity and penalty rules.

**End-to-end workflow (`tests/integration/workflow.test.ts`, 18)** against the real migrations + seed in PGlite:
enquiry validation (ratios ≠ 100 %, past date, zero quantity); read-only role blocked; costing totals in SQL equal the
TypeScript engine; low-margin quote → Sales Manager approval, self-approval blocked, rejection needs comment; revision
supersedes and keeps the quote number; sent/accepted; conversion builds a 2 × 3 matrix summing to 12 000 with margin
carried through; double conversion blocked; feasibility saved and decision recorded; order approval confirms, plans 8
milestones and emits `order.confirmed`; allocation must equal order quantity, override needs reason and approval, primary
factory updated; simulator → amendment → approval → version 2, quantity/value updated, feasibility marked stale, buyer
view consistent with orders; inbound events applied / malformed event fails safely, sync run "partial", order moves to
in production, forecast creates a 6-day projected slip and "high" risk; risk de-duplicated by rule; escalation two-way
thread with invalid transitions rejected and resolution note enforced; cancellation needs Head of Sales and releases PPC
commitments and closes risks; audit log contains the business actions with acting users; seed consistency (order totals
= variant sums, PPC committed = commitments, every confirmed+ order has 8 milestones and a factory, ratios valid).

**Typecheck:** `tsc --noEmit` clean. **Production build:** `npm run build` succeeds (bundle-size warning only).

### Manual walkthrough in the browser pane (embedded mode)

| Scenario | Result |
|---|---|
| Sign-in with demo users; role switcher | Pass |
| Dashboard KPIs, alerts, buyer & factory summaries | Pass |
| Buyers, Enquiries, Quotations, Orders lists (filters, search, CSV) | Pass |
| Enquiry → costing v1 (₹195.42 = $2.22, FOB $2.70) → quotation → sent → accepted → SO-2026-0061 (15 000 pcs, 15.8 % margin) | Pass |
| Self-approval guard shown on the new order ("Your request") | Pass |
| Feasibility for a pending order: recommendation "Accept with conditions" (R8) with reasons; saved | Pass |
| Simulator: 14 900 → 24 000 pcs; SAH 5 250 → 8 456, load 34.5 → 55.6 %, slack 19 → 13 d; submitted as amendment | Pass |
| Sales Manager approves amendment → order v2 with 24 000 pcs and $118 800 | Pass |
| Allocation comparison with recommendation and explanation | Pass |
| Control tower risk detection (12 findings) and "Raise all new" | Pass |
| Escalation thread: simulated QA acknowledgement recorded, status stepper updated | Pass |
| Integrations: all 8 simulated syncs applied, 0 failures | Pass |
| Reports, Data sources, Audit log | Pass |
| Phone width (375 px): navigation drawer, header, tables scroll inside panels | Pass (after fix) |

### Defects found and fixed during testing
1. Audit context overwritten by nested functions → now a call path (`decide_approval > apply_amendment`).
2. Wide tables pushed the page sideways → grid items allowed to shrink.
3. Tab bar showed a stray scrollbar → hidden.
4. Header overflowed at phone width → compact switcher, reset moved to the drawer.
5. Engine explanations showed ISO dates → human-readable dates.
6. Simulator showed probability change as "−0.03" → shown in percentage points.
7. Planning-assumption source was tagged "calculated" → new "assumption" classification.
8. Dev-server hot reload re-mounted the app after SQL changes → entry module reloads the page instead.
9. Feasibility/simulator treated in-production orders as new (re-buying fabric, re-sewing every piece), e.g. SO-2026-0018
   showed "56 days late, earliest 30 Jan" while the Control Tower showed ~6 days. Engines now plan only the remaining
   work from milestone progress; SO-2026-0018 now shows 7,440 of 12,000 pcs sewn and earliest ex-factory 12 Dec
   (7 days late), consistent with the Control Tower. Covered by 3 unit tests and 1 integration test (55 tests total).

### Not verified (revision 1)
- Supabase mode (no project available).
- Browsers other than the desktop app's built-in Chromium pane.
- Performance with large data volumes (seed: 60 orders, ~1.5k variant rows).
