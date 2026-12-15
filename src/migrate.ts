import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pool } from './lib/db.js';

const dir = path.resolve(process.cwd(), 'sql');
await pool.query('create table if not exists schema_migrations (name text primary key, at timestamptz default now())');
const done = new Set((await pool.query('select name from schema_migrations')).rows.map((r) => r.name));
for (const f of readdirSync(dir).filter((x) => /^\d{3}_.*\.sql$/.test(x)).sort()) {
	if (done.has(f)) continue;
	await pool.query('begin');
	await pool.query(readFileSync(path.join(dir, f), 'utf8'));
	await pool.query('insert into schema_migrations (name) values ($1)', [f]);
	await pool.query('commit');
	console.log('applied', f);
}
await pool.end();
