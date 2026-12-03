/**
 * Reference data for the seed. Every value is labelled in docs/DATA_SOURCES.md as
 * real-derived, research-derived, assumption, or simulated sample data.
 */
export const ROLES = [
  { code: 'merchandiser', name: 'Merchandiser', description: 'Enquiries, costing, quotations, POs, amendments; runs decision support' },
  { code: 'sales_manager', name: 'Sales Manager', description: 'Approves low-margin quotations, order acceptance, amendments, allocation overrides' },
  { code: 'head_of_sales', name: 'Head of Sales', description: 'Approves high-value / credit-breach orders, critical margins and cancellations' },
  { code: 'management', name: 'Management', description: 'Read-only dashboards and reports' },
  { code: 'admin', name: 'Administrator', description: 'Reference data, integrations, demo reset' },
];

// Fictional demo users (embedded mode). In Supabase mode, users come from Supabase Auth.
export const USERS = [
  { key: 'priya', full_name: 'Priya Raman', email: 'priya.raman@orderwise.demo', title: 'Senior Merchandiser', roles: ['merchandiser'] },
  { key: 'arjun', full_name: 'Arjun Mehta', email: 'arjun.mehta@orderwise.demo', title: 'Merchandiser', roles: ['merchandiser'] },
  { key: 'kavita', full_name: 'Kavita Nair', email: 'kavita.nair@orderwise.demo', title: 'Sales Manager', roles: ['sales_manager'] },
  { key: 'rohan', full_name: 'Rohan Kapoor', email: 'rohan.kapoor@orderwise.demo', title: 'Head of Sales', roles: ['head_of_sales'] },
  { key: 'meera', full_name: 'Meera Iyer', email: 'meera.iyer@orderwise.demo', title: 'Director', roles: ['management'] },
  { key: 'vikram', full_name: 'Vikram Das', email: 'vikram.das@orderwise.demo', title: 'ERP Administrator', roles: ['admin'] },
];

export const DEPARTMENTS = [
  { code: 'SALES', name: 'Sales & Order Management', module: 'ORDERWISE' },
  { code: 'CRM', name: 'Customer Relationship Management', module: 'CRM' },
  { code: 'INV', name: 'Inventory', module: 'Inventory' },
  { code: 'PROC', name: 'Procurement', module: 'Procurement' },
  { code: 'PPC', name: 'Production Planning & Control', module: 'PPC' },
  { code: 'PROD', name: 'Production', module: 'Production' },
  { code: 'QA', name: 'Quality Assurance', module: 'Quality' },
  { code: 'WHL', name: 'Warehouse & Logistics', module: 'Warehouse & Logistics' },
  { code: 'FIN', name: 'Finance', module: 'Finance' },
];

export const INTEGRATION_SOURCES = [
  { code: 'CRM', name: 'CRM — buyers & enquiries', endpoint: 'sim://crm/v1/enquiries', provides: 'Buyer master changes, new enquiries (crm.enquiry)' },
  { code: 'INV', name: 'Inventory — stock levels', endpoint: 'sim://inventory/v1/stock', provides: 'Fabric stock on hand/allocated by store (inventory.stock_level)' },
  { code: 'PROC', name: 'Procurement — PO status', endpoint: 'sim://procurement/v1/po-status', provides: 'Material PO ETA/status (procurement.po_status)' },
  { code: 'PPC', name: 'PPC — capacity & slots', endpoint: 'sim://ppc/v1/capacity', provides: 'Weekly available/committed minutes per factory (ppc.capacity_snapshot), milestone forecasts' },
  { code: 'PROD', name: 'Production — WIP & output', endpoint: 'sim://production/v1/output', provides: 'Order production progress (production.output)' },
  { code: 'QA', name: 'Quality — inspections', endpoint: 'sim://quality/v1/inspections', provides: 'Inspection results (quality.inspection)' },
  { code: 'WHL', name: 'Warehouse & Logistics — packing/dispatch', endpoint: 'sim://logistics/v1/dispatch', provides: 'Packing %, dispatch readiness, shipment (warehouse.packing, logistics.dispatch)' },
  { code: 'FIN', name: 'Finance — credit & payments', endpoint: 'sim://finance/v1/credit', provides: 'Credit limit/exposure/status, invoices & payments (finance.credit_update, finance.payment)' },
];

