import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { z } from 'zod';
import { ingest, ShopifyOrder } from './domain/orders.js';
import { createReturn, eligibleLines, receiveReturn, ReturnError } from './domain/returns.js';
import { easypostValid, shopifyValid } from './domain/signatures.js';
import { onTracking } from './domain/tracking.js';
import { config } from './lib/config.js';
import { pool } from './lib/db.js';

export function build() {
	const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, bodyLimit: 1_000_000 });
	// Webhook signatures cover the raw bytes: keep them.
	app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
		(req as unknown as { rawBody: Buffer }).rawBody = body as Buffer;
		try {
			done(null, (body as Buffer).length ? JSON.parse((body as Buffer).toString('utf8')) : {});
		} catch (e) {
			done(e as Error, undefined);
		}
	});
	const raw = (req: unknown) => (req as { rawBody: Buffer }).rawBody;

	async function once(source: string, id: string, topic: string): Promise<boolean> {
		const r = await pool.query('insert into inbox (source, event_id, topic) values ($1, $2, $3) on conflict do nothing', [source, id, topic]);
		return r.rowCount === 1;
	}

	app.post('/webhooks/shopify/orders-create', async (req, reply) => {
		if (!shopifyValid(config.shopify.webhookSecret, raw(req), req.headers['x-shopify-hmac-sha256'] as string)) return reply.code(401).send({ error: 'bad hmac' });
		const webhookId = String(req.headers['x-shopify-webhook-id'] ?? '');
		if (webhookId && !(await once('shopify', webhookId, 'orders/create'))) return reply.code(200).send({ duplicate: true });
		const parsed = ShopifyOrder.safeParse(req.body);
		if (!parsed.success) return reply.code(422).send({ error: 'unexpected payload', issues: parsed.error.issues.slice(0, 5) });
		return reply.code(200).send(await ingest(parsed.data));       // Shopify wants a fast 2xx; shipping runs in the worker
	});

	app.post('/webhooks/easypost', async (req, reply) => {
		if (!easypostValid(config.easypost.webhookSecret, raw(req), req.headers['x-hmac-signature'] as string)) return reply.code(401).send({ error: 'bad signature' });
		const ev = req.body as { id: string; description: string; result: { tracking_code: string; status: string; tracking_details?: { message: string; datetime: string }[] } };
		if (!(await once('easypost', ev.id, ev.description))) return { duplicate: true };
		if (ev.description !== 'tracker.updated') return { ignored: ev.description };
		const last = ev.result.tracking_details?.at(-1);
		return { result: await onTracking(ev.result.tracking_code, ev.result.status, last?.message ?? '', last?.datetime ?? new Date().toISOString()) };
	});

	app.post('/webhooks/shipstation/ship-notify', async (req, reply) => {
		// ShipStation SHIP_NOTIFY for 3PL parcels: the 3PL has shipped; record tracking and move the units out.
		const b = req.body as { shipmentId: number; orderKey: string; trackingNumber: string; carrierCode: string };
		if (!(await once('shipstation', String(b.shipmentId), 'SHIP_NOTIFY'))) return { duplicate: true };
		const id = Number(String(b.orderKey).replace('wms-', ''));
		const c = await pool.connect();
		try {
			await c.query('begin');
			const s = (await c.query(`update shipments set tracking_code = $2, carrier = $3, status = 'labelled' where id = $1 and status = 'sent_to_3pl' returning location_id`,
				[id, b.trackingNumber, b.carrierCode])).rows[0];
			if (s) {
				for (const a of (await c.query('select sku, qty from allocations where shipment_id = $1', [id])).rows) {
					await c.query('update stock_levels set on_hand = on_hand - $3, reserved = reserved - $3 where location_id = $1 and sku = $2', [s.location_id, a.sku, a.qty]);
					await c.query(`insert into stock_moves (location_id, sku, delta_on_hand, delta_reserved, reason, ref) values ($1, $2, -($3::int), -($3::int), '3pl-ship', $4)`, [s.location_id, a.sku, a.qty, String(id)]);
				}
			}
			await c.query('commit');
		} catch (e) {
			await c.query('rollback');
			throw e;
		} finally {
			c.release();
		}
		return reply.code(200).send({ ok: true });
	});

	const Lookup = z.object({ orderNumber: z.string().min(1).max(40), email: z.string().email() });
	app.post('/api/returns/lookup', async (req, reply) => {
		const b = Lookup.safeParse(req.body);
		if (!b.success) return reply.code(422).send({ error: 'order number and email required' });
		try {
			const r = await eligibleLines(b.data.orderNumber, b.data.email);
			return { orderNumber: r.order.order_number, lines: r.lines, windowDaysLeft: r.windowDaysLeft };
		} catch (e) {
			if (e instanceof ReturnError) return reply.code(e.code).send({ error: e.message });
			throw e;
		}
	});
	const Create = Lookup.extend({ reason: z.string().min(3).max(500), items: z.array(z.object({ sku: z.string(), qty: z.number().int().positive() })).min(1) });
	app.post('/api/returns', async (req, reply) => {
		const b = Create.safeParse(req.body);
		if (!b.success) return reply.code(422).send({ error: 'invalid return request' });
		try {
			return reply.code(201).send(await createReturn(b.data.orderNumber, b.data.email, b.data.items, b.data.reason));
		} catch (e) {
			if (e instanceof ReturnError) return reply.code(e.code).send({ error: e.message });
			throw e;
		}
	});
	app.post('/api/returns/:rma/receive', async (req, reply) => {
		if (req.headers.authorization !== `Bearer ${process.env.WAREHOUSE_TOKEN ?? 'warehouse-local-only'}`) return reply.code(401).send({ error: 'warehouse token required' });
		try {
			return await receiveReturn((req.params as { rma: string }).rma);
		} catch (e) {
			if (e instanceof ReturnError) return reply.code(e.code).send({ error: e.message });
			throw e;
		}
	});

	app.post('/api/admin/odoo-sync', async (req, reply) => {
		// Full push: one outbox job per stock row (absolute quantities, so re-running converges). Used for the first sync and reconciles.
		if (req.headers.authorization !== `Bearer ${process.env.WAREHOUSE_TOKEN ?? 'warehouse-local-only'}`) return reply.code(401).send({ error: 'token required' });
		const r = await pool.query(`insert into outbox (kind, dedupe_key, payload)
			select 'odoo_stock', 'odoo:' || location_id || ':' || sku || ':full:' || $1, jsonb_build_object('locationId', location_id, 'sku', sku) from stock_levels
			on conflict do nothing`, [Date.now()]);
		return { queued: r.rowCount };
	});

	app.get('/api/stock', async () => (await pool.query('select location_id, sku, on_hand, reserved, on_hand - reserved as available from stock_levels order by 1, 2')).rows);
	app.get('/healthz', async () => {
		await pool.query('select 1');
		return { ok: true };
	});
	app.register(fastifyStatic, { root: path.resolve(process.cwd(), 'portal'), prefix: '/returns/' });
	return app;
}

if (process.argv[1]?.endsWith('server.js') || process.argv[1]?.endsWith('server.ts')) {
	build().listen({ port: config.port, host: '0.0.0.0' });
}
