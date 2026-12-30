import { useEffect } from 'react';
import { useAppState, isLoading } from '../../state/store.js';
import { useInv, loadInventory } from '../../state/invStore.js';
import { fStamp, glRows } from '../../lib/inventoryView.js';

/** Inventory's ledger reconciliation and source notes, shown under Data Management › Validation. Always for the whole stock. */
export function InventoryValidation() {
  const st = useAppState(), s = useInv(), d = s.data, on = st.page === 'data' && st.dataTab === 'validation', busy = isLoading(st);
  useEffect(() => { if (on && !busy && !d && !s.loading) loadInventory(); }, [on, busy]);   // eslint-disable-line react-hooks/exhaustive-deps
  const bad = d ? glRows(d.mats, 'rwf', d.gl.balances).filter(r => r.diff != null && Math.abs(r.diff) >= 1000).length : 0;
  return (
    <div id="valInventory">
      <div className="level"><span className="t">Inventory</span><span className="ln" /></div>
      {!d ? <div className="qnote" role="status">{s.error ? `Inventory data unavailable. ${s.error}` : 'Loading inventory data…'}</div> : (
        <>
          <p className="qnote">{bad ? `${bad} account${bad === 1 ? ' differs' : 's differ'} from the ledger by RWF 1,000 or more — see docs/handover/INVENTORY_RECONCILIATION.md. Nothing is adjusted.` : 'Every account agrees with the ledger to within RWF 1,000 (rounding).'}
            {' '}Account mapping: each valuation class is tied to the 13* account that carries its journal postings.</p>
          <p className="qnote">{d.meta.src}. Stock as at {fStamp(d.meta.takenAt)}. Value is the stock value in SAP (USD display value and RWF company-code value); each day's live read is kept so earlier dates can be compared. Goods in transit are counted once and are not part of raw materials.</p>
        </>
      )}
    </div>
  );
}
