# 5. Odoo via the JSON-2 API; providers behind a simulator in CI

Date: 2026-12-15. Status: accepted.

## Decision
- Odoo 20 (Community, Inventory). JSON-2 API (`/json/2/<model>/<method>`, API key + database header), the successor
  of XML-RPC. The WMS pushes absolute on-hand per location and SKU as an applied inventory adjustment
  (`stock.quant` inventory_quantity + `action_apply_inventory`), so replays converge.
- Bootstrap through `odoo shell`: locations under WH/Stock, storable products with the SKU as internal reference,
  an API key for the integration user.
- EasyPost, Shippo, ShipStation and Shopify are called with their documented request shapes. CI points the base URLs at
  a simulator that also sends signed webhooks and fails on demand. Live accounts are a configuration change (todo).
