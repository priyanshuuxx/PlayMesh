import 'dotenv/config';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeCache } from './cache.js';

export async function startWorker({ migrateFirst = true } = {}) {
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL)
    throw Error('The PlayMesh worker needs DATABASE_URL and REDIS_URL.');
  const { Queue, Worker } = await import('bullmq');
  const { sweep } = await import('./making.js');
  const { dispatch, redisConnection, handleReplacement } = await import('./jobs.js');
  if (migrateFirst) await (await import('./db.js')).migrate();
  const connection = redisConnection();
  const queue = new Queue('playmesh-maintenance', { connection });
  await queue.upsertJobScheduler(
    'sweep',
    { every: 15000 },
    {
      name: 'sweep',
      opts: {
        attempts: 4,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    },
  );
  const worker = new Worker(
    queue.name,
    async (job) => {
      if (job.name === 'replacement') await handleReplacement(job.data.match);
      else {
        await dispatch(queue);
        await sweep();
      }
    },
    { connection, concurrency: 1 },
  );
  worker.on('failed', (job, error) =>
    console.error(JSON.stringify({ level: 'error', job: job?.id, message: error.message })),
  );
  await Promise.all([queue.waitUntilReady(), worker.waitUntilReady()]);
  return async () => {
    await worker.close();
    await queue.close();
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const stop = await startWorker();
  let stopping = false;
  const shutdown = async (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    console.log(`Received ${signal}; stopping the PlayMesh worker.`);
    await stop();
    await closeCache();
    await (await import('./db.js')).close();
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}
