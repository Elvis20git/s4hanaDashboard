"""Production business rules — the ONE place they live (the UI receives them through /api/production/data, it never re-spells them).

Source: "Production Dashboard - SAP data sources and extraction guide", section 5. Quantities are KG in SAP; the UI shows MT (÷1,000)."""
import re

KG_PER_MT = 1000

# ---- finished goods only -------------------------------------------------------------------------------------------------------------
EXCLUDED_PLANTS = {'2002'}            # Corn/Maize — raw material
EXCLUDED_MATERIAL_PREFIX = '2'        # grain materials

# ---- channel: B2C = commercial infant and mother products; everything else is B2B ---------------------------------------------------
B2C_MATERIALS = {'11000001'}          # Commercial Infant 1kg - Nootri Toto.  Add a SKU HERE (nowhere else) to move it to B2C.
B2C_DESCRIPTION = re.compile(r'commercial\s+(infant|mother)', re.I)

CHANNELS = {
    'B2B': 'Institutional, government & tenders',
    'B2C': 'Commercial infant & mother',
}
CATEGORIES = ['WFP', 'Government (MoH)', 'Institutional tenders', 'Commercial retail', 'Other']

# ---- orders --------------------------------------------------------------------------------------------------------------------------
# A technically complete order that delivered nothing is a cancelled/closed-empty order. Decision (open point 7 of the guide): it does NOT
# count in planned production; it is still listed (flag `closedEmpty`) so nothing disappears silently. Set to False to count it as plan.
EXCLUDE_CLOSED_EMPTY_FROM_PLAN = True

# ---- actual cost (journal, USD) ------------------------------------------------------------------------------------------------------
# G/L prefixes whose postings on the order make up its actual production cost: materials (51*), the 544/5405/5409 cost accounts and
# activities/utilities (94*). Signed sum, in USD (AmountInGlobalCurrency). Measured against F1780: +0.54 % in total, median +0.26 %.
COST_GL_PREFIXES = ('51', '544', '5405', '5409', '94')

# Cost line classes (materials / activities / utilities) by G/L prefix. The Cost details tree layout itself lives in cost_tree.py.
COST_GROUPS = (('materials', ('51',)), ('activities', ('544', '5405', '5409')), ('utilities', ('94',)))


def cost_group(gl):
    """materials | activities | utilities for an order cost account, else None."""
    gl = str(gl or '')
    return next((g for g, pre in COST_GROUPS if gl.startswith(pre)), None)


STATUS_NAMES = {'TECO': 'Technically complete', 'REL': 'Released', 'CRTD': 'Created'}


def is_finished_good(material, plant):
    return str(plant) not in EXCLUDED_PLANTS and not str(material).startswith(EXCLUDED_MATERIAL_PREFIX)


def channel(material, description=''):
    return 'B2C' if str(material) in B2C_MATERIALS or B2C_DESCRIPTION.search(description or '') else 'B2B'


def category(description):
    t = (description or '').lower()
    if t.startswith('moh'):
        return 'Government (MoH)'
    if t.startswith('wfp'):
        return 'WFP'
    if 'nootri' in t or 'commercial' in t:
        return 'Commercial retail'
    if 'tender' in t or 'icrc' in t or 'crs' in t:
        return 'Institutional tenders'
    return 'Other'


def first_status(status_codes):
    """The headline status of an order: TECO, else REL, else CRTD (the order of the guide's "Orders by status")."""
    s = set(status_codes)
    return 'TECO' if 'TECO' in s else 'REL' if 'REL' in s else 'CRTD'


def cost_gl_odata_filter():
    """OData v2 $filter fragment that makes SAP return ONLY the order cost lines (the same prefixes as is_cost_account, which stays as a
    second, client-side check). Derived from COST_GL_PREFIXES so the two can never drift apart."""
    return '(' + ' or '.join(f"startswith(GLAccount,'{p}')" for p in COST_GL_PREFIXES) + ')'


# ---- orders to follow up (flagged in the tables, summarised by the second dot of the header) -----------------------------------------
# An order that belongs to a CLOSED period is flagged when
#   notTeco       its headline status is not TECO (technically complete): REL (released) or CRTD (created) at / after period end;
#   notDelivered  SAP's own "delivery complete" system status (DLV) is not set. A technically complete order that delivered less than planned
#                 is NOT flagged when SAP set DLV (the shortfall is a plan-achievement matter, not an open order).
# Orders in an open period are never flagged: being in progress is normal there.
FLAG_NOT_TECO, FLAG_NOT_DELIVERED = 'notTeco', 'notDelivered'


def order_flags(o):
    """The follow-up flags of one dataset order row (codes, possibly empty). The caller decides whether the order is in a closed period."""
    out = []
    if o.get('st') != 'TECO':
        out.append(FLAG_NOT_TECO)
    if 'DLV' not in str(o.get('ss') or '').split():
        out.append(FLAG_NOT_DELIVERED)
    return out


def is_cost_account(gl):
    return str(gl or '').startswith(COST_GL_PREFIXES)


def public_rules():
    """What the UI may show or use for labels — never for deciding anything."""
    return {'b2cMaterials': sorted(B2C_MATERIALS), 'channels': CHANNELS, 'categories': CATEGORIES, 'statusNames': STATUS_NAMES,
            'excludeClosedEmptyFromPlan': EXCLUDE_CLOSED_EMPTY_FROM_PLAN, 'costGl': list(COST_GL_PREFIXES)}


# Bumps when anything above changes what a cached dataset means (the disk cache is discarded on a mismatch).
RULE_VERSION = 'prod-4:' + ','.join([','.join(sorted(EXCLUDED_PLANTS)), EXCLUDED_MATERIAL_PREFIX, ','.join(sorted(B2C_MATERIALS)),
                                      str(EXCLUDE_CLOSED_EMPTY_FROM_PLAN), '/'.join(COST_GL_PREFIXES)])
