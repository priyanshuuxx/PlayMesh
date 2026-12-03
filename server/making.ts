import { balance } from './balancing.js';
export { balance } from './balancing.js';
import { alertSubscribers } from './preferences.js';
import type { Express } from 'express';
import { z } from 'zod';
import { query, transaction, type Query, type Row } from './db.js';
import { user, fail } from './security.js';
import {
  discover,
  coords,
  uuid,
  param,
  lockMatch,
  notify,
  blocked,
  conflict,
  replace,
} from './matches.js';
const intent = z.object({
  ...coords,
  activity_id: z.coerce.number().int().positive(),
  radius: z.coerce.number().min(1).max(15),
  budget: z.coerce.number().min(0).max(100000),
  skill: z.enum(['Beginner', 'Intermediate', 'Advanced', 'All levels']),
  minutes: z.coerce.number().int().min(30).max(720),
  format: z.enum(['Partner', 'Group']).default('Group'),
  equipment: z.string().max(300).default(''),
  starts: z.iso.datetime().optional(),
  venue_id: uuid.optional(),
});
async function form(q: Query, anchor: Row) {
  const [activity] = await q('SELECT * FROM activities WHERE id=$1 FOR UPDATE', [
    anchor.activity_id,
  ]);
  const size = anchor.details.format === 'Partner' ? 2 : Math.max(2, activity.minimum);
  const venues = await q(
    `SELECT v.id,v.owner_id FROM venues v JOIN intents i ON i.id=$1 WHERE (coalesce(v.details->>'activities','')='' OR lower(v.details->>'activities') LIKE '%'||lower($2)||'%') AND (i.details->>'venue_id' IS NULL OR i.details->>'venue_id'=v.id::text) AND ST_DWithin(i.location,v.location,i.radius*1000) ORDER BY ST_Distance(i.location,v.location),v.id LIMIT 10`,
    [anchor.id, activity.name],
  );
  for (const venue of venues) {
    const pool = await q(
      `SELECT i.* FROM intents i JOIN venues v ON v.id=$1 WHERE i.activity_id=$2 AND i.proposal IS NULL AND i.ends>now()+interval '20 minutes' AND i.starts<$3 AND i.ends>$4 AND ST_DWithin(i.location,v.location,i.radius*1000) AND (i.details->>'venue_id' IS NULL OR i.details->>'venue_id'=v.id::text) AND i.details->>'format'=$5 AND (i.skill=$6 OR i.skill='All levels' OR $6='All levels') ORDER BY (i.id=$7) DESC,i.starts,i.id FOR UPDATE OF i`,
      [
        venue.id,
        anchor.activity_id,
        anchor.ends,
        anchor.starts,
        anchor.details.format,
        anchor.skill,
        anchor.id,
      ],
    );
    const selected: Row[] = [];
    let start = Date.now() + 600000,
      end = Infinity;
    for (const p of pool) {
      const ids = selected.map((s) => s.user_id);
      if (
        ids.length &&
        (
          await q(
            'SELECT 1 FROM blocks WHERE user_id=$1 AND target=ANY($2::uuid[]) OR target=$1 AND user_id=ANY($2::uuid[]) LIMIT 1',
            [p.user_id, ids],
          )
        ).length
      )
        continue;
      const nextStart = Math.max(start, +new Date(p.starts)),
        nextEnd = Math.min(end, +new Date(p.ends));
      if (nextEnd - nextStart < 20 * 60000) continue;
      if (
        (
          await q(
            "SELECT 1 FROM participants p JOIN matches m ON m.id=p.match_id WHERE p.user_id=$1 AND p.status IN ('confirmed','invited') AND m.status<>'cancelled' AND m.starts<$3 AND m.ends>$2 LIMIT 1",
            [p.user_id, new Date(nextStart), new Date(Math.min(nextEnd, nextStart + 3600000))],
          )
        ).length
      )
        continue;
      selected.push(p);
      start = nextStart;
      end = nextEnd;
      if (selected.length === size) break;
    }
    if (selected.length < size) continue;
    const required = (activity.rules?.equipment || []) as string[];
    const gear = selected.map((p) => String(p.details.equipment || '').toLowerCase()).join(', ');
    if (required.some((item) => !gear.includes(item.toLowerCase()))) continue;
    const [m] = await q(
      `INSERT INTO matches(host_id,activity_id,venue_id,title,description,starts,ends,capacity,price,skill,status,visibility,details) VALUES($1,$2,$3,$4,'Players and venue must confirm before this game can go ahead.',$5,$6,$7,0,$8,'proposal','private',$9) RETURNING id`,
      [
        selected[0].user_id,
        activity.id,
        venue.id,
        activity.name + ' meetup proposal',
        new Date(start),
        new Date(Math.min(end, start + 3600000)),
        size,
        anchor.skill,
        JSON.stringify({
          pricePending: true,
          venueConfirmed: false,
          format: anchor.details.format,
          maxPrice: Math.min(...selected.map((p) => Number(p.budget))),
        }),
      ],
    );
    for (const p of selected) {
      await q("INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,'invited')", [
        m.id,
        p.user_id,
      ]);
      await q('UPDATE intents SET proposal=$2 WHERE id=$1', [p.id, m.id]);
      await notify(
        q,
        p.user_id,
        'Compatible players found. Review your proposed game.',
        '/matches/' + m.id,
      );
    }
    if (venue.owner_id)
      await notify(
        q,
        venue.owner_id,
        'Players proposed a session at your venue.',
        '/matches/' + m.id,
      );
    return m.id;
  }
  return null;
}
export async function sweep() {
  await alertSubscribers();
  const rows = await query(
    "SELECT DISTINCT match_id FROM participants WHERE status='offered' AND expires<=now()",
  );
  for (const p of rows) await transaction(async (q) => replace(q, await lockMatch(q, p.match_id)));
  await query(
    "UPDATE matches SET status='completed' WHERE ends<=now() AND status IN ('recruiting','confirmed','in progress')",
  );
  await query(
    "UPDATE matches SET status='in progress' WHERE starts<=now() AND ends>now() AND status IN ('recruiting','confirmed')",
  );
  await query("UPDATE matches SET status='expired' WHERE starts<=now() AND status='proposal'");
  await query('DELETE FROM intents WHERE ends<=now()');
  await query(
    "INSERT INTO notifications(user_id,body,link,event_key) SELECT p.user_id,'Your game starts within an hour.','/matches/'||m.id,'reminder-'||m.id||p.user_id FROM participants p JOIN matches m ON m.id=p.match_id WHERE p.status='confirmed' AND m.status IN ('recruiting','confirmed') AND m.starts BETWEEN now() AND now()+interval '1 hour' ON CONFLICT DO NOTHING",
  );
}
export async function activate(q: Query, uid: string, input: unknown) {
  const d = intent.parse(input);
  const starts = d.starts ? new Date(d.starts) : new Date();
  if (+starts < Date.now() - 60000 || +starts > Date.now() + 30 * 86400000)
    fail(400, 'Choose availability within the next 30 days.');
  await q('SELECT id FROM activities WHERE id=$1 FOR UPDATE', [d.activity_id]);
  const [i] = await q(
    `INSERT INTO intents(user_id,activity_id,location,radius,budget,starts,ends,skill,details) VALUES($1,$2,ST_SetSRID(ST_MakePoint($3,$4),4326),$5,$6,$10::timestamptz,$10::timestamptz+$7*interval '1 minute',$8,$9) ON CONFLICT(user_id,activity_id) DO UPDATE SET location=excluded.location,radius=excluded.radius,budget=excluded.budget,starts=excluded.starts,ends=excluded.ends,skill=excluded.skill,details=excluded.details WHERE intents.proposal IS NULL RETURNING *`,
    [
      uid,
      d.activity_id,
      d.lng,
      d.lat,
      d.radius,
      d.budget,
      d.minutes,
      d.skill,
      JSON.stringify({ format: d.format, equipment: d.equipment, venue_id: d.venue_id }),
      starts,
    ],
  );
  if (!i) fail(409, 'Review your existing proposal first.');
  return { id: i.id, proposal: await form(q, i) };
}
export function makingRoutes(app: Express) {
  app.get('/api/intents/:id/opportunities', async (r, res) => {
    const uid = user(r).id;
    const [i] = await query(
      'SELECT i.*,a.name sport,ST_Y(location::geometry) lat,ST_X(location::geometry) lng FROM intents i JOIN activities a ON a.id=i.activity_id WHERE i.id=$1 AND i.user_id=$2 AND i.ends>now()',
      [param(r), uid],
    );
    if (!i) fail(404, 'Active availability required.');
    const matches = await discover(
      {
        lat: i.lat,
        lng: i.lng,
        sport: i.sport,
        radius: i.radius,
        budget: i.budget,
        after: new Date(i.starts).toISOString(),
        endsBefore: new Date(i.ends).toISOString(),
        open: 'true',
      },
      uid,
    );
    const openings = await query(
      'SELECT g.id,g.name,o.position FROM team_openings o JOIN groups g ON g.id=o.group_id WHERE NOT o.closed AND o.expires>now() AND g.activity_id=$1 AND ST_DWithin(g.location,ST_SetSRID(ST_MakePoint($2,$3),4326)::geography,$4) LIMIT 15',
      [i.activity_id, i.lng, i.lat, i.radius * 1000],
    );
    const players = await query(
      `SELECT u.id,u.name,round(ST_Distance(peer.location,mine.location)/1000)::int distance_km
       FROM intents mine JOIN intents peer ON peer.activity_id=mine.activity_id AND peer.user_id<>mine.user_id
       JOIN users u ON u.id=peer.user_id
       WHERE mine.id=$1 AND peer.ends>greatest(now(),mine.starts) AND peer.starts<mine.ends
       AND peer.details->>'format'=mine.details->>'format'
       AND (mine.skill=peer.skill OR 'All levels' IN (mine.skill,peer.skill))
       AND NOT u.suspended AND u.profile->>'discoverable'='true'
       AND ST_DWithin(peer.location,mine.location,least(peer.radius,mine.radius)*1000)
       AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=mine.user_id AND b.target=u.id) OR (b.target=mine.user_id AND b.user_id=u.id))
       ORDER BY distance_km,u.name LIMIT 20`,
      [i.id],
    );
    res.json({
      players,
      matches: matches.filter(
        (m) => i.skill === 'All levels' || m.skill === 'All levels' || m.skill === i.skill,
      ),
      openings,
    });
  });
  app.get('/api/intents', async (r, res) =>
    res.json(
      await query(
        'SELECT i.id,a.name sport,i.ends,i.budget,i.proposal FROM intents i JOIN activities a ON a.id=i.activity_id WHERE user_id=$1 AND ends>now()',
        [user(r).id],
      ),
    ),
  );
  app.post('/api/intents', async (r, res) => {
    const uid = user(r).id;
    res.status(201).json(await transaction((q) => activate(q, uid, r.body)));
  });
  app.delete('/api/intents/:id', async (r, res) => {
    await query('DELETE FROM intents WHERE id=$1 AND user_id=$2', [param(r), user(r).id]);
    res.json({ ok: true });
  });
  app.get('/api/demand', async (r, res) => {
    const d = z.object(coords).parse(r.query);
    res.json(
      await query(
        'SELECT a.name,count(DISTINCT i.user_id)::int players FROM intents i JOIN activities a ON a.id=i.activity_id WHERE ends>now() AND ST_DWithin(location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,10000) GROUP BY a.name HAVING count(DISTINCT i.user_id)>=5',
        [d.lng, d.lat],
      ),
    );
  });
  app.get('/api/matches/:id/balance', async (r, res) => {
    const id = param(r);
    if (!(await query('SELECT 1 FROM matches WHERE id=$1 AND host_id=$2', [id, user(r).id])).length)
      fail(403, 'Only the organiser can balance teams.');
    res.json(
      balance(
        await query(
          "SELECT u.id,u.name,u.profile->>'skill' skill,u.profile->>'position' position FROM users u JOIN participants p ON p.user_id=u.id WHERE p.match_id=$1 AND p.status='confirmed'",
          [id],
        ),
      ),
    );
  });
  app.post('/api/matches/:id/confirm-venue', async (r, res) => {
    const uid = user(r).id;
    await transaction(async (q) => {
      const m = await lockMatch(q, param(r));
      if (m.status !== 'proposal' || +new Date(m.starts) <= Date.now())
        fail(409, 'This is not an active proposal.');
      if (
        !(await q('SELECT 1 FROM venues WHERE owner_id=$1 AND id=$2 FOR UPDATE', [uid, m.venue_id]))
          .length
      )
        fail(403, 'Venue owner approval required.');
      const [n] = await q(
        "SELECT count(*)::int n FROM participants WHERE match_id=$1 AND status='confirmed'",
        [m.id],
      );
      if (
        (
          await q(
            "SELECT 1 FROM venue_slots s JOIN matches x ON x.id=s.match_id WHERE s.venue_id=$1 AND x.status<>'cancelled' AND s.starts<$3 AND s.ends>$2",
            [m.venue_id, m.starts, m.ends],
          )
        ).length
      )
        fail(409, 'The venue has another published session.');
      if (n.n !== m.capacity) fail(409, 'All players must confirm first.');
      await q(
        `UPDATE matches SET status='confirmed',details=details||'{"pricePending":false,"venueConfirmed":true}'::jsonb WHERE id=$1`,
        [m.id],
      );
      await q(
        'INSERT INTO venue_slots(venue_id,activity_id,starts,ends,price,match_id) VALUES($1,$2,$3,$4,0,$5)',
        [m.venue_id, m.activity_id, m.starts, m.ends, m.id],
      );
    });
    res.json({ ok: true });
  });
  app.get('/api/matches/:id/merge-options', async (r, res) => {
    const uid = user(r).id,
      id = param(r);
    res.json(
      await query(
        `SELECT t.id,t.title,t.starts FROM matches m JOIN matches t ON t.id<>m.id AND t.activity_id=m.activity_id AND t.venue_id=m.venue_id AND t.starts=m.starts AND t.ends=m.ends AND t.price=m.price AND t.details->>'format'=m.details->>'format' AND t.eligibility=m.eligibility WHERE m.id=$1 AND m.host_id=$2 AND t.host_id<>$2 AND t.visibility='public' AND t.status='recruiting' AND NOT t.moderated AND m.starts>now() AND m.status='recruiting' AND m.existing_players+t.existing_players=0 AND (SELECT count(DISTINCT user_id) FROM participants WHERE match_id IN(m.id,t.id) AND status='confirmed')<=t.capacity AND NOT EXISTS(SELECT 1 FROM merge_declines WHERE source=m.id AND target=t.id) AND NOT EXISTS(SELECT 1 FROM participants p JOIN blocks b ON b.user_id=p.user_id JOIN participants x ON x.user_id=b.target WHERE p.match_id IN(m.id,t.id) AND x.match_id IN(m.id,t.id) AND p.status='confirmed' AND x.status='confirmed') ORDER BY t.id LIMIT 15`,
        [id, uid],
      ),
    );
  });
  app.post('/api/matches/:id/decline-merge', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      target = uuid.parse(r.body.target);
    await transaction(async (q) => {
      for (const key of [id, target].sort()) await lockMatch(q, key);
      if (
        !(
          await q('SELECT 1 FROM merge_votes WHERE source=$1 AND target=$2 AND user_id=$3', [
            id,
            target,
            uid,
          ])
        ).length
      )
        fail(403, 'Participant vote required.');
      await q('INSERT INTO merge_declines VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
        id,
        target,
        uid,
      ]);
      await q('DELETE FROM merge_votes WHERE source=$1 AND target=$2', [id, target]);
    });
    res.json({ ok: true });
  });
  app.post('/api/matches/:id/merge', async (r, res) => {
    const source = param(r),
      target = uuid.parse(r.body.target),
      uid = user(r).id;
    if (source === target) fail(400, 'Select two different games.');
    const result = await transaction(async (q) => {
      const [a, b] = await Promise.all([source, target].sort().map((id) => lockMatch(q, id)));
      const from = a.id === source ? a : b,
        to = a.id === target ? a : b;
      if (
        [a, b].some(
          (m) =>
            m.status !== 'recruiting' ||
            m.moderated ||
            m.visibility !== 'public' ||
            new Date(m.starts) <= new Date(),
        ) ||
        a.venue_id !== b.venue_id ||
        a.activity_id !== b.activity_id ||
        +new Date(a.starts) !== +new Date(b.starts) ||
        +new Date(a.ends) !== +new Date(b.ends) ||
        Number(a.price) !== Number(b.price) ||
        a.details.format !== b.details.format
      )
        fail(409, 'Games need the same venue, format, time and price.');
      if (
        (await q('SELECT 1 FROM merge_declines WHERE source=$1 AND target=$2', [source, target]))
          .length
      )
        fail(409, 'A participant declined this merge.');
      const players = await q(
        "SELECT DISTINCT user_id FROM participants WHERE match_id IN ($1,$2) AND status='confirmed'",
        [source, target],
      );
      if (a.existing_players || b.existing_players || a.eligibility !== b.eligibility)
        fail(409, 'Both rosters and eligibility requirements must be confirmed before merging.');
      if (players.length > to.capacity) fail(409, 'The combined game exceeds capacity.');
      if (!players.some((p) => p.user_id === uid)) fail(403, 'Participant approval required.');
      const exists = (
        await q('SELECT 1 FROM merge_votes WHERE source=$1 AND target=$2 LIMIT 1', [source, target])
      ).length;
      if (!exists && from.host_id !== uid)
        fail(403, 'The source organiser must propose the merge.');
      for (const p of players) {
        if ((await blocked(q, p.user_id, source)) || (await blocked(q, p.user_id, target)))
          fail(409, 'Player restrictions prevent this merge.');
        const newVote = await q(
          'INSERT INTO merge_votes VALUES($1,$2,$3,false) ON CONFLICT DO NOTHING RETURNING user_id',
          [source, target, p.user_id],
        );
        if (newVote.length)
          await notify(
            q,
            p.user_id,
            'Review a proposed match merge.',
            '/matches/' + source + '?merge=' + target,
          );
      }
      await q('UPDATE merge_votes SET accepted=true WHERE source=$1 AND target=$2 AND user_id=$3', [
        source,
        target,
        uid,
      ]);
      const [pending] = await q(
        'SELECT count(*)::int n FROM merge_votes WHERE source=$1 AND target=$2 AND user_id=ANY($3::uuid[]) AND NOT accepted',
        [source, target, players.map((p) => p.user_id)],
      );
      if (pending.n) return { pending: pending.n };
      if (
        (
          await q(
            "SELECT 1 FROM participants WHERE match_id IN ($1,$2) AND status IN ('offered','waitlisted') LIMIT 1",
            [source, target],
          )
        ).length
      )
        fail(409, 'Resolve outstanding offers and waitlists first.');
      await q("UPDATE matches SET status='cancelled' WHERE id=$1", [source]);
      await q(
        "INSERT INTO participants(match_id,user_id,status) SELECT $2,user_id,'confirmed' FROM participants WHERE match_id=$1 AND status='confirmed' ON CONFLICT(match_id,user_id) DO UPDATE SET status='confirmed'",
        [source, target],
      );
      for (const p of players)
        await notify(q, p.user_id, 'Both groups approved the combined game.', '/matches/' + target);
      return { merged: target };
    });
    res.json(result);
  });
}
