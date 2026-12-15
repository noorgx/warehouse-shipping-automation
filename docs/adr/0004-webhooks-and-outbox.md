# 4. Webhooks: verify, dedupe, answer fast; side effects through an outbox

Date: 2026-12-15. Status: accepted.

## Decision
- Shopify (`X-Shopify-Hmac-Sha256`) and EasyPost (`X-Hmac-Signature`) signatures are checked on the raw bytes.
- `inbox (source, event_id)` drops replays; an order id seen before returns the original result (two webhooks racing
  for the same order: the loser reads the winner's row).
- Shipping, emails, Shopify fulfilments, ShipStation orders and Odoo pushes are outbox rows written in the same
  transaction as the state change. Workers claim them with `FOR UPDATE SKIP LOCKED`, retry with exponential backoff
  (capped at 5 min) and mark them dead after 8 attempts.
- Tracking: one event per status per parcel (unique key), one email per status, statuses never move backwards on
  out-of-order updates.
