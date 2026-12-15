import { createHmac, timingSafeEqual } from 'node:crypto';

const eq = (a: string, b: string) => {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
};

/** Shopify: X-Shopify-Hmac-Sha256 = base64(HMAC-SHA256(app secret, raw body)). */
export const shopifyValid = (secret: string, raw: Buffer | string, header: string | undefined) =>
	!!header && eq(createHmac('sha256', secret).update(raw).digest('base64'), header);

/** EasyPost: X-Hmac-Signature = "hmac-sha256-hex=" + hex(HMAC-SHA256(webhook secret, raw body)). */
export const easypostValid = (secret: string, raw: Buffer | string, header: string | undefined) =>
	!!header && eq('hmac-sha256-hex=' + createHmac('sha256', secret).update(raw).digest('hex'), header);
