/**
 * Builds the inputs for the decision engines from the database (same for embedded and Supabase modes).
 */
import type { Db } from '@/db/types';
import { paramsFromRows, type ResearchParameterRow } from '@/domain/params';
import { splitByRatios } from '@/domain/consumption';
import { todayIso, weekStart } from '@/domain/dates';
import type { DecisionContext, FactoryInput, MaterialInput, OrderInput, OrderLine } from '@/domain/evaluate';

type Row = Record<string, any>;

export async function loadDecisionContext(db: Db, opts: { buyerId: string; excludeOrderId?: string | null }): Promise<DecisionContext> {
  const today = todayIso();
  const ws = weekStart(today);
  const [factories, caps, weeks, commitments, known, materials, stock, pos, params, colours, sizes, fx, credit] = await Promise.all([
    db.select<Row>('factories', { filters: [['is_active', 'eq', true]], order: [['code', 'asc']] }),
    db.select<Row>('factory_capabilities'),
    db.select<Row>('factory_capacity_snapshots', { filters: [['week_start', 'gte', ws]], order: [['week_start', 'asc']] }),
    db.select<Row>('v_factory_commitments', { filters: [['week_start', 'gte', ws]] }),
    db.select<Row>('v_factory_known_styles'),
    db.select<Row>('materials', { filters: [['material_type', 'eq', 'fabric']] }),
    db.select<Row>('v_material_stock_by_location'),
    db.select<Row>('procurement_status', { filters: [['status', 'in', ['planned', 'ordered', 'in_transit', 'delayed']]] }),
    db.select<ResearchParameterRow>('research_parameters'),
    db.select<Row>('colours'),
    db.select<Row>('sizes'),
    db.select<Row>('fx_rates', { filters: [['currency', 'eq', 'USD']], order: [['as_of', 'desc']], limit: 1 }),
    db.rpc<Row>('get_credit_exposure', { buyer_id: opts.buyerId, exclude_order_id: opts.excludeOrderId ?? '' }),
  ]);
  const ex = opts.excludeOrderId;
  const pmap = new Map(params.map((p) => [p.key, p]));
  const num = (k: string, d: number) => (pmap.get(k)?.value ?? d) as number;

  const factoryInputs: FactoryInput[] = factories.map((f) => {
    const own = commitments.filter((c) => c.factory_id === f.id && ex && c.sales_order_id === ex);
    return {
      id: f.id, code: f.code, name: f.name, location: f.location, cluster: f.cluster, operators: f.operators, shift_minutes: f.shift_minutes,
      working_days_per_week: f.working_days_per_week, efficiency_baseline: Number(f.efficiency_baseline), cost_per_minute_inr: Number(f.cost_per_minute_inr),
      finishing_days: f.finishing_days,
      capabilities: caps.filter((c) => c.factory_id === f.id).map((c) => ({ category_code: c.category_code, efficiency: Number(c.efficiency), is_specialised: c.is_specialised })),
      weeks: weeks.filter((w) => w.factory_id === f.id).map((w) => ({
        week_start: w.week_start, available_minutes: Number(w.available_minutes),
        // the order being assessed is removed from PPC's committed load so it is not double counted
        committed_minutes: Math.max(0, Number(w.committed_minutes) - own.filter((c) => c.week_start === w.week_start).reduce((a, c) => a + Number(c.minutes), 0)),
      })),
      commitments: commitments.filter((c) => c.factory_id === f.id && !(ex && c.sales_order_id === ex)).map((c) => ({
        sales_order_id: c.sales_order_id, order_no: c.order_no, ex_factory_date: c.ex_factory_date ?? '9999-12-31', week_start: c.week_start, minutes: Number(c.minutes),
      })),
      knownStyleIds: known.filter((k) => k.factory_id === f.id).map((k) => k.style_id),
    };
  });

  const materialInputs: MaterialInput[] = materials.map((m) => {
    const st = stock.filter((s) => s.material_id === m.id);
    return {
      id: m.id, code: m.code, name: m.name, category_code: m.category_code, colour_id: m.colour_id, uom: m.uom, lead_days: m.lead_days,
      central_free: Number(st.find((s) => !s.factory_id)?.free_stock ?? 0),
      factory_free: Object.fromEntries(st.filter((s) => s.factory_id).map((s) => [s.factory_id, Number(s.free_stock)])),
      incoming: pos.filter((p) => p.material_id === m.id && (!p.sales_order_id || p.sales_order_id === ex)).map((p) => ({ quantity: Number(p.quantity), eta: p.eta, status: p.status })),
    };
  });

  const grading = new Map(sizes.map((s) => [s.code, Number(s.grading_factor)]));
  const uplift = new Map(colours.map((c) => [c.id, Number(c.fabric_uplift_pct)]));
  const cname = new Map(colours.map((c) => [c.id, c.name]));
  return {
    today,
    params: paramsFromRows(params),
    fxRate: Number(fx[0]?.inr_per_unit ?? 88),
    overheadPct: num('costing.overhead_pct', 12),
    financePct: num('costing.finance_pct', 1.5),
    factories: factoryInputs,
    materials: materialInputs,
    credit: {
      credit_limit_usd: Number(credit.credit_limit_usd),
      exposure_excl_order_usd: Number(credit.exposure_usd),
      overdue_usd: Number(credit.overdue_usd),
      credit_status: credit.credit_status,
    },
    gradingFactor: (s) => grading.get(s) ?? 1,
    colourUplift: (c) => uplift.get(c) ?? 0,
    colourName: (c) => cname.get(c) ?? c,
    defaultMaterialLeadDays: num('materials.default_lead_days', 35),
  };
}

