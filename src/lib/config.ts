// One place for configuration. Provider base URLs point at the simulator locally and in CI; at the real APIs in production.
const env = (k: string, d: string) => process.env[k] ?? d;
export const config = {
	port: Number(env('PORT', '8080')),
	databaseUrl: env('DATABASE_URL', 'postgres://wms:wms-local-only@localhost:5432/wms'),
	redisUrl: env('REDIS_URL', 'redis://localhost:6379'),
	shopify: { base: env('SHOPIFY_BASE', 'http://localhost:9300'), apiVersion: '2026-10', token: env('SHOPIFY_ACCESS_TOKEN', 'shpat_local_only'),
		webhookSecret: env('SHOPIFY_WEBHOOK_SECRET', 'shopify-webhook-local-only') },
	easypost: { base: env('EASYPOST_BASE', 'http://localhost:9300/easypost'), key: env('EASYPOST_API_KEY', 'EZTK_local_only'),
		webhookSecret: env('EASYPOST_WEBHOOK_SECRET', 'easypost-webhook-local-only') },
	shippo: { base: env('SHIPPO_BASE', 'http://localhost:9300/shippo'), key: env('SHIPPO_API_KEY', 'shippo_test_local_only') },
	shipstation: { base: env('SHIPSTATION_BASE', 'http://localhost:9300/shipstation'), key: env('SHIPSTATION_KEY', 'ss-key'), secret: env('SHIPSTATION_SECRET', 'ss-secret') },
	odoo: { base: env('ODOO_BASE', 'http://localhost:8069'), db: env('ODOO_DB', 'odoo'), apiKey: env('ODOO_API_KEY', '') },
	smtp: { host: env('SMTP_HOST', 'localhost'), port: Number(env('SMTP_PORT', '1025')), from: env('MAIL_FROM', 'orders@kettle-and-co.example') },
	returnWindowDays: Number(env('RETURN_WINDOW_DAYS', '30')),
	providerTimeoutMs: Number(env('PROVIDER_TIMEOUT_MS', '4000')),
};
