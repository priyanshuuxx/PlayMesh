import { randomBytes, createHash, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { query, transaction, type Query } from './db.js';
import { z } from 'zod';
const scrypt = promisify(derive);
export async function hash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + ((await scrypt(password, salt, 64)) as Buffer).toString('hex');
}
async function verify(password: string, stored: string) {
  const [salt, key] = stored.split(':');
  return timingSafeEqual((await scrypt(password, salt, 64)) as Buffer, Buffer.from(key, 'hex'));
}
let secret = process.env.JWT_SECRET;
if (!secret) {
  try {
    secret = await readFile('.local/jwt', 'utf8');
  } catch {
    secret = randomBytes(48).toString('hex');
    await writeFile('.local/jwt', secret, { mode: 0o600, flag: 'wx' });
  }
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const cookieSameSite = (process.env.COOKIE_SAME_SITE || (process.env.NODE_ENV === 'production' ? 'none' : 'strict')) as
  | 'strict'
  | 'lax'
  | 'none';
const cookieSecure = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';
const cookiePartitioned = process.env.COOKIE_PARTITIONED === 'true';
if (!['strict', 'lax', 'none'].includes(cookieSameSite))
  throw new Error('COOKIE_SAME_SITE must be strict, lax, or none.');
if (cookieSameSite === 'none' && !cookieSecure)
  throw new Error('COOKIE_SECURE=true is required when COOKIE_SAME_SITE=none.');
if (cookiePartitioned && (cookieSameSite !== 'none' || !cookieSecure))
  throw new Error('Partitioned cookies require COOKIE_SAME_SITE=none and COOKIE_SECURE=true.');
const authCookie = { httpOnly: true, sameSite: cookieSameSite, secure: cookieSecure, ...(cookiePartitioned ? { partitioned: true } : {}) };
export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const fail = (status: number, message: string): never => {
  throw new Failure(status, message);
};
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; name: string; role: string; sid: string };
    }
  }
}
export async function authenticate(req: Request, _: Response, next: NextFunction) {
  const raw = req.headers.authorization?.replace(/^Bearer /, '');
  if (raw) {
    try {
      const token = jwt.verify(raw, secret!, { algorithms: ['HS256'] }) as jwt.JwtPayload;
      const [user] = await query(
        'SELECT u.id,u.name,u.role,s.id sid FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.id=$1 AND u.id=$2 AND NOT suspended AND expires>now()',
        [token.sid, token.sub],
      );
      if (user) req.user = user as Request['user'];
    } catch {}
  }
  next();
}
export const user = (r: Request) => r.user ?? fail(401, 'Sign in to continue.');
export function admin(r: Request) {
  const u = user(r);
  if (u.role !== 'admin') fail(403, 'Administrator access required.');
  return u;
}
const refreshCookie = (r: Request) =>
  r.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('pm_refresh='))
    ?.slice(11) ?? '';
async function session(q: Query, id: string) {
  const refresh = randomBytes(48).toString('hex');
  const [s] = await q(
    "INSERT INTO sessions(user_id,token,expires) VALUES($1,$2,now()+interval '30 days') RETURNING id",
    [id, digest(refresh)],
  );
  return {
    refresh,
    access: jwt.sign({ sid: s.id }, secret!, { algorithm: 'HS256', subject: id, expiresIn: '15m' }),
  };
}
const credentials = z.object({
  email: z.email().toLowerCase(),
  password: z.string().min(10).max(128),
});
export function authRoutes(app: import('express').Express) {
  const send = (res: Response, s: { refresh: string; access: string }) =>
    res
      .cookie('pm_media', s.access, {
        ...authCookie,
        path: '/uploads',
        maxAge: 900000,
      })
      .cookie('pm_refresh', s.refresh, {
        ...authCookie,
        path: '/api/auth',
        maxAge: 2592000000,
      })
      .json({ token: s.access });
  app.get('/api/auth/state', (r, res) => res.json({ session: Boolean(refreshCookie(r)) }));
  app.post('/api/auth/register', async (r, res) => {
    const d = credentials
      .extend({
        name: z.string().trim().min(2).max(80),
        adult: z.literal(true),
        role: z.enum(['player', 'owner']).default('player'),
      })
      .parse(r.body);
    const pw = await hash(d.password);
    send(
      res,
      await transaction(async (q) => {
        const [u] = await q(
          'INSERT INTO users(name,email,password,role) VALUES($1,$2,$3,$4) RETURNING id',
          [d.name, d.email, pw, d.role],
        );
        return session(q, u.id);
      }),
    );
  });
  app.post('/api/auth/login', async (r, res) => {
    const d = credentials.parse(r.body);
    const [u] = await query('SELECT * FROM users WHERE email=$1 AND NOT suspended', [d.email]);
    if (!u || !(await verify(d.password, u.password))) fail(401, 'Email or password is incorrect.');
    send(res, await transaction((q) => session(q, u.id)));
  });
  app.post('/api/auth/refresh', async (r, res) =>
    send(
      res,
      await transaction(async (q) => {
        const [s] = await q(
          'DELETE FROM sessions WHERE token=$1 AND expires>now() RETURNING user_id',
          [digest(refreshCookie(r))],
        );
        if (!s) fail(401, 'Sign in to continue.');
        return session(q, s.user_id);
      }),
    ),
  );
  app.post('/api/auth/logout', async (r, res) => {
    await query('DELETE FROM sessions WHERE token=$1', [digest(refreshCookie(r))]);
    res
      .clearCookie('pm_media', { ...authCookie, path: '/uploads' })
      .clearCookie('pm_refresh', { ...authCookie, path: '/api/auth' })
      .json({ ok: true });
  });
  app.get('/api/me', async (r, res) => {
    res.json((await query('SELECT id,name,role,profile,email,verified FROM users WHERE id=$1', [user(r).id]))[0]);
  });
  app.put('/api/me', async (r, res) => {
    const d = z
      .object({
        name: z.string().trim().min(2).max(80),
        city: z.string().max(100),
        sport: z.string().max(80),
        skill: z.string().max(40),
        discoverable: z.boolean(),
        replacement: z.boolean(),
        equipment: z.string().max(300),
      })
      .parse(r.body);
    await query('UPDATE users SET name=$2,profile=profile||$3::jsonb WHERE id=$1', [
      user(r).id,
      d.name,
      JSON.stringify(d),
    ]);
    res.json({ ok: true });
  });
  app.delete('/api/me', async (r, res) => {
    const u = user(r);
    const [a] = await query('SELECT password FROM users WHERE id=$1', [u.id]);
    if (!(await verify(z.string().max(128).parse(r.body.password), a.password)))
      fail(403, 'Incorrect password.');
    await transaction(async (q) => {
      await q("UPDATE matches SET status='cancelled' WHERE host_id=$1 AND ends>now()", [u.id]);
      await q('DELETE FROM users WHERE id=$1', [u.id]);
    });
    res.json({ ok: true });
  });
}
