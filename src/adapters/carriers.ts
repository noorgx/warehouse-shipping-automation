// EasyPost and Shippo, normalised to one Quote shape. Request and response fields follow each provider's REST API.
import type { Quote } from '../domain/rates.js';
import { config } from '../lib/config.js';
import { call } from '../lib/http.js';

export interface Address { name: string; street1: string; city: string; zip: string; country: string; email?: string }
export interface Parcel { weightG: number }
export interface Label { trackingCode: string; labelUrl: string }

const basic = (user: string, pass = '') => 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
const oz = (g: number) => Math.round((g / 28.3495) * 10) / 10;

export interface CarrierAdapter {
	name: Quote['provider'];
	quote(from: Address, to: Address, parcel: Parcel, opts?: { isReturn?: boolean }): Promise<Quote[]>;
	buy(q: Quote, idempotencyKey: string): Promise<Label>;
}

export const easypost: CarrierAdapter = {
	name: 'easypost',
	async quote(from, to, parcel, opts) {
		const s = await call<{ id: string; rates: { id: string; carrier: string; service: string; rate: string; currency: string; delivery_days: number | null }[] }>(
			'easypost', `${config.easypost.base}/v2/shipments`, { method: 'POST', headers: { authorization: basic(config.easypost.key) },
				json: { shipment: { from_address: from, to_address: to, parcel: { weight: oz(parcel.weightG) }, is_return: !!opts?.isReturn } } });
		return s.rates.map((r) => ({ provider: 'easypost', providerShipmentId: s.id, rateId: r.id, carrier: r.carrier, service: r.service,
			amount: Number(r.rate), currency: r.currency, estDays: r.delivery_days }));
	},
	async buy(q, idempotencyKey) {
		const s = await call<{ tracking_code: string; postage_label: { label_url: string } }>('easypost', `${config.easypost.base}/v2/shipments/${q.providerShipmentId}/buy`,
			{ method: 'POST', headers: { authorization: basic(config.easypost.key), 'idempotency-key': idempotencyKey }, json: { rate: { id: q.rateId } } });
		return { trackingCode: s.tracking_code, labelUrl: s.postage_label.label_url };
	},
};

export const shippo: CarrierAdapter = {
	name: 'shippo',
	async quote(from, to, parcel, opts) {
		const s = await call<{ object_id: string; rates: { object_id: string; provider: string; servicelevel: { name: string }; amount: string; currency: string; estimated_days: number | null }[] }>(
			'shippo', `${config.shippo.base}/shipments`, { method: 'POST', headers: { authorization: `ShippoToken ${config.shippo.key}` },
				json: { address_from: from, address_to: to, parcels: [{ weight: String(parcel.weightG), mass_unit: 'g', length: '30', width: '20', height: '15', distance_unit: 'cm' }],
					extra: opts?.isReturn ? { is_return: true } : {}, async: false } });
		return s.rates.map((r) => ({ provider: 'shippo', providerShipmentId: s.object_id, rateId: r.object_id, carrier: r.provider, service: r.servicelevel.name,
			amount: Number(r.amount), currency: r.currency, estDays: r.estimated_days }));
	},
	async buy(q, idempotencyKey) {
		const t = await call<{ status: string; tracking_number: string; label_url: string; messages?: unknown[] }>('shippo', `${config.shippo.base}/transactions`,
			{ method: 'POST', headers: { authorization: `ShippoToken ${config.shippo.key}`, 'idempotency-key': idempotencyKey },
				json: { rate: q.rateId, label_file_type: 'PDF', async: false, metadata: idempotencyKey } });
		if (t.status !== 'SUCCESS') throw new Error(`shippo label failed: ${JSON.stringify(t.messages)}`);
		return { trackingCode: t.tracking_number, labelUrl: t.label_url };
	},
};

export const CARRIERS: CarrierAdapter[] = [easypost, shippo];

/** Ask every aggregator in parallel; a provider that fails or times out is skipped, not fatal. */
export async function quoteAll(from: Address, to: Address, parcel: Parcel, opts?: { isReturn?: boolean }, adapters = CARRIERS):
	Promise<{ quotes: Quote[]; errors: string[] }> {
	const res = await Promise.allSettled(adapters.map((a) => a.quote(from, to, parcel, opts)));
	return {
		quotes: res.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
		errors: res.flatMap((r, i) => (r.status === 'rejected' ? [`${adapters[i].name}: ${(r.reason as Error).message}`] : [])),
	};
}

export const adapterFor = (provider: Quote['provider']) => CARRIERS.find((a) => a.name === provider)!;
