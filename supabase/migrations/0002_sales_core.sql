-- ORDERWISE 0002 — buyers, enquiries, costing, quotations, sales orders, amendments, approvals

create table buyers (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique,
  name                text not null,
  country             text not null,
  market              text not null check (market in ('EU','UK','US','Other')),
  segment             text not null default 'Mid-market',
  payment_term_code   text not null references payment_terms(code),
  credit_limit_usd    numeric(14,2) not null default 0 check (credit_limit_usd >= 0),
  late_penalty_pct_per_week numeric(5,2) not null default 0 check (late_penalty_pct_per_week >= 0),
  account_manager_id  uuid references profiles(id),
  status              text not null default 'active' check (status in ('active','on_hold','inactive')),
  customer_since      date,
  notes               text not null default '',
  crm_ref             text,
  is_sample_data      boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table buyer_contacts (
  id         uuid primary key default gen_random_uuid(),
  buyer_id   uuid not null references buyers(id) on delete cascade,
  name       text not null,
  role       text not null default '',
  email      text,
  phone      text,
  is_primary boolean not null default false
);

create table buyer_preferences (
  id        uuid primary key default gen_random_uuid(),
  buyer_id  uuid not null references buyers(id) on delete cascade,
  pref_type text not null check (pref_type in ('compliance','testing','packaging','labelling','fabric','shipping','other')),
  detail    text not null
);

-- Received from Finance (integration). Latest row per buyer is current.
create table buyer_credit_snapshots (
  id               uuid primary key default gen_random_uuid(),
  buyer_id         uuid not null references buyers(id) on delete cascade,
  credit_limit_usd numeric(14,2) not null,
  outstanding_usd  numeric(14,2) not null default 0,
  overdue_usd      numeric(14,2) not null default 0,
  avg_days_to_pay  numeric(6,1),
  credit_status    text not null check (credit_status in ('ok','watch','hold')),
  as_of            timestamptz not null default now(),
  source_event_id  uuid
);

create table styles (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique,
  buyer_id         uuid references buyers(id),
  name             text not null,
  category_code    text not null references garment_categories(code),
  description      text not null default '',
  fabric_desc      text not null default '',
  gsm              int,
  sam              numeric(6,2),
  body_length_cm   numeric(6,1),
  half_chest_cm    numeric(6,1),
  sleeve_length_cm numeric(6,1),
  created_at       timestamptz not null default now()
);

create table enquiries (
  id                uuid primary key default gen_random_uuid(),
  enquiry_no        text not null unique,
  buyer_id          uuid not null references buyers(id),
  style_id          uuid references styles(id),
  style_name        text not null,
  category_code     text not null references garment_categories(code),
  quantity          int  not null check (quantity > 0),
  target_price_usd  numeric(10,2) check (target_price_usd is null or target_price_usd > 0),
  required_delivery date not null,
  destination_port  text not null default '',
  incoterm          text not null default 'FOB' check (incoterm in ('FOB','CIF','CFR','FCA','DDP','EXW')),
  gsm               int,
  fabric_desc       text not null default '',
  status            text not null default 'new' check (status in ('new','costing','quoted','won','lost','dropped')),
  source            text not null default 'manual' check (source in ('manual','crm')),
  crm_ref           text,
  received_on       date not null default current_date,
  owner_id          uuid references profiles(id),
  notes             text not null default '',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table enquiry_colours (
  id         uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references enquiries(id) on delete cascade,
  colour_id  uuid not null references colours(id),
  ratio_pct  numeric(5,2) not null check (ratio_pct > 0 and ratio_pct <= 100),
  unique (enquiry_id, colour_id)
);

create table enquiry_size_ratios (
  id         uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references enquiries(id) on delete cascade,
  size_code  text not null references sizes(code),
  ratio_pct  numeric(5,2) not null check (ratio_pct > 0 and ratio_pct <= 100),
  unique (enquiry_id, size_code)
);

create table costing_sheets (
  id                uuid primary key default gen_random_uuid(),
  enquiry_id        uuid not null references enquiries(id) on delete cascade,
  version           int  not null,
  category_code     text not null references garment_categories(code),
  quantity          int  not null check (quantity > 0),
  sam               numeric(6,2) not null check (sam > 0),
  efficiency        numeric(5,4) not null check (efficiency > 0 and efficiency <= 1),
  cost_per_minute_inr numeric(8,3) not null check (cost_per_minute_inr > 0),
  fx_rate           numeric(10,4) not null check (fx_rate > 0),
  overhead_pct      numeric(5,2) not null default 0,
  finance_pct       numeric(5,2) not null default 0,
  commission_pct    numeric(5,2) not null default 0,
  target_margin_pct numeric(5,2) not null default 15,
  direct_cost_inr   numeric(12,2) not null default 0,
  total_cost_inr    numeric(12,2) not null default 0,
  total_cost_usd    numeric(10,4) not null default 0,
  suggested_fob_usd numeric(10,2) not null default 0,
  notes             text not null default '',
  created_by        uuid references profiles(id),
  created_at        timestamptz not null default now(),
  unique (enquiry_id, version)
);

create table costing_components (
  id               uuid primary key default gen_random_uuid(),
  costing_sheet_id uuid not null references costing_sheets(id) on delete cascade,
  component_type   text not null check (component_type in ('fabric','trim','labour','wash_print','testing','packing','freight','other')),
  description      text not null,
  uom              text not null default 'pc',
  qty_per_pc       numeric(12,5) not null check (qty_per_pc >= 0),
  rate_inr         numeric(12,4) not null check (rate_inr >= 0),
  wastage_pct      numeric(5,2) not null default 0 check (wastage_pct >= 0 and wastage_pct < 100),
  amount_inr       numeric(12,4) not null default 0,
  basis            text not null default '',
  sort_order       int not null default 0
);

create table quotations (
  id                  uuid primary key default gen_random_uuid(),
  quote_no            text not null,
  revision_no         int  not null default 0,
  parent_quotation_id uuid references quotations(id),
  enquiry_id          uuid not null references enquiries(id),
  buyer_id            uuid not null references buyers(id),
  costing_sheet_id    uuid not null references costing_sheets(id),
  quantity            int  not null check (quantity > 0),
  fob_usd             numeric(10,2) not null check (fob_usd > 0),
  total_cost_usd      numeric(10,4) not null,
  margin_pct          numeric(6,2) not null,
  valid_until         date not null,
  status              text not null default 'draft' check (status in ('draft','pending_approval','approved','sent','accepted','rejected','superseded')),
  sent_on             date,
  notes               text not null default '',
  created_by          uuid references profiles(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (quote_no, revision_no)
);

create table negotiation_events (
  id           uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references quotations(id) on delete cascade,
  event_date   date not null default current_date,
  party        text not null check (party in ('buyer','orderwise')),
  event_type   text not null check (event_type in ('offer','counter_offer','target_price','accepted','rejected','note')),
  price_usd    numeric(10,2),
  quantity     int,
  delivery_date date,
  note         text not null default '',
  created_by   uuid references profiles(id),
  created_at   timestamptz not null default now()
);

-- THE central record.
create table sales_orders (
  id                uuid primary key default gen_random_uuid(),
  order_no          text not null unique,
  buyer_id          uuid not null references buyers(id),
  quotation_id      uuid references quotations(id),
  enquiry_id        uuid references enquiries(id),
  buyer_po_no       text not null,
  buyer_po_date     date not null,
  season            text not null default '',
  status            text not null default 'draft' check (status in ('draft','pending_approval','confirmed','in_production','shipped','closed','on_hold','cancelled')),
  version           int  not null default 1,
  incoterm          text not null default 'FOB',
  destination_port  text not null default '',
  ship_mode         text not null default 'sea' check (ship_mode in ('sea','air','sea_air')),
  order_date        date not null default current_date,
  ex_factory_date   date not null,
  delivery_date     date not null,
  payment_term_code text not null references payment_terms(code),
  primary_factory_id uuid references factories(id),
  total_qty         int not null default 0,
  total_value_usd   numeric(14,2) not null default 0,
  est_cost_usd      numeric(14,2) not null default 0,
  est_margin_pct    numeric(6,2),
  priority          text not null default 'normal' check (priority in ('low','normal','high')),
  remarks           text not null default '',
  cancelled_reason  text,
  is_sample_data    boolean not null default false,
  created_by        uuid references profiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (buyer_id, buyer_po_no),
  check (delivery_date >= ex_factory_date)
);

-- Per-style technical/commercial spec for this order (drives cost, consumption, SAM).
create table order_specs (
  id                 uuid primary key default gen_random_uuid(),
  sales_order_id     uuid not null references sales_orders(id) on delete cascade,
  style_id           uuid not null references styles(id),
  sam                numeric(6,2) not null check (sam > 0),
  gsm                int,
  fabric_desc        text not null default '',
  fabric_per_pc      numeric(10,5) not null check (fabric_per_pc > 0),  -- kg or m incl. wastage, base size
  fabric_uom         text not null check (fabric_uom in ('kg','m')),
  fabric_rate_inr    numeric(10,2) not null,
  trims_cost_inr     numeric(10,2) not null default 0,
  wash_print_inr     numeric(10,2) not null default 0,
  cm_cost_inr        numeric(10,2) not null default 0,   -- CM labour inside cost_per_pc (before overhead/finance)
  cost_per_pc_inr    numeric(10,2) not null,             -- full cost incl. overhead, finance, commission
  notes              text not null default '',
  unique (sales_order_id, style_id)
);

-- Colour × size matrix stored as structured variant rows.
create table sales_order_variants (
  id             uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references sales_orders(id) on delete cascade,
  style_id       uuid not null references styles(id),
  colour_id      uuid not null references colours(id),
  size_code      text not null references sizes(code),
  quantity       int  not null check (quantity >= 0),
  unit_price_usd numeric(10,2) not null check (unit_price_usd > 0),
  unique (sales_order_id, style_id, colour_id, size_code)
);

create table order_documents (
  id             uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references sales_orders(id) on delete cascade,
  doc_type       text not null check (doc_type in ('buyer_po','tech_pack','size_spec','lab_dip','approval','packing_list','other')),
  title          text not null,
  reference      text not null default '',
  revision       text not null default 'A',
  uploaded_by    uuid references profiles(id),
  uploaded_at    timestamptz not null default now()
);

create table order_amendments (
  id              uuid primary key default gen_random_uuid(),
  amendment_no    text not null unique,
  sales_order_id  uuid not null references sales_orders(id) on delete cascade,
  amendment_type  text not null check (amendment_type in ('quantity','delivery','colour_ratio','size_ratio','specification','price','cancellation','multiple')),
  reason          text not null,
  buyer_reference text not null default '',
  before_snapshot jsonb not null,
  after_snapshot  jsonb not null,
  impact          jsonb not null default '{}',
  status          text not null default 'pending_approval' check (status in ('pending_approval','approved','rejected')),
  requested_by    uuid references profiles(id),
  requested_at    timestamptz not null default now(),
  decided_by      uuid references profiles(id),
  decided_at      timestamptz,
  from_version    int not null,
  applied_version int
);

create table amendment_variant_changes (
  id           uuid primary key default gen_random_uuid(),
  amendment_id uuid not null references order_amendments(id) on delete cascade,
  style_id     uuid not null references styles(id),
  colour_id    uuid not null references colours(id),
  size_code    text not null references sizes(code),
  old_qty      int not null default 0,
  new_qty      int not null check (new_qty >= 0)
);

create table approval_rules (
  code          text primary key,
  entity_type   text not null check (entity_type in ('quotation','sales_order','amendment','allocation')),
  description   text not null,
  required_role text not null references roles(code),
  threshold     numeric,
  is_active     boolean not null default true
);

create table approvals (
  id            uuid primary key default gen_random_uuid(),
  entity_type   text not null check (entity_type in ('quotation','sales_order','amendment','allocation')),
  entity_id     uuid not null,
  rule_code     text not null references approval_rules(code),
  required_role text not null references roles(code),
  summary       text not null,
  status        text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  requested_by  uuid references profiles(id),
  requested_at  timestamptz not null default now(),
  decided_by    uuid references profiles(id),
  decided_at    timestamptz,
  comment       text not null default ''
);
create index approvals_entity_idx on approvals(entity_type, entity_id);
create index approvals_pending_idx on approvals(status, required_role);

-- Received from Finance (integration): invoice / payment references.
create table payment_references (
  id              uuid primary key default gen_random_uuid(),
  buyer_id        uuid not null references buyers(id),
  sales_order_id  uuid references sales_orders(id),
  invoice_no      text not null unique,
  invoice_date    date not null,
  due_date        date not null,
  amount_usd      numeric(14,2) not null check (amount_usd >= 0),
  paid_date       date,
  paid_amount_usd numeric(14,2) not null default 0,
  status          text not null check (status in ('open','paid','partial','overdue')),
  source_event_id uuid
);

create index so_buyer_idx on sales_orders(buyer_id);
create index sov_order_idx on sales_order_variants(sales_order_id);
create index enq_buyer_idx on enquiries(buyer_id);
create index quo_enquiry_idx on quotations(enquiry_id);
