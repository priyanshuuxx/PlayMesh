import { challenges } from './challenges.js';
import type { Express } from 'express';
import { z } from 'zod';
import { query, transaction } from './db.js';
import { user, fail, admin } from './security.js';
import { coords, param, uuid, notify } from './matches.js';
export async function canChat(kind: string, id: string, uid: string) {
  const rows =
    kind === 'match'
      ? await query(
          "SELECT 1 FROM participants WHERE match_id=$1 AND user_id=$2 AND status='confirmed'",
          [id, uid],
        )
      : await query('SELECT 1 FROM members WHERE group_id=$1 AND user_id=$2', [id, uid]);
  if (!rows.length) fail(403, 'Current membership is required.');
}
export function communityRoutes(app: Express) {
  challenges(app);
  const venue = z.object({
    ...coords,
    name: z.string().trim().min(2).max(120),
    city: z.string().trim().min(1).max(100),
    address: z.string().trim().min(2).max(300),
    facilities: z.string().max(500).default(''),
    hours: z.string().max(120).default(''),
  });
  const projection =
    'SELECT id,name,city,address,verified,details,demo,owner_id,ST_Y(location::geometry) lat,ST_X(location::geometry) lng,(SELECT path FROM photos WHERE venue_id=v.id AND NOT hidden ORDER BY rank,id LIMIT 1) image FROM venues v ';
  function area(input: unknown) {
    return z
      .object({ ...coords, radius: z.coerce.number().int().min(1).max(15).default(10) })
      .parse(input);
  }
  app.get('/api/venues', async (r, res) => {
    const text = '%' + String(r.query.q ?? '').slice(0, 100) + '%';
    const predicate = "concat_ws(' ',name,city,address) ILIKE $1";
    if (r.query.lat === undefined && r.query.lng === undefined)
      return res.json(
        await query(projection + ' WHERE ' + predicate + ' ORDER BY name LIMIT 100', [text]),
      );
    const l = area(r.query),
      point = 'ST_SetSRID(ST_MakePoint($2,$3),4326)::geography';
    res.json(
      await query(
        projection.replace(
          'FROM venues v',
          ', ST_Distance(v.location,' + point + ')/1000 distance FROM venues v',
        ) +
          ' WHERE ' +
          predicate +
          ' AND ST_DWithin(v.location,' +
          point +
          ',$4) ORDER BY distance,name LIMIT 100',
        [text, l.lng, l.lat, l.radius * 1000],
      ),
    );
  });
  app.get('/api/venues/:id', async (r, res) => {
    const [v] = await query(projection + ' WHERE id=$1', [param(r)]);
    res.json(v ?? fail(404, 'Venue was not found.'));
  });
  app.post('/api/venues', async (r, res) => {
    const u = user(r),
      d = venue.parse(r.body);
    const [v] = await query(
      'INSERT INTO venues(owner_id,name,city,address,location,details) VALUES($1,$2,$3,$4,ST_SetSRID(ST_MakePoint($5,$6),4326),$7) RETURNING id',
      [
        u.role === 'owner' ? u.id : null,
        d.name,
        d.city,
        d.address,
        d.lng,
        d.lat,
        JSON.stringify({ facilities: d.facilities, hours: d.hours }),
      ],
    );
    res.status(201).json(v);
  });
  app.get('/api/groups', async (r, res) => {
    const args: any[] = [
      z.enum(['team', 'community']).parse(r.query.kind),
      '%' + String(r.query.q ?? '').slice(0, 100) + '%',
    ];
    const l = r.query.lat === undefined && r.query.lng === undefined ? null : area(r.query);
    const point = 'ST_SetSRID(ST_MakePoint($3,$4),4326)::geography';
    if (l) args.push(l.lng, l.lat, l.radius * 1000);
    const statement =
      'SELECT g.*,a.name sport,(SELECT count(*)::int FROM members WHERE group_id=g.id) members' +
      (l ? ',ST_Distance(g.location,' + point + ')/1000 distance' : '') +
      " FROM groups g JOIN activities a ON a.id=g.activity_id WHERE g.kind=$1 AND concat_ws(' ',g.name,g.city,a.name) ILIKE $2" +
      (l
        ? ' AND ST_DWithin(g.location,' + point + ',$5) ORDER BY distance,g.name'
        : ' ORDER BY g.name') +
      ' LIMIT 100';
    res.json(await query(statement, args));
  });
  app.get('/api/groups/:id', async (r, res) => {
    const [g] = await query(
      'SELECT g.*,a.name sport FROM groups g JOIN activities a ON a.id=g.activity_id WHERE g.id=$1',
      [param(r)],
    );
    if (!g) fail(404, 'Group was not found.');
    res.json({
      ...g,
      request: r.user
        ? (
            await query('SELECT state FROM group_requests WHERE group_id=$1 AND user_id=$2', [
              g.id,
              r.user.id,
            ])
          )[0]?.state
        : null,
      members: await query(
        'SELECT u.name,u.id,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE group_id=$1 ORDER BY u.name',
        [g.id],
      ),
    });
  });
  app.post('/api/groups', async (r, res) => {
    const uid = user(r).id,
      d = z
        .object({
          kind: z.enum(['team', 'community']),
          name: z.string().trim().min(2).max(100),
          city: z.string().min(1).max(100),
          description: z.string().max(600),
          activity_id: z.coerce.number().int().positive(),
          lat: coords.lat.optional(),
          lng: coords.lng.optional(),
        })
        .parse(r.body);
    res.status(201).json(
      await transaction(async (q) => {
        const [g] = await q(
          'INSERT INTO groups(kind,name,city,description,activity_id,captain) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
          [d.kind, d.name, d.city, d.description, d.activity_id, uid],
        );
        if (d.lat != null && d.lng != null)
          await q('UPDATE groups SET location=ST_SetSRID(ST_MakePoint($2,$3),4326) WHERE id=$1', [
            g.id,
            d.lng,
            d.lat,
          ]);
        await q("INSERT INTO members VALUES($1,$2,'captain')", [g.id, uid]);
        return g;
      }),
    );
  });
  app.post('/api/groups/:id/join', async (r, res) => {
    const uid = user(r).id,
      id = param(r);
    res.json(
      await transaction(async (q) => {
        const [g] = await q('SELECT * FROM groups WHERE id=$1 FOR UPDATE', [id]);
        if (!g) fail(404, 'Group unavailable.');
        const [req] = await q('SELECT state FROM group_requests WHERE group_id=$1 AND user_id=$2', [
          id,
          uid,
        ]);
        if (g.details.approval && req?.state !== 'invited') {
          const sent = await q(
            "INSERT INTO group_requests VALUES($1,$2,'pending') ON CONFLICT(group_id,user_id) DO UPDATE SET state='pending' WHERE group_requests.state='declined' RETURNING user_id",
            [id, uid],
          );
          if (sent.length) await notify(q, g.captain, 'New membership request.', '/groups/' + id);
          return { state: 'pending' };
        }
        await q('INSERT INTO members(group_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [
          id,
          uid,
        ]);
        await q('DELETE FROM group_requests WHERE group_id=$1 AND user_id=$2', [id, uid]);
        return { state: 'joined' };
      }),
    );
  });
  app.delete('/api/groups/:id/members/:member', async (r, res) => {
    const id = param(r),
      member = param(r, 'member'),
      uid = user(r).id;
    const [g] = await query('SELECT captain FROM groups WHERE id=$1', [id]);
    if (!g || member === g.captain || (uid !== member && uid !== g.captain))
      fail(403, 'Captain authority required.');
    await query('DELETE FROM members WHERE group_id=$1 AND user_id=$2', [id, member]);
    res.json({ ok: true });
  });
  app.get('/api/players', async (r, res) =>
    res.json(
      await query(
        "SELECT id,name,profile->>'city' city,profile->>'sport' sport,profile->>'skill' skill FROM users WHERE profile->>'discoverable'='true' AND NOT suspended AND name ILIKE $1 AND NOT EXISTS(SELECT 1 FROM blocks WHERE user_id=$2 AND target=users.id OR target=$2 AND user_id=users.id) ORDER BY name LIMIT 50",
        ['%' + String(r.query.q ?? '').slice(0, 100) + '%', user(r).id],
      ),
    ),
  );
  app.post('/api/blocks', async (r, res) => {
    await query('INSERT INTO blocks VALUES($1,$2) ON CONFLICT DO NOTHING', [
      user(r).id,
      uuid.parse(r.body.target),
    ]);
    res.json({ ok: true });
  });
  app.get('/api/notifications', async (r, res) =>
    res.json(
      await query('SELECT * FROM notifications WHERE user_id=$1 ORDER BY created DESC LIMIT 100', [
        user(r).id,
      ]),
    ),
  );
  app.put('/api/notifications/read', async (r, res) => {
    await query('UPDATE notifications SET seen=true WHERE user_id=$1', [user(r).id]);
    res.json({ ok: true });
  });
  app.get('/api/conversations', async (r, res) => {
    const uid = user(r).id;
    res.json(
      await query(
        `WITH rooms AS (SELECT m.id,m.title name,'match' kind FROM matches m JOIN participants p ON p.match_id=m.id WHERE p.user_id=$1 AND p.status='confirmed' UNION ALL SELECT g.id,g.name,'group' FROM groups g JOIN members b ON b.group_id=g.id WHERE b.user_id=$1) SELECT rooms.*, (SELECT count(*)::int FROM messages msg WHERE (msg.match_id=rooms.id OR msg.group_id=rooms.id) AND msg.user_id<>$1 AND NOT EXISTS(SELECT 1 FROM blocks WHERE user_id=$1 AND target=msg.user_id OR target=$1 AND user_id=msg.user_id) AND msg.created>coalesce(rd.seen,'epoch'::timestamptz)) unread FROM rooms LEFT JOIN conversation_reads rd ON rd.user_id=$1 AND rd.room_id=rooms.id ORDER BY unread DESC,name`,
        [uid],
      ),
    );
  });
  app.post('/api/chat/:kind/:id/read', async (r, res) => {
    const uid = user(r).id,
      id = param(r);
    await canChat(z.enum(['match', 'group']).parse(r.params.kind), id, uid);
    await query(
      'INSERT INTO conversation_reads VALUES($1,$2,now()) ON CONFLICT(user_id,room_id) DO UPDATE SET seen=excluded.seen',
      [uid, id],
    );
    res.json({ ok: true });
  });
  app.get('/api/chat/:kind/:id', async (r, res) => {
    const kind = z.enum(['match', 'group']).parse(r.params.kind),
      id = param(r),
      uid = user(r).id;
    await canChat(kind, id, uid);
    res.json(
      (
        await query(
          `SELECT m.id,m.body,m.created,u.name FROM messages m LEFT JOIN users u ON u.id=m.user_id WHERE ${kind === 'match' ? 'match_id' : 'group_id'}=$1 AND NOT EXISTS(SELECT 1 FROM blocks WHERE user_id=$2 AND target=m.user_id OR user_id=m.user_id AND target=$2) AND ($3::timestamptz IS NULL OR m.created<$3) ORDER BY m.created DESC LIMIT 50`,
          [id, uid, z.iso.datetime().optional().parse(r.query.before) ?? null],
        )
      ).reverse(),
    );
  });
  app.post('/api/chat/:kind/:id', async (r, res) => {
    const kind = z.enum(['match', 'group']).parse(r.params.kind),
      id = param(r),
      uid = user(r).id;
    await canChat(kind, id, uid);
    await query(
      `INSERT INTO messages(${kind === 'match' ? 'match_id' : 'group_id'},user_id,body) VALUES($1,$2,$3)`,
      [id, uid, z.string().trim().min(1).max(1500).parse(r.body.body)],
    );
    app
      .get('io')
      ?.to(kind + ':' + id)
      .emit('changed');
    res.status(201).json({ ok: true });
  });
  app.post('/api/reports', async (r, res) => {
    const d = z
      .object({ subject: z.string().min(1).max(200), reason: z.string().min(4).max(1000) })
      .parse(r.body);
    await query('INSERT INTO reports(user_id,subject,reason) VALUES($1,$2,$3)', [
      user(r).id,
      d.subject,
      d.reason,
    ]);
    res.status(201).json({ ok: true });
  });
  app.get('/api/admin', async (r, res) => {
    admin(r);
    res.json({
      users: await query(
        'SELECT id,name,role,suspended FROM users ORDER BY created DESC LIMIT 100',
      ),
      venues: await query('SELECT id,name,verified FROM venues ORDER BY name LIMIT 100'),
      reports: await query('SELECT * FROM reports ORDER BY created DESC LIMIT 100'),
      audit: await query('SELECT * FROM audits ORDER BY created DESC LIMIT 100'),
    });
  });
  app.post('/api/admin', async (r, res) => {
    const uid = admin(r).id,
      d = z
        .object({ action: z.enum(['suspend', 'restore', 'verify', 'resolve']), id: uuid })
        .parse(r.body);
    if (d.id === uid) fail(400, 'Select another account.');
    await transaction(async (q) => {
      const statements = {
        suspend: 'UPDATE users SET suspended=true WHERE id=$1',
        restore: 'UPDATE users SET suspended=false WHERE id=$1',
        verify: 'UPDATE venues SET verified=true WHERE id=$1',
        resolve: 'UPDATE reports SET resolved=true WHERE id=$1',
      };
      if (!(await q(statements[d.action] + ' RETURNING id', [d.id])).length)
        fail(404, 'Record was not found.');
      if (d.action === 'suspend') await q('DELETE FROM sessions WHERE user_id=$1', [d.id]);
      await q('INSERT INTO audits(actor,action,subject) VALUES($1,$2,$3)', [uid, d.action, d.id]);
    });
    res.json({ ok: true });
  });
}
