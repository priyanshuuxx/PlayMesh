import { evict } from './cache.js';
import { z } from 'zod';
import type { Express } from 'express';
import { query, transaction } from './db.js';
import { user, admin, fail } from './security.js';
import { param, coords, uuid, lockMatch, notify } from './matches.js';
export function venuesAdmin(app: Express) {
  app.get('/api/owner', async (r, res) => {
    const u = user(r);
    if (u.role !== 'owner') fail(403, 'Venue owner account required.');
    res.json({
      venues: await query(
        'SELECT id,name,city,verified,verification_requested FROM venues WHERE owner_id=$1 ORDER BY name',
        [u.id],
      ),
      sessions: await query(
        "SELECT m.id,m.title,m.starts,m.price,m.capacity,m.status,v.name venue,(SELECT count(*)::int FROM participants WHERE match_id=m.id AND status='confirmed') players FROM venue_slots s JOIN venues v ON v.id=s.venue_id JOIN matches m ON m.id=s.match_id WHERE v.owner_id=$1 ORDER BY starts DESC LIMIT 100",
        [u.id],
      ),
    });
  });
  app.patch('/api/venues/:id', async (r, res) => {
    const id = param(r),
      uid = user(r).id,
      d = z
        .object({
          ...coords,
          name: z.string().trim().min(2).max(120),
          city: z.string().trim().min(1).max(120),
          address: z.string().trim().min(2).max(300),
          facilities: z.string().max(800),
          hours: z.string().max(120),
          activities: z.string().max(300),
          stations: z.coerce.number().int().min(0).max(1000),
          publicContact: z.string().max(200),
        })
        .parse(r.body);
    await transaction(async (q) => {
      const [v] = await q(
        'SELECT *,ST_X(location::geometry) lng,ST_Y(location::geometry) lat FROM venues WHERE id=$1 AND owner_id=$2 FOR UPDATE',
        [id, uid],
      );
      if (!v) fail(403, 'Only the venue owner can edit.');
      const moved =
        v.lat !== d.lat || v.lng !== d.lng || v.address !== d.address || v.city !== d.city;
      await q(
        'UPDATE venues SET name=$2,city=$3,address=$4,location=ST_SetSRID(ST_MakePoint($5,$6),4326),details=$7,verified=CASE WHEN $8 THEN false ELSE verified END WHERE id=$1',
        [
          id,
          d.name,
          d.city,
          d.address,
          d.lng,
          d.lat,
          JSON.stringify({
            facilities: d.facilities,
            hours: d.hours,
            activities: d.activities,
            stations: d.stations,
            publicContact: d.publicContact,
          }),
          moved,
        ],
      );
      if (moved) {
        const affected = await q(
          "UPDATE participants p SET status='invited',expires=NULL FROM matches m WHERE p.match_id=m.id AND m.venue_id=$1 AND m.starts>now() AND m.status<>'cancelled' AND p.user_id<>m.host_id AND p.status IN ('confirmed','offered') RETURNING p.user_id,m.id",
          [id],
        );
        for (const a of affected)
          await notify(
            q,
            a.user_id,
            'Venue location changed. Review your game and reconfirm.',
            '/matches/' + a.id,
          );
      }
    });
    res.json({ ok: true });
  });
  app.post('/api/venues/:id/verification', async (r, res) => {
    const rows = await query(
      'UPDATE venues SET verification_requested=true WHERE id=$1 AND owner_id=$2 AND NOT verified RETURNING id',
      [param(r), user(r).id],
    );
    if (!rows.length) fail(409, 'Only an unverified venue owner can request review.');
    res.json({ ok: true });
  });
  app.post('/api/matches/:id/offer', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      price = z.coerce.number().min(0).parse(r.body.price);
    await transaction(async (q) => {
      const m = await lockMatch(q, id);
      if (
        m.host_id !== uid ||
        !(await q('SELECT 1 FROM venue_slots WHERE match_id=$1', [id])).length
      )
        fail(403, 'Only the session owner can publish offers.');
      if (m.status === 'cancelled' || +new Date(m.starts) <= Date.now() || price >= Number(m.price))
        fail(400, 'Choose a lower price for an upcoming session.');
      await q(
        "UPDATE matches SET price=$2,details=details||jsonb_build_object('offer',true,'previousPrice',price) WHERE id=$1",
        [id, price],
      );
      await q('UPDATE venue_slots SET price=$2 WHERE match_id=$1', [id, price]);
      await q(
        "INSERT INTO notifications(user_id,body,link) SELECT user_id,'Your session price has been reduced.',$2 FROM participants WHERE match_id=$1 AND status='confirmed'",
        [id, '/matches/' + id],
      );
    });
    res.json({ ok: true });
  });
  app.get('/api/moderation', async (r, res) => {
    admin(r);
    res.json({
      photos: await query('SELECT id,path,hidden FROM photos ORDER BY id LIMIT 100'),
      matches: await query(
        'SELECT id,title,moderated FROM matches ORDER BY created DESC LIMIT 100',
      ),
      categories: await query('SELECT * FROM activities ORDER BY name'),
      stats: (
        await query(
          'SELECT (SELECT count(*)::int FROM users) users,(SELECT count(*)::int FROM matches) games,(SELECT count(*)::int FROM reports WHERE NOT resolved) open_reports',
        )
      )[0],
    });
  });
  app.post('/api/moderation', async (r, res) => {
    const uid = admin(r).id,
      d = z
        .object({
          kind: z.enum(['photo', 'match', 'category']),
          id: z.union([uuid, z.number().int().positive()]),
          visible: z.boolean(),
        })
        .parse(r.body);
    const [table, col] =
      d.kind === 'photo'
        ? ['photos', 'hidden']
        : d.kind === 'match'
          ? ['matches', 'moderated']
          : ['activities', 'active'];
    await transaction(async (q) => {
      if (
        !(
          await q('UPDATE ' + table + ' SET ' + col + '=$2 WHERE id=$1 RETURNING id', [
            d.id,
            d.kind === 'category' ? d.visible : !d.visible,
          ])
        ).length
      )
        fail(404, 'Item unavailable.');
      await q('INSERT INTO audits(actor,action,subject) VALUES($1,$2,$3)', [
        uid,
        (d.visible ? 'restore ' : 'hide ') + d.kind,
        String(d.id),
      ]);
    });
    if (d.kind === 'category') await evict('activities');
    res.json({ ok: true });
  });
  app.post('/api/activities', async (r, res) => {
    const uid = admin(r).id,
      d = z
        .object({
          name: z.string().min(2).max(80),
          category: z.enum(['Indoor', 'Outdoor', 'Gaming']),
          minimum: z.coerce.number().int().min(2).max(200),
          rules: z.string().max(1200),
        })
        .parse(r.body);
    const activity = await transaction(async (q) => {
      const [a] = await q(
        'INSERT INTO activities(name,category,minimum,rules) VALUES($1,$2,$3,$4) RETURNING id',
        [d.name, d.category, d.minimum, JSON.stringify({ description: d.rules })],
      );
      await q('INSERT INTO audits(actor,action,subject) VALUES($1,$2,$3)', [
        uid,
        'create activity',
        String(a.id),
      ]);
      return a;
    });
    await evict('activities');
    res.status(201).json(activity);
  });
}