export const PAYMENT_TERMS = [
  { code: 'TT30', name: 'T/T 30 days from B/L', method: 'TT', credit_days: 30, advance_pct: 0 },
  { code: 'TT60', name: 'T/T 60 days from B/L', method: 'TT', credit_days: 60, advance_pct: 0 },
  { code: 'LC60', name: 'L/C 60 days usance', method: 'LC', credit_days: 60, advance_pct: 0 },
  { code: 'LCAS', name: 'L/C at sight', method: 'LC', credit_days: 0, advance_pct: 0 },
  { code: 'DP', name: 'Documents against payment', method: 'DP', credit_days: 0, advance_pct: 0 },
  { code: 'ADV30', name: '30% advance, balance T/T 30 days', method: 'TT', credit_days: 30, advance_pct: 30 },
];

export const APPROVAL_RULES = [
  { code: 'Q_MARGIN_LOW', entity_type: 'quotation', description: 'Quotation margin below floor', required_role: 'sales_manager', threshold: 12 },
  { code: 'Q_MARGIN_CRIT', entity_type: 'quotation', description: 'Quotation margin below critical floor', required_role: 'head_of_sales', threshold: 8 },
  { code: 'SO_ACCEPT', entity_type: 'sales_order', description: 'Order acceptance', required_role: 'sales_manager', threshold: null },
  { code: 'SO_HIGH_VALUE', entity_type: 'sales_order', description: 'Order value above USD threshold', required_role: 'head_of_sales', threshold: 250000 },
  { code: 'SO_CREDIT', entity_type: 'sales_order', description: 'Buyer exposure exceeds credit limit or Finance HOLD', required_role: 'head_of_sales', threshold: null },
  { code: 'AM_CHANGE', entity_type: 'amendment', description: 'Order amendment', required_role: 'sales_manager', threshold: null },
  { code: 'AM_CANCEL', entity_type: 'amendment', description: 'Order cancellation', required_role: 'head_of_sales', threshold: null },
  { code: 'AL_OVERRIDE', entity_type: 'allocation', description: 'Allocation differs from recommendation', required_role: 'sales_manager', threshold: null },
];

export const MILESTONE_TYPES = [
  { code: 'order_confirmation', name: 'Order confirmation', seq: 1, owner_dept: 'SALES', days_before_ex_factory: 70, description: 'Internal acceptance & approvals complete' },
  { code: 'material_ready', name: 'Material ready', seq: 2, owner_dept: 'PROC', days_before_ex_factory: 35, description: 'Fabric & trims in-house and approved' },
  { code: 'production_start', name: 'Production start', seq: 3, owner_dept: 'PPC', days_before_ex_factory: 28, description: 'Cutting / line loading started' },
  { code: 'production', name: 'Production complete', seq: 4, owner_dept: 'PROD', days_before_ex_factory: 10, description: 'Sewing output complete (progress % from Production)' },
  { code: 'quality_clearance', name: 'Quality clearance', seq: 5, owner_dept: 'QA', days_before_ex_factory: 6, description: 'Final inspection passed' },
  { code: 'packing', name: 'Packing', seq: 6, owner_dept: 'WHL', days_before_ex_factory: 4, description: 'Cartons packed' },
  { code: 'dispatch_ready', name: 'Dispatch ready', seq: 7, owner_dept: 'WHL', days_before_ex_factory: 1, description: 'Documents & cargo ready' },
  { code: 'shipment', name: 'Shipment (ex-factory)', seq: 8, owner_dept: 'WHL', days_before_ex_factory: 0, description: 'Goods leave factory / handed to forwarder' },
];

