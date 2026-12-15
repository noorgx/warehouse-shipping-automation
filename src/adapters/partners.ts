// Shopify Admin GraphQL (fulfilments), ShipStation (3PL orders), Odoo JSON-2 API (stock quants).
import { config } from '../lib/config.js';
import { call } from '../lib/http.js';

export async function shopifyFulfil(shopifyOrderId: string, tracking: { company: string; number: string; url: string }) {
	const query = `mutation fulfil($input: FulfillmentInput!) { fulfillmentCreate(fulfillment: $input) { fulfillment { id status } userErrors { field message } } }`;
	const variables = { input: { lineItemsByFulfillmentOrder: [{ fulfillmentOrderId: `gid://shopify/FulfillmentOrder/${shopifyOrderId}` }],
		trackingInfo: tracking, notifyCustomer: false } };
	const r = await call<{ data?: { fulfillmentCreate: { userErrors: { message: string }[] } }; errors?: unknown }>('shopify',
		`${config.shopify.base}/admin/api/${config.shopify.apiVersion}/graphql.json`,
		{ method: 'POST', headers: { 'x-shopify-access-token': config.shopify.token }, json: { query, variables } });
	const errs = r.data?.fulfillmentCreate.userErrors ?? [];
	if (r.errors || errs.length) throw new Error(`shopify fulfilment: ${JSON.stringify(r.errors ?? errs)}`);
}

export async function shipstationCreateOrder(order: { orderNumber: string; orderKey: string; email: string; shipTo: Record<string, string>; items: { sku: string; quantity: number }[] }) {
	const auth = 'Basic ' + Buffer.from(`${config.shipstation.key}:${config.shipstation.secret}`).toString('base64');
	return call<{ orderId: number; orderNumber: string }>('shipstation', `${config.shipstation.base}/orders/createorder`, { method: 'POST', headers: { authorization: auth },
		json: { orderNumber: order.orderNumber, orderKey: order.orderKey, orderDate: new Date().toISOString(), orderStatus: 'awaiting_shipment',
			customerEmail: order.email, billTo: order.shipTo, shipTo: order.shipTo, items: order.items } });
}

// Odoo 19+/20 JSON-2 API: POST /json/2/<model>/<method> with an API key (bearer) and the database header.
async function odoo<T>(model: string, method: string, args: Record<string, unknown>): Promise<T> {
	return call<T>('odoo', `${config.odoo.base}/json/2/${model}/${method}`, { method: 'POST',
		headers: { authorization: `bearer ${config.odoo.apiKey}`, 'x-odoo-database': config.odoo.db }, json: args });
}

export async function odooProductId(sku: string): Promise<number | null> {
	const r = await odoo<{ id: number }[]>('product.product', 'search_read', { domain: [['default_code', '=', sku]], fields: ['id'], limit: 1 });
	return r[0]?.id ?? null;
}

/** Set on-hand quantity in an Odoo stock location through an inventory adjustment (applied, so it shows in stock moves). */
export async function odooSetQuantity(productId: number, locationId: number, quantity: number): Promise<void> {
	const existing = await odoo<{ id: number }[]>('stock.quant', 'search_read',
		{ domain: [['product_id', '=', productId], ['location_id', '=', locationId]], fields: ['id'], limit: 1 });
	let id = existing[0]?.id;
	if (id) await odoo('stock.quant', 'write', { ids: [id], vals: { inventory_quantity: quantity } });
	else id = (await odoo<number[]>('stock.quant', 'create', { vals_list: [{ product_id: productId, location_id: locationId, inventory_quantity: quantity }] }))[0];
	await odoo('stock.quant', 'action_apply_inventory', { ids: [id] });
}

export async function odooQuantity(productId: number, locationId: number): Promise<number> {
	const r = await odoo<{ quantity: number }[]>('stock.quant', 'search_read',
		{ domain: [['product_id', '=', productId], ['location_id', '=', locationId]], fields: ['quantity'] });
	return r.reduce((s, q) => s + q.quantity, 0);
}
