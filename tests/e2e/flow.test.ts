// End to end against the compose stack: Shopify webhook -> allocation -> labels -> tracking -> returns -> Odoo.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const APP = process.env.APP ?? 'http://localhost:8080';
const SIM = process.env.SIM ?? 'http://localhost:9300';
const MAIL = process.env.MAILPIT ?? 'http://localhost:8025';
const db = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://wms:wms-local-only@localhost:55433/wms' });
const LEEDS = { name: 'Ada Shaw', address1: '1 Park Row', city: 'Leeds', zip: 'LS1 5AB', country_code: 'GB', latitude: 53.8008, longitude: -1.5491 };
const BRIGHTON = { name: 'Ben Cole', address1: '9 North St', city: 'Brighton', zip: 'BN1 1AA', country_code: 'GB', latitude: 50.8225, longitude: -0.1372 };

const j = async (url: string, init?: RequestInit) => {
	// content-type only with a body: Fastify rejects an empty body declared as JSON (400).
	const r = await fetch(url, { ...init, headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(init?.headers ?? {}) } });
	return { status: r.status, body: await r.json().catch(() => null) };
};
const q = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows;
const until = async <T>(fn: () => Promise<T | undefined | null | false>, ms = 20000): Promise<T> => {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v as T;
		if (Date.now() > end) throw new Error('timed out');
		await new Promise((r) => setTimeout(r, 300));
	}
};
let n = 5000;
function order(lines: { sku: string; quantity: number }[], addr = LEEDS, shipping = 'Standard', email = `c${n}@example.test`) {
	n++;
	return { id: 820000 + n + Math.floor(Math.random() * 1e6), name: `#${n}`, email, shipping_lines: [{ code: shipping, title: shipping }], shipping_address: addr,
		line_items: lines.map((l) => ({ ...l, price: '12.50' })) };
}
const send = (o: unknown, webhookId = randomUUID()) => j(`${SIM}/sim/shopify-order`, { method: 'POST', body: JSON.stringify({ order: o, webhookId }) });
const stock = async (loc: string, sku: string) => (await q('select on_hand, reserved from stock_levels where location_id = $1 and sku = $2', [loc, sku]))[0];
const shipmentsOf = (orderId: number) => q('select * from shipments where order_id = $1 order by location_id', [orderId]);
const mails = async (to: string) => (await j(`${MAIL}/api/v1/search?query=to:${encodeURIComponent(to)}`)).body.messages as { Subject: string }[];

// The order flows start from the seed: earlier runs on the same database used up stock, so allocations would change.
// Stock comes from the seed file itself, so the numbers live in one place. Scoped to the order suites, so a run of
// only the Odoo check (CI, after the flows) keeps the stock it compares.
const seedStock = readFileSync(new URL('../../sql/002_seed.sql', import.meta.url), 'utf8').match(/insert into stock_levels[\s\S]*?;/)![0];

beforeAll(async () => {
	await j(`${SIM}/sim/calls`, { method: 'DELETE' });
});
afterAll(() => db.end());

