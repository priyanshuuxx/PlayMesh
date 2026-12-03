import { Redis } from 'ioredis';
const store = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    })
  : null;
if (store) {
  store.on('error', () => {});
  store.connect().catch(() => {});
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
