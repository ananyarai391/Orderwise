-- ORDERWISE 0003 — decision support: capacity/material snapshots, feasibility, allocation

-- Received from PPC. One row per factory per ISO week (week_start = Monday).
create table factory_capacity_snapshots (
  id                uuid primary key default gen_random_uuid(),
  factory_id        uuid not null references factories(id) on delete cascade,
  week_start        date not null,
  available_minutes numeric(14,0) not null check (available_minutes >= 0),
  committed_minutes numeric(14,0) not null default 0 check (committed_minutes >= 0),
  as_of             timestamptz not null default now(),
  source_event_id   uuid,
  unique (factory_id, week_start)
);

-- Committed load per order per factory per week (from PPC); used to show which existing orders are displaced.
create table factory_commitments (
  id              uuid primary key default gen_random_uuid(),
  factory_id      uuid not null references factories(id) on delete cascade,
  sales_order_id  uuid references sales_orders(id) on delete cascade,
  external_ref    text,
  week_start      date not null,
  minutes         numeric(14,0) not null check (minutes >= 0),
  source_event_id uuid
);
create index fc_factory_week_idx on factory_commitments(factory_id, week_start);

-- Received from Inventory.
create table material_stock_snapshots (
  id              uuid primary key default gen_random_uuid(),
  material_id     uuid not null references materials(id) on delete cascade,
  factory_id      uuid references factories(id) on delete cascade,  -- stock location (factory store); null = central store
  on_hand         numeric(14,3) not null default 0,
  allocated       numeric(14,3) not null default 0,
  as_of           timestamptz not null default now(),
  source_event_id uuid
);

-- Received from Procurement.
create table procurement_status (
  id              uuid primary key default gen_random_uuid(),
  material_id     uuid not null references materials(id),
  sales_order_id  uuid references sales_orders(id) on delete set null,
  po_ref          text not null,
  quantity        numeric(14,3) not null check (quantity > 0),
  eta             date not null,
  status          text not null check (status in ('planned','ordered','in_transit','received','delayed')),
  updated_at      timestamptz not null default now(),
  source_event_id uuid
);

create table feasibility_assessments (
  id                     uuid primary key default gen_random_uuid(),
  sales_order_id         uuid references sales_orders(id) on delete cascade,
  enquiry_id             uuid references enquiries(id) on delete cascade,
  order_version          int,
  factory_id             uuid references factories(id),
  assessed_at            timestamptz not null default now(),
  assessed_by            uuid references profiles(id),
  inputs                 jsonb not null,
  checks                 jsonb not null,
  overall_status         text not null check (overall_status in ('pass','warn','fail')),
  recommendation         text not null check (recommendation in ('accept','accept_with_conditions','negotiate_delivery','split_order','allocate_other_factory','renegotiate_price_qty','reject')),
  recommendation_detail  jsonb not null,
  alternatives           jsonb not null default '[]',
  on_time_probability    numeric(5,4),
  earliest_feasible_date date,
  is_stale               boolean not null default false,
  decision               text check (decision in ('accepted','accepted_with_conditions','renegotiate','rejected')),
  decision_note          text,
  decided_by             uuid references profiles(id),
  decided_at             timestamptz,
  check (sales_order_id is not null or enquiry_id is not null)
);

create table allocation_runs (
  id             uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references sales_orders(id) on delete cascade,
  weights        jsonb not null,
  result         jsonb not null,
  recommended    jsonb not null,
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now()
);

create table order_allocations (
  id                uuid primary key default gen_random_uuid(),
  sales_order_id    uuid not null references sales_orders(id) on delete cascade,
  allocation_run_id uuid references allocation_runs(id) on delete set null,
  factory_id        uuid not null references factories(id),
  quantity          int  not null check (quantity > 0),
  sah               numeric(12,2) not null,
  est_cost_usd      numeric(14,2) not null default 0,
  score             numeric(6,2),
  score_breakdown   jsonb not null default '{}',
  is_recommended    boolean not null default true,
  status            text not null default 'proposed' check (status in ('proposed','pending_approval','confirmed','sent_to_ppc','superseded','rejected')),
  override_reason   text,
  created_by        uuid references profiles(id),
  created_at        timestamptz not null default now()
);
create index oa_order_idx on order_allocations(sales_order_id);
