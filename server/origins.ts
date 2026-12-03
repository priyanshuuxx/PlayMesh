const configuredOrigins = [process.env.APP_ORIGIN, ...(process.env.CORS_ORIGINS || '').split(',')]
  .map((value) => value?.trim())
  .filter((value): value is string => Boolean(value))
  .map((value) => {
    try {
      return new URL(value).origin;
    } catch {
      throw new Error(`Invalid web origin in APP_ORIGIN or CORS_ORIGINS: ${value}`);
    }
  });

export const webOrigins = [...new Set(configuredOrigins)];

export function allowsWebOrigin(origin: string) {
  if (webOrigins.includes(origin)) return true;
  if (process.env.NODE_ENV !== 'production') {
    try {
      const url = new URL(origin);
      return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    } catch {
      return false;
    }
  }
  return false;
}

export function crossOriginMiddleware(
  req: import('express').Request,
  res: import('express').Response,
  next: import('express').NextFunction,
) {
  const origin = req.get('Origin');
  if (origin && !allowsWebOrigin(origin))
    return res.status(403).json({ error: 'This website is not allowed to access PlayMesh.' });
  if (origin) {
    res.vary('Origin');
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}
