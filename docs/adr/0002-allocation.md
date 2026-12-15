# 2. Allocation: one parcel if any location can, else nearest-first splits

Date: 2026-12-15. Status: accepted.

## Decision
- Pure function (`src/domain/allocate.ts`): the nearest location that holds the whole order wins (own warehouse before
  the 3PL at equal distance); a farther single location beats a split (one parcel is cheaper than two).
- Otherwise each line takes from the nearest locations, preferring ones already used in the order; leftovers are
  backordered and the customer is emailed.
- Distance: haversine between the shipping address coordinates (Shopify provides them) and each location.
