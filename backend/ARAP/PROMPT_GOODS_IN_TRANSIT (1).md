# Goods in transit module — sources, rules, open items

Route `#goods-in-transit`, dashboard key `goods_in_transit`, API `GET /api/transit/data` (read-only; every SAP call is a GET through `analytics/sap.py`). Backend: `backend/analytics/transit/` (`build.py` pure rules, `live.py` reads and cache, `views.py`). Frontend: `components/transit/Transit.jsx`, `state/gitStore.js`, `state/gitDrill.js`, `lib/transitView.js`, `styles/transit.css`. There is no reference file for this module: it was designed from what the APIs return.

## Direction: purchases, sales, between plants

Every consignment has a direction (`flow` = `in` / `out` / `transfer`), shown as the header filter, the three headline cards and a label on each row.

| Direction | Movements | Stock type | How it is cleared |
|---|---|---|---|
| **Incoming (purchases)** | 107 | `10` (valuated goods-receipt blocked stock) | 108 reversal, 109 release on arrival, 110 reversal of a release; each names the 107 item, so the open quantity is exact |
| **Outgoing (sales)** | 687 | special stock `T` (on any stock type) | 688 reversal, or 601 (less 602) on the same delivery item. Customer from the document, else `API_OUTBOUND_DELIVERY_SRV` (communication scenario `SAP_COM_0106`) |
| **Between plants** | 351 | `06` | 352 reversal; bookings-in are attributed newest-first (below) |

Inbound deliveries and supplier purchase orders belong to purchases, stock-transfer orders to plants. Inventory counts stock types `06`, `10` and special stock `T` as Goods in transit.

**Not yet verified on real data:** on 14 Dec 2026 SAP held no movement 687 or 688 posting (every sales goods issue used 601), so the sales rules are covered by tests only. Check the first real 687 against this page: that its line carries special stock `T`, its delivery number, and that the stock view lists the `T` stock (if not, it shows without a value and is counted in the checks).

## Two kinds of goods on the way

| | Source | Rule |
|---|---|---|
| **Stock in transit** (between plants) | Stock value view `YY1_AIF_STOCK_VALUE_CDS`, stock type `06` (the same latest read as Inventory) for quantity and value; `API_MATERIAL_DOCUMENT_SRV` `A_MaterialDocumentItem`, movements 351 / 352, for the shipments | A shipment = a 351 item into stock type 06 (credit side = where it left from, found through the parent line of the same document). A 352 that names it (`ReversedMaterialDocument…`) cancels it. |
| **Inbound deliveries not yet received** | `API_INBOUND_DELIVERY_SRV` `A_InbDeliveryHeader` / `A_InbDeliveryItem`; supplier names from `API_BUSINESS_PARTNER` | Open = `OverallGoodsMovementStatus` not `C`. Expected = `DeliveryDate`; days overdue = today − expected (negative = still to come). No value: the delivery carries no price. |

| **Goods on order** (open purchase orders) | `API_PURCHASEORDER_2` (OData **V4**, service `purchaseOrder` in `sap.py`; `get_json` maps V4 `value` to the same `results` shape): headers, items (`IsCompletelyDelivered eq false`), schedule lines | An item is on order when it has a material, is not completely delivered, goods receipt is expected, is not statistical or deleted, and a schedule line has `OpenPurchaseOrderQuantity > 0` (a V4 filter on a quantity needs a unit, so lines are filtered in code). Service and fee lines have no material and are left out (counted: 466 today). Expected = earliest open schedule-line date; days overdue = today − expected. Value = `NetAmount` × open ÷ ordered quantity in the document currency, × the order's own `ExchangeRate` for RWF; USD at today's stock rate (USD orders as is). An open inbound delivery that references the line (`ReferenceSDDocument/Item`) makes it "Delivery created", else "On order". **Never added to the stock in transit.** |

## How the stock is attributed (the one modelling decision)

The booking-in documents do not point back to the dispatch (the test data even has receipts dated before the dispatch), so receipt dates are **not** used. Instead, per material + plant, the stock now (stock view) is attributed to the **newest dispatches first**: an older dispatch is assumed to have arrived. Open quantity of a shipment = what is left of the stock after the newer ones; status = In transit / Part received / Received / Cancelled. Value of an open shipment = the stock line's value × open quantity / stock quantity, so open shipments **always add up to the stock view** (printed in "Checks against SAP" and in the drill-down reconciliation dot). Stock that no dispatch explains is shown as "No dispatch document", never hidden. Days in transit = Kigali today − dispatch date, for open shipments only. Ageing buckets: 0–7, 8–30, 31–60, over 60 days.

## Filters (header card — every section follows them)

Date range (presets All time / 30 / 90 days / This year / 12 months, or From / To; applies to dispatch date and to the expected date of deliveries; setting a range widens the status to "all statuses"), status, ageing, plant (sending or receiving), search (material, description, document, PO, batch, supplier). The chart of dispatches per month sets the date range to the month clicked. USD / RWF switch. Sections: overview, ageing, dispatches over time, shipment register, supplier deliveries, routes and checks. CSV export (not for VIEWER) for shipments and deliveries.

## Open items / limits

- Only today's stock is known, so "in transit at an earlier date" is not offered; history is the dispatch register with its outcomes.
- If SAP exposes the receipt that closes each transfer (a reference from the 101 to the 351), days in transit of received shipments and an on-time measure can be added.
- Open purchase orders include many 2025 lines still open in SAP (test data): they show as overdue. Close or delete them in SAP to clear the page. The one open inbound delivery refers to a PO the PO service no longer returns.
- Orders in a currency without an exchange rate show no value (counted in the checks).
