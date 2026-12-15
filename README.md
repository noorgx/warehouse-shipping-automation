# Warehouse, Inventory & Shipping Automation

Showcase project (not client work). The fulfilment back office for a Shopify store with two UK warehouses and a Dutch
3PL: multi-location stock with oversell-proof reservations, allocation, rate shopping across EasyPost and Shippo,
labels, tracking emails, a returns portal, ShipStation for the 3PL, and stock kept in step with Odoo.

Node 24 · TypeScript · Fastify · Postgres 17 · Odoo 20 (JSON-2 API) · EasyPost · Shippo · ShipStation · Shopify Admin GraphQL · Tabler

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

## Screenshots
Local stack after the end-to-end run and the Odoo stock push.

| | |
|---|---|
| ![Lookup](docs/screenshots/01-returns-lookup.png) **Returns portal:** order number + email | ![Items](docs/screenshots/02-returns-items.png) **Returnable items:** quantities capped by what was delivered and already returned |
| ![Label](docs/screenshots/03-returns-label.png) **RMA and label** bought from the cheapest carrier | ![Emails](docs/screenshots/04-customer-emails.png) **Customer emails:** shipped, backorder, return label, one per event |
| ![Backorder](docs/screenshots/05-backorder-email.png) **Backorder email:** items by name and quantity | ![Odoo](docs/screenshots/06-odoo-stock.png) **Odoo 20 Inventory:** on-hand pushed from the WMS (kettles at 0 after the 60-order race) |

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

## Run it

```bash
docker compose up -d --build --wait          # app :8080, 2 workers, simulator :9300, Postgres, Mailpit :8025
npx vitest run tests/e2e                     # flows against the simulator
bash scripts/setup_odoo.sh                   # Odoo 20 with Inventory, locations, products, API key
curl -X POST -H "Authorization: Bearer warehouse-local-only" localhost:8080/api/admin/odoo-sync
```

Returns portal: http://localhost:8080/returns/ · stock: http://localhost:8080/api/stock · Odoo: http://localhost:8069

## Live accounts (todo, needs the owner)

| Needs | Change |
|---|---|
| Shopify app (custom app token, webhook secret) | `SHOPIFY_BASE`, `SHOPIFY_ACCESS_TOKEN`, `SHOPIFY_WEBHOOK_SECRET`; register orders/create |
| EasyPost and Shippo accounts (test keys first) | `EASYPOST_*`, `SHIPPO_*`, EasyPost webhook secret |
| ShipStation (or the 3PL's API) | `SHIPSTATION_*`, SHIP_NOTIFY webhook |
| Production Odoo | `ODOO_BASE`, `ODOO_DB`, API key of an integration user |

## Cost (estimate)

| Item | Monthly |
|---|---|
| App + workers (2 small containers) and managed Postgres | ~$40 |
| EasyPost | free up to 3,000 labels, then $0.08 per label |
| Shippo | free plan (pay per label), Pro from $19 |
| Odoo | Community self-hosted $0; Odoo Online per user |

## Docs

- Diagrams: [docs/diagrams/architecture.drawio](docs/diagrams/architecture.drawio), 9 pages (context, containers,
  deployment, data flow, sequence with failure paths, use cases, modules, ERD, state machines).
- ADRs: [docs/adr](docs/adr).
