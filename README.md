# Warehouse, Inventory & Shipping Automation

Showcase project (not client work). The fulfilment back office for a Shopify store with two UK warehouses and a Dutch 3PL.

- **Stock:** multi-location, with oversell-proof reservations and allocation.
- **Shipping:** rate shopping across EasyPost and Shippo, labels, tracking emails.
- **Returns:** a returns portal; ShipStation for the 3PL.
- **Odoo:** stock kept in step with Odoo.
- **Stack:** Node 24, TypeScript, Fastify, Postgres 17, Odoo 20 (JSON-2 API), EasyPost, Shippo, ShipStation, Shopify Admin GraphQL, Tabler.

![Returns portal](docs/returns-portal.png)

## Results

| What | Number |
|---|---|
| Oversell | 60 simultaneous orders for the same SKU: exactly the available units allocated, the rest backordered, **0 rows with reserved > on_hand** |
| End-to-end flows | 11 passing: one-parcel allocation, cheapest rate within 5 days, Shopify fulfilment + email, replayed webhooks, express never slow, warehouse + 3PL split with a ShipStation order, backorder email, carrier outage, tracking emails, returns with restock, oversell race |
| Carrier outage | EasyPost returning 503: quote skipped and recorded, label bought from Shippo, order shipped |
| Tracking | one email per status; duplicate and late out-of-order updates ignored (parcel never moves back from delivered) |
| Odoo 20 | real Inventory instance in CI; after the run, Odoo on-hand equals the WMS for all 12 location/SKU rows (41 stock pushes) |
| Tests | 11 unit (allocation, rate choice, Shopify and EasyPost HMAC, backorder email) + 11 e2e + Odoo parity |

Local stack after the end-to-end run and the Odoo stock push.

## What testing found

Not recorded for this project beyond the numbers above.

## How it works

```
Shopify orders/create (HMAC, inbox dedupe)
  -> plan: nearest location with the whole order, else nearest-first split, else backorder
  -> reserve: update stock_levels set reserved = reserved + q where on_hand - reserved >= q   (+ CHECK reserved <= on_hand)
  -> outbox: ship
worker (SKIP LOCKED, retries 2^n s, dead after 8)
  own warehouse: quotes from EasyPost + Shippo in parallel -> cheapest within promise -> buy label (idempotency key)
                 -> stock out, Shopify fulfilment, shipped email, Odoo quant
  3PL:           ShipStation order -> SHIP_NOTIFY -> stock out
EasyPost tracker.updated (HMAC) -> one event + email per status -> order delivered
Returns portal -> RMA + cheapest return label -> warehouse scan -> on_hand += q -> Odoo
```

## Screenshots

<!-- gallery:screenshots:start -->
6 screenshots from local runs (showcase, not client data).

<table>
<tr><td width="50%" valign="top"><a href="docs/screenshots/01-returns-lookup.png"><img src="docs/screenshots/01-returns-lookup.png" alt="Returns portal: order number + email"></a><br><sub>Returns portal: order number + email</sub></td><td width="50%" valign="top"><a href="docs/screenshots/02-returns-items.png"><img src="docs/screenshots/02-returns-items.png" alt="Returnable items: quantities capped by what was delivered and already returned"></a><br><sub>Returnable items: quantities capped by what was delivered and already returned</sub></td></tr>
<tr><td width="50%" valign="top"><a href="docs/screenshots/03-returns-label.png"><img src="docs/screenshots/03-returns-label.png" alt="RMA and label bought from the cheapest carrier"></a><br><sub>RMA and label bought from the cheapest carrier</sub></td><td width="50%" valign="top"><a href="docs/screenshots/04-customer-emails.png"><img src="docs/screenshots/04-customer-emails.png" alt="Customer emails: shipped, backorder, return label, one per event"></a><br><sub>Customer emails: shipped, backorder, return label, one per event</sub></td></tr>
<tr><td width="50%" valign="top"><a href="docs/screenshots/05-backorder-email.png"><img src="docs/screenshots/05-backorder-email.png" alt="Backorder email: items by name and quantity"></a><br><sub>Backorder email: items by name and quantity</sub></td><td width="50%" valign="top"><a href="docs/screenshots/06-odoo-stock.png"><img src="docs/screenshots/06-odoo-stock.png" alt="Odoo 20 Inventory: on-hand pushed from the WMS (kettles at 0 after the 60-order race)"></a><br><sub>Odoo 20 Inventory: on-hand pushed from the WMS (kettles at 0 after the 60-order race)</sub></td></tr>
</table>
<!-- gallery:screenshots:end -->

