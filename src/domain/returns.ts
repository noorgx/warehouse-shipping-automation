// Returns: eligibility, RMA, return label (cheapest return rate), restock on receipt.
import { randomBytes } from 'node:crypto';
import { adapterFor, quoteAll, type Address } from '../adapters/carriers.js';
import { config } from '../lib/config.js';
import { enqueue, pool, tx } from '../lib/db.js';
import { km } from './allocate.js';
import { choose } from './rates.js';
import { warehouseAddress } from './shipping.js';

export class ReturnError extends Error {
	constructor(public code: number, message: string) {
		super(message);
	}
}

export async function eligibleLines(orderNumber: string, email: string) {
	const o = (await pool.query('select * from orders where order_number = $1 and lower(email) = lower($2)', [orderNumber, email])).rows[0];
	if (!o) throw new ReturnError(404, 'no order with that number and email');
	const delivered = (await pool.query(`select max(e.occurred_at) as at from tracking_events e join shipments s on s.id = e.shipment_id
		where s.order_id = $1 and e.status = 'delivered'`, [o.id])).rows[0].at as Date | null;
	if (!delivered) throw new ReturnError(409, 'the order has not been delivered yet');
	const ageDays = (Date.now() - new Date(delivered).getTime()) / 86400000;
	if (ageDays > config.returnWindowDays) throw new ReturnError(409, `the ${config.returnWindowDays}-day return window has closed`);
	const lines = (await pool.query(`select l.sku, k.title, l.qty - coalesce((select sum(rl.qty) from return_lines rl join returns r on r.id = rl.return_id
		where r.order_id = l.order_id and rl.sku = l.sku and r.status <> 'rejected'), 0)::int as returnable
		from order_lines l join skus k using (sku) where l.order_id = $1 order by l.line_no`, [o.id])).rows;
	return { order: o, lines: lines.filter((l) => l.returnable > 0), windowDaysLeft: Math.floor(config.returnWindowDays - ageDays) };
}

export async function createReturn(orderNumber: string, email: string, items: { sku: string; qty: number }[], reason: string) {
	const { order, lines } = await eligibleLines(orderNumber, email);
	for (const it of items) {
		const l = lines.find((x) => x.sku === it.sku);
		if (!l || it.qty < 1 || it.qty > l.returnable) throw new ReturnError(422, `cannot return ${it.qty} x ${it.sku}`);
	}
	// Returns go to the nearest own warehouse.
	const locs = (await pool.query(`select id, lat, lon from locations where kind = 'own'`)).rows;
	const dest = { lat: order.ship_lat ?? 52.5, lon: order.ship_lon ?? -1.5 };
	const to = locs.sort((a, b) => km(a, dest) - km(b, dest))[0];
	const from: Address = { name: order.ship_name, street1: 'see order', city: 'see order', zip: order.ship_postcode, country: order.ship_country, email: order.email };
	const weight = items.reduce((s, i) => s + i.qty * 500, 0);
	const { quotes } = await quoteAll(from, warehouseAddress(to.id), { weightG: weight }, { isReturn: true });
	const pick = choose(quotes, 'standard');
	if (!pick) throw new ReturnError(502, 'no return rate available right now, try again shortly');
	const rma = 'RMA-' + randomBytes(4).toString('hex').toUpperCase();
	const label = await adapterFor(pick.provider).buy(pick, `wms-return-${rma}`);
	return tx(async (c) => {
		const r = await c.query(`insert into returns (rma, order_id, status, reason, label_url, tracking_code, location_id) values ($1, $2, 'label_sent', $3, $4, $5, $6) returning id`,
			[rma, order.id, reason.slice(0, 500), label.labelUrl, label.trackingCode, to.id]);
		for (const it of items) await c.query('insert into return_lines (return_id, sku, qty) values ($1, $2, $3)', [r.rows[0].id, it.sku, it.qty]);
		await enqueue(c, 'email', `return:${rma}`, { template: 'return_label', rma });
		return { rma, labelUrl: label.labelUrl, trackingCode: label.trackingCode, returnTo: to.id };
	});
}

/** Warehouse scans the parcel: stock goes back on hand at the return location, Odoo follows. */
export async function receiveReturn(rma: string) {
	return tx(async (c) => {
		const r = (await c.query(`update returns set status = 'received' where rma = $1 and status = 'label_sent' returning id, location_id`, [rma])).rows[0];
		if (!r) throw new ReturnError(409, 'unknown RMA or already received');
		const lines = (await c.query('select sku, qty from return_lines where return_id = $1', [r.id])).rows;
		for (const l of lines) {
			await c.query(`insert into stock_levels (location_id, sku, on_hand) values ($1, $2, $3)
				on conflict (location_id, sku) do update set on_hand = stock_levels.on_hand + excluded.on_hand, updated_at = now()`, [r.location_id, l.sku, l.qty]);
			await c.query(`insert into stock_moves (location_id, sku, delta_on_hand, reason, ref) values ($1, $2, $3, 'return', $4)`, [r.location_id, l.sku, l.qty, rma]);
			await enqueue(c, 'odoo_stock', `odoo:${r.location_id}:${l.sku}:return:${rma}`, { locationId: r.location_id, sku: l.sku });
		}
		await enqueue(c, 'email', `return-received:${rma}`, { template: 'return_received', rma });
		return { rma, restocked: lines };
	});
}
