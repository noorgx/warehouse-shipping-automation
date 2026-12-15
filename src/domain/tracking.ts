// Carrier tracking updates -> one event per status -> customer email for the statuses customers care about.
import { enqueue, tx } from '../lib/db.js';

const MAP: Record<string, string> = { pre_transit: 'labelled', in_transit: 'in_transit', out_for_delivery: 'out_for_delivery', delivered: 'delivered',
	failure: 'exception', return_to_sender: 'exception', TRANSIT: 'in_transit', DELIVERED: 'delivered', FAILURE: 'exception' };
const NOTIFY = new Set(['in_transit', 'out_for_delivery', 'delivered', 'exception']);
const RANK: Record<string, number> = { labelled: 1, sent_to_3pl: 1, in_transit: 2, out_for_delivery: 3, delivered: 4, exception: 4 };

export async function onTracking(trackingCode: string, carrierStatus: string, detail: string, occurredAt: string): Promise<'unknown' | 'duplicate' | 'recorded'> {
	const status = MAP[carrierStatus];
	if (!status) return 'unknown';
	return tx(async (c) => {
		const s = (await c.query('select id, order_id, status from shipments where tracking_code = $1 for update', [trackingCode])).rows[0];
		if (!s) return 'unknown';
		const ins = await c.query(`insert into tracking_events (shipment_id, status, detail, occurred_at) values ($1, $2, $3, $4)
			on conflict (shipment_id, status) do nothing returning id`, [s.id, status, detail, occurredAt]);
		if (!ins.rowCount) return 'duplicate';
		if ((RANK[status] ?? 0) >= (RANK[s.status] ?? 0)) await c.query('update shipments set status = $2 where id = $1', [s.id, status]);   // out-of-order updates never move backwards
		if (NOTIFY.has(status)) await enqueue(c, 'email', `track:${s.id}:${status}`, { template: `tracking_${status}`, shipmentId: s.id });
		if (status === 'delivered') {
			await c.query(`update orders set status = 'delivered' where id = $1 and not exists
				(select 1 from shipments where order_id = $1 and status <> 'delivered')`, [s.order_id]);
		}
		return 'recorded';
	});
}