export async function loadOrderInput(db: Db, orderId: string): Promise<{ order: OrderInput; header: Row }> {
  const [[header], specs, variants, styles, milestones] = await Promise.all([
    db.select<Row>('v_order_summary', { filters: [['id', 'eq', orderId]] }),
    db.select<Row>('order_specs', { filters: [['sales_order_id', 'eq', orderId]] }),
    db.select<Row>('sales_order_variants', { filters: [['sales_order_id', 'eq', orderId]] }),
    db.select<Row>('styles'),
    db.select<Row>('order_milestones', { filters: [['sales_order_id', 'eq', orderId], ['milestone_code', 'in', ['material_ready', 'production_start', 'production']]] }),
  ]);
  if (!header) throw new Error('Order not found');
  const lines: OrderLine[] = specs.map((s) => {
    const st = styles.find((x) => x.id === s.style_id)!;
    const vs = variants.filter((v) => v.style_id === s.style_id);
    return {
      style_id: s.style_id, style_code: st.code, category_code: st.category_code, sam: Number(s.sam), gsm: s.gsm ?? null, fabric_per_pc: Number(s.fabric_per_pc), fabric_uom: s.fabric_uom,
      fabric_rate_inr: Number(s.fabric_rate_inr), trims_cost_inr: Number(s.trims_cost_inr), wash_print_inr: Number(s.wash_print_inr), cm_cost_inr: Number(s.cm_cost_inr),
      cost_per_pc_inr: Number(s.cost_per_pc_inr), unit_price_usd: Number(vs[0]?.unit_price_usd ?? 0),
      variants: vs.map((v) => ({ colourId: v.colour_id, sizeCode: v.size_code, quantity: Number(v.quantity) })),
    };
  });
  return {
    header,
    order: { id: header.id, order_no: header.order_no, buyer_id: header.buyer_id, order_date: header.order_date, ex_factory_date: header.ex_factory_date, delivery_date: header.delivery_date, lines, progress: progressFrom(milestones, Number(header.total_qty)) },
  };
}

