import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { KeyRound, Plus, RotateCcw, Save, Settings2, ShieldCheck, UserCog, UserPlus } from 'lucide-react';
import { useAction, useRows } from '@/app/hooks';
import { useSession, ROLE_LABEL } from '@/app/session';
import { initials } from '@/app/Layout';
import { DataTable } from '@/components/DataTable';
import { Field, Modal, Notice, PageHeader, Panel, Pill, StatusPill, Tabs } from '@/components/ui';

type T = 'users' | 'roles' | 'settings';
const ROLE_ORDER = ['merchandiser', 'sales_manager', 'head_of_sales', 'admin', 'ppc_production', 'finance'];

export function UsersAndRoles() {
  const [tab, setTab] = useState<T>('users');
  return (
    <>
      <PageHeader title="Users & roles" subtitle="Manage user accounts, what each role may see and do, and the approval and planning settings. Every change is recorded in the audit log." />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'users', label: 'Users', icon: <UserCog size={14} /> },
        { key: 'roles', label: 'Roles & permissions', icon: <KeyRound size={14} /> },
        { key: 'settings', label: 'Settings', icon: <Settings2 size={14} /> },
      ]} />
      {tab === 'users' && <UsersTab />}
      {tab === 'roles' && <RolesTab />}
      {tab === 'settings' && <SettingsTab />}
    </>
  );
}

function UsersTab() {
  const { refreshPerms, user: me } = useSession();
  const { rows: profiles, loading } = useRows<any>('profiles', { order: [['full_name', 'asc']] });
  const { rows: userRoles } = useRows<any>('user_roles');
  const { rows: roles } = useRows<any>('roles');
  const [edit, setEdit] = useState<any | null>(null);
  const { run, busy } = useAction();
  const rows = profiles.map((p) => ({ ...p, roles: userRoles.filter((r) => r.user_id === p.id).map((r) => r.role_code) }));
  const save = async () => {
    const r = await run('admin_save_user', { id: edit.id ?? '', full_name: edit.full_name, email: edit.email, title: edit.title, is_active: edit.is_active, roles: edit.roles }, edit.id ? 'User updated' : 'User created');
    if (r) { setEdit(null); await refreshPerms(); }
  };
  const errs: Record<string, string> = {};
  if (edit) {
    if (!String(edit.full_name ?? '').trim()) errs.name = 'Name is required';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(edit.email ?? '')) errs.email = 'Enter a valid email';
    if (!edit.roles?.length) errs.roles = 'Assign at least one role';
  }
  return (
    <>
      <DataTable rows={rows} loading={loading} csvName="users" title="User accounts" onRowClick={(r) => setEdit({ ...r })}
        toolbar={<button className="btn-primary btn-sm" onClick={() => setEdit({ full_name: '', email: '', title: '', is_active: true, roles: ['merchandiser'] })}><UserPlus size={13} />New user</button>}
        filters={[
          { key: 'role', label: 'Role', options: ROLE_ORDER.map((r) => ({ value: r, label: ROLE_LABEL[r] })), match: (r, v) => r.roles.includes(v) },
          { key: 'st', label: 'Status', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }], match: (r, v) => (v === 'active') === r.is_active },
        ]}
        rowActions={[{ label: 'Edit user', icon: <UserCog size={14} />, onClick: (r) => setEdit({ ...r }) }]}
        columns={[
          { key: 'full_name', label: 'Name', render: (r) => <div className="flex items-center gap-2.5"><span className="grid h-8 w-8 place-items-center rounded-full bg-brand-800 text-[11px] font-semibold text-white">{initials(r.full_name)}</span><div><div className="font-medium">{r.full_name}{r.id === me?.id && <span className="ml-1.5 text-[11px] text-mute">(you)</span>}</div><div className="text-[11.5px] text-mute">{r.title}</div></div></div> },
          { key: 'email', label: 'Email', render: (r) => <span className="text-[12.5px]">{r.email}</span> },
          { key: 'roles', label: 'Roles', value: (r) => r.roles.join(','), render: (r) => <div className="flex flex-wrap gap-1">{r.roles.map((x: string) => <Pill key={x} tone="accent">{ROLE_LABEL[x] ?? x}</Pill>)}</div> },
          { key: 'is_active', label: 'Status', render: (r) => <StatusPill status={r.is_active ? 'active' : 'inactive'} /> },
        ]} />
      <Modal open={!!edit} title={edit?.id ? `Edit ${edit.full_name}` : 'New user'} onClose={() => setEdit(null)}
        footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy || Object.keys(errs).length > 0} onClick={save}><Save size={14} />Save user</button></>}>
        {edit && <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Full name" error={errs.name}><input className="input" value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></Field>
            <Field label="Job title"><input className="input" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
            <Field label="Email" error={errs.email} className="col-span-2"><input className="input" type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
          </div>
          <div>
            <span className="label">Roles</span>
            <div className="divide-y divide-mute-100 rounded-lg border border-mute-200">
              {[...roles].sort((a, b) => ROLE_ORDER.indexOf(a.code) - ROLE_ORDER.indexOf(b.code)).map((r) => (
                <label key={r.code} className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-canvas-50">
                  <input type="checkbox" className="mt-0.5" checked={edit.roles.includes(r.code)} onChange={(e) => setEdit({ ...edit, roles: e.target.checked ? [...edit.roles, r.code] : edit.roles.filter((x: string) => x !== r.code) })} />
                  <span><span className="block text-[13px] font-medium">{r.name}</span><span className="block text-[11.5px] text-mute">{r.description}</span></span>
                </label>
              ))}
            </div>
            {errs.roles && <div className="mt-1 text-[11.5px] text-bad">{errs.roles}</div>}
          </div>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />Account active</label>
          {edit.id === me?.id && <Notice tone="warn">You cannot deactivate yourself or remove your own administrator role.</Notice>}
        </div>}
      </Modal>
    </>
  );
}

