// Drains the outbox continuously. Run several replicas: rows are claimed with SKIP LOCKED.
import { drain } from './jobs/outbox.js';

let stop = false;
process.on('SIGTERM', () => (stop = true));
while (!stop) {
	const r = await drain();
	if (r.done + r.retried + r.dead) console.log(JSON.stringify({ at: new Date().toISOString(), ...r }));
	else await new Promise((res) => setTimeout(res, 500));
}