/**
 * Work already done, from the order's milestones (fed by Procurement/Production via the integration layer):
 *   material-ready done        → fabric for the current quantity is in-house
 *   production complete (done) → every piece sewn; otherwise sewn = progress % × quantity
 * Quantity added later by an amendment is treated as new work needing new fabric (an approximation:
 * the in-house fabric is assumed to cover the quantity at the time the order is assessed).
 */
export function progressFrom(milestones: Row[], totalQty: number): OrderInput['progress'] {
  const m = (c: string) => milestones.find((x) => x.milestone_code === c);
  const mat = m('material_ready');
  const start = m('production_start');
  const prod = m('production');
  const started = !!start?.actual_date || Number(prod?.progress_pct ?? 0) > 0;
  const producedPct = prod?.actual_date ? 100 : started ? Number(prod?.progress_pct ?? 0) : 0;
  if (!mat?.actual_date && !started) return undefined;
  return {
    materialInHouseQty: mat?.actual_date ? totalQty : 0,
    materialReadyDate: mat?.actual_date ?? null,
    producedQty: Math.round((totalQty * producedPct) / 100),
    productionStarted: started,
  };
}

/** Enquiry → hypothetical order (from latest costing + ratios) so feasibility can run before a PO exists. */
export async function loadEnquiryInput(db: Db, enquiryId: string, exFactoryDate: string, priceUsd?: number): Promise<{ order: OrderInput; header: Row }> {
  const [[e], colours, sizes, costings, cats] = await Promise.all([
    db.select<Row>('v_enquiry_summary', { filters: [['id', 'eq', enquiryId]] }),
    db.select<Row>('enquiry_colours', { filters: [['enquiry_id', 'eq', enquiryId]] }),
    db.select<Row>('enquiry_size_ratios', { filters: [['enquiry_id', 'eq', enquiryId]] }),
    db.select<Row>('costing_sheets', { filters: [['enquiry_id', 'eq', enquiryId]], order: [['version', 'desc']], limit: 1 }),
    db.select<Row>('garment_categories'),
  ]);
  if (!e) throw new Error('Enquiry not found');
  const cs = costings[0];
  if (!cs) throw new Error('Create a costing sheet first — feasibility needs SAM and cost');
  const comps = await db.select<Row>('costing_components', { filters: [['costing_sheet_id', 'eq', cs.id]] });
  const cat = cats.find((c) => c.code === e.category_code)!;
  const fab = comps.find((c) => c.component_type === 'fabric');
  const labour = comps.filter((c) => c.component_type === 'labour').reduce((a, c) => a + Number(c.amount_inr), 0);
  const price = priceUsd ?? Number(e.quoted_fob_usd ?? cs.suggested_fob_usd);
  const variants = splitByRatios(Number(e.quantity), colours.map((c) => ({ id: c.colour_id, ratioPct: Number(c.ratio_pct) })), sizes.map((s) => ({ code: s.size_code, ratioPct: Number(s.ratio_pct) })));
  return {
    header: e,
    order: {
      buyer_id: e.buyer_id, order_date: todayIso(), ex_factory_date: exFactoryDate, delivery_date: e.required_delivery,
      lines: [{
        style_id: e.style_id ?? `enquiry:${e.id}`, style_code: e.style_name, category_code: e.category_code, sam: Number(cs.sam),
        fabric_per_pc: fab ? Number(fab.qty_per_pc) * (1 + Number(fab.wastage_pct) / 100) : 0.2, fabric_uom: cat.fabric_uom, fabric_rate_inr: Number(fab?.rate_inr ?? cat.fabric_rate_inr),
        trims_cost_inr: Number(cat.trims_cost_inr), wash_print_inr: Number(cat.wash_print_inr), cm_cost_inr: labour,
        cost_per_pc_inr: Number(cs.total_cost_inr) + price * (Number(cs.commission_pct) / 100) * Number(cs.fx_rate), unit_price_usd: price, variants,
      }],
    },
  };
}
