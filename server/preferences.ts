import { z } from 'zod';
import type { Express } from 'express';
import { query } from './db.js';
import { user } from './security.js';
import { coords, filters, discover } from './matches.js';
export function preferences(app: Express) {
  app.put('/api/preferences', async (r, res) => {
    const d = z
      .object({
        locality: z.string().max(100),
        radius: z.coerce.number().int().min(1).max(15),
        budget: z.coerce.number().min(0).max(100000),
        position: z.string().max(80),
        availability: z.string().max(300),
        newCity: z.boolean(),
        notify: z.boolean(),
        desktopAlerts: z.boolean().default(false),
        quietFrom: z
          .union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)])
          .default(''),
        quietUntil: z
          .union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)])
          .default(''),
        sports: z
          .array(
            z.object({
              activity_id: z.number().int().positive(),
              skill: z.enum(['Beginner', 'Intermediate', 'Advanced', 'All levels']),
            }),
          )
          .max(40),
      })
      .strict()
      .parse(r.body);
    await query('UPDATE users SET profile=profile||$2::jsonb WHERE id=$1', [
      user(r).id,
      JSON.stringify(d),
    ]);
    res.json({ ok: true });
  });
  app.post('/api/subscriptions', async (r, res) => {
    const d = z
      .object({
        ...coords,
        activity_id: z.coerce.number().int().positive(),
        radius: z.coerce.number().int().min(1).max(15),
        budget: z.coerce.number().min(0).max(100000),
      })
      .parse(r.body);
    await query(
      'INSERT INTO subscriptions(user_id,activity_id,location,radius,budget) VALUES($1,$2,ST_SetSRID(ST_MakePoint($3,$4),4326),$5,$6) ON CONFLICT(user_id,activity_id) DO UPDATE SET location=excluded.location,radius=excluded.radius,budget=excluded.budget,created=now()',
      [user(r).id, d.activity_id, d.lng, d.lat, d.radius, d.budget],
    );
    res.json({ ok: true });
  });
  app.get('/api/subscriptions', async (r, res) =>
    res.json(
      await query(
        'SELECT s.activity_id,a.name,s.radius,s.budget FROM subscriptions s JOIN activities a ON a.id=s.activity_id WHERE user_id=$1',
        [user(r).id],
      ),
    ),
  );
  app.delete('/api/subscriptions/:activity', async (r, res) => {
    await query('DELETE FROM subscriptions WHERE user_id=$1 AND activity_id=$2', [
      user(r).id,
      z.coerce.number().int().parse(r.params.activity),
    ]);
    res.json({ ok: true });
  });
  app.get('/api/recommendations', async (r, res) => {
    const uid = user(r).id,
      [u] = await query('SELECT profile FROM users WHERE id=$1', [uid]),
      p = u.profile;
    const f = filters.parse({
      ...r.query,
      radius: r.query.radius ?? p.radius ?? 10,
      budget: r.query.budget ?? p.budget,
      open: 'true',
      sort: 'nearest',
    });
    const rows = await discover(f, uid);
    const excluded = await query(
      `SELECT DISTINCT m.id FROM matches m WHERE m.id=ANY($2::uuid[]) AND (EXISTS(SELECT 1 FROM participants x JOIN matches y ON y.id=x.match_id WHERE x.user_id=$1 AND x.status='confirmed' AND y.status<>'cancelled' AND y.starts<m.ends AND y.ends>m.starts) OR EXISTS(SELECT 1 FROM participants x JOIN blocks b ON b.user_id=$1 AND b.target=x.user_id OR b.target=$1 AND b.user_id=x.user_id WHERE x.match_id=m.id AND x.status='confirmed'))`,
      [uid, rows.map((m) => m.id)],
    );
    const skip = new Set(excluded.map((m) => m.id));
    res.json(
      rows
        .filter((m) => !skip.has(m.id))
        .map((m) => {
          const fav = p.sports?.find(
              (s: { activity_id: number }) => s.activity_id === m.activity_id,
            ),
            skill = fav?.skill || p.skill;
          const welcoming = m.skill === 'All levels' || m.skill === 'Beginner';
          const score =
            (fav || m.sport === p.sport ? 3 : 0) +
            (skill && m.skill === skill ? 2 : 0) +
            (p.newCity && welcoming ? 2 : 0) +
            (1 - m.distance / f.radius);
          return {
            ...m,
            score,
            reason:
              Number(m.distance).toFixed(1) +
              ' km away' +
              (fav || m.sport === p.sport ? ' · preferred sport' : '') +
              (p.budget != null ? ' · within your budget' : '') +
              (p.newCity && welcoming ? ' · welcomes beginners' : ''),
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 6),
    );
  });
}
export async function alertSubscribers() {
  await query(`INSERT INTO notifications(user_id,body,link,event_key)
 SELECT s.user_id,'A new game fits your saved search: '||m.title,'/matches/'||m.id,'search-'||m.id||s.user_id FROM subscriptions s JOIN users u ON u.id=s.user_id JOIN matches m ON m.activity_id=s.activity_id JOIN venues v ON v.id=m.venue_id WHERE m.starts>now() AND m.created>=s.created AND m.host_id<>s.user_id AND m.visibility='public' AND m.status IN ('confirmed','recruiting') AND m.price<=s.budget AND coalesce(u.profile->>'notify','true')='true' AND ST_DWithin(v.location,s.location,s.radius*1000) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.user_id=s.user_id AND b.target=m.host_id OR b.target=s.user_id AND b.user_id=m.host_id) ON CONFLICT(event_key) DO NOTHING`);
}
