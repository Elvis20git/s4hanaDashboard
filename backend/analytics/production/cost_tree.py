"""Layout of the Cost details tree — SAP's "Order Costs > Cost Details" report — in ONE place (the UI knows none of this).

Reference: SAP screens of process order 1000032 (docs/handover/PRODUCTION_RECONCILIATION.md). Level 1 is one row per G/L account, level 2 the
origin (plant/material for material postings, the confirmation for activities, "settlement" for the order settlement credit), level 3 the
documents. SAP's report lists the cost accounts (the ones `rules.COST_GL_PREFIXES` makes up the order's actual cost) and the goods-receipt /
settlement account 55*. Every other account that carries a posting to the order (the settlement-offset accounts 52070000 / 52570000, the
inventory clearing accounts 13200000 / 24098600 / 54200100 …) is NOT in SAP's report: it is listed apart as "Other postings", flagged, never dropped.

An account without a name here still appears, labelled "(name not mapped)" and flagged `unmapped`."""
from . import rules

# G/L account names, as printed by SAP's report (from the screenshots). Add a name here when SAP shows one; nothing else needs to change.
ACCOUNT_NAMES = {
    '51100000': 'Consptn Raw Mat',
    '51500000': 'Consptn Packag Mat',
    '55100000': 'Adj Plnt act prd.ord',
    '94301000': 'AIF Overhead Costs',
}
RECEIPT_GL_PREFIXES = ('55',)            # goods receipt / by-product receipt credits and the order settlement credit
SETTLEMENT_REFS = ('EBWP', 'EBWI')       # ReferenceDocumentType of order settlement postings
UNMAPPED_NAME = '(name not mapped)'


def in_sap_report(gl):
    """True when SAP's Cost Details lists this G/L account: an order cost account or the goods-receipt / settlement account."""
    gl = str(gl or '')
    return rules.is_cost_account(gl) or gl.startswith(RECEIPT_GL_PREFIXES)


def is_receipt_account(gl):
    return str(gl or '').startswith(RECEIPT_GL_PREFIXES)


def account_label(gl):
    return f'G/L Account: {gl} - {ACCOUNT_NAMES.get(gl, UNMAPPED_NAME)}'


def origin_code(plant, product):
    """SAP prints a material origin as <plant>/<18-digit material number>."""
    return f"{plant or ''}/{str(product).zfill(18)}"
