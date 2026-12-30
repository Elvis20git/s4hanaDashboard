"""Inventory HTTP API (JSON; guarded by the `inventory` dashboard permission). Data always comes from the live S/4HANA API.

  GET /api/inventory/data?asof=YYYY-MM-DD     the page for one reporting date (default: the latest, a fresh API read)
  Nothing here writes to SAP.
"""
import re

from ..auth import permissions as perm
from ..auth.decorators import guard
from ..http import jres
from .. import sap
from . import batch as batchmod, snapshots, transit


@guard(dashboard=perm.INVENTORY)
def data(request):
    asof = request.GET.get('asof')
    if asof and not re.fullmatch(r'\d{4}-\d{2}-\d{2}', asof):
        return jres({'error': 'asof must be YYYY-MM-DD.'}, 400)
    if snapshots.available():
        snapshots.refresh_async()                  # the live read takes about a minute: the newest saved read is served meanwhile
        err = snapshots._state['error']
    else:
        err = snapshots.refresh()                  # nothing saved yet: this first read has to be waited for
    out = snapshots.build_payload(asof, error=err)
    if out is None and asof and snapshots.available():
        return jres({'error': f'No saved stock read exists on or before {asof}; the first one is {snapshots.available()[0]}.', 'first': snapshots.available()[0]}, 404)
    if out is None:
        return jres({'error': err or 'No inventory snapshot has been loaded yet.'}, 502 if err else 503)
    return jres(out)


@guard(dashboard=perm.INVENTORY)
def transit_view(request):
    asof = request.GET.get('asof')
    try:
        out = transit.payload(asof if asof and re.fullmatch(r'\d{4}-\d{2}-\d{2}', asof) else None)
    except sap.SapError as e:
        return jres({'error': f'The goods-in-transit documents could not be read from SAP. {e}'}, 502)
    return jres(out if out is not None else {'error': 'No inventory snapshot has been loaded yet.'}, 200 if out is not None else 503)


@guard(dashboard=perm.INVENTORY)
def batch_view(request):
    g = request.GET
    try:
        return jres(batchmod.fetch(g.get('material', ''), g.get('plant', ''), g.get('batch', '')))
    except ValueError:
        return jres({'error': 'material, plant and batch are required.'}, 400)
    except sap.SapError as e:
        return jres({'error': f'The batch could not be read from SAP. {e}'}, 502)
