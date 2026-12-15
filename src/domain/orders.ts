// Shopify order -> allocation plan -> atomic reservations -> one shipment per location.
import { z } from 'zod';
import { enqueue, tx, type Tx } from '../lib/db.js';
import { plan, type Location, type Stock } from './allocate.js';

// The fields used from Shopify's orders/create webhook payload.
export const ShopifyOrder = z.object({
	id: z.union([z.number(), z.string()]).transform(String),
	name: z.string(),
	email: z.string().email(),
	shipping_lines: z.array(z.object({ code: z.string().optional(), title: z.string() })).default([]),
	shipping_address: z.object({ name: z.string(), address1: z.string(), city: z.string(), zip: z.string(), country_code: z.string(),
		latitude: z.number().nullable().optional(), longitude: z.number().nullable().optional() }),
	line_items: z.array(z.object({ sku: z.string(), quantity: z.number().int().positive(), price: z.string() })).min(1),
});
export type ShopifyOrderT = z.infer<typeof ShopifyOrder>;

export interface IngestResult { orderId: number; status: string; shipments: number[]; shortages: { sku: string; qty: number }[]; duplicate: boolean }

/** Reserve qty if available, atomically. The CHECK (reserved <= on_hand) is the second guard. */
async function reserve(c: Tx, locationId: string, sku: string, qty: number): Promise<boolean> {
	const r = await c.query(`update stock_levels set reserved = reserved + $3, updated_at = now()
		where location_id = $1 and sku = $2 and on_hand - reserved >= $3`, [locationId, sku, qty]);
	if (r.rowCount === 1) await c.query(`insert into stock_moves (location_id, sku, delta_reserved, reason) values ($1, $2, $3, 'reserve')`, [locationId, sku, qty]);
	return r.rowCount === 1;
}

export async function ingest(o: ShopifyOrderT, attempt = 0): Promise<IngestResult> {
	try {
		return await tx(async (c) => {
			const existing = await c.query('select id, status from orders where shopify_order_id = $1', [o.id]);
			if (existing.rowCount) return { orderId: existing.rows[0].id, status: existing.rows[0].status, shipments: [], shortages: [], duplicate: true };
			const a = o.shipping_address;
			const level = /express|next day|priority/i.test(o.shipping_lines.map((s) => `${s.code ?? ''} ${s.title}`).join(' ')) ? 'express' : 'standard';
			const ord = await c.query(`insert into orders (shopify_order_id, order_number, email, ship_name, ship_country, ship_postcode, ship_lat, ship_lon, service_level)
				values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`, [o.id, o.name, o.email, a.name, a.country_code, a.zip, a.latitude ?? null, a.longitude ?? null, level]);
			const orderId: number = ord.rows[0].id;
			for (const [i, li] of o.line_items.entries()) {
				await c.query('insert into order_lines (order_id, line_no, sku, qty, unit_price) values ($1, $2, $3, $4, $5)', [orderId, i + 1, li.sku, li.quantity, li.price]);
			}
			const locs = (await c.query('select id, kind, lat, lon from locations')).rows as Location[];
			// Lock this order's stock rows so the plan and the reservations see the same numbers.
			const skus = [...new Set(o.line_items.map((l) => l.sku))];
			const rows = (await c.query('select location_id, sku, on_hand - reserved as avail from stock_levels where sku = any($1) order by location_id, sku for update',
				[skus])).rows;
			const stock: Stock = new Map();
			for (const r of rows) (stock.get(r.location_id) ?? stock.set(r.location_id, new Map()).get(r.location_id)!).set(r.sku, Number(r.avail));
			const dest = { lat: a.latitude ?? 52.5, lon: a.longitude ?? -1.5 };
			const p = plan(o.line_items.map((l) => ({ sku: l.sku, qty: l.quantity })), locs, stock, dest);
			for (const pick of p.picks) {
				if (!(await reserve(c, pick.locationId, pick.sku, pick.qty))) throw new Error(`reservation lost for ${pick.sku}@${pick.locationId}`);
				await c.query('insert into allocations (order_id, location_id, sku, qty) values ($1, $2, $3, $4)', [orderId, pick.locationId, pick.sku, pick.qty]);
			}
			const shipments: number[] = [];
			for (const loc of [...new Set(p.picks.map((x) => x.locationId))]) {
				const w = await c.query(`select coalesce(sum(a.qty * s.weight_g), 0)::int as w from allocations a join skus s using (sku) where a.order_id = $1 and a.location_id = $2`, [orderId, loc]);
				const sh = await c.query('insert into shipments (order_id, location_id, weight_g) values ($1, $2, $3) returning id', [orderId, loc, w.rows[0].w]);
				await c.query('update allocations set shipment_id = $1 where order_id = $2 and location_id = $3', [sh.rows[0].id, orderId, loc]);
				shipments.push(sh.rows[0].id);
				await enqueue(c, 'ship', `ship:${sh.rows[0].id}`, { shipmentId: sh.rows[0].id });
			}
			const status = p.picks.length === 0 ? 'backordered' : p.shortages.length ? 'partially_allocated' : 'allocated';
			await c.query('update orders set status = $2 where id = $1', [orderId, status]);
			if (p.shortages.length) await enqueue(c, 'email', `backorder:${orderId}`, { template: 'backorder', orderId, shortages: p.shortages });
			return { orderId, status, shipments, shortages: p.shortages, duplicate: false };
		});
	} catch (e) {
		// Two webhooks for the same order racing: the loser hits the unique key; read the winner's result instead.
		if ((e as { code?: string }).code === '23505' && attempt === 0) return ingest(o, 1);
		throw e;
	}
}
