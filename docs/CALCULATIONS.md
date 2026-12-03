# Calculations and decision rules

Every calculation is deterministic and lives in `src/domain/` (unit-tested in `src/domain/domain.test.ts`).
Transactional totals are recomputed in SQL (`0005_functions.sql`) with the same formulas so stored values cannot drift.
Thresholds are read from `research_parameters` (see Data Sources).

## 1. Fabric consumption — `consumption.ts`
**Knit (kg/pc)** — panel-area method using the input set of the Online Clothing Study T-shirt calculator:
```
body    = 2 × (body length + 4) × (half chest + 4)            cm²   (+4 cm seam/hem allowance — assumption)
sleeves = 2 × (sleeve length + 3) × (2 × half bicep + 4)      cm²
kg/pc   = (body + sleeves) ÷ 10 000 × GSM ÷ 1000 × (1 + wastage%)
```
Example: 72/52/20/19 cm at 180 GSM → 10 444 cm² → 188 g → 203 g with 8 % wastage (≈ 2.44 kg/dozen).
**Woven (m/pc)** = category metres per piece × (1 + wastage%).
**By colour/size:** Σ qty × base consumption × size grading factor × (1 + colour dye-loss uplift%).
**Matrix from ratios:** quantity × colour % × size % with the largest-remainder method (same in SQL `convert_quotation_to_order`).

## 2. Costing — `costing.ts`, SQL `save_costing_sheet`, `quote_margin`
```
component amount   = qty/pc × rate × (1 + wastage%)
CM labour          = SAM ÷ efficiency  minutes × cost per minute (INR)
direct cost        = Σ components
total cost (INR)   = direct × (1 + overhead%) × (1 + finance%)          (ex-commission)
cost (USD)         = total INR ÷ FX
suggested FOB      = cost USD ÷ (1 − (target margin% + commission%)), rounded up to $0.05
quote margin %     = (FOB − cost USD − FOB × commission%) ÷ FOB
order cost per pc  = total cost INR + FOB × commission% × FX            (so order margin = quote margin)
order margin %     = (Σ value − Σ qty × cost/pc ÷ FX) ÷ Σ value
```
Factory-specific cost (allocation/feasibility): stored cost/pc with its CM replaced by
`SAM ÷ factory category efficiency × factory CPM`, grossed up by overhead and finance.

## 3. Capacity — `capacity.ts`
```
required minutes   = Σ qty × SAM ÷ factory category efficiency  (+ changeover)
changeover minutes = (1 ÷ 0.8224 − 1) × min(base minutes, one week of free minutes)   — only for a style new to the factory
free minutes/week  = PPC available − PPC committed (the order's own commitment is excluded when re-assessing it)
production start   = max(today, material ready + 3-day buffer if not from stock)
production deadline= ex-factory − factory finishing/packing days
```
Forward fill: consume each week's free minutes (first week pro-rated) until the requirement is met →
completion date, slack = deadline − completion, load % = required ÷ free minutes before the deadline.
Weeks beyond the PPC horizon use nominal capacity (operators × shift × days) and are flagged.
**Displacement:** if an order is forced into the window, overflow minutes push out commitments with the
latest ex-factory first; slip ≈ displaced minutes ÷ (operators × shift × baseline efficiency).

**Orders already in production** (progress read from milestones by `loadOrderInput › progressFrom`):
```
pieces sewn         = production progress % × quantity   (all pieces once production is complete)
required minutes    = full minutes × (pieces still to sew ÷ quantity)        — no changeover once sewing has started
fabric              = already in-house when the material-ready milestone is done; only quantity added later needs new fabric
production start    = today
```
When the production deadline has already passed, load is shown as "deadline passed" (not a percentage), the remaining
work is planned only into free capacity (no displacement), and the lateness appears in the lead-time check as the
earliest feasible ex-factory. The quantity option becomes a part-shipment suggestion (ship the sewn pieces, revise the rest).

## 4. Material readiness — `evaluate.ts › materialPlan`
For each colour's fabric: free stock (factory store + central) → open POs by ETA → new procurement at material lead
time. Ready date = latest line ready date. No material master → default lead time (35 days, assumption).

