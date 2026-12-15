import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { km, plan, type Location, type Stock } from '../../src/domain/allocate.js';
import { choose, type Quote } from '../../src/domain/rates.js';
import { easypostValid, shopifyValid } from '../../src/domain/signatures.js';
import { backorderText } from '../../src/domain/emails.js';

const LOCS: Location[] = [
	{ id: 'lon-wh', kind: 'own', lat: 51.5072, lon: -0.1276 },
	{ id: 'man-wh', kind: 'own', lat: 53.4808, lon: -2.2426 },
	{ id: 'nl-3pl', kind: '3pl', lat: 51.9244, lon: 4.4777 },
];
const stock = (o: Record<string, Record<string, number>>): Stock => new Map(Object.entries(o).map(([l, s]) => [l, new Map(Object.entries(s))]));
const LEEDS = { lat: 53.8008, lon: -1.5491 };
const BRIGHTON = { lat: 50.8225, lon: -0.1372 };

describe('allocation', () => {
	it('ships from the nearest location that has the whole order', () => {
		const p = plan([{ sku: 'A', qty: 2 }, { sku: 'B', qty: 1 }], LOCS, stock({ 'lon-wh': { A: 5, B: 5 }, 'man-wh': { A: 5, B: 5 } }), LEEDS);
		expect(p.locationsUsed).toBe(1);
		expect(new Set(p.picks.map((x) => x.locationId))).toEqual(new Set(['man-wh']));
	});
	it('prefers a farther single location over a split', () => {
		const p = plan([{ sku: 'A', qty: 1 }, { sku: 'B', qty: 1 }], LOCS, stock({ 'man-wh': { A: 1 }, 'lon-wh': { A: 1, B: 1 } }), LEEDS);
		expect(p.picks.every((x) => x.locationId === 'lon-wh')).toBe(true);
	});
	it('splits nearest-first when no location has everything, and reports shortages', () => {
		const p = plan([{ sku: 'A', qty: 5 }], LOCS, stock({ 'lon-wh': { A: 2 }, 'man-wh': { A: 1 }, 'nl-3pl': { A: 1 } }), BRIGHTON);
		expect(p.picks).toEqual([{ locationId: 'lon-wh', sku: 'A', qty: 2 }, { locationId: 'man-wh', sku: 'A', qty: 1 }, { locationId: 'nl-3pl', sku: 'A', qty: 1 }]);
		expect(p.shortages).toEqual([{ sku: 'A', qty: 1 }]);
	});
	it('reuses a location already in the order before opening another parcel', () => {
		const p = plan([{ sku: 'A', qty: 1 }, { sku: 'B', qty: 1 }], LOCS, stock({ 'lon-wh': { A: 1 }, 'man-wh': { B: 1 }, 'nl-3pl': { B: 1, X: 1 } }), BRIGHTON);
		expect(p.locationsUsed).toBe(2);
	});
	it('distance is sane', () => {
		expect(Math.round(km(LOCS[0], LOCS[1]))).toBe(262);
	});
});

const q = (over: Partial<Quote>): Quote => ({ provider: 'easypost', providerShipmentId: 's', rateId: 'r', carrier: 'RoyalMail', service: 'X', amount: 5, currency: 'GBP', estDays: 3, ...over });

describe('rate choice', () => {
	it('cheapest within the promise', () => {
		const pick = choose([q({ amount: 3.2, estDays: 6 }), q({ amount: 4.1, estDays: 3, provider: 'shippo' }), q({ amount: 4.5, estDays: 2 })], 'standard');
		expect(pick?.amount).toBe(4.1);
	});
	it('express never downgrades to a slow service', () => {
		expect(choose([q({ amount: 3, estDays: 4 })], 'express')).toBeNull();
		expect(choose([q({ amount: 9, estDays: 1 }), q({ amount: 7, estDays: 2 })], 'express')?.amount).toBe(7);
	});
	it('standard falls back to cheapest if nobody meets the promise', () => {
		expect(choose([q({ amount: 6, estDays: 7 }), q({ amount: 5, estDays: null })], 'standard')?.amount).toBe(5);
	});
});

describe('webhook signatures', () => {
	it('Shopify and EasyPost', () => {
		const body = '{"id":1}';
		expect(shopifyValid('s', body, createHmac('sha256', 's').update(body).digest('base64'))).toBe(true);
		expect(shopifyValid('s', body + ' ', createHmac('sha256', 's').update(body).digest('base64'))).toBe(false);
		expect(easypostValid('k', body, 'hmac-sha256-hex=' + createHmac('sha256', 'k').update(body).digest('hex'))).toBe(true);
		expect(easypostValid('k', body, undefined)).toBe(false);
	});
});

describe('backorder email', () => {
	it('lists each missing item by name and quantity, not as raw data', () => {
		const text = backorderText([{ sku: 'KETTLE-1', qty: 1 }, { sku: 'MUG-BLK', qty: 2 }], new Map([['KETTLE-1', 'Gooseneck kettle'], ['MUG-BLK', 'Stoneware mug, black']]));
		expect(text).toBe('These items will ship separately when back in stock:\n- 1 x Gooseneck kettle (KETTLE-1)\n- 2 x Stoneware mug, black (MUG-BLK)\n');
	});

	it('falls back to the SKU when a title is missing', () => {
		expect(backorderText([{ sku: 'NEW-1', qty: 3 }], new Map())).toContain('- 3 x NEW-1\n');
	});
});