describe('orders', () => {
	beforeAll(async () => {
		await db.query(`truncate inbox, orders, order_lines, allocations, shipments, tracking_events, returns, return_lines, outbox, stock_moves
			restart identity cascade`);
		await db.query('delete from stock_levels');
		await db.query(seedStock);
		await fetch(`${MAIL}/api/v1/messages`, { method: 'DELETE' });
	});

	let orderId: number;
	const o = order([{ sku: 'MUG-BLK', quantity: 2 }, { sku: 'KETTLE-1', quantity: 1 }]);

	it('allocates a Leeds order to Manchester in one parcel and labels it with the cheapest rate within 5 days', async () => {
		const before = await stock('man-wh', 'MUG-BLK');
		const r = await send(o);
		expect(r.status).toBe(200);
		expect(r.body.body.status).toBe('allocated');
		orderId = r.body.body.orderId;
		const [s] = await until(async () => {
			const rows = await shipmentsOf(orderId);
			return rows[0]?.status === 'labelled' && rows;
		});
		expect(s.location_id).toBe('man-wh');
		expect((await shipmentsOf(orderId)).length).toBe(1);
		const quotes = s.rates.quotes as { amount: number; estDays: number }[];
		const cheapestOk = Math.min(...quotes.filter((x) => x.estDays <= 5).map((x) => x.amount));
		expect(Number(s.rate_amount)).toBe(cheapestOk);
		expect(new Set(quotes.map((x: { provider?: string }) => (x as { provider: string }).provider))).toEqual(new Set(['easypost', 'shippo']));
		expect(await stock('man-wh', 'MUG-BLK')).toEqual({ on_hand: before.on_hand - 2, reserved: before.reserved });
	});

	it('tells Shopify and the customer', async () => {
		await until(async () => (await j(`${SIM}/sim/calls?provider=shopify`)).body.length > 0 && true);
		await until(async () => (await mails(o.email)).some((m) => m.Subject.includes('is on its way')));
	});

	it('the same webhook twice, or the same order under a new webhook id, creates nothing new', async () => {
		const count = async () => (await q('select count(*)::int as c from orders where shopify_order_id = $1', [String(o.id)]))[0].c;
		const again = await send(o);
		expect(again.body.body.duplicate).toBe(true);
		expect(await count()).toBe(1);
	});

	it('express never gets a slow service', async () => {
		const r = await send(order([{ sku: 'BEANS-1KG', quantity: 1 }], LEEDS, 'Express'));
		const [s] = await until(async () => {
			const rows = await shipmentsOf(r.body.body.orderId);
			return rows[0]?.status === 'labelled' && rows;
		});
		expect(s.est_days).toBeLessThanOrEqual(2);
	});

	it('splits across warehouse and 3PL when no single location has enough; 3PL gets a ShipStation order', async () => {
		const r = await send(order([{ sku: 'GRINDER', quantity: 25 }], BRIGHTON));
		expect(r.body.body.status).toBe('allocated');
		const rows = await until(async () => {
			const s = await shipmentsOf(r.body.body.orderId);
			return s.length === 2 && s.every((x) => ['labelled', 'sent_to_3pl'].includes(x.status)) && s;
		});
		expect(rows.map((x) => [x.location_id, x.status])).toEqual([['man-wh', 'labelled'], ['nl-3pl', 'sent_to_3pl']]);
		const ss = await until(async () => {
			const c = (await j(`${SIM}/sim/calls?provider=shipstation`)).body as { body: { orderKey: string; items: { quantity: number }[] } }[];
			return c.find((x) => x.body.orderKey === `wms-${rows[1].id}`);
		});
		expect(ss.body.items[0].quantity).toBe(19);
		const before = await stock('nl-3pl', 'GRINDER');
		await j(`${SIM}/sim/ship-notify`, { method: 'POST', body: JSON.stringify({ shipmentId: 9100 + rows[1].id, orderKey: `wms-${rows[1].id}`, trackingNumber: `DHL${rows[1].id}`, carrierCode: 'dhl' }) });
		expect(await stock('nl-3pl', 'GRINDER')).toEqual({ on_hand: before.on_hand - 19, reserved: before.reserved - 19 });
	});

	it('backorders what nobody has and emails the customer', async () => {
		const o2 = order([{ sku: 'MUG-WHT', quantity: 500 }]);
		const r = await send(o2);
		expect(r.body.body.status).toBe('partially_allocated');
		expect(r.body.body.shortages[0].sku).toBe('MUG-WHT');
		await until(async () => (await mails(o2.email)).some((m) => m.Subject.includes('backorder')));
	});

	it('a carrier outage does not stop shipping: EasyPost down, Shippo labels it', async () => {
		// Down for the whole test: other shipments the worker is still processing would otherwise use up a fixed number of failures.
		await j(`${SIM}/sim/fail?provider=easypost&times=1000`, { method: 'POST' });
		let s;
		try {
			const r = await send(order([{ sku: 'BEANS-1KG', quantity: 2 }]));
			[s] = await until(async () => {
				const rows = await shipmentsOf(r.body.body.orderId);
				return rows[0]?.status === 'labelled' && rows;
			});
		} finally {
			await j(`${SIM}/sim/fail?provider=easypost&times=0`, { method: 'POST' });
		}
		expect(s.provider).toBe('shippo');
		expect(s.rates.errors[0]).toMatch(/easypost: easypost HTTP 503/);
	});

	describe('tracking and returns', () => {
		it('emails once per status and never moves backwards', async () => {
			const [s] = await shipmentsOf(orderId);
			const send2 = (status: string, eventId?: string) => j(`${SIM}/sim/track`, { method: 'POST', body: JSON.stringify({ trackingCode: s.tracking_code, status, eventId }) });
			expect((await send2('in_transit', 'evt-a')).body.body.result).toBe('recorded');
			expect((await send2('in_transit', 'evt-a')).body.body.duplicate).toBe(true);        // same event id
			expect((await send2('in_transit')).body.body.result).toBe('duplicate');             // same status, new id
			await send2('out_for_delivery');
			await send2('delivered');
			await send2('in_transit', 'evt-late');                                              // late, out of order
			expect((await shipmentsOf(orderId))[0].status).toBe('delivered');
			expect((await q('select status from orders where id = $1', [orderId]))[0].status).toBe('delivered');
			const subjects = await until(async () => {
				const m = (await mails(o.email)).map((x) => x.Subject);
				return m.filter((x) => /in transit|out for delivery|delivered/.test(x)).length === 3 && m;
			});
			expect(subjects.filter((x) => x.includes('in transit')).length).toBe(1);
		});

		it('returns: lookup, label, receipt restocks the nearest warehouse; limits enforced', async () => {
			const look = await j(`${APP}/api/returns/lookup`, { method: 'POST', body: JSON.stringify({ orderNumber: o.name, email: o.email.toUpperCase() }) });
			expect(look.status).toBe(200);
			expect(look.body.lines.map((l: { sku: string; returnable: number }) => [l.sku, l.returnable])).toEqual([['MUG-BLK', 2], ['KETTLE-1', 1]]);
			const tooMany = await j(`${APP}/api/returns`, { method: 'POST', body: JSON.stringify({ orderNumber: o.name, email: o.email, reason: 'Wrong item', items: [{ sku: 'MUG-BLK', qty: 3 }] }) });
			expect(tooMany.status).toBe(422);
			const rr = await j(`${APP}/api/returns`, { method: 'POST', body: JSON.stringify({ orderNumber: o.name, email: o.email, reason: 'Damaged in transit', items: [{ sku: 'MUG-BLK', qty: 1 }] }) });
			expect(rr.status).toBe(201);
			expect(rr.body.returnTo).toBe('man-wh');
			expect(rr.body.labelUrl).toMatch(/^https:\/\/labels\.sim\//);
			const before = await stock('man-wh', 'MUG-BLK');
			const auth = { authorization: 'Bearer warehouse-local-only' };
			expect((await j(`${APP}/api/returns/${rr.body.rma}/receive`, { method: 'POST', headers: auth })).status).toBe(200);
			expect((await stock('man-wh', 'MUG-BLK')).on_hand).toBe(before.on_hand + 1);
			expect((await j(`${APP}/api/returns/${rr.body.rma}/receive`, { method: 'POST', headers: auth })).status).toBe(409);
			expect((await j(`${APP}/api/returns/${rr.body.rma}/receive`, { method: 'POST' })).status).toBe(401);
			const left = await j(`${APP}/api/returns/lookup`, { method: 'POST', body: JSON.stringify({ orderNumber: o.name, email: o.email }) });
			expect(left.body.lines.find((l: { sku: string }) => l.sku === 'MUG-BLK').returnable).toBe(1);
		});

		it('undelivered or unknown orders cannot be returned', async () => {
			expect((await j(`${APP}/api/returns/lookup`, { method: 'POST', body: JSON.stringify({ orderNumber: '#nope', email: 'x@example.test' }) })).status).toBe(404);
		});
	});
});

describe('no oversell under concurrency', () => {
	it('60 simultaneous single-kettle orders on the remaining stock: exactly that many allocated, never negative', async () => {
		const avail = Number((await q(`select sum(on_hand - reserved)::int as a from stock_levels where sku = 'KETTLE-1'`))[0].a);
		const results = await Promise.all(Array.from({ length: 60 }, () => send(order([{ sku: 'KETTLE-1', quantity: 1 }], LEEDS))));
		const statuses = results.map((r) => r.body.body.status);
		expect(statuses.filter((s) => s === 'allocated').length).toBe(Math.min(60, avail));
		expect(statuses.filter((s) => s === 'backordered').length).toBe(60 - Math.min(60, avail));
		const bad = await q(`select * from stock_levels where reserved > on_hand or on_hand < 0`);
		expect(bad).toEqual([]);
	});
});

describe.runIf(process.env.ODOO === '1')('Odoo stays in step', () => {
	it('Odoo on-hand equals the WMS for every stock row after the outbox drains', async () => {
		const rows = await until(async () => {
			const pending = (await q(`select count(*)::int as c from outbox where kind = 'odoo_stock' and status = 'pending'`))[0].c;
			return pending === 0 && q(`select s.on_hand, l.odoo_location_id, k.odoo_product_id from stock_levels s join locations l on l.id = s.location_id join skus k on k.sku = s.sku`);
		}, 90000);
		const key = process.env.ODOO_API_KEY!;
		for (const r of rows) {
			const res = await fetch('http://localhost:8069/json/2/stock.quant/search_read', { method: 'POST', headers: { 'content-type': 'application/json',
				authorization: `bearer ${key}`, 'x-odoo-database': 'odoo' }, body: JSON.stringify({ domain: [['product_id', '=', r.odoo_product_id], ['location_id', '=', r.odoo_location_id]], fields: ['quantity'] }) });
			const quants = (await res.json()) as { quantity: number }[];
			expect(quants.reduce((s, x) => s + x.quantity, 0)).toBe(r.on_hand);
		}
	}, 120000);
});