## 5. On-time probability (the only predictive element) — `probability.ts`
```
production on time  ⇔ attainment a ≥ T ÷ (T + S)      T = production days, S = slack days
P_prod(S)           = 1 − ECDF_UCI(T ÷ (T + S))         ECDF of sewing-team attainment (actual ÷ targeted), UCI dataset
P(on time)          = Σ_d P_DataCo(d) × P_prod(S − max(d, 0))   d = hand-over leg slip in days
```
Both distributions are real public data used as proxies (see Data Sources for limitations).

## 6. Feasibility engine — `feasibility.ts`
| Check | Pass | Warn | Fail |
|---|---|---|---|
| Material | all from stock | relies on POs/new procurement, ready before deadline | ready after production deadline |
| Capacity | completes by deadline, load ≤ 85 % | completes, load > 85 % | does not complete / not capable |
| Efficiency | P(on time) ≥ 0.80 | ≥ 0.60 | < 0.60 |
| Lead time | slack ≥ 7 days | 0–6 days | negative / beyond horizon |
| Profitability | margin ≥ 12 % | 8–12 % | < 8 % |
| Commitments | no displacement, load ≤ 85 % | load > 85 % | displaces committed orders |
| Credit | headroom ≥ 10 % of limit, status OK, no overdue | WATCH, overdue, or headroom < 10 % | HOLD or exposure > limit |

Exposure = Finance outstanding + open order book (pending, confirmed, in production, on hold) + this order.

**Decision table** (first match = primary; other matches = alternatives, each with reasons):
R1 HOLD → Reject · R2 margin < 8 % → Renegotiate price/qty (price for 12 %) · R3 capacity/lead/material fail and
another factory can → Allocate to other factory · R4 none alone but split can → Split · R5 nobody can → Negotiate
revised delivery (earliest feasible date) · R5b partial quantity possible → Renegotiate quantity · R6 exposure > limit
→ Accept with conditions (LC/advance for the excess) · R7 margin 8–12 % → Renegotiate price or accept with approval ·
R8 any warning → Accept with conditions · R9 all pass → Accept. The user records the final decision.

## 7. Change impact simulator — `impact.ts`
Applies changes (total quantity — cells scaled with largest remainder; colour/size ratios — rebuilt from marginals;
dates; unit price; SAM → CM scaled; GSM → knit fabric scaled; trims) and re-runs §1–5 at the allocated factory.
Before/after: quantity, value, cost, margin, fabric by colour, trims, SAH, load, material ready, completion, slack,
on-time probability, feasibility, displaced orders. Submitting stores the snapshot on the amendment.

## 8. Allocation — `allocation.ts`
Hard filter: factory set up for every category. Scores 0–100: capacity `100 − lerp(load, 70→130 %)`, efficiency
min-max, material 100/70/30/0 (stock/POs/new procurement/late), lead time `lerp(slack, 0→21 d)`, cost min-max (cheaper
better), commitments `100 − lerp(committed share, 40→100 %)`. Weighted = Σ w·s ÷ Σ w (default 25/15/15/20/15/10).
Recommendation: best weighted factory that finishes on time; otherwise LP split (javascript-lp-solver):
minimise Σ cost/pc·q subject to Σ q = Q and q·minutes/pc ≤ free minutes before deadline; rounded to 10s.
Overrides require a reason and Sales Manager approval. Output is a proposal event to PPC.

## 9. Control tower — SQL `v_milestones`, `v_order_slip`, `v_order_summary`; `risk.ts`
Planned dates: confirmation = order date + 3; others = ex-factory − (35, 28, 10, 6, 4, 1, 0) days, compressed
proportionally when lead time < 70 days. Slip = (actual or forecast) − planned; an overdue open milestone slips to
today. Projected ex-factory slip = shipment slip if shipped, else max(0, slip of last completed milestone, max slip of
open milestones). Risk level: ≥ 10 d or critical risk → critical; ≥ 5 d or high → high; ≥ 1 d or medium → medium.
Risk rules MS_SLIP, MAT_LATE, QA_FAIL, CREDIT_STATUS, NO_ALLOCATION; penalty exposure = value × buyer penalty %/week ×
ceil(slip ÷ 7). OTD = shipped orders whose projected slip ≤ 0.

## 10. Approval rules — SQL `eval_*_approvals`, `decide_approval`
See WORKFLOW.md. Role rank merchandiser 1 < sales manager 2 < head of sales 3; higher ranks may approve lower-rank
rules; the requester cannot approve; rejection needs a comment.
