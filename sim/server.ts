// Provider simulator for local runs and CI: EasyPost, Shippo, ShipStation and the Shopify Admin GraphQL endpoint, with the
// request/response shapes the adapters use. It also sends signed webhooks (Shopify orders/create, EasyPost tracker.updated,
// ShipStation SHIP_NOTIFY) and can fail on purpose. Live accounts replace it by changing the *_BASE variables.
import { createHmac, randomUUID } from 'node:crypto';
import Fastify from 'fastify';

const APP = process.env.APP_URL ?? 'http://localhost:8080';
const SHOPIFY_SECRET = process.env.SHOPIFY_WEBHOOK_SECRET ?? 'shopify-webhook-local-only';
const EASYPOST_SECRET = process.env.EASYPOST_WEBHOOK_SECRET ?? 'easypost-webhook-local-only';
const app = Fastify({ logger: false });
const calls: { provider: string; path: string; body: unknown; at: string }[] = [];
const failures: Record<string, number> = {};
const labels = new Map<string, unknown>();       // idempotency-key -> label response
let seq = 1000;

const record = (provider: string, path: string, body: unknown) => calls.push({ provider, path, body, at: new Date().toISOString() });
const failing = (p: string) => (failures[p] ?? 0) > 0 && failures[p]-- > 0;
const oz = (b: { parcel?: { weight?: number } }) => Number(b.parcel?.weight ?? 16);

app.post('/easypost/v2/shipments', async (req, reply) => {
	const b = (req.body as { shipment: { parcel: { weight: number }; to_address: { country: string } } }).shipment;
	record('easypost', 'shipments', b);
	if (failing('easypost')) return reply.code(503).send({ error: { code: 'SERVICE_UNAVAILABLE', message: 'try later' } });
	const w = oz(b);
	const intl = b.to_address.country !== 'GB';
	const id = `shp_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
	return { id, rates: [
		{ id: `rate_${seq++}`, carrier: 'RoyalMail', service: 'Tracked48', rate: (3.35 + w * 0.02).toFixed(2), currency: 'GBP', delivery_days: intl ? 5 : 3 },
		{ id: `rate_${seq++}`, carrier: 'RoyalMail', service: 'Tracked24', rate: (4.55 + w * 0.025).toFixed(2), currency: 'GBP', delivery_days: intl ? 4 : 1 },
		{ id: `rate_${seq++}`, carrier: 'DPD', service: 'NextDay', rate: (6.9 + w * 0.01).toFixed(2), currency: 'GBP', delivery_days: 1 },
	] };
});
app.post('/easypost/v2/shipments/:id/buy', async (req) => {
	const key = String(req.headers['idempotency-key'] ?? randomUUID());
	if (!labels.has(key)) {
		const code = `EZ${seq++}GB`;
		labels.set(key, { tracking_code: code, postage_label: { label_url: `https://labels.sim/easypost/${code}.pdf` } });
		record('easypost', 'buy', { shipment: (req.params as { id: string }).id, rate: (req.body as { rate: { id: string } }).rate.id, key });
	}
	return labels.get(key);
});
app.post('/shippo/shipments', async (req, reply) => {
	const b = req.body as { parcels: { weight: string }[]; address_to: { country: string } };
	record('shippo', 'shipments', b);
	if (failing('shippo')) return reply.code(503).send({ detail: 'unavailable' });
	const g = Number(b.parcels[0].weight);
	return { object_id: randomUUID().replace(/-/g, ''), rates: [
		{ object_id: `r_${seq++}`, provider: 'Evri', servicelevel: { name: 'Standard 48' }, amount: (2.95 + g * 0.0009).toFixed(2), currency: 'GBP', estimated_days: 3 },
		{ object_id: `r_${seq++}`, provider: 'Parcelforce', servicelevel: { name: 'express24' }, amount: (8.2 + g * 0.001).toFixed(2), currency: 'GBP', estimated_days: 1 },
	] };
});
app.post('/shippo/transactions', async (req) => {
	const key = String(req.headers['idempotency-key'] ?? randomUUID());
	if (!labels.has(key)) {
		const code = `SH${seq++}`;
		labels.set(key, { status: 'SUCCESS', tracking_number: code, label_url: `https://labels.sim/shippo/${code}.pdf` });
		record('shippo', 'transactions', { rate: (req.body as { rate: string }).rate, key });
	}
	return labels.get(key);
});
app.post('/shipstation/orders/createorder', async (req) => {
	const b = req.body as { orderKey: string };
	record('shipstation', 'createorder', b);
	return { orderId: seq++, orderNumber: (req.body as { orderNumber: string }).orderNumber, orderKey: b.orderKey };
});
app.post('/admin/api/:version/graphql.json', async (req, reply) => {
	if (!req.headers['x-shopify-access-token']) return reply.code(401).send({ errors: '[API] Invalid API key or access token' });
	record('shopify', 'graphql', req.body);
	return { data: { fulfillmentCreate: { fulfillment: { id: `gid://shopify/Fulfillment/${seq++}`, status: 'SUCCESS' }, userErrors: [] } } };
});

// --- control endpoints used by tests ---
app.get('/sim/calls', async (req) => {
	const p = (req.query as { provider?: string }).provider;
	return calls.filter((c) => !p || c.provider === p);
});
app.delete('/sim/calls', async () => {
	calls.length = 0;
	return { ok: true };
});
app.post('/sim/fail', async (req) => {
	const q = req.query as { provider: string; times?: string };
	failures[q.provider] = Number(q.times ?? 1);
	return failures;
});
async function send(path: string, body: unknown, headers: (raw: string) => Record<string, string>) {
	const raw = JSON.stringify(body);
	const r = await fetch(`${APP}${path}`, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...headers(raw) } });
	return { status: r.status, body: await r.json().catch(() => null) };
}
app.post('/sim/shopify-order', async (req) => {
	const { order, webhookId } = req.body as { order: unknown; webhookId?: string };
	return send('/webhooks/shopify/orders-create', order, ((raw: string) => ({ 'x-shopify-topic': 'orders/create', 'x-shopify-webhook-id': webhookId ?? randomUUID(),
		'x-shopify-hmac-sha256': createHmac('sha256', SHOPIFY_SECRET).update(raw).digest('base64') })));
});
app.post('/sim/track', async (req) => {
	const { trackingCode, status, eventId } = req.body as { trackingCode: string; status: string; eventId?: string };
	const ev = { id: eventId ?? `evt_${randomUUID()}`, object: 'Event', description: 'tracker.updated',
		result: { object: 'Tracker', tracking_code: trackingCode, status, tracking_details: [{ message: `Parcel ${status}`, status, datetime: new Date().toISOString() }] } };
	return send('/webhooks/easypost', ev, ((raw: string) => ({ 'x-hmac-signature': 'hmac-sha256-hex=' + createHmac('sha256', EASYPOST_SECRET).update(raw).digest('hex') })));
});
app.post('/sim/ship-notify', async (req) => send('/webhooks/shipstation/ship-notify', req.body, () => ({})));

app.listen({ port: Number(process.env.SIM_PORT ?? 9300), host: '0.0.0.0' });
