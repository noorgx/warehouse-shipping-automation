// Outbox worker: claims pending side effects with SKIP LOCKED (several workers can run), retries with backoff, dead after 8.
import nodemailer from 'nodemailer';
import { odooProductId, odooSetQuantity, shipstationCreateOrder, shopifyFulfil } from '../adapters/partners.js';
import { backorderText, type Shortage } from '../domain/emails.js';
import { processShipment } from '../domain/shipping.js';
import { config } from '../lib/config.js';
import { pool } from '../lib/db.js';

const mailer = nodemailer.createTransport({ host: config.smtp.host, port: config.smtp.port, secure: false, ignoreTLS: true });
const MAX_ATTEMPTS = 8;

async function email(p: { template: string; shipmentId?: number; orderId?: number; rma?: string; shortages?: Shortage[] }) {
	let to: string, subject: string, text: string;
	if (p.shipmentId) {
		const s = (await pool.query(`select s.*, o.email, o.order_number from shipments s join orders o on o.id = s.order_id where s.id = $1`, [p.shipmentId])).rows[0];
		to = s.email;
		const words: Record<string, string> = { shipped: 'is on its way', tracking_in_transit: 'is in transit', tracking_out_for_delivery: 'is out for delivery today',
			tracking_delivered: 'has been delivered', tracking_exception: 'has a delivery problem; we are on it' };
		subject = `Order ${s.order_number} ${words[p.template] ?? p.template}`;
		text = `Your parcel ${words[p.template] ?? ''}.\nCarrier: ${s.carrier ?? 'our 3PL partner'}\nTracking: ${s.tracking_code ?? 'to follow'}\n`;
	} else if (p.rma) {
		const r = (await pool.query('select r.*, o.email, o.order_number from returns r join orders o on o.id = r.order_id where r.rma = $1', [p.rma])).rows[0];
		to = r.email;
		subject = p.template === 'return_label' ? `Return ${r.rma} for order ${r.order_number}: your label` : `Return ${r.rma} received`;
		text = p.template === 'return_label' ? `Print your label: ${r.label_url}\nTracking: ${r.tracking_code}\n` : 'We received your return and will refund within 3 working days.\n';
	} else {
		const o = (await pool.query('select email, order_number from orders where id = $1', [p.orderId])).rows[0];
		to = o.email;
		subject = `Order ${o.order_number}: some items are on backorder`;
		const shortages = p.shortages ?? [];
		const titles = new Map<string, string>((await pool.query('select sku, title from skus where sku = any($1)', [shortages.map((x) => x.sku)])).rows
			.map((r) => [r.sku, r.title]));
		text = backorderText(shortages, titles);
	}
	await mailer.sendMail({ from: config.smtp.from, to, subject, text });
}

async function odooStock(p: { locationId: string; sku: string }) {
	if (!config.odoo.apiKey) return;                                             // Odoo sync switched off
	const row = (await pool.query(`select s.on_hand, l.odoo_location_id, k.odoo_product_id from stock_levels s join locations l on l.id = s.location_id
		join skus k on k.sku = s.sku where s.location_id = $1 and s.sku = $2`, [p.locationId, p.sku])).rows[0];
	if (!row?.odoo_location_id) return;
	const productId = row.odoo_product_id ?? (await odooProductId(p.sku));
	if (!productId) throw new Error(`product ${p.sku} not in Odoo`);
	await odooSetQuantity(productId, row.odoo_location_id, row.on_hand);           // absolute value: replays converge
}

const HANDLERS: Record<string, (p: any) => Promise<unknown>> = {
	ship: (p) => processShipment(p.shipmentId),
	email,
	shopify_fulfil: (p) => shopifyFulfil(p.shopifyOrderId, { company: p.company, number: p.number, url: `https://track.example/${p.number}` }),
	shipstation_order: (p) => shipstationCreateOrder(p),
	odoo_stock: odooStock,
};

export async function drain(batch = 20): Promise<{ done: number; retried: number; dead: number }> {
	const out = { done: 0, retried: 0, dead: 0 };
	const c = await pool.connect();
	try {
		await c.query('begin');
		const rows = (await c.query(`select id, kind, payload, attempts from outbox where status = 'pending'
			and created_at + make_interval(secs => least(300, power(2, attempts)::int - 1)) <= now() order by id limit $1 for update skip locked`, [batch])).rows;
		for (const r of rows) {
			try {
				await HANDLERS[r.kind](r.payload);
				await c.query(`update outbox set status = 'done', attempts = attempts + 1, done_at = now(), last_error = null where id = $1`, [r.id]);
				out.done++;
			} catch (e) {
				const dead = r.attempts + 1 >= MAX_ATTEMPTS;
				await c.query(`update outbox set attempts = attempts + 1, last_error = $2, status = $3, created_at = case when $3 = 'pending' then now() else created_at end
					where id = $1`, [r.id, String((e as Error).message).slice(0, 1000), dead ? 'dead' : 'pending']);
				dead ? out.dead++ : out.retried++;
			}
		}
		await c.query('commit');
	} catch (e) {
		await c.query('rollback');
		throw e;
	} finally {
		c.release();
	}
	return out;
}