// SAM values: Online Clothing Study, "Standard Minutes (SAM or SMV) for Few Basic Garment Products" (P. Sarkar, 2011) — research-derived.
// Fabric rates, trims, wash, geometry: ORDERWISE planning assumptions (editable).
export const CATEGORIES = [
  { code: 'TEE', name: 'Crew-neck T-shirt', fabric_type: 'knit', sam_avg: 8, sam_min: 6, sam_max: 12, default_gsm: 180, body_length_cm: 72, half_chest_cm: 52, sleeve_length_cm: 20, half_bicep_cm: 19, woven_m_per_pc: null, fabric_width_cm: null, wastage_pct: 8, trims_cost_inr: 14, wash_print_inr: 0, fabric_rate_inr: 420, fabric_uom: 'kg', sam_note: 'OCS: crew neck T-shirt average 8 SAM, range 6–12' },
  { code: 'POLO', name: 'Polo shirt', fabric_type: 'knit', sam_avg: 15, sam_min: 10, sam_max: 20, default_gsm: 220, body_length_cm: 74, half_chest_cm: 54, sleeve_length_cm: 22, half_bicep_cm: 20, woven_m_per_pc: null, fabric_width_cm: null, wastage_pct: 9, trims_cost_inr: 28, wash_print_inr: 0, fabric_rate_inr: 480, fabric_uom: 'kg', sam_note: 'OCS: polo shirt average 15 SAM, range 10–20' },
  { code: 'SHIRT', name: 'Formal full-sleeve shirt', fabric_type: 'woven', sam_avg: 21, sam_min: 17, sam_max: 25, default_gsm: null, body_length_cm: null, half_chest_cm: null, sleeve_length_cm: null, half_bicep_cm: null, woven_m_per_pc: 1.6, fabric_width_cm: 147, wastage_pct: 6, trims_cost_inr: 32, wash_print_inr: 0, fabric_rate_inr: 210, fabric_uom: 'm', sam_note: 'OCS: formal full-sleeve shirt average 21 SAM, range 17–25' },
  { code: 'TROUSER', name: 'Formal trouser / chino', fabric_type: 'woven', sam_avg: 35, sam_min: null, sam_max: null, default_gsm: null, body_length_cm: null, half_chest_cm: null, sleeve_length_cm: null, half_bicep_cm: null, woven_m_per_pc: 1.3, fabric_width_cm: 147, wastage_pct: 7, trims_cost_inr: 38, wash_print_inr: 12, fabric_rate_inr: 240, fabric_uom: 'm', sam_note: 'OCS: formal trouser average 35 SAM (no range published)' },
  { code: 'HOODIE', name: 'Hooded sweatshirt (fleece)', fabric_type: 'knit', sam_avg: 45, sam_min: 35, sam_max: 55, default_gsm: 300, body_length_cm: 70, half_chest_cm: 58, sleeve_length_cm: 62, half_bicep_cm: 22, woven_m_per_pc: null, fabric_width_cm: null, wastage_pct: 10, trims_cost_inr: 45, wash_print_inr: 18, fabric_rate_inr: 520, fabric_uom: 'kg', sam_note: 'OCS: hooded sweatshirt average 45 SAM, range 35–55' },
  { code: 'BLOUSE', name: "Women's blouse", fabric_type: 'woven', sam_avg: 18, sam_min: 15, sam_max: 45, default_gsm: null, body_length_cm: null, half_chest_cm: null, sleeve_length_cm: null, half_bicep_cm: null, woven_m_per_pc: 1.4, fabric_width_cm: 140, wastage_pct: 6, trims_cost_inr: 20, wash_print_inr: 0, fabric_rate_inr: 260, fabric_uom: 'm', sam_note: "OCS: women's blouse average 18 SAM, range 15–45" },
] as const;

export const SIZES = [
  { code: 'XS', label: 'XS', sort_order: 1, grading_factor: 0.92 },
  { code: 'S', label: 'S', sort_order: 2, grading_factor: 0.96 },
  { code: 'M', label: 'M', sort_order: 3, grading_factor: 1.0 },
  { code: 'L', label: 'L', sort_order: 4, grading_factor: 1.04 },
  { code: 'XL', label: 'XL', sort_order: 5, grading_factor: 1.08 },
  { code: 'XXL', label: 'XXL', sort_order: 6, grading_factor: 1.13 },
];

export const COLOURS = [
  { code: 'WHT', name: 'Optic White', hex: '#F4F2EC', dye_class: 'light', fabric_uplift_pct: 0 },
  { code: 'ECR', name: 'Ecru', hex: '#E6DCC6', dye_class: 'light', fabric_uplift_pct: 0 },
  { code: 'HGR', name: 'Heather Grey', hex: '#A8A6A1', dye_class: 'light', fabric_uplift_pct: 0.5 },
  { code: 'SKY', name: 'Sky Blue', hex: '#9EBBD6', dye_class: 'light', fabric_uplift_pct: 1 },
  { code: 'OLV', name: 'Olive', hex: '#6B6B3A', dye_class: 'medium', fabric_uplift_pct: 1.5 },
  { code: 'RST', name: 'Rust', hex: '#A4532E', dye_class: 'medium', fabric_uplift_pct: 1.5 },
  { code: 'NVY', name: 'Navy', hex: '#1F2A44', dye_class: 'dark', fabric_uplift_pct: 3 },
  { code: 'BLK', name: 'Jet Black', hex: '#1B1B1B', dye_class: 'dark', fabric_uplift_pct: 3 },
  { code: 'BRG', name: 'Burgundy', hex: '#5E1F2B', dye_class: 'dark', fabric_uplift_pct: 3 },
  { code: 'FGR', name: 'Forest Green', hex: '#2C4A36', dye_class: 'dark', fabric_uplift_pct: 3 },
];

/**
 * Factories (fictional). efficiency_baseline = mean actual productivity of one sewing team in the UCI
 * garment productivity dataset (real public data used as a proxy profile, not this company's records).
 * Operators, CPM, finishing days: simulated sample data.
 */
