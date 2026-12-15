// Allocation plan: which location ships which units. Pure function; the database reservation is the authority.
export interface Line { sku: string; qty: number }
export interface Location { id: string; kind: 'own' | '3pl'; lat: number; lon: number }
export type Stock = Map<string, Map<string, number>>; // location -> sku -> available (on_hand - reserved)
export interface Pick { locationId: string; sku: string; qty: number }
export interface Plan { picks: Pick[]; shortages: Line[]; locationsUsed: number }

export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
	const r = (d: number) => (d * Math.PI) / 180;
	const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
	return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * 1. One location that has everything, nearest first (own warehouses before the 3PL at equal distance): one parcel.
 * 2. Otherwise split: for each line, take from the nearest locations in order until the quantity is covered,
 *    preferring locations already used in this order (fewer parcels).
 * Anything left is a shortage (backorder).
 */
export function plan(lines: Line[], locations: Location[], stock: Stock, dest: { lat: number; lon: number }): Plan {
	const byDistance = [...locations].sort((a, b) => km(a, dest) - km(b, dest) || (a.kind === 'own' ? -1 : 1));
	const avail = (loc: string, sku: string) => stock.get(loc)?.get(sku) ?? 0;
	const whole = byDistance.find((l) => lines.every((ln) => avail(l.id, ln.sku) >= ln.qty));
	if (whole) return { picks: lines.map((ln) => ({ locationId: whole.id, sku: ln.sku, qty: ln.qty })), shortages: [], locationsUsed: 1 };

	const left = new Map(locations.map((l) => [l.id, new Map(stock.get(l.id) ?? [])]));
	const used = new Set<string>();
	const picks: Pick[] = [];
	const shortages: Line[] = [];
	for (const ln of lines) {
		let need = ln.qty;
		const order = [...byDistance].sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)));
		for (const l of order) {
			if (need === 0) break;
			const have = left.get(l.id)?.get(ln.sku) ?? 0;
			const take = Math.min(have, need);
			if (take > 0) {
				picks.push({ locationId: l.id, sku: ln.sku, qty: take });
				left.get(l.id)!.set(ln.sku, have - take);
				used.add(l.id);
				need -= take;
			}
		}
		if (need > 0) shortages.push({ sku: ln.sku, qty: need });
	}
	return { picks, shortages, locationsUsed: used.size };
}
