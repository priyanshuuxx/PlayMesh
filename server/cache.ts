import { Redis } from 'ioredis';
import { redisUrl } from './redis.js';
const store = process.env.REDIS_URL
  ? new Redis(redisUrl().toString(), {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      connectTimeout: 10000,
    })
  : null;
if (store) {
  store.on('error', () => {});
  store.connect().catch(() => {});
}
export async function closeCache() {
  if (!store || store.status === 'end') return;
  if (store.status === 'ready') await store.quit().catch(() => store.disconnect());
  else store.disconnect();
}
export async function cached<T>(key: string, seconds: number, load: () => Promise<T>) {
  if (store?.status === 'ready') {
    const raw = await store.get('playmesh:' + key).catch(() => null);
    if (raw) {
      try {
        return JSON.parse(raw) as T;
      } catch {}
    }
  }
  const result = await load();
  if (store?.status === 'ready')
    await store.set('playmesh:' + key, JSON.stringify(result), 'EX', seconds).catch(() => {});
  return result;
}
export async function evict(key: string) {
  if (store?.status === 'ready') await store.del('playmesh:' + key).catch(() => {});
}
