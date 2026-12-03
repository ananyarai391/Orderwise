/**
 * Role-based access control: every role tested with its own demo account against the real database
 * (action-level checks in business functions, record-level triggers, row-level security on reads, audit protection).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { PgliteDb } from '@/db/pglite';
import { addDays, todayIso } from '@/domain/dates';
import { openTestDb } from './helpers';

let db: PgliteDb;
let users: Record<string, string> = {};
const as = (k: string) => db.setUser(users[k]);
const one = async <T = any,>(sql: string, p: unknown[] = []) => (await db.raw<T>(sql, p))[0];
const perms = async (k: string) => { await as(k); return new Set((await db.select<any>('v_my_permissions')).map((r) => r.permission_code)); };

beforeAll(async () => {
  ({ db, users } = await openTestDb());
});

describe('roles and navigation permissions', () => {
  it('each demo account has the expected page access', async () => {
    const exec = await perms('priya');
    expect(exec.has('orders.create') && exec.has('enquiries.create') && exec.has('control_tower.view')).toBe(true);
    expect(exec.has('approvals.approve') || exec.has('audit.view') || exec.has('users.manage') || exec.has('reports.view')).toBe(false);
    const mgr = await perms('kavita');
    expect(mgr.has('approvals.approve') && mgr.has('feasibility.override') && mgr.has('allocation.override') && mgr.has('reports.view')).toBe(true);
    expect(mgr.has('users.manage')).toBe(false);
    const adm = await perms('vikram');
    expect(adm.has('users.manage') && adm.has('audit.view') && adm.has('integrations.view') && adm.has('buyers.edit')).toBe(true);
    expect(adm.has('orders.create') || adm.has('approvals.approve')).toBe(false);
    const ppc = await perms('anita');
    expect([...ppc].sort()).toEqual(['control_tower.view', 'escalations.respond', 'escalations.view', 'milestones.production', 'orders.view', 'risks.resolve']);
    const fin = await perms('meera');
    expect(fin.has('credit.edit') && fin.has('orders.view_commercial') && fin.has('escalations.respond')).toBe(true);
    expect(fin.has('orders.edit') || fin.has('milestones.edit') || fin.has('milestones.production') || fin.has('approvals.approve')).toBe(false);
  });
});

describe('Sales Executive', () => {
  it('cannot approve, and cannot change orders that are not assigned to them', async () => {
    await as('priya');
    const pending = await one<any>(`select id from approvals where status = 'pending' and required_role = 'sales_manager' limit 1`);
    await expect(db.rpc('decide_approval', { approval_id: pending.id, decision: 'approved', comment: 'x' })).rejects.toThrow(/Requires sales_manager|Not permitted/);
    const other = await one<any>(`select so.id from sales_orders so join buyers b on b.id = so.buyer_id
      where so.status = 'confirmed' and so.created_by <> $1 and b.account_manager_id <> $1
        and not exists (select 1 from order_amendments a where a.sales_order_id = so.id and a.status = 'pending_approval') limit 1`, [users.priya]);
    await expect(db.rpc('request_amendment', { sales_order_id: other.id, amendment_type: 'delivery', reason: 'x', changes: { ex_factory_date: addDays(todayIso(), 120) } }))
      .rejects.toThrow(/assigned to you/);
    const own = await one<any>(`select so.id from sales_orders so join buyers b on b.id = so.buyer_id
      where so.status = 'confirmed' and b.account_manager_id = $1
        and not exists (select 1 from order_amendments a where a.sales_order_id = so.id and a.status = 'pending_approval') limit 1`, [users.priya]);
    const am = await db.rpc<any>('request_amendment', { sales_order_id: own.id, amendment_type: 'delivery', reason: 'Buyer moved DC date', changes: { ex_factory_date: addDays(todayIso(), 120) } });
    expect(am.status).toBe('pending_approval');
  });
  it('cannot decide against the feasibility recommendation; a Sales Manager can', async () => {
    const so = await one<any>(`select id from sales_orders where status = 'confirmed' limit 1`);
    await as('kavita');
    const f = await db.rpc<any>('save_feasibility_assessment', { sales_order_id: so.id, inputs: {}, checks: [], overall_status: 'pass', recommendation: 'accept', recommendation_detail: { reasons: [] } });
    await as('priya');
    await expect(db.rpc('record_feasibility_decision', { id: f.id, decision: 'rejected', note: 'No' })).rejects.toThrow(/requires a Sales Manager/);
    await as('kavita');
    await db.rpc('record_feasibility_decision', { id: f.id, decision: 'rejected', note: 'Buyer history of late LC — overriding' });
  });
  it('a manager cannot approve an order they created themselves', async () => {
    await as('kavita');
    const buyer = await one<any>(`select id from buyers where code = 'KST'`);
    const style = await one<any>(`select id from styles where buyer_id = $1 limit 1`, [buyer.id]);
    const col = await one<any>(`select id from colours limit 1`);
    const r = await db.rpc<any>('save_sales_order', {
      buyer_id: buyer.id, buyer_po_no: 'KST-RBAC-1', ex_factory_date: addDays(todayIso(), 100), delivery_date: addDays(todayIso(), 130),
      specs: [{ style_id: style.id, sam: 8, fabric_per_pc: 0.2, fabric_uom: 'kg', fabric_rate_inr: 420, trims_cost_inr: 20, cm_cost_inr: 60, cost_per_pc_inr: 200 }],
      variants: [{ style_id: style.id, colour_id: col.id, size_code: 'M', quantity: 1000, unit_price_usd: 3.2 }],
    });
    await db.rpc('submit_sales_order', { id: r.id });
    const a = await one<any>(`select id from approvals where entity_id = $1 and rule_code = 'SO_ACCEPT'`, [r.id]);
    await as('rohan');
    const a2 = await one<any>(`select id from approvals where entity_id = $1 and rule_code = 'SO_ACCEPT'`, [r.id]);
    expect(a2.id).toBe(a.id);
    await as('kavita');
    await expect(db.rpc('decide_approval', { approval_id: a.id, decision: 'approved', comment: 'ok' })).rejects.toThrow(/your own request|own approval request|order you created/);
    await as('rohan');
    await db.rpc('decide_approval', { approval_id: a.id, decision: 'approved', comment: 'ok' });
    // a draft can be deleted by its creator; a submitted order cannot
    await as('kavita');
    await expect(db.rpc('delete_draft_order', { id: r.id })).rejects.toThrow(/Only draft/);
  });
});

describe('Sales Manager', () => {
  it('overrides an allocation directly with a recorded reason', async () => {
    await as('kavita');
    const so = await one<any>(`select id, total_qty from sales_orders where status = 'confirmed' limit 1`);
    const f = await one<any>(`select id from factories where code = 'NOI'`);
    const f2 = await one<any>(`select id from factories where code = 'TPR'`);
    const r = await db.rpc<any>('save_allocation', {
      sales_order_id: so.id, weights: {}, result: {}, recommended: [{ factory_id: f2.id, quantity: so.total_qty }],
      selected: [{ factory_id: f.id, quantity: so.total_qty, sah: 100 }], override_reason: 'Buyer-nominated factory audit',
    });
    expect(r.applied_directly).toBe(true);
    expect(r.status).toBe('sent_to_ppc');
    const a = await one<any>(`select override_reason, is_recommended from order_allocations where allocation_run_id = $1`, [r.run_id]);
    expect(a.override_reason).toBe('Buyer-nominated factory audit');
    expect(a.is_recommended).toBe(false);
  });
});

describe('PPC / Production user', () => {
  it('sees only assigned orders and no commercial pre-order data', async () => {
    await as('anita');
    const visible = await db.select<any>('sales_orders', { columns: 'id,status' });
    const all = await db.raw<any>(`select id from sales_orders`);
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThan(all.length);
    expect(visible.every((o) => !['draft', 'pending_approval'].includes(o.status))).toBe(true);
    expect(await db.select('quotations')).toHaveLength(0);
    expect(await db.select('buyer_credit_snapshots')).toHaveLength(0);
    expect(await db.select('audit_logs')).toHaveLength(0);
  });
  it('cannot change commercial terms, buyers or quotations', async () => {
    await as('anita');
    const so = await one<any>(`select id, buyer_id, buyer_po_no, ex_factory_date, delivery_date from sales_orders where status = 'in_production' limit 1`);
    await expect(db.rpc('request_amendment', { sales_order_id: so.id, amendment_type: 'price', reason: 'x', changes: { unit_price_usd: 1 } })).rejects.toThrow(/Not permitted/);
    await expect(db.rpc('upsert_buyer', { id: so.buyer_id, name: 'X' })).rejects.toThrow(/Not permitted/);
    await expect(db.rpc('set_order_hold', { id: so.id, hold: true, note: 'x' })).rejects.toThrow(/Requires one of roles|Not permitted/);
  });
  it('submits revised production completion estimates, but not commercial milestones', async () => {
    await as('anita');
    const m = await one<any>(`select m.id from order_milestones m join sales_orders so on so.id = m.sales_order_id
      where so.status = 'in_production' and m.milestone_code = 'production' and m.actual_date is null limit 1`);
    await db.rpc('update_milestone', { id: m.id, forecast_date: addDays(todayIso(), 9), progress_pct: 70, notes: 'Two lines added' });
    expect((await one<any>('select forecast_date, source from order_milestones where id = $1', [m.id])).forecast_date).toBe(addDays(todayIso(), 9));
    const conf = await one<any>(`select m.id from order_milestones m join sales_orders so on so.id = m.sales_order_id
      where so.status = 'in_production' and m.milestone_code = 'order_confirmation' limit 1`);
    await expect(db.rpc('update_milestone', { id: conf.id, notes: 'x' })).rejects.toThrow(/cannot update this milestone/);
  });
});

describe('Finance user', () => {
  it('updates credit and payments but cannot touch production data or quantities', async () => {
    await as('meera');
    const b = await one<any>(`select id from buyers where code = 'HLC'`);
    await db.rpc('update_buyer_credit', { buyer_id: b.id, credit_limit_usd: 650000, credit_status: 'watch', note: 'LC discrepancies on last 2 shipments' });
    expect((await one<any>(`select credit_status, credit_limit_usd from v_buyer_summary where id = $1`, [b.id])).credit_limit_usd).toBe(700000);
    expect((await one<any>(`select credit_limit_usd from buyer_credit_snapshots where buyer_id = $1 order by as_of desc limit 1`, [b.id])).credit_limit_usd).toBe(650000);
    const inv = await one<any>(`select id, amount_usd from payment_references where status in ('open','overdue') limit 1`);
    await db.rpc('update_payment_status', { id: inv.id, paid_date: todayIso(), paid_amount_usd: inv.amount_usd });
    expect((await one<any>('select status from payment_references where id = $1', [inv.id])).status).toBe('paid');
    const m = await one<any>(`select id from order_milestones where milestone_code = 'production' and actual_date is null limit 1`);
    await expect(db.rpc('update_milestone', { id: m.id, progress_pct: 99 })).rejects.toThrow(/Not permitted/);
    const so = await one<any>(`select id from sales_orders where status = 'confirmed' limit 1`);
    await expect(db.rpc('request_amendment', { sales_order_id: so.id, amendment_type: 'quantity', reason: 'x', changes: {} })).rejects.toThrow(/Not permitted/);
  });
});

describe('cross-module escalations', () => {
  it('Sales raises; only the receiving department responds; Finance cannot answer for Production', async () => {
    await as('priya');
    const so = await one<any>(`select id from sales_orders where status = 'in_production' limit 1`);
    const e = await db.rpc<any>('raise_escalation', { sales_order_id: so.id, to_department: 'PROD', owner_name: 'Production', severity: 'high', reason: 'Output behind plan', expected_resolution_date: addDays(todayIso(), 3) });
    await as('meera');
    await expect(db.rpc('escalation_update', { id: e.id, status: 'acknowledged', body: 'ok' })).rejects.toThrow(/neither Sales nor the receiving department/);
    expect(await db.select('escalations', { filters: [['id', 'eq', e.id]] })).toHaveLength(0); // Finance cannot even see it
    await as('manoj');
    const r = await db.rpc<any>('escalation_update', { id: e.id, status: 'acknowledged', body: 'Adding Saturday shift', expected_resolution_date: addDays(todayIso(), 5) });
    expect(r.side).toBe('department');
    const esc = await one<any>('select status, expected_resolution_date, owner_name from escalations where id = $1', [e.id]);
    expect(esc.status).toBe('acknowledged');
    expect(esc.owner_name).toContain('Manoj Kumar');
    await as('priya');
    await expect(db.rpc('escalation_update', { id: e.id, status: 'resolved', body: 'done' })).rejects.toThrow(/receiving department/);
  });
});

describe('administration and audit', () => {
  it('admin manages users and role permissions, with lock-out protection', async () => {
    await as('vikram');
    const u = await db.rpc<any>('admin_save_user', { full_name: 'Neha Verma', email: 'neha.verma@orderwise.demo', title: 'Sales Executive', roles: ['merchandiser'] });
    expect((await one<any>('select role_code from user_roles where user_id = $1', [u.id])).role_code).toBe('merchandiser');
    await expect(db.rpc('admin_save_user', { id: users.vikram, full_name: 'Vikram Das', email: 'vikram.das@orderwise.demo', roles: ['finance'] })).rejects.toThrow(/own administrator/);
    await expect(db.rpc('admin_set_role_permissions', { role_code: 'admin', permissions: ['audit.view'] })).rejects.toThrow(/must keep/);
    await db.rpc('admin_set_role_permissions', { role_code: 'finance', permissions: ['dashboard.view', 'credit.view', 'credit.edit', 'orders.view', 'orders.view_all', 'orders.view_commercial', 'escalations.view', 'escalations.respond'] });
    expect((await perms('meera')).has('reports.view')).toBe(false);
    await as('priya');
    await expect(db.rpc('admin_save_user', { full_name: 'X', email: 'x@y.z', roles: ['admin'] })).rejects.toThrow(/Not permitted/);
  });
  it('audit records carry user and role, are visible only to auditors and cannot be modified', async () => {
    const row = await one<any>(`select actor_name, actor_role from audit_logs where context like '%decide_approval%' and actor_name is not null limit 1`);
    expect(row.actor_role).toMatch(/Head of Sales|Sales Manager/);
    await as('priya');
    expect(await db.select('audit_logs', { limit: 5 })).toHaveLength(0);
    await as('vikram');
    expect((await db.select('audit_logs', { limit: 5 })).length).toBeGreaterThan(0);
    // the audit screen reads v_audit, which must expose the role as well
    const viewRows = await db.select<any>('v_audit', { filters: [['context', 'ilike', '%decide_approval%']], limit: 5 });
    expect(viewRows.length).toBeGreaterThan(0);
    expect(viewRows.every((r) => !r.actor_name || /Head of Sales|Sales Manager|Sales Executive/.test(r.actor_role))).toBe(true);
    await expect(db.raw(`update audit_logs set actor_name = 'x' where id = (select min(id) from audit_logs)`)).rejects.toThrow(/cannot be modified/);
    await expect(db.raw(`delete from audit_logs`)).rejects.toThrow(/cannot be modified/);
  });
  it('integration health and event logs are administrator-only', async () => {
    await as('kavita');
    expect(await db.select('integration_events', { limit: 3 })).toHaveLength(0);
    await expect(db.rpc('start_sync_run', { source_code: 'PPC' })).rejects.toThrow(/Not permitted/);
    await as('vikram');
    expect((await db.select('integration_events', { limit: 3 })).length).toBeGreaterThan(0);
    expect((await db.rpc<any>('start_sync_run', { source_code: 'PPC' })).id).toBeTruthy();
  });
});