export const FACTORIES = [
  { code: 'TPR', name: 'Tiruppur Knit Unit', location: 'Tiruppur, Tamil Nadu', cluster: 'Tiruppur knitwear', sewing_lines: 9, operators: 260, cost_per_minute_inr: 5.1, team: 1, finishing_days: 7, base_load: 0.93,
    caps: [['TEE', 0.81, true], ['POLO', 0.79, true], ['HOODIE', 0.73, false]] },
  { code: 'BLR', name: 'Bengaluru Woven Unit', location: 'Peenya, Bengaluru', cluster: 'Bengaluru woven', sewing_lines: 8, operators: 220, cost_per_minute_inr: 5.6, team: 3, finishing_days: 8, base_load: 0.9,
    caps: [['SHIRT', 0.78, true], ['TROUSER', 0.76, true], ['BLOUSE', 0.75, false]] },
  { code: 'NOI', name: 'Noida Mixed Unit', location: 'Noida, Uttar Pradesh', cluster: 'NCR export', sewing_lines: 10, operators: 300, cost_per_minute_inr: 5.4, team: 6, finishing_days: 9, base_load: 0.85,
    caps: [['TEE', 0.72, false], ['POLO', 0.71, false], ['SHIRT', 0.71, false], ['BLOUSE', 0.73, true], ['TROUSER', 0.7, false]] },
  { code: 'LDH', name: 'Ludhiana Fleece Unit', location: 'Ludhiana, Punjab', cluster: 'Ludhiana knitwear', sewing_lines: 6, operators: 160, cost_per_minute_inr: 4.7, team: 7, finishing_days: 10, base_load: 0.95,
    caps: [['HOODIE', 0.66, true], ['TEE', 0.65, false], ['POLO', 0.64, false]] },
] as const;

// Fictional buyers — sample data. Market archetypes for an Indian exporter: EU, UK, US.
export const BUYERS = [
  { code: 'NHV', name: 'Nordhaven Apparel AB', country: 'Sweden', market: 'EU', segment: 'Premium basics', term: 'TT60', limit: 1_200_000, penalty: 1.0, cats: ['TEE', 'POLO', 'HOODIE'], payDelay: [0, 4], since: -2400, credit: 'ok' },
  { code: 'ASL', name: 'Ashby & Lowe Ltd', country: 'United Kingdom', market: 'UK', segment: 'Department store', term: 'LC60', limit: 900_000, penalty: 1.5, cats: ['SHIRT', 'TROUSER', 'BLOUSE'], payDelay: [0, 2], since: -3300, credit: 'ok' },
  { code: 'BCO', name: 'Bluecrest Outfitters Inc.', country: 'United States', market: 'US', segment: 'Outdoor & casual', term: 'TT60', limit: 1_500_000, penalty: 2.0, cats: ['TEE', 'HOODIE', 'POLO'], payDelay: [2, 12], since: -1800, credit: 'ok' },
  { code: 'MVL', name: 'Maison Verlaine SARL', country: 'France', market: 'EU', segment: 'Contemporary womenswear', term: 'TT30', limit: 600_000, penalty: 1.0, cats: ['BLOUSE', 'SHIRT'], payDelay: [0, 6], since: -1500, credit: 'ok' },
  { code: 'KST', name: 'Kestrel Sportswear GmbH', country: 'Germany', market: 'EU', segment: 'Sports & leisure', term: 'TT60', limit: 800_000, penalty: 1.0, cats: ['TEE', 'POLO'], payDelay: [0, 3], since: -2100, credit: 'ok' },
  { code: 'HLC', name: 'Harbor Lane Clothing Co.', country: 'United States', market: 'US', segment: 'Value retail', term: 'LC60', limit: 700_000, penalty: 2.5, cats: ['TEE', 'TROUSER', 'SHIRT'], payDelay: [5, 25], since: -900, credit: 'watch' },
  { code: 'FJP', name: 'Fjord & Pine Retail AS', country: 'Norway', market: 'EU', segment: 'Lifestyle', term: 'TT30', limit: 450_000, penalty: 1.0, cats: ['HOODIE', 'TEE'], payDelay: [0, 3], since: -1200, credit: 'ok' },
  { code: 'CLW', name: 'Calloway Brands Ltd', country: 'United Kingdom', market: 'UK', segment: 'Mass market', term: 'DP', limit: 400_000, penalty: 1.5, cats: ['TEE', 'POLO'], payDelay: [20, 55], since: -700, credit: 'hold' },
  { code: 'VRB', name: 'Verde Basics BV', country: 'Netherlands', market: 'EU', segment: 'Sustainable basics', term: 'ADV30', limit: 300_000, penalty: 0.5, cats: ['TEE', 'BLOUSE'], payDelay: [0, 2], since: -600, credit: 'ok' },
  { code: 'STC', name: 'Summit Trail Co.', country: 'United States', market: 'US', segment: 'Outdoor', term: 'TT60', limit: 1_000_000, penalty: 2.0, cats: ['HOODIE', 'POLO', 'TROUSER'], payDelay: [0, 8], since: -1600, credit: 'ok' },
  { code: 'LQH', name: 'Lindqvist Home & Wear ApS', country: 'Denmark', market: 'EU', segment: 'Lifestyle', term: 'TT30', limit: 350_000, penalty: 1.0, cats: ['SHIRT', 'BLOUSE'], payDelay: [0, 5], since: -1000, credit: 'ok' },
  { code: 'RSK', name: 'Rowan Street Kids Ltd', country: 'United Kingdom', market: 'UK', segment: 'Childrenswear', term: 'TT60', limit: 450_000, penalty: 1.5, cats: ['TEE', 'HOODIE'], payDelay: [0, 10], since: -1300, credit: 'ok' },
] as const;

