import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });
export type Tx = pg.PoolClient;

export async function tx<T>(fn: (c: Tx) => Promise<T>): Promise<T> {
	const c = await pool.connect();
	try {
		await c.query('begin');
		const out = await fn(c);
		await c.query('commit');
		return out;
	} catch (e) {
		await c.query('rollback');
		throw e;
	} finally {
		c.release();
	}
}

/** Queue a side effect in the same transaction as the state change (outbox). Same dedupe key twice = one effect. */
export async function enqueue(c: Tx, kind: string, dedupeKey: string, payload: unknown): Promise<boolean> {
	const r = await c.query('insert into outbox (kind, dedupe_key, payload) values ($1, $2, $3) on conflict (dedupe_key) do nothing', [kind, dedupeKey, payload]);
	return r.rowCount === 1;
}
