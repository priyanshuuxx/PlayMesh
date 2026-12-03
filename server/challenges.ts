import type { Express } from 'express';
import { z } from 'zod';
import { transaction, query } from './db.js';
import { user, fail } from './security.js';
import { coords, param, uuid, notify, conflict, lockMatch } from './matches.js';
export function challenges(app: Express) {
  app.post('/api/challenges', async (r, res) => {
    const uid = user(r).id,
      d = z
        .object({
          source: uuid,
          match_id: uuid,
          directed_to: uuid.nullish(),
          category: z.enum(['Friendly', 'Competitive']).default('Friendly'),
          teamSize: z.coerce.number().int().min(1).max(100).optional(),
        })
        .parse(r.body);
    res.status(201).json(
      await transaction(async (q) => {
        const m = await lockMatch(q, d.match_id);
        const [g] = await q("SELECT * FROM groups WHERE id=$1 AND kind='team' AND captain=$2", [
          d.source,
          uid,
        ]);
        if (
          !g ||
          m.host_id !== uid ||
          m.activity_id !== g.activity_id ||
          m.visibility !== 'public' ||
          m.status !== 'recruiting' ||
          +new Date(m.starts) <= Date.now()
        )
          fail(403, 'Choose your public upcoming game and a team you captain in that sport.');
        const size = d.teamSize ?? Math.floor(m.capacity / 2);
        if (size * 2 > m.capacity) fail(400, 'Both teams must fit the game.');
        if (d.directed_to) {
          const [opponent] = await q(
            "SELECT captain FROM groups WHERE id=$1 AND activity_id=$2 AND id<>$3 AND kind='team'",
            [d.directed_to, m.activity_id, g.id],
          );
          if (!opponent?.captain) fail(400, 'Choose another team in the same sport.');
          await notify(
            q,
            opponent.captain,
            'Your team received a direct challenge.',
            '/challenges',
          );
        }
        return (
          await q(
            'INSERT INTO challenges(source,match_id,directed_to,details) VALUES($1,$2,$3,$4) RETURNING id',
            [
              g.id,
              m.id,
              d.directed_to ?? null,
              JSON.stringify({ category: d.category, teamSize: size }),
            ],
          )
        )[0];
      }),
    );
  });
  app.get('/api/challenges', async (r, res) => {
    const point =
      r.query.lat === undefined && r.query.lng === undefined
        ? null
        : z
            .object({ ...coords, radius: z.coerce.number().min(1).max(15).default(15) })
            .parse(r.query);
    return res.json(
      await query(
        "SELECT c.*,g.name team,g.captain,other.name opponent,m.title,m.starts,m.ends,m.price,m.capacity,m.skill,m.details game_details,a.name sport,v.name venue,v.city,ST_Y(v.location::geometry) lat,ST_X(v.location::geometry) lng,v.id venue_id,ST_Distance(v.location,origin.point)/1000 distance_km FROM challenges c JOIN groups g ON g.id=c.source LEFT JOIN groups other ON other.id=coalesce(c.target,c.directed_to) JOIN matches m ON m.id=c.match_id JOIN venues v ON v.id=m.venue_id JOIN activities a ON a.id=m.activity_id CROSS JOIN (SELECT ST_SetSRID(ST_MakePoint($2::float8,$3::float8),4326)::geography point) origin WHERE (origin.point IS NULL OR ST_DWithin(v.location,origin.point,$4::float8*1000)) AND NOT m.moderated AND m.visibility='public' AND (c.directed_to IS NULL OR $1 IN (g.captain,other.captain)) ORDER BY m.starts DESC LIMIT 100",
        [r.user?.id ?? null, point?.lng ?? null, point?.lat ?? null, point?.radius ?? 15],
      ),
    );
  });
  app.post('/api/challenges/:id/accept', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      team = uuid.parse(r.body.team);
    await transaction(async (q) => {
      const [c] = await q(
        "UPDATE challenges c SET target=g.id,status='accepted' FROM groups g,matches m WHERE c.id=$1 AND g.id=$2 AND g.captain=$3 AND g.kind='team' AND g.id<>c.source AND c.status='open' AND (c.directed_to IS NULL OR c.directed_to=g.id) AND m.id=c.match_id AND m.activity_id=g.activity_id AND m.starts>now() AND m.status='recruiting' RETURNING c.*",
        [id, team, uid],
      );
      if (!c) fail(409, 'Challenge unavailable for this team.');
      const [g] = await q('SELECT captain FROM groups WHERE id=$1', [c.source]);
      await notify(q, g.captain, 'An opponent accepted your challenge.', '/challenges');
    });
    res.json({ ok: true });
  });
  app.post('/api/challenges/:id/manage', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      d = z
        .object({
          action: z.enum(['cancel', 'reject', 'reschedule', 'confirm-time', 'result', 'feedback']),
          starts: z.iso.datetime().optional(),
          text: z.string().trim().max(600).optional(),
          rating: z.coerce.number().int().min(1).max(5).optional(),
        })
        .parse(r.body);
    await transaction(async (q) => {
      const [c] = await q('SELECT * FROM challenges WHERE id=$1 FOR UPDATE', [id]);
      if (!c) fail(404, 'Challenge unavailable.');
      const teams = await q('SELECT id,captain FROM groups WHERE id=ANY($1::uuid[])', [
        [c.source, c.target || c.directed_to].filter(Boolean),
      ]);
      const own = teams.find((g) => g.captain === uid) ?? fail(403, 'Captain access required.');
      const m = await lockMatch(q, c.match_id);
      if (d.action === 'cancel' || d.action === 'reject') {
        if (
          !['open', 'accepted'].includes(c.status) ||
          +new Date(m.starts) <= Date.now() ||
          (d.action === 'reject' && (own.id !== c.directed_to || c.status !== 'open'))
        )
          fail(409, 'Challenge cannot be changed.');
        await q('UPDATE challenges SET status=$2 WHERE id=$1', [
          id,
          d.action === 'cancel' ? 'cancelled' : 'rejected',
        ]);
      } else {
        if (c.status !== 'accepted' || m.status === 'cancelled')
          fail(409, 'An accepted challenge is required.');
        if (d.action === 'result' || d.action === 'feedback') {
          if (+new Date(m.ends) > Date.now() || !d.text)
            fail(409, 'Record feedback after the game ends.');
          if (d.action === 'result') {
            if (own.id !== c.source) fail(403, 'Hosting captain records results.');
            await q('UPDATE challenges SET result=$2 WHERE id=$1', [id, d.text]);
          } else {
            if (!d.rating) fail(400, 'Select a rating.');
            await q(
              'INSERT INTO challenge_feedback VALUES($1,$2,$3,$4) ON CONFLICT(challenge_id,group_id) DO UPDATE SET rating=excluded.rating,body=excluded.body',
              [id, own.id, d.rating, d.text],
            );
          }
        } else if (d.action === 'reschedule') {
          if (!d.starts || +new Date(d.starts) <= Date.now() || +new Date(m.starts) <= Date.now())
            fail(400, 'Choose a future time before this game starts.');
          await q('UPDATE challenges SET proposed_start=$2,proposer=$3 WHERE id=$1', [
            id,
            d.starts,
            own.id,
          ]);
        } else {
          if (
            !c.proposed_start ||
            own.id === c.proposer ||
            +new Date(c.proposed_start) <= Date.now() ||
            +new Date(m.starts) <= Date.now()
          )
            fail(409, 'The other captain must approve a future time.');
          const ends = new Date(
            +new Date(c.proposed_start) + (+new Date(m.ends) - +new Date(m.starts)),
          );
          if (await conflict(q, m.host_id, { ...m, starts: c.proposed_start, ends }))
            fail(409, 'Organiser schedule conflict.');
          await q('UPDATE matches SET starts=$2,ends=$3 WHERE id=$1', [
            m.id,
            c.proposed_start,
            ends,
          ]);
          await q('UPDATE challenges SET proposed_start=NULL,proposer=NULL WHERE id=$1', [id]);
          const affected = await q(
            "UPDATE participants SET status='invited',expires=NULL WHERE match_id=$1 AND user_id<>$2 AND status IN ('confirmed','offered') RETURNING user_id",
            [m.id, m.host_id],
          );
          for (const p of affected)
            await notify(
              q,
              p.user_id,
              'Challenge time changed. Reconfirm your place.',
              '/matches/' + m.id,
            );
        }
      }
      for (const g of teams.filter((g) => g.id !== own.id))
        if (g.captain) await notify(q, g.captain, 'Challenge updated: ' + d.action, '/challenges');
    });
    res.json({ ok: true });
  });
}
