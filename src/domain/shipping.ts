// One shipment: own warehouse -> rate shop + buy label; 3PL -> send the order to ShipStation.
import { adapterFor, quoteAll, type Address } from '../adapters/carriers.js';
import { pool, enqueue, tx } from '../lib/db.js';
import { choose } from './rates.js';

const WAREHOUSE_ADDR: Record<string, Address> = {
	'lon-wh': { name: 'Kettle & Co London', street1: '1 Dock Road', city: 'London', zip: 'E16 1AA', country: 'GB' },
	'man-wh': { name: 'Kettle & Co Manchester', street1: '20 Trafford Way', city: 'Manchester', zip: 'M17 1AB', country: 'GB' },
	'nl-3pl': { name: 'Rotterdam Fulfilment BV', street1: 'Havenstraat 5', city: 'Rotterdam', zip: '3011 AA', country: 'NL' },
};
export const warehouseAddress = (id: string) => WAREHOUSE_ADDR[id];

export async function processShipment(shipmentId: number): Promise<string> {
	const { rows } = await pool.query(`select s.*, o.shopify_order_id, o.order_number, o.email, o.ship_name, o.ship_country, o.ship_postcode, o.service_level, l.kind
		from shipments s join orders o on o.id = s.order_id join locations l on l.id = s.location_id where s.id = $1`, [shipmentId]);
	const s = rows[0];
	if (!s) throw new Error(`shipment ${shipmentId} not found`);
	if (s.status !== 'pending' && s.status !== 'rated') return s.status;          // already done: retries are no-ops
	const to: Address = { name: s.ship_name, street1: 'see order', city: 'see order', zip: s.ship_postcode, country: s.ship_country, email: s.email };
	const items = (await pool.query('select sku, qty from allocations where shipment_id = $1 and not released', [shipmentId])).rows;

	if (s.kind === '3pl') {
		return tx(async (c) => {
			await c.query(`update shipments set status = 'sent_to_3pl', provider = 'shipstation' where id = $1 and status = 'pending'`, [shipmentId]);
			await enqueue(c, 'shipstation_order', `ss:${shipmentId}`, { shipmentId, orderNumber: `${s.order_number}-${s.location_id}`, orderKey: `wms-${shipmentId}`,
				email: s.email, shipTo: { name: s.ship_name, postalCode: s.ship_postcode, country: s.ship_country },
				items: items.map((i) => ({ sku: i.sku, quantity: i.qty })) });
			return 'sent_to_3pl';
		});
	}

	const { quotes, errors } = await quoteAll(warehouseAddress(s.location_id), to, { weightG: s.weight_g });
	const pick = choose(quotes, s.service_level);
	if (!pick) throw new Error(`no rate meets ${s.service_level} (${quotes.length} quotes; ${errors.join('; ') || 'no errors'})`);
	await pool.query(`update shipments set status = 'rated', rates = $2 where id = $1`, [shipmentId, JSON.stringify({ quotes, errors, chosen: pick })]);
	const label = await adapterFor(pick.provider).buy(pick, `wms-shipment-${shipmentId}`);
	return tx(async (c) => {
		const u = await c.query(`update shipments set status = 'labelled', carrier = $2, service = $3, rate_amount = $4, currency = $5, est_days = $6, provider = $7,
			provider_shipment_id = $8, label_url = $9, tracking_code = $10 where id = $1 and status = 'rated' returning id`,
			[shipmentId, pick.carrier, pick.service, pick.amount, pick.currency, pick.estDays, pick.provider, pick.providerShipmentId, label.labelUrl, label.trackingCode]);
		if (!u.rowCount) return 'labelled';
		// Units leave the building: reserved -> shipped (on_hand and reserved both go down).
		for (const i of items) {
			await c.query('update stock_levels set on_hand = on_hand - $3, reserved = reserved - $3, updated_at = now() where location_id = $1 and sku = $2',
				[s.location_id, i.sku, i.qty]);
			await c.query(`insert into stock_moves (location_id, sku, delta_on_hand, delta_reserved, reason, ref) values ($1, $2, -($3::int), -($3::int), 'ship', $4)`,
				[s.location_id, i.sku, i.qty, String(shipmentId)]);
			await enqueue(c, 'odoo_stock', `odoo:${s.location_id}:${i.sku}:ship:${shipmentId}`, { locationId: s.location_id, sku: i.sku });
		}
		await enqueue(c, 'shopify_fulfil', `fulfil:${shipmentId}`, { shipmentId, shopifyOrderId: s.shopify_order_id, company: pick.carrier, number: label.trackingCode });
		await enqueue(c, 'email', `shipped:${shipmentId}`, { template: 'shipped', shipmentId });
		return 'labelled';
	});
}
