// Rate shopping: normalised quotes from every carrier aggregator, cheapest that meets the promise wins.
export interface Quote { provider: 'easypost' | 'shippo'; providerShipmentId: string; rateId: string; carrier: string; service: string;
	amount: number; currency: string; estDays: number | null }

export const PROMISE_DAYS = { standard: 5, express: 2 } as const;

export function choose(quotes: Quote[], level: keyof typeof PROMISE_DAYS): Quote | null {
	const limit = PROMISE_DAYS[level];
	const ok = quotes.filter((q) => q.estDays !== null && q.estDays <= limit);
	const pool = ok.length ? ok : level === 'standard' ? quotes : [];        // express never silently downgrades
	return pool.sort((a, b) => a.amount - b.amount || (a.estDays ?? 99) - (b.estDays ?? 99))[0] ?? null;
}
