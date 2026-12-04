"""Target (plan) cost of a process order — a pluggable provider.

SAP's standard OData APIs do not expose an order's pre-calculated (target) cost or target quantities to our user (product planned price
is 0, F1780 has no API; see docs/handover/SAP_REQUEST_PRODUCTION_DATA.md). Until a real source exists the target is CALCULATED here from
what SAP does expose, and is labelled "calculated" everywhere (`estimate: True`). When a real source arrives, replace `provide` and the
flag turns false: nothing else changes (every figure reads `o['tc']`).

Method, for an order with delivered quantity > 0 and planned quantity > 0 (f = delivered / planned order quantity):
  materials (components moved with 261): target qty = RequiredQuantity x f, or RequiredQuantity unchanged when SAP flags the component
      QuantityIsFixed (lot-size fixed: it does not scale with output). Target cost = target qty x the component's ACTUAL unit cost
      (journal cost / journal qty). So a material variance is a usage (efficiency) variance at actual price; price variance is not measured.
  activities and utilities (544* 5405* 5409* 94*): SAP exposes no planned activity quantity (operations carry the order quantity only), so
      the target is taken equal to the actual (variance 0) and the line is flagged "no target basis".
  not in the target: by-products (531), goods receipt, components with no cost posted (no unit cost to price them at).
  Components with cost but not on the reservation list ("unplanned") have target 0, so their whole cost is variance.
Orders with no delivery, no planned quantity or no component list get target None (empty, never zero).
Variance = actual - target; positive = actual above target (unfavourable), the SAP convention."""

NOT_AVAILABLE = {
    'available': False, 'source': None, 'estimate': False,
    'note': 'Target cost is not exposed by the SAP APIs available to this user. It needs a custom CDS view over the order plan cost.',
}
CALCULATED = {
    'available': True, 'source': 'calculated', 'estimate': True,
    'note': 'Calculated, not from SAP: planned component quantity (scaled to delivered output unless SAP marks it lot-size fixed) x the actual unit '
            'cost of each component; activities and utilities have no planned quantity in SAP, so their target equals the actual.',
}


def material_targets(comps, cost_by_mat, factor):
    """comps: compact component LINES {m, u, rq, wd, fx} (movement 261 only); a material can be on several reservation lines, so the targets of
    its lines are summed. cost_by_mat: {material: [cost, qty]} from the order journal.
    -> {material: {'tq': target qty, 'unit': actual unit cost or None, 'tc': target cost or None}}; tc is None when there is no cost to price at."""
    out = {}
    for c in comps:
        e = out.setdefault(c['m'], {'tq': 0.0})
        e['tq'] += c['rq'] if c.get('fx') else c['rq'] * factor
    for m, e in out.items():
        cost, qty = (cost_by_mat.get(m) or [0.0, 0.0])
        e['unit'] = (cost / qty) if qty else None
        e['tc'] = (e['tq'] * e['unit']) if e['unit'] is not None else None
    return out


def order_target(o):
    """Total calculated target cost of one dataset order row (needs the private fields comps / cmat / cact), or None."""
    if not o.get('comps') or o['aq'] <= 0 or o['pq'] <= 0 or not o['ac']:
        return None
    mt = material_targets(o['comps'], o.get('cmat') or {}, o['aq'] / o['pq'])
    total = sum(v['tc'] for v in mt.values() if v['tc'] is not None) + (o.get('cact') or 0.0)
    return round(total, 2)


def provide(orders):
    n = 0
    for o in orders:
        o['tc'] = order_target(o)
        n += o['tc'] is not None
    return dict(CALCULATED) if n else dict(NOT_AVAILABLE)
