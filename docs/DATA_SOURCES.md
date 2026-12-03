# Data sources

ORDERWISE distinguishes five kinds of data, labelled in the app with badges:

| Label | Meaning |
|---|---|
| **Real data** | Public datasets, downloaded and cleaned by `scripts/data-prep`, reduced to derived parameters. Used as industry proxies — **not** this company's records. |
| **Research** | Values from cited references. |
| **Calculated** | Outputs of ORDERWISE formulas (see CALCULATIONS.md). |
| **Assumption** | Planning/policy defaults, editable, not sourced. |
| **Simulated** | Fictional sample records and all departmental feeds. |

## 1. Productivity Prediction of Garment Employees — REAL, used
- **Source:** UCI Machine Learning Repository, dataset #597 — https://archive.ics.uci.edu/dataset/597/productivity+prediction+of+garment+employees (DOI 10.24432/C51S6D)
- **Citation:** Imran, A. A., Rahim, M. S., & Ahmed, T. (2021). Mining the productivity data of the garment industry. *Int. J. Business Intelligence and Data Mining*.
- **Licence:** CC BY 4.0. **File:** `garments_worker_productivity.csv` (≈93 KB, 1 197 rows, 15 variables).
- **Cleaning (scripts/data-prep/garment-productivity.ts):** department label `sweing` → `sewing` and trailing spaces trimmed; `actual_productivity` > 1.0 capped at 1.0; `wip` missing values left (not used); rows with zero target dropped (none).
- **Derived:** sewing actual productivity (n = 691, median 0.75, p25 0.66, p75 0.80); attainment ratio ECDF (actual ÷ targeted; 18 % of team-days at or below target); style-change effect (1 change → 0.82 × productivity, n = 114); per-team means.
- **Used for:** factory efficiency baselines (TPR = team 1 0.813, BLR = team 3 0.776, NOI = team 6 0.720, LDH = team 7 0.655); changeover allowance; production part of the on-time probability; default costing efficiency 0.75.
- **Limitations:** one Bangladeshi factory, Jan–Mar 2015, team-day granularity; a proxy, not ORDERWISE factory history.

## 2. DataCo Smart Supply Chain for Big Data Analysis — REAL, used as a proxy
- **Source:** Mendeley Data, v5 — https://data.mendeley.com/datasets/8gx2fvg2k6/5 (DOI 10.17632/8gx2fvg2k6.5)
- **Citation:** Constante, F., Silva, F., & Pereira, A. (2019). Mendeley Data, V5.
- **Licence:** CC BY 4.0. **File:** `DataCoSupplyChainDataset.csv` (95.9 MB, 180 519 rows; SHA-256 matched the publisher's).
- **Cleaning (scripts/data-prep/dataco.ts):** filtered to Department = Apparel and Market ∈ {Europe, USCA} (19 942 rows); excluded "Shipping canceled"; delay = real − scheduled shipping days; customer columns ignored (masked in source).
- **Derived:** delay distribution per shipping mode (Standard Class: −2…+2 days ≈ 20 % each, scheduled 4 days); late rates (Standard 40 %, Second 81 %, First 100 %, Same day 46 %); a descriptive logistic model (training accuracy 0.70).
- **Used for:** the hand-over-leg slip distribution in the on-time probability; context figures on the Data Sources page.
- **Limitations:** B2C e-commerce, not export sea freight. The near-uniform delay distribution and deterministic late rates by mode suggest the dataset is partly synthetic. Used only for schedule-adherence variability of a short leg.

## 3. Online Retail II — REAL, evaluated and NOT used
- **Source:** UCI #502 — https://archive.ics.uci.edu/dataset/502/online+retail+ii (CC BY 4.0).
- **Why not used:** B2C gift-retail invoices (UK, 2009–2011) do not represent B2B apparel export orders; the download was also cut off by the source server. Recorded in the app's `data_sources` table as "evaluated, not used".

## 4. Standard minutes (SAM) — RESEARCH
- **Source:** Sarkar, P. (2011). *Standard Minutes (SAM or SMV) for Few Basic Garment Products*. Online Clothing Study — https://onlineclothingstudy.com/?p=11128 (values read from the published table).
- **Values used:** crew-neck T-shirt 8 (6–12), polo 15 (10–20), formal full-sleeve shirt 21 (17–25), formal trouser 35, hooded sweatshirt 45 (35–55), women's blouse 18 (15–45).
- **Limitations:** industry averages; replace with IE-measured SAM per style. Denim jeans are not listed, so trousers use the formal-trouser value.

## 5. Knit consumption inputs — RESEARCH (method), ASSUMPTION (allowances)
- **Source:** Sarkar, P. (2021). *T-Shirt Fabric Consumption Calculator*. Online Clothing Study — https://www.onlineclothingstudy.com/2021/09/t-shirt-fabric-consumption-calculator.html
- The page lists the inputs (body length, half chest, sleeve length, bicep, GSM, wastage %) but not its exact formula; ORDERWISE's formula and seam allowances are documented in CALCULATIONS.md and labelled as assumptions.

## 6. Planning assumptions — ASSUMPTION
FX 88 INR/USD (planning rate — replace with Finance's), overhead 12 %, finance 1.5 %, commission 2 %, cost per minute
INR 4.7–5.6 by factory, fabric rates by category, size grading factors, dye-loss uplift, sea transit days, margin floors
12 % / 8 %, capacity/lead-time/credit thresholds, default fabric lead time 35 days. Web searches for Indian CPM and
lead-time benchmarks returned only blog/marketing sources with conflicting figures, so these are explicitly assumptions.

## 7. Simulated data — SIMULATED
All buyers (fictional names), contacts, people, factories, styles, orders, quotations, milestones, risks, escalations
and every event from CRM, Inventory, Procurement, PPC, Production, Quality, Logistics and Finance. Generated
deterministically by `scripts/build-seed.ts`; dates are relative to the day the seed is loaded.
