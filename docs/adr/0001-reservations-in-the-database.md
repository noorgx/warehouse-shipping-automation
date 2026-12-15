# 1. Stock reservations are one guarded UPDATE, backed by a CHECK constraint

Date: 2026-12-15. Status: accepted.

## Decision
- `stock_levels(on_hand, reserved)` with `check (reserved <= on_hand)` and `check (on_hand >= 0)`.
- Reserve = `update ... set reserved = reserved + q where ... and on_hand - reserved >= q`; zero rows means no stock.
- The order transaction locks the order's stock rows (`for update`) so the allocation plan and the reservations see
  the same numbers.
- Units leave `on_hand` and `reserved` together when a label is bought (own warehouse) or the 3PL confirms shipment.
- Every change is a `stock_moves` row (reserve, ship, 3pl-ship, return).

## Consequences
- 60 simultaneous orders for the same SKU: exactly the available units allocated, the rest backordered, never negative
  (end-to-end test). No application lock or Redis needed.
