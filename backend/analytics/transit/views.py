"""Goods in transit HTTP API (JSON; guarded by the `goods_in_transit` dashboard permission). Nothing here writes to SAP.

  GET /api/transit/data     the whole page: shipments (stock type 06), inbound deliveries on the way, totals — filtering is done in the browser.
"""
from ..auth import permissions as perm
from ..auth.decorators import guard
from ..http import jres
from .. import sap
from ..inventory import snapshots
from . import live


@guard(dashboard=perm.GOODS_IN_TRANSIT)
def data(request):
    if snapshots.available():
        snapshots.refresh_async()
    else:
        snapshots.refresh()
    try:
        out = live.payload()
    except sap.SapError as e:
        return jres({'error': f'The goods-in-transit documents could not be read from SAP. {e}'}, 502)
    return jres(out) if out is not None else jres({'error': 'No inventory snapshot has been loaded yet.'}, 503)