## Architecture

<!-- gallery:architecture:start -->
Nine draw.io diagrams; source in `docs/diagrams/architecture.drawio`. Click for full size.

<table>
<tr><td width="33%" valign="top"><a href="docs/diagrams/1-context.png"><img src="docs/diagrams/1-context.png" alt="1. System context"></a><br><sub>1. System context</sub></td><td width="33%" valign="top"><a href="docs/diagrams/2-containers.png"><img src="docs/diagrams/2-containers.png" alt="2. Containers"></a><br><sub>2. Containers</sub></td><td width="33%" valign="top"><a href="docs/diagrams/3-deployment.png"><img src="docs/diagrams/3-deployment.png" alt="3. Deployment"></a><br><sub>3. Deployment</sub></td></tr>
<tr><td width="33%" valign="top"><a href="docs/diagrams/4-data-flow.png"><img src="docs/diagrams/4-data-flow.png" alt="4. Data flow"></a><br><sub>4. Data flow</sub></td><td width="33%" valign="top"><a href="docs/diagrams/5-sequence.png"><img src="docs/diagrams/5-sequence.png" alt="5. Sequence"></a><br><sub>5. Sequence</sub></td><td width="33%" valign="top"><a href="docs/diagrams/6-use-cases.png"><img src="docs/diagrams/6-use-cases.png" alt="6. Use cases"></a><br><sub>6. Use cases</sub></td></tr>
<tr><td width="33%" valign="top"><a href="docs/diagrams/7-modules.png"><img src="docs/diagrams/7-modules.png" alt="7. Modules"></a><br><sub>7. Modules</sub></td><td width="33%" valign="top"><a href="docs/diagrams/8-data-model.png"><img src="docs/diagrams/8-data-model.png" alt="8. ERD"></a><br><sub>8. ERD</sub></td><td width="33%" valign="top"><a href="docs/diagrams/9-state-machines.png"><img src="docs/diagrams/9-state-machines.png" alt="9. State machine"></a><br><sub>9. State machine</sub></td></tr>
</table>
<!-- gallery:architecture:end -->

## Run it

```bash
docker compose up -d --build --wait          # app :8080, 2 workers, simulator :9300, Postgres, Mailpit :8025
npx vitest run tests/e2e                     # flows against the simulator
bash scripts/setup_odoo.sh                   # Odoo 20 with Inventory, locations, products, API key
curl -X POST -H "Authorization: Bearer warehouse-local-only" localhost:8080/api/admin/odoo-sync
```

Returns portal: http://localhost:8080/returns/ · stock: http://localhost:8080/api/stock · Odoo: http://localhost:8069

## Cloud version

Not deployed. Cost (estimate):

| Item | Monthly |
|---|---|
| App + workers (2 small containers) and managed Postgres | ~$40 |
| EasyPost | free up to 3,000 labels, then $0.08 per label |
| Shippo | free plan (pay per label), Pro from $19 |
| Odoo | Community self-hosted $0; Odoo Online per user |

## Decisions

<!-- gallery:decisions:start -->
- [1. Stock reservations are one guarded UPDATE, backed by a CHECK constraint](docs/adr/0001-reservations-in-the-database.md)
- [2. Allocation: one parcel if any location can, else nearest-first splits](docs/adr/0002-allocation.md)
- [3. Rate shopping across EasyPost and Shippo; express never downgrades](docs/adr/0003-rate-shopping.md)
- [4. Webhooks: verify, dedupe, answer fast; side effects through an outbox](docs/adr/0004-webhooks-and-outbox.md)
- [5. Odoo via the JSON-2 API; providers behind a simulator in CI](docs/adr/0005-odoo-and-providers.md)
<!-- gallery:decisions:end -->

## Limits

- Not run against live accounts; the simulator stands in for the providers. Needs the owner:

| Needs | Change |
|---|---|
| Shopify app (custom app token, webhook secret) | `SHOPIFY_BASE`, `SHOPIFY_ACCESS_TOKEN`, `SHOPIFY_WEBHOOK_SECRET`; register orders/create |
| EasyPost and Shippo accounts (test keys first) | `EASYPOST_*`, `SHIPPO_*`, EasyPost webhook secret |
| ShipStation (or the 3PL's API) | `SHIPSTATION_*`, SHIP_NOTIFY webhook |
| Production Odoo | `ODOO_BASE`, `ODOO_DB`, API key of an integration user |
