-- ORDERWISE 0004 — milestones, risks, escalations, integration layer, audit

create table milestone_types (
  code         text primary key,
  name         text not null,
  seq          int  not null unique,
  owner_dept   text not null references departments(code),
  -- planned date = ex_factory_date - days_before_ex_factory (negative = after ex-factory)
  days_before_ex_factory int not null,
  description  text not null default ''
);

create table order_milestones (
  id              uuid primary key default gen_random_uuid(),
  sales_order_id  uuid not null references sales_orders(id) on delete cascade,
  milestone_code  text not null references milestone_types(code),
  planned_date    date not null,
  forecast_date   date,
  actual_date     date,
  progress_pct    numeric(5,2) not null default 0 check (progress_pct between 0 and 100),
  status          text not null default 'pending' check (status in ('pending','in_progress','done','delayed','cancelled')),
  source          text not null default 'planned' check (source in ('planned','integration','manual')),
  source_event_id uuid,
  notes           text not null default '',
  updated_at      timestamptz not null default now(),
  unique (sales_order_id, milestone_code)
);

create table risks (
  id             uuid primary key default gen_random_uuid(),
  risk_no        text not null unique,
  sales_order_id uuid not null references sales_orders(id) on delete cascade,
  category       text not null check (category in ('material','capacity','production','quality','logistics','credit','buyer_change','other')),
  title          text not null,
  description    text not null default '',
  probability    numeric(4,3) check (probability between 0 and 1),
  impact_days    int,
  impact_value_usd numeric(14,2),
  severity       text not null check (severity in ('low','medium','high','critical')),
  status         text not null default 'open' check (status in ('open','mitigating','closed')),
  detected_by    text not null default 'user' check (detected_by in ('rule','user','integration')),
  rule_code      text,
  raised_by      uuid references profiles(id),
  created_at     timestamptz not null default now(),
  closed_at      timestamptz,
  closure_note   text
);
create index risks_order_idx on risks(sales_order_id);

create table risk_mitigations (
  id         uuid primary key default gen_random_uuid(),
  risk_id    uuid not null references risks(id) on delete cascade,
  action     text not null,
  owner_name text not null,
  due_date   date,
  status     text not null default 'open' check (status in ('open','done')),
  created_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

create table integration_sources (
  code          text primary key references departments(code),
  name          text not null,
  endpoint      text not null,
  is_simulated  boolean not null default true,
  provides      text not null default '',
  last_sync_at  timestamptz,
  last_status   text not null default 'never' check (last_status in ('never','ok','partial','failed'))
);

create table sync_runs (
  id           uuid primary key default gen_random_uuid(),
  source_code  text not null references integration_sources(code),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  events_count int not null default 0,
  failed_count int not null default 0,
  status       text not null default 'running' check (status in ('running','ok','partial','failed')),
  triggered_by uuid references profiles(id)
);

create table integration_events (
  id               uuid primary key default gen_random_uuid(),
  source_code      text not null references integration_sources(code),
  direction        text not null check (direction in ('inbound','outbound')),
  event_type       text not null,
  entity_type      text,
  entity_ref       text,
  source_reference text not null,
  payload          jsonb not null,
  occurred_at      timestamptz not null,
  received_at      timestamptz not null default now(),
  processed_at     timestamptz,
  sync_status      text not null check (sync_status in ('received','applied','failed','stale','sent','acknowledged')),
  error            text,
  is_simulated     boolean not null default true,
  sync_run_id      uuid references sync_runs(id)
);
create index ie_source_idx on integration_events(source_code, received_at desc);

create table escalations (
  id                       uuid primary key default gen_random_uuid(),
  esc_no                   text not null unique,
  risk_id                  uuid references risks(id) on delete set null,
  sales_order_id           uuid not null references sales_orders(id) on delete cascade,
  to_department            text not null references departments(code),
  owner_name               text not null,
  severity                 text not null check (severity in ('low','medium','high','critical')),
  reason                   text not null,
  requested_action         text not null default '',
  expected_resolution_date date not null,
  status                   text not null default 'raised' check (status in ('raised','sent','acknowledged','in_progress','resolved')),
  raised_by                uuid references profiles(id),
  raised_at                timestamptz not null default now(),
  sent_at                  timestamptz,
  acknowledged_at          timestamptz,
  in_progress_at           timestamptz,
  resolved_at              timestamptz,
  resolution_note          text,
  outbound_event_id        uuid references integration_events(id)
);

create table escalation_messages (
  id              uuid primary key default gen_random_uuid(),
  escalation_id   uuid not null references escalations(id) on delete cascade,
  direction       text not null check (direction in ('sales_to_dept','dept_to_sales','system')),
  author_name     text not null,
  department_code text references departments(code),
  body            text not null,
  status_change   text,
  event_id        uuid references integration_events(id),
  created_at      timestamptz not null default now()
);

create table department_notifications (
  id              uuid primary key default gen_random_uuid(),
  department_code text not null references departments(code),
  entity_type     text not null,
  entity_id       uuid not null,
  title           text not null,
  body            text not null default '',
  status          text not null default 'unread' check (status in ('unread','read')),
  created_at      timestamptz not null default now()
);

create table audit_logs (
  id             bigint generated always as identity primary key,
  table_name     text not null,
  row_id         text,
  action         text not null,
  changed_fields text[],
  old_data       jsonb,
  new_data       jsonb,
  actor_id       uuid,
  actor_name     text,
  context        text,
  at             timestamptz not null default now()
);
create index audit_row_idx on audit_logs(table_name, row_id);
create index audit_at_idx on audit_logs(at desc);
