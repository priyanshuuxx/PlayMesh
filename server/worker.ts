import 'dotenv/config';
if (!process.env.DATABASE_URL || !process.env.REDIS_URL)
  throw Error('A separate worker needs DATABASE_URL and REDIS_URL.');
const { Queue, Worker } = await import('bullmq');
const { sweep } = await import('./making.js');
const { dispatch, redisConnection, handleReplacement } = await import('./jobs.js');
const { migrate } = await import('./db.js');
await migrate();
const connection = redisConnection(),
  queue = new Queue('playmesh-maintenance', { connection });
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
worker.on('failed', (job, e) =>
  console.error(JSON.stringify({ level: 'error', job: job?.id, message: e.message })),
);