function RolesTab() {
  const { refreshPerms } = useSession();
  const { rows: roles } = useRows<any>('roles');
  const { rows: perms } = useRows<any>('permissions', { order: [['sort', 'asc']] });
  const { rows: rp } = useRows<any>('role_permissions');
  const { rows: userRoles } = useRows<any>('user_roles');
  const { run, busy } = useAction();
  const [draft, setDraft] = useState<Record<string, Set<string>>>({});
  useEffect(() => {
    const d: Record<string, Set<string>> = {};
    for (const r of roles) d[r.code] = new Set(rp.filter((x) => x.role_code === r.code).map((x) => x.permission_code));
    setDraft(d);
  }, [roles, rp]);
  const ordered = [...roles].sort((a, b) => ROLE_ORDER.indexOf(a.code) - ROLE_ORDER.indexOf(b.code));
  const groups = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const p of perms) m.set(p.resource, [...(m.get(p.resource) ?? []), p]);
    return [...m.entries()];
  }, [perms]);
  const changed = ordered.filter((r) => {
    const orig = new Set(rp.filter((x) => x.role_code === r.code).map((x) => x.permission_code));
    const d = draft[r.code] ?? new Set();
    return orig.size !== d.size || [...d].some((x) => !orig.has(x));
  });
  const toggle = (role: string, perm: string) => setDraft((d) => { const s = new Set(d[role]); if (s.has(perm)) s.delete(perm); else s.add(perm); return { ...d, [role]: s }; });
  const save = async () => {
    for (const r of changed) await run('admin_set_role_permissions', { role_code: r.code, permissions: [...(draft[r.code] ?? [])] }, `${r.name} permissions saved`);
    await refreshPerms();
  };
  return (
    <Panel icon={<ShieldCheck size={16} />} title="Permission matrix" note="Page-level (view) and action-level (create, edit, delete, approve, reject, override, export) permissions per role. Enforced by the database, not only by hiding buttons." bodyClass="p-0"
      actions={<>{changed.length > 0 && <span className="text-[12px] text-warn">{changed.length} role(s) changed</span>}
        <button className="btn-ghost btn-sm" disabled={!changed.length} onClick={() => { const d: Record<string, Set<string>> = {}; for (const r of roles) d[r.code] = new Set(rp.filter((x) => x.role_code === r.code).map((x) => x.permission_code)); setDraft(d); }}><RotateCcw size={13} />Discard</button>
        <button className="btn-primary btn-sm" disabled={busy || !changed.length} onClick={save}><Save size={13} />Save changes</button></>}>
      <div className="max-h-[calc(100vh-300px)] overflow-auto">
        <table className="tbl">
          <thead><tr><th className="min-w-[280px]">Permission</th>{ordered.map((r) => <th key={r.code} className="text-center normal-case"><div className="text-[11.5px] font-semibold text-ink">{r.name}</div><div className="text-[10.5px] font-normal text-mute">{userRoles.filter((u) => u.role_code === r.code).length} user(s)</div></th>)}</tr></thead>
          <tbody>
            {groups.map(([resource, list]) => (
              <FragmentRows key={resource} resource={resource} list={list} roles={ordered} draft={draft} toggle={toggle} />
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function FragmentRows({ resource, list, roles, draft, toggle }: { resource: string; list: any[]; roles: any[]; draft: Record<string, Set<string>>; toggle: (r: string, p: string) => void }) {
  return (
    <>
      <tr><td colSpan={roles.length + 1} className="bg-canvas-50 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-mute">{resource}</td></tr>
      {list.map((p) => (
        <tr key={p.code}>
          <td><div className="text-[13px]">{p.label}</div><div className="num text-[11px] text-mute">{p.code} · {p.action}</div></td>
          {roles.map((r) => (
            <td key={r.code} className="text-center">
              <input type="checkbox" aria-label={`${r.name}: ${p.label}`} className={clsx('h-4 w-4 accent-[#0E6E86]', r.code === 'admin' && p.code === 'users.manage' && 'cursor-not-allowed opacity-60')}
                disabled={r.code === 'admin' && p.code === 'users.manage'} checked={draft[r.code]?.has(p.code) ?? false} onChange={() => toggle(r.code, p.code)} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function SettingsTab() {
  const { rows: rules } = useRows<any>('approval_rules', { order: [['code', 'asc']] });
  const { rows: params } = useRows<any>('research_parameters', { order: [['key', 'asc']] });
  const { rows: roles } = useRows<any>('roles');
  const { run, busy } = useAction();
  const [ruleEdits, setRuleEdits] = useState<Record<string, { threshold: string; is_active: boolean }>>({});
  const [paramEdits, setParamEdits] = useState<Record<string, string>>({});
  const settings = params.filter((p) => /^(policy|costing)\./.test(p.key) && p.value !== null);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel icon={<ShieldCheck size={16} />} title="Approval rules" note="Thresholds and who must approve" bodyClass="p-0 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Rule</th><th>Approver</th><th className="text-right">Threshold</th><th className="text-center">Active</th><th /></tr></thead>
          <tbody>{rules.map((r) => {
            const e = ruleEdits[r.code] ?? { threshold: r.threshold === null ? '' : String(r.threshold), is_active: r.is_active };
            const dirty = e.threshold !== (r.threshold === null ? '' : String(r.threshold)) || e.is_active !== r.is_active;
            return (
              <tr key={r.code}>
                <td><div className="text-[13px]">{r.description}</div><div className="num text-[11px] text-mute">{r.code}</div></td>
                <td className="text-[12.5px]">{roles.find((x) => x.code === r.required_role)?.name ?? r.required_role}</td>
                <td className="text-right">{r.threshold === null ? <span className="text-mute">—</span> : <input className="input num h-7 w-28 text-right" type="number" value={e.threshold} onChange={(x) => setRuleEdits({ ...ruleEdits, [r.code]: { ...e, threshold: x.target.value } })} aria-label={`${r.code} threshold`} />}</td>
                <td className="text-center"><input type="checkbox" className="h-4 w-4 accent-[#0E6E86]" checked={e.is_active} onChange={(x) => setRuleEdits({ ...ruleEdits, [r.code]: { ...e, is_active: x.target.checked } })} aria-label={`${r.code} active`} /></td>
                <td><button className="btn-secondary btn-sm" disabled={busy || !dirty} onClick={async () => { if (await run('admin_update_setting', { kind: 'approval_rule', code: r.code, threshold: e.threshold, is_active: e.is_active }, 'Approval rule saved')) setRuleEdits((x) => { const n = { ...x }; delete n[r.code]; return n; }); }}>Save</button></td>
              </tr>
            );
          })}</tbody>
        </table>
      </Panel>
      <Panel icon={<Settings2 size={16} />} title="Planning & costing settings" note="Used by costing, feasibility and allocation" bodyClass="p-0 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Setting</th><th className="text-right">Value</th><th>Unit</th><th /></tr></thead>
          <tbody>{settings.map((p) => {
            const v = paramEdits[p.key] ?? String(p.value);
            return (
              <tr key={p.key}>
                <td><div className="text-[13px]">{p.label}</div><div className="num text-[11px] text-mute">{p.key}</div></td>
                <td className="text-right"><input className="input num h-7 w-28 text-right" type="number" step="any" value={v} onChange={(x) => setParamEdits({ ...paramEdits, [p.key]: x.target.value })} aria-label={p.label} /></td>
                <td className="text-[12px] text-mute">{p.unit}</td>
                <td><button className="btn-secondary btn-sm" disabled={busy || v === String(p.value) || v === ''} onClick={async () => { if (await run('admin_update_setting', { kind: 'parameter', key: p.key, value: v }, 'Setting saved')) setParamEdits((x) => { const n = { ...x }; delete n[p.key]; return n; }); }}>Save</button></td>
              </tr>
            );
          })}</tbody>
        </table>
      </Panel>
      <Notice className="xl:col-span-2"><span className="inline-flex items-center gap-1"><Plus size={13} />Margin floor settings and the quotation approval thresholds are kept in step automatically.</span></Notice>
    </div>
  );
}
