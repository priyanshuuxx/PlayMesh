import { Queue } from 'bullmq';
import { query, transaction } from './db.js';
import { lockMatch, replace } from './matches.js';
export function redisConnection() {
  const u = new URL(process.env.REDIS_URL!);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    db: Number(u.pathname.slice(1) || 0),
    username: u.username || undefined,
    password: u.password || undefined,
    ...(u.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
export async function dispatch(queue: Queue) {
  const jobs = await query(
    'SELECT id,match_id FROM job_outbox WHERE delivered IS NULL ORDER BY created LIMIT 50',
  );
  for (const j of jobs) {
    await queue.add(
      'replacement',
      { match: j.match_id },
      {
        jobId: j.id,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 500,
        removeOnFail: 500,
      },
    );
    await query('UPDATE job_outbox SET delivered=now() WHERE id=$1', [j.id]);
  }
}
export async function handleReplacement(id: string) {
  await transaction(async (q) => replace(q, await lockMatch(q, id)));
}
