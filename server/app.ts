import { geocoding } from './geocoding.js';
import { homeRoutes } from './home.js';
import { venuesAdmin } from './venues-admin.js';
import { searchRoutes } from './search.js';
import { preferences } from './preferences.js';
import { management } from './management.js';
import { operations } from './operations.js';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { authenticate, authRoutes, Failure } from './security.js';
import { matchRoutes } from './matches.js';
import { communityRoutes } from './community.js';
import { makingRoutes } from './making.js';
import { assistantRoutes } from './assistant.js';
import { uploadRoutes, uploadDir } from './uploads.js';
import { query } from './db.js';
import { crossOriginMiddleware, webOrigins } from './origins.js';
export const app = express();
app.locals.startupReady = process.env.NODE_ENV !== 'production';
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.use(
  helmet({
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      directives: {
        'script-src':
          process.env.NODE_ENV === 'development' ? ["'self'", "'unsafe-inline'"] : ["'self'"],
        'img-src': ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org'],
        'connect-src': [
          "'self'",
          'ws://127.0.0.1:*',
          'ws://localhost:*',
          ...webOrigins.flatMap((origin) => {
            const url = new URL(origin);
            return [origin, `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`];
          }),
        ],
        'upgrade-insecure-requests': null,
      },
    },
    strictTransportSecurity: false,
  }),
);
app.use(['/api', '/uploads'], crossOriginMiddleware);
app.use(
  '/api',
  rateLimit({ windowMs: 60000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }),
);
app.use(
  '/api/auth',
  rateLimit({
    windowMs: 60000,
    limit: 30,
    skip: (r) => r.method === 'GET' && r.path === '/state',
  }),
);
app.use(express.json({ limit: '40kb' }));
app.get('/api/health', async (_, res) =>
  app.locals.startupReady
    ? res.json({ status: 'ok', ...(await query('SELECT PostGIS_Version() spatial'))[0] })
    : res.status(503).json({ status: 'starting' }),
);
app.use('/api', (_, res, next) =>
  app.locals.startupReady ? next() : res.status(503).json({ status: 'starting' }),
);
app.use('/api', authenticate);
app.use('/api', (r, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method))
    res.once('finish', () => {
      if (res.statusCode >= 400) return;
      const match = /^\/matches\/([0-9a-f-]{36})(?:\/|$)/.exec(r.originalUrl.slice(4));
      if (match)
        app
          .get('announce')?.(match[1])
          .catch(() => {});
      if (r.user)
        app
          .get('io')
          ?.to('user:' + r.user.id)
          .emit('refresh');
    });
  next();
});
app.get('/api/info', async (_, res) =>
  res.json({ demo: (await query('SELECT 1 FROM venues WHERE demo LIMIT 1')).length > 0 }),
);
geocoding(app);
homeRoutes(app);
searchRoutes(app);
venuesAdmin(app);
preferences(app);
management(app);
operations(app);
authRoutes(app);
matchRoutes(app);
makingRoutes(app);
communityRoutes(app);
assistantRoutes(app);
uploadRoutes(app);
app.use('/uploads', async (r, res, next) => {
  const name = r.path.slice(1).replace(/^thumb-/, '');
  if (!/^[0-9a-f-]{36}\.webp$/.test(name)) return res.sendStatus(404);
  const mediaCookie = r.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('pm_media='))
    ?.slice(9);
  if (mediaCookie) {
    r.headers.authorization = 'Bearer ' + mediaCookie;
    await authenticate(r, res, () => {});
  }
  const [p] = await query(
    `SELECT 1 FROM photos f LEFT JOIN matches m ON m.id=f.match_id LEFT JOIN users u ON u.id=f.profile_id WHERE f.path=$1 AND NOT f.hidden AND (m.id IS NULL OR (m.visibility='public' AND NOT m.moderated AND m.status<>'draft') OR m.host_id=$2 OR EXISTS(SELECT 1 FROM participants p WHERE p.match_id=m.id AND p.user_id=$2 AND p.status<>'cancelled') OR $3='admin') AND (u.id IS NULL OR u.id=$2 OR u.profile->>'discoverable'='true' OR $3='admin')`,
    ['/uploads/' + name, r.user?.id ?? null, r.user?.role || ''],
  );
  res.setHeader('Cache-Control', 'private, no-store');
  if (!p) return res.sendStatus(404);
  next();
});
app.use('/uploads', express.static(uploadDir, { dotfiles: 'deny', index: false }));
app.use('/api', (_, res) => res.status(404).json({ error: 'Endpoint was not found.' }));
app.use(((e: any, _r, res, _next) => {
  const status =
    e instanceof Failure
      ? e.status
      : e instanceof ZodError ||
          e.code === '22P02' ||
          e.code === '23503' ||
          e.code === 'LIMIT_FILE_SIZE'
        ? 400
        : e.code === '23505'
          ? 409
          : (e.status ?? 500);
  if (status >= 500)
    console.error(JSON.stringify({ level: 'error', code: e.code, message: e.message }));
  res.status(status).json({
    error:
      e instanceof ZodError
        ? e.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', ')
        : e instanceof Failure
          ? e.message
          : status === 409
            ? 'This record already exists.'
            : status === 400
              ? 'Check the submitted information.'
              : 'Unable to complete this request.',
  });
}) as express.ErrorRequestHandler);