export const PREFERENCES: Record<string, [string, string][]> = {
  NHV: [['compliance', 'OEKO-TEX Standard 100 certified fabric; GOTS for organic lines'], ['packaging', 'No plastic hangers; recycled poly bags'], ['testing', 'Intertek pre-shipment testing']],
  ASL: [['testing', 'Third-party final inspection AQL 2.5'], ['labelling', 'UK care labels with RN numbers'], ['shipping', 'Felixstowe consolidation']],
  BCO: [['compliance', 'WRAP & BSCI audit required'], ['testing', 'CPSIA compliance for drawstrings'], ['shipping', 'Ship to Savannah, GA']],
  MVL: [['fabric', 'Viscose/linen blends; lab dips 3 rounds max'], ['packaging', 'Garment on hanger for blouses']],
  KST: [['fabric', 'Moisture-management finish on polos'], ['compliance', 'bluesign approved chemicals']],
  HLC: [['packaging', 'Pre-packed ratio cartons'], ['shipping', 'LC documents must be presented within 21 days']],
  FJP: [['compliance', 'Recycled polyester content declaration'], ['testing', 'Pilling grade ≥ 3.5']],
  CLW: [['packaging', 'Retail-ready packs of 3'], ['shipping', 'FOB Chennai only']],
  VRB: [['compliance', 'GOTS organic cotton only; transaction certificates per shipment']],
  STC: [['fabric', 'Brushed fleece 300 GSM minimum'], ['testing', 'Colourfastness to washing grade 4']],
  LQH: [['fabric', 'Yarn-dyed checks; shrinkage ≤ 3%']],
  RSK: [['compliance', 'EN 14682 cords & drawstrings for children'], ['testing', 'Nickel-free snaps']],
};

export const PORTS: Record<string, string[]> = {
  EU: ['Hamburg', 'Rotterdam', 'Gothenburg', 'Le Havre', 'Antwerp'],
  UK: ['Felixstowe', 'Southampton'],
  US: ['New York / New Jersey', 'Savannah', 'Los Angeles'],
  Other: ['Jebel Ali'],
};

export const SIZE_CURVES: Record<string, [string, number][]> = {
  mens: [['S', 15], ['M', 30], ['L', 30], ['XL', 18], ['XXL', 7]],
  womens: [['XS', 10], ['S', 25], ['M', 30], ['L', 25], ['XL', 10]],
  unisex: [['XS', 5], ['S', 20], ['M', 30], ['L', 27], ['XL', 13], ['XXL', 5]],
};

export const STYLE_NAMES: Record<string, string[]> = {
  TEE: ['Essential Crew Tee', 'Organic Pocket Tee', 'Heavyweight Box Tee', 'Slub Jersey Tee', 'Kids Graphic Tee'],
  POLO: ['Classic Pique Polo', 'Performance Polo', 'Tipped Collar Polo'],
  SHIRT: ['Oxford Button-down', 'Poplin Formal Shirt', 'Yarn-dyed Check Shirt'],
  TROUSER: ['Slim Stretch Chino', 'Pleated Formal Trouser', 'Utility Cargo Trouser'],
  HOODIE: ['Brushed Fleece Hoodie', 'Zip-through Hoodie', 'Kids Pullover Hoodie'],
  BLOUSE: ['Viscose Tie-neck Blouse', 'Linen Blend Camp Blouse', 'Pintuck Cotton Blouse'],
};
