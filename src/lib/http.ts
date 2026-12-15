import { config } from './config.js';

export class ProviderError extends Error {
	constructor(public provider: string, public status: number, public body: string) {
		super(`${provider} HTTP ${status}: ${body.slice(0, 300)}`);
	}
}

export async function call<T>(provider: string, url: string, init: RequestInit & { json?: unknown }): Promise<T> {
	const headers = new Headers(init.headers);
	if (init.json !== undefined) headers.set('content-type', 'application/json');
	const r = await fetch(url, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
		signal: AbortSignal.timeout(config.providerTimeoutMs) });
	const text = await r.text();
	if (!r.ok) throw new ProviderError(provider, r.status, text);
	return (text ? JSON.parse(text) : {}) as T;
}
