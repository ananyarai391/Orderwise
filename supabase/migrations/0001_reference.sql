-- ORDERWISE 0001 — identity, reference data, provenance
-- Runs unchanged on Supabase (PostgreSQL 15+) and on PGlite (embedded PostgreSQL).

create table roles (
  code        text primary key,
  name        text not null,
  description text not null default ''
);

-- In Supabase, profiles.id equals auth.users.id (linked by trigger in 0007). In embedded mode they are demo users.
create table profiles (
  id          uuid primary key default gen_random_uuid(),
  full_name   text not null,
  email       text not null unique,
  title       text not null default '',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table user_roles (
  user_id   uuid not null references profiles(id) on delete cascade,
  role_code text not null references roles(code),
  primary key (user_id, role_code)
);

create table doc_sequences (
  prefix  text not null,
  year    int  not null,
  last_no int  not null default 0,
  primary key (prefix, year)
);

-- Provenance: every dataset / assumption the app relies on.
create table data_sources (
  id              text primary key,
  title           text not null,
  publisher       text not null default '',
  url             text,
  license         text,
  classification  text not null check (classification in ('real','research','calculated','assumption','simulated')),
  description     text not null default '',
  how_used        text not null default '',
  transformations jsonb not null default '[]',
  limitations     text not null default '',
  citation        text,
  retrieved_on    date
);

create table research_parameters (
  key            text primary key,
  label          text not null,
  value          numeric,
  unit           text not null default '',
  json_value     jsonb,
  classification text not null check (classification in ('real','research','calculated','simulated','assumption')),
  source_id      text references data_sources(id),
  note           text not null default ''
);

create table fx_rates (
  currency    text not null,
  inr_per_unit numeric(12,4) not null check (inr_per_unit > 0),
  as_of       date not null,
  source_note text not null default '',
  primary key (currency, as_of)
);

create table payment_terms (
  code        text primary key,
  name        text not null,
  method      text not null check (method in ('TT','LC','DP','DA','OA')),
  credit_days int  not null default 0 check (credit_days >= 0),
  advance_pct numeric(5,2) not null default 0 check (advance_pct between 0 and 100)
);

create table garment_categories (
  code               text primary key,
  name               text not null,
  fabric_type        text not null check (fabric_type in ('knit','woven')),
  sam_avg            numeric(6,2) not null check (sam_avg > 0),
  sam_min            numeric(6,2),
  sam_max            numeric(6,2),
  sam_source_id      text references data_sources(id),
  sam_note           text not null default '',
  default_gsm        int,
  -- knit: consumption geometry (cm); woven: metres per piece
  body_length_cm     numeric(6,1),
  half_chest_cm      numeric(6,1),
  sleeve_length_cm   numeric(6,1),
  half_bicep_cm      numeric(6,1),
  woven_m_per_pc     numeric(6,3),
  fabric_width_cm    numeric(6,1),
  wastage_pct        numeric(5,2) not null default 8,
  trims_cost_inr     numeric(10,2) not null default 0,
  wash_print_inr     numeric(10,2) not null default 0,
  fabric_rate_inr    numeric(10,2) not null,  -- per kg (knit) or per metre (woven)
  fabric_uom         text not null check (fabric_uom in ('kg','m'))
);

create table sizes (
  code            text primary key,
  label           text not null,
  sort_order      int  not null,
  grading_factor  numeric(5,3) not null default 1 check (grading_factor > 0)
);

create table colours (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  hex         text not null default '#999999',
  dye_class   text not null default 'medium' check (dye_class in ('light','medium','dark','special')),
  fabric_uplift_pct numeric(5,2) not null default 0
);

create table factories (
  id                     uuid primary key default gen_random_uuid(),
  code                   text not null unique,
  name                   text not null,
  location               text not null,
  cluster                text not null,
  sewing_lines           int  not null check (sewing_lines > 0),
  operators              int  not null check (operators > 0),
  shift_minutes          int  not null default 480,
  working_days_per_week  int  not null default 6,
  cost_per_minute_inr    numeric(8,3) not null check (cost_per_minute_inr > 0),
  efficiency_baseline    numeric(5,4) not null check (efficiency_baseline > 0 and efficiency_baseline <= 1),
  efficiency_source_note text not null default '',
  finishing_days         int  not null default 7,
  is_active              boolean not null default true
);

create table factory_capabilities (
  factory_id     uuid not null references factories(id) on delete cascade,
  category_code  text not null references garment_categories(code),
  efficiency     numeric(5,4) not null check (efficiency > 0 and efficiency <= 1),
  is_specialised boolean not null default false,
  primary key (factory_id, category_code)
);

create table materials (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique,
  name           text not null,
  material_type  text not null check (material_type in ('fabric','trim')),
  category_code  text references garment_categories(code),
  colour_id      uuid references colours(id),
  uom            text not null,
  std_rate_inr   numeric(10,2) not null default 0,
  lead_days      int not null default 21
);

create table departments (
  code   text primary key,
  name   text not null,
  module text not null
);
