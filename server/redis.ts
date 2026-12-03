export function redisUrl() {
  const value = process.env.REDIS_URL;
  if (!value) throw new Error('REDIS_URL is required to connect to Redis.');
  const url = new URL(value);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use the redis:// or rediss:// protocol.');
  }

  // Upstash requires TLS even when its copied Redis CLI URI uses redis://.
  if (url.protocol === 'redis:' && url.hostname.endsWith('.upstash.io')) {
    url.protocol = 'rediss:';
  }
  return url;
}

export function redisConnection() {
  const url = redisUrl();
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    db: Number(url.pathname.slice(1) || 0),
    username: url.username || undefined,
    password: url.password || undefined,
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
