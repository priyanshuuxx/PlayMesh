import { listActivities } from './catalog.js';
import { z } from 'zod';
import type { Express, Request } from 'express';
import { query, transaction, type Query, type Row } from './db.js';
import { fail, user } from './security.js';
export const uuid = z.uuid();
export const coords = {
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
};
export const filters = z.object({
  ...coords,
  radius: z.coerce.number().min(1).max(15).default(10),
  text: z.string().max(100).default(''),
  sport: z.string().max(100).default(''),
  category: z.string().max(40).default(''),
  budget: z.coerce.number().min(0).optional(),
  skill: z.string().optional(),
  open: z.enum(['true', 'false']).optional(),
  after: z.iso.datetime().optional(),
  before: z.iso.datetime().optional(),
  endsBefore: z.iso.datetime().optional(),
  format: z.string().max(60).default(''),
  equipment: z.string().max(100).default(''),
  verified: z.enum(['true', 'false']).optional(),
  minSlots: z.coerce.number().int().min(0).max(200).default(0),
  sort: z.enum(['nearest', 'soon', 'price', 'slots', 'recent']).default('soon'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
const card = `SELECT m.*,a.name sport,a.category,v.name venue,v.city,v.address,ST_Y(v.location::geometry) lat,ST_X(v.location::geometry) lng,u.name organiser,v.owner_id venue_owner,
 m.existing_players+(SELECT count(*)::int FROM participants p WHERE p.match_id=m.id AND p.status='confirmed') players,
 (SELECT count(*)::int FROM participants p WHERE p.match_id=m.id AND p.status='offered' AND p.expires>now()) reserved,
 (SELECT path FROM photos WHERE (match_id=m.id OR venue_id=v.id) AND NOT hidden ORDER BY match_id NULLS LAST,rank,id LIMIT 1) image`;
const joins =
  ' FROM matches m JOIN activities a ON a.id=m.activity_id JOIN venues v ON v.id=m.venue_id LEFT JOIN users u ON u.id=m.host_id ';
export async function discover(input: unknown, viewer?: string) {
  const f = filters.parse(input);
  const params: any[] = [
    f.lng,
    f.lat,
    f.radius * 1000,
    '%' + f.text + '%',
    f.sport,
    f.category,
    f.budget ?? null,
    f.skill ?? '',
    f.after ?? null,
    f.before ?? null,
    viewer ?? null,
    (f.page - 1) * 24,
    f.endsBefore ?? null,
    f.format,
    f.equipment,
    f.verified === 'true',
    Math.max(f.minSlots, f.open === 'true' ? 1 : 0),
  ];
  const point = 'ST_SetSRID(ST_MakePoint($1,$2),4326)::geography';
  const order = {
    nearest: 'distance',
    soon: 'starts',
    price: 'price,starts',
    recent: 'created DESC',
    slots: '(capacity-players-reserved) DESC',
  }[f.sort];
  return query(
    `SELECT * FROM (${card}, ST_Distance(v.location,${point})/1000 distance ${joins}
 WHERE NOT m.moderated AND a.active AND m.visibility='public' AND m.status IN ('recruiting','confirmed') AND m.starts>now() AND ST_DWithin(v.location,${point},$3)
 AND concat_ws(' ',m.title,a.name,v.name,v.city) ILIKE $4 AND ($5='' OR a.name=$5) AND ($6='' OR a.category=$6)
 AND ($7::numeric IS NULL OR m.price<=$7) AND ($8='' OR m.skill=$8) AND ($9::timestamptz IS NULL OR m.starts>=$9) AND ($10::timestamptz IS NULL OR m.starts<$10)
 AND ($13::timestamptz IS NULL OR m.ends<=$13) AND ($14='' OR m.details->>'format' ILIKE $14) AND ($15='' OR m.details->>'equipment' ILIKE '%'||$15||'%') AND (NOT $16::boolean OR m.details->>'venueConfirmed'='true') AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=$11 AND target=m.host_id) OR (target=$11 AND user_id=m.host_id))) list
 WHERE capacity-players-reserved>=$17 ORDER BY ${order},id LIMIT 24 OFFSET $12`,
    params,
  );
}
export const matchSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().max(4000).default(''),
    activity_id: z.coerce.number().int().positive(),
    venue_id: uuid,
    starts: z.iso.datetime(),
    ends: z.iso.datetime(),
    capacity: z.coerce.number().int().min(2).max(200),
    price: z.coerce.number().min(0).max(100000),
    skill: z.enum(['All levels', 'Beginner', 'Intermediate', 'Advanced']),
    visibility: z.enum(['public', 'private']).default('public'),
    equipment: z.string().max(500).default(''),
    rules: z.string().max(1000).default(''),
    format: z.string().max(60).default('Open play'),
    approval_required: z.boolean().default(false),
    existing_players: z.coerce.number().int().min(0).max(199).default(0),
    eligibility: z.enum(['open', 'women-only']).default('open'),
    attested: z.boolean().default(false),
    roles: z.string().max(300).default(''),
    requiredEquipment: z.string().max(300).default(''),
    groundCost: z.coerce.number().min(0).max(10000000).default(0),
    extraCost: z.coerce.number().min(0).max(1000000).default(0),
    cancellationHours: z.coerce.number().int().min(0).max(720).default(0),
    draft: z.boolean().default(false),
    request_id: uuid.optional(),
    repeat: z.coerce.number().int().min(1).max(12).default(1),
  })
  .refine(
    (d) => d.existing_players < d.capacity,
    'Existing players and organiser must fit capacity.',
  )
  .refine(
    (d) => d.eligibility !== 'women-only' || d.attested,
    'Confirm eligibility for this designated session.',
  )
  .refine(
    (d) => Date.parse(d.starts) > Date.now() && Date.parse(d.ends) > Date.parse(d.starts),
    'Choose a future time and an end after the start.',
  );
export async function notify(q: Query, id: string, body: string, link: string, key?: string) {
  await q(
    'INSERT INTO notifications(user_id,body,link,event_key) VALUES($1,$2,$3,$4) ON CONFLICT(event_key) DO NOTHING',
    [id, body, link, key ?? null],
  );
}
export async function lockMatch(q: Query, id: string) {
  const [m] = await q('SELECT * FROM matches WHERE id=$1 FOR UPDATE', [id]);
  return m ?? fail(404, 'Game was not found.');
}
export async function conflict(q: Query, uid: string, m: Row) {
  return (
    (
      await q(
        `SELECT 1 FROM participants p JOIN matches x ON x.id=p.match_id WHERE p.user_id=$1 AND p.status='confirmed' AND x.id<>$2 AND x.status<>'cancelled' AND x.starts<$4 AND x.ends>$3 LIMIT 1`,
        [uid, m.id, m.starts, m.ends],
      )
    ).length > 0
  );
}
export async function blocked(q: Query, uid: string, mid: string) {
  return (
    (
      await q(
        "SELECT 1 FROM participants p JOIN blocks b ON (b.user_id=p.user_id AND b.target=$1 OR b.target=p.user_id AND b.user_id=$1) WHERE p.match_id=$2 AND p.status='confirmed' LIMIT 1",
        [uid, mid],
      )
    ).length > 0
  );
}
export async function seats(q: Query, m: Row) {
  const [r] = await q(
    "SELECT count(*)::int n FROM participants WHERE match_id=$1 AND (status='confirmed' OR status='offered' AND expires>now())",
    [m.id],
  );
  return m.capacity - m.existing_players - r.n;
}
export async function reserve(id: string, uid: string, wait: boolean, attested = false) {
  return transaction(async (q) => {
    const m = await lockMatch(q, id);
    await q('SELECT id FROM users WHERE id=$1 FOR UPDATE', [uid]);
    const [p] = await q('SELECT * FROM participants WHERE user_id=$1 AND match_id=$2', [uid, id]);
    if (p?.status === 'confirmed') return { status: p.status };
    if (
      m.moderated ||
      !['recruiting', 'confirmed', 'proposal'].includes(m.status) ||
      new Date(m.starts).getTime() <= Date.now()
    )
      fail(409, 'This game is closed.');
    if (m.eligibility === 'women-only' && !attested && !p?.eligible_attested)
      fail(409, 'Please confirm the eligibility requirement for this designated session.');
    if (m.visibility === 'private' && (!p || p.status === 'cancelled'))
      fail(403, 'An invitation is required.');
    if ((await conflict(q, uid, m)) || (await blocked(q, uid, id)))
      fail(409, 'This game conflicts with your schedule or player preferences.');
    const available = await seats(q, m);
    const held = p?.status === 'offered' && new Date(p.expires) > new Date();
    const status =
      held || available > 0
        ? m.approval_required && !held && p?.status !== 'invited'
          ? 'pending'
          : 'confirmed'
        : wait
          ? 'waitlisted'
          : fail(409, 'All places are taken. You can join the waitlist.');
    await q(
      'INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,$3) ON CONFLICT(match_id,user_id) DO UPDATE SET status=excluded.status,expires=NULL',
      [id, uid, status],
    );
    if (attested)
      await q('UPDATE participants SET eligible_attested=true WHERE match_id=$1 AND user_id=$2', [
        id,
        uid,
      ]);
    if (status !== p?.status)
      await notify(
        q,
        uid,
        status === 'confirmed'
          ? 'Your place is confirmed.'
          : status === 'pending'
            ? 'Your join request was sent.'
            : 'You joined the waitlist.',
        '/matches/' + id,
      );
    if (status === 'pending' && p?.status !== 'pending')
      await notify(q, m.host_id, 'Review a new join request.', '/matches/' + id);
    return { status };
  });
}
export async function replace(q: Query, m: Row) {
  await q(
    "UPDATE participants SET status='cancelled',expires=NULL WHERE match_id=$1 AND status='offered' AND expires<=now()",
    [m.id],
  );
  if (!['recruiting', 'confirmed'].includes(m.status) || new Date(m.starts) <= new Date()) return;
  let free = await seats(q, m);
  if (free <= 0) return;
  const candidates = await q(
    `SELECT user_id,0 priority,joined FROM participants WHERE match_id=$1 AND status='waitlisted'
 UNION ALL SELECT i.user_id,1,i.starts FROM intents i JOIN venues v ON v.id=$2 JOIN users u ON u.id=i.user_id
 WHERE i.activity_id=$3 AND i.starts<=$4 AND i.ends>=$5 AND i.budget>=$6 AND ST_DWithin(i.location,v.location,i.radius*1000)
 AND NOT u.suspended AND (i.skill=$7 OR i.skill='All levels' OR $7='All levels') AND i.proposal IS NULL AND u.profile->>'replacement'='true' AND NOT EXISTS(SELECT 1 FROM participants p WHERE p.match_id=$1 AND p.user_id=i.user_id)
 ORDER BY priority,joined,user_id`,
    [m.id, m.venue_id, m.activity_id, m.starts, m.ends, m.price, m.skill],
  );
  for (const c of candidates) {
    if (!free) break;
    if ((await conflict(q, c.user_id, m)) || (await blocked(q, c.user_id, m.id))) continue;
    await q(
      "INSERT INTO participants(match_id,user_id,status,expires) VALUES($1,$2,'offered',now()+interval '10 minutes') ON CONFLICT(match_id,user_id) DO UPDATE SET status='offered',expires=excluded.expires",
      [m.id, c.user_id],
    );
    await notify(q, c.user_id, 'A place is available for ten minutes.', '/matches/' + m.id);
    free--;
  }
}
export async function readable(id: string, uid?: string) {
  const [m] = await query(
    `${card},p.status participation, (s.user_id IS NOT NULL) saved ${joins} LEFT JOIN participants p ON p.match_id=m.id AND p.user_id=$2 LEFT JOIN saved s ON s.match_id=m.id AND s.user_id=$2 WHERE m.id=$1 AND (m.status<>'draft' OR m.host_id=$2) AND (NOT m.moderated OR m.host_id=$2) AND (m.visibility='public' OR p.user_id IS NOT NULL OR m.host_id=$2 OR (m.status='proposal' AND v.owner_id=$2))`,
    [uuid.parse(id), uid ?? null],
  );
  return m ?? fail(404, 'Game was not found.');
}
export const param = (r: Request, key = 'id') => uuid.parse(r.params[key]);
export function matchRoutes(app: Express) {
  app.get('/api/activities', async (_, res) => res.json(await listActivities()));
  app.get('/api/locations', async (r, res) =>
    res.json(
      await query(
        'SELECT city,avg(ST_Y(location::geometry)) lat,avg(ST_X(location::geometry)) lng FROM venues WHERE city ILIKE $1 GROUP BY city ORDER BY city LIMIT 30',
        ['%' + String(r.query.q ?? '').slice(0, 80) + '%'],
      ),
    ),
  );
  app.get('/api/matches', async (r, res) => res.json(await discover(r.query, r.user?.id)));
  app.get('/api/matches/:id', async (r, res) => res.json(await readable(param(r), r.user?.id)));
  app.get('/api/my-games', async (r, res) =>
    res.json(
      await query(
        card +
          ',p.status participation ' +
          joins +
          ' LEFT JOIN participants p ON p.match_id=m.id AND p.user_id=$1 WHERE p.user_id IS NOT NULL OR m.host_id=$1 ORDER BY starts DESC',
        [user(r).id],
      ),
    ),
  );
  app.get('/api/saved', async (r, res) =>
    res.json(
      await query(
        card + joins + ' JOIN saved s ON s.match_id=m.id WHERE s.user_id=$1 ORDER BY starts',
        [user(r).id],
      ),
    ),
  );
  app.post('/api/matches', async (r, res) => {
    const uid = user(r).id,
      d = matchSchema.parse(r.body);
    const ids = await transaction(async (q) => {
      await q('SELECT id FROM users WHERE id=$1 FOR UPDATE', [uid]);
      if (d.request_id) {
        const [old] = await q('SELECT ids FROM creation_keys WHERE user_id=$1 AND request_id=$2', [
          uid,
          d.request_id,
        ]);
        if (old) return old.ids as string[];
      }
      const ids: string[] = [];
      if (!(await q('SELECT 1 FROM activities WHERE id=$1 AND active', [d.activity_id])).length)
        fail(400, 'Choose an active category.');
      for (let i = 0; i < d.repeat; i++) {
        const shift = i * 604800000,
          starts = new Date(Date.parse(d.starts) + shift),
          ends = new Date(Date.parse(d.ends) + shift);
        const [m] = await q(
          'INSERT INTO matches(host_id,title,description,venue_id,activity_id,starts,ends,capacity,price,skill,visibility,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *',
          [
            uid,
            d.title,
            d.description,
            d.venue_id,
            d.activity_id,
            starts,
            ends,
            d.capacity,
            d.price,
            d.skill,
            d.visibility,
            JSON.stringify({ equipment: d.equipment, rules: d.rules, format: d.format }),
          ],
        );
        await q(
          'UPDATE matches SET approval_required=$2,existing_players=$3,eligibility=$4,status=$5,details=details||$6::jsonb WHERE id=$1',
          [
            m.id,
            d.approval_required,
            d.existing_players,
            d.eligibility,
            d.draft ? 'draft' : 'recruiting',
            JSON.stringify({
              roles: d.roles,
              requiredEquipment: d.requiredEquipment,
              groundCost: d.groundCost,
              extraCost: d.extraCost,
              cancellationHours: d.cancellationHours,
            }),
          ],
        );
        if (await conflict(q, uid, m)) fail(409, 'You already have a game during this time.');
        await q("INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,'confirmed')", [
          m.id,
          uid,
        ]);
        ids.push(m.id);
      }
      if (d.request_id)
        await q('INSERT INTO creation_keys VALUES($1,$2,$3)', [
          uid,
          d.request_id,
          JSON.stringify(ids),
        ]);
      return ids;
    });
    res.status(201).json({ id: ids[0], ids });
  });
  app.patch('/api/matches/:id', async (r, res) => {
    const uid = user(r).id,
      d = matchSchema.parse(r.body);
    await transaction(async (q) => {
      const m = await lockMatch(q, param(r));
      if (m.host_id !== uid) fail(403, 'Only the organiser can edit.');
      if (m.status === 'cancelled' || new Date(m.starts) <= new Date())
        fail(409, 'This game is closed.');
      const [slot] = await q('SELECT * FROM venue_slots WHERE match_id=$1', [m.id]);
      if (slot) {
        if (d.venue_id !== slot.venue_id) fail(409, 'Create a new session to change venues.');
        await q('SELECT id FROM venues WHERE id=$1 FOR UPDATE', [slot.venue_id]);
        if (
          (
            await q(
              "SELECT 1 FROM venue_slots s JOIN matches x ON x.id=s.match_id WHERE s.venue_id=$1 AND s.match_id<>$2 AND x.status<>'cancelled' AND s.starts<$4 AND s.ends>$3",
              [slot.venue_id, m.id, d.starts, d.ends],
            )
          ).length
        )
          fail(409, 'Another session uses this time slot.');
        await q(
          'UPDATE venue_slots SET activity_id=$2,starts=$3,ends=$4,price=$5 WHERE match_id=$1',
          [m.id, d.activity_id, d.starts, d.ends, d.price],
        );
      }
      await q('DELETE FROM merge_votes WHERE source=$1 OR target=$1', [m.id]);
      const occupied = m.capacity - (await seats(q, m));
      if (d.capacity < occupied - m.existing_players + d.existing_players)
        fail(409, 'Capacity is below existing reservations.');
      const changed =
        new Date(m.starts).getTime() !== Date.parse(d.starts) ||
        new Date(m.ends).getTime() !== Date.parse(d.ends) ||
        m.venue_id !== d.venue_id ||
        Number(m.price) !== d.price ||
        m.activity_id !== d.activity_id ||
        m.eligibility !== d.eligibility;
      if (await conflict(q, uid, { ...m, starts: d.starts, ends: d.ends }))
        fail(409, 'Schedule conflict.');
      await q(
        'UPDATE matches SET title=$2,description=$3,venue_id=$4,activity_id=$5,starts=$6,ends=$7,capacity=$8,price=$9,skill=$10,visibility=$11,details=$12 WHERE id=$1',
        [
          m.id,
          d.title,
          d.description,
          d.venue_id,
          d.activity_id,
          d.starts,
          d.ends,
          d.capacity,
          d.price,
          d.skill,
          d.visibility,
          JSON.stringify({
            ...m.details,
            equipment: d.equipment,
            rules: d.rules,
            format: d.format,
            roles: d.roles,
            requiredEquipment: d.requiredEquipment,
            groundCost: d.groundCost,
            extraCost: d.extraCost,
            cancellationHours: d.cancellationHours,
          }),
        ],
      );
      await q(
        "UPDATE matches SET approval_required=$2,existing_players=$3,eligibility=$4,status=CASE WHEN status='draft' AND NOT $5 THEN 'recruiting' ELSE status END WHERE id=$1",
        [m.id, d.approval_required, d.existing_players, d.eligibility, d.draft],
      );
      if (changed) {
        const affected = await q(
          "UPDATE participants SET status='invited',expires=NULL,eligible_attested=false WHERE match_id=$1 AND user_id<>$2 AND status IN ('confirmed','offered') RETURNING user_id",
          [m.id, uid],
        );
        for (const p of affected)
          await notify(
            q,
            p.user_id,
            'Game details changed. Please reconfirm your place.',
            '/matches/' + m.id,
          );
      }
    });
    res.json({ ok: true });
  });
  app.post('/api/matches/:id/join', async (r, res) =>
    res.json(
      await reserve(param(r), user(r).id, r.body?.waitlist === true, r.body?.attested === true),
    ),
  );
  app.post('/api/matches/:id/leave', async (r, res) => {
    const uid = user(r).id;
    await transaction(async (q) => {
      const m = await lockMatch(q, param(r));
      if (uid === m.host_id) fail(409, 'Organisers can cancel the game.');
      await q("UPDATE participants SET status='cancelled' WHERE match_id=$1 AND user_id=$2", [
        m.id,
        uid,
      ]);
      if (process.env.REDIS_URL)
        await q("INSERT INTO job_outbox(match_id,kind) VALUES($1,'replacement')", [m.id]);
      else await replace(q, m);
    });
    res.json({ ok: true });
  });
  app.post('/api/matches/:id/cancel', async (r, res) => {
    const uid = user(r).id;
    await transaction(async (q) => {
      const m = await lockMatch(q, param(r));
      if (m.host_id !== uid) fail(403, 'Only the organiser can cancel.');
      if (new Date(m.ends) <= new Date()) fail(409, 'This game has ended.');
      await q("UPDATE matches SET status='cancelled' WHERE id=$1", [m.id]);
      await q(
        "INSERT INTO notifications(user_id,body,link,event_key) SELECT user_id,'Game cancelled',$2,'cancel-'||match_id||user_id FROM participants WHERE match_id=$1 AND status<>'cancelled' ON CONFLICT DO NOTHING",
        [m.id, '/matches/' + m.id],
      );
    });
    res.json({ ok: true });
  });
  app.put('/api/matches/:id/save', async (r, res) => {
    const id = param(r),
      uid = user(r).id;
    await readable(id, uid);
    if (z.boolean().parse(r.body.saved))
      await query('INSERT INTO saved VALUES($1,$2) ON CONFLICT DO NOTHING', [uid, id]);
    else await query('DELETE FROM saved WHERE user_id=$1 AND match_id=$2', [uid, id]);
    res.json({ ok: true });
  });
}
