# 3. Rate shopping across EasyPost and Shippo; express never downgrades

Date: 2026-12-15. Status: accepted.

## Decision
- Both aggregators are asked in parallel (4 s timeout); a failing provider is skipped and recorded, not fatal.
- Cheapest quote whose delivery days meet the promise (standard 5, express 2). Standard falls back to the cheapest if
  none meets it; express fails loudly instead of shipping slow.
- Every quote considered is stored on the shipment (`rates` jsonb) for audit and carrier negotiations.
- Label purchase sends an idempotency key per shipment (`wms-shipment-<id>`): a retried job cannot buy two labels.
- 3PL locations get a ShipStation order instead; stock moves when the 3PL's SHIP_NOTIFY arrives.
