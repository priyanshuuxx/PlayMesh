import type { Express } from 'express';
import { z } from 'zod';
import { query, transaction, type Query } from './db.js';
import { user, fail } from './security.js';
import { param, uuid, notify, lockMatch, conflict, blocked, seats } from './matches.js';
async function captain(q: Query, id: string, uid: string) {
  if (!(await q('SELECT id FROM groups WHERE id=$1 AND captain=$2 FOR UPDATE', [id, uid])).length)
    fail(403, 'Captain approval is required.');
}
export function management(app: Express) {
  app.get('/api/matches/:id/requests', async (r, res) => {
    const uid = user(r).id,
      id = param(r);
    if (!(await query('SELECT 1 FROM matches WHERE host_id=$1 AND id=$2', [uid, id])).length)
      fail(403, 'Organiser access required.');
    res.json(
      await query(
        "SELECT p.user_id,u.name FROM participants p JOIN users u ON u.id=p.user_id WHERE p.match_id=$1 AND p.status='pending' ORDER BY p.joined",
        [id],
      ),
    );
  });
  app.post('/api/matches/:id/decision', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      d = z
        .object({ player: uuid, action: z.enum(['approve', 'decline', 'invite']) })
        .parse(r.body);
    await transaction(async (q) => {
      const m = await lockMatch(q, id);
      if (m.host_id !== uid) fail(403, 'Organiser access required.');
      if (!['recruiting', 'confirmed'].includes(m.status) || +new Date(m.starts) <= Date.now())
        fail(409, 'The game is closed.');
      if (d.action === 'invite') {
        if (
          !(
            await q(
              "SELECT id FROM users WHERE id=$1 AND NOT suspended AND profile->>'discoverable'='true'",
              [d.player],
            )
          ).length ||
          (await blocked(q, d.player, id))
        )
          fail(409, 'Player is unavailable.');
        const invited = await q(
          "INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,'invited') ON CONFLICT(match_id,user_id) DO NOTHING RETURNING user_id",
          [id, d.player],
        );
        if (invited.length)
          await notify(q, d.player, 'You’re invited to ' + m.title, '/matches/' + id);
        return;
      }
      const [pending] = await q(
        "SELECT status FROM participants WHERE match_id=$1 AND user_id=$2 AND status='pending'",
        [id, d.player],
      );
      if (!pending) fail(409, 'Request already resolved.');
      if (d.action === 'approve') {
        await q('SELECT id FROM users WHERE id=$1 FOR UPDATE', [d.player]);
        if (
          (await conflict(q, d.player, m)) ||
          (await blocked(q, d.player, id)) ||
          (await seats(q, m)) < 1
        )
          fail(409, 'Player or place is unavailable.');
      }
      await q('UPDATE participants SET status=$3 WHERE match_id=$1 AND user_id=$2', [
        id,
        d.player,
        d.action === 'approve' ? 'confirmed' : 'cancelled',
      ]);
      await notify(
        q,
        d.player,
        'Your game request was ' + (d.action === 'approve' ? 'approved.' : 'declined.'),
        '/matches/' + id,
      );
    });
    res.json({ ok: true });
  });
  app.put('/api/matches/:id/roster', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      d = z
        .object({
          player: uuid,
          side: z.number().int().min(1).max(2).optional(),
          contributed: z.boolean().optional(),
          checked_in: z.boolean().optional(),
        })
        .parse(r.body);
    await transaction(async (q) => {
      const m = await lockMatch(q, id);
      if (m.host_id !== uid) fail(403, 'Organiser access required.');
      if (
        d.checked_in !== undefined &&
        (+new Date(m.starts) > Date.now() + 1800000 || m.status === 'cancelled')
      )
        fail(409, 'Attendance is unavailable before check-in opens.');
      const changed = await q(
        "UPDATE participants SET assignment=coalesce($3,assignment),contributed=coalesce($4,contributed),checked_in=coalesce($5,checked_in) WHERE match_id=$1 AND user_id=$2 AND status='confirmed' RETURNING user_id",
        [id, d.player, d.side ?? null, d.contributed ?? null, d.checked_in ?? null],
      );
      if (!changed.length) fail(404, 'Confirmed participant required.');
    });
    res.json({ ok: true });
  });
  app.put('/api/groups/:id/settings', async (r, res) => {
    const id = param(r),
      uid = user(r).id,
      d = z
        .object({
          approval: z.boolean(),
          availability: z.string().max(300),
          skill: z.string().max(60),
        })
        .parse(r.body);
    await transaction(async (q) => {
      await captain(q, id, uid);
      await q('UPDATE groups SET details=details||$2::jsonb WHERE id=$1', [id, JSON.stringify(d)]);
    });
    res.json({ ok: true });
  });
  app.get('/api/groups/:id/requests', async (r, res) =>
    res.json(
      await transaction(async (q) => {
        const id = param(r);
        await captain(q, id, user(r).id);
        return q(
          "SELECT u.name,u.id FROM group_requests j JOIN users u ON u.id=j.user_id WHERE j.group_id=$1 AND state='pending'",
          [id],
        );
      }),
    ),
  );
  app.post('/api/groups/:id/requests', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      d = z.object({ player: uuid, action: z.enum(['accept', 'decline', 'invite']) }).parse(r.body);
    await transaction(async (q) => {
      await captain(q, id, uid);
      if (d.action === 'invite') {
        if (
          !(
            await q(
              "SELECT 1 FROM users WHERE id=$1 AND NOT suspended AND profile->>'discoverable'='true' AND NOT EXISTS(SELECT 1 FROM blocks WHERE user_id=$1 AND target=$2 OR target=$1 AND user_id=$2)",
              [d.player, uid],
            )
          ).length
        )
          fail(400, 'Player is unavailable.');
        const sent = await q(
          "INSERT INTO group_requests VALUES($1,$2,'invited') ON CONFLICT DO NOTHING RETURNING user_id",
          [id, d.player],
        );
        if (sent.length) await notify(q, d.player, 'You have a group invitation.', '/groups/' + id);
        return;
      }
      if (
        !(
          await q(
            "DELETE FROM group_requests WHERE group_id=$1 AND user_id=$2 AND state='pending' RETURNING user_id",
            [id, d.player],
          )
        ).length
      )
        fail(409, 'No pending request.');
      if (d.action === 'accept')
        await q('INSERT INTO members(group_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [
          id,
          d.player,
        ]);
      await notify(
        q,
        d.player,
        'Membership request ' + (d.action === 'accept' ? 'accepted.' : 'declined.'),
        '/groups/' + id,
      );
    });
    res.json({ ok: true });
  });
  app.get('/api/groups/:id/openings', async (r, res) => {
    res.json(
      await query(
        'SELECT o.*,a.state application FROM team_openings o LEFT JOIN applications a ON a.opening_id=o.id AND a.user_id=$2 WHERE group_id=$1 AND NOT closed AND expires>now() ORDER BY expires',
        [param(r), r.user?.id ?? null],
      ),
    );
  });
  app.post('/api/groups/:id/openings', async (r, res) => {
    const id = param(r),
      uid = user(r).id,
      d = z
        .object({
          position: z.string().trim().min(2).max(80),
          description: z.string().max(400),
          expires: z.iso.datetime(),
        })
        .parse(r.body);
    if (+new Date(d.expires) <= Date.now()) fail(400, 'Choose a future expiry.');
    res.status(201).json(
      await transaction(async (q) => {
        await captain(q, id, uid);
        return (
          await q(
            'INSERT INTO team_openings(group_id,position,description,expires) VALUES($1,$2,$3,$4) RETURNING id',
            [id, d.position, d.description, d.expires],
          )
        )[0];
      }),
    );
  });
  app.post('/api/openings/:id/apply', async (r, res) => {
    const id = param(r),
      uid = user(r).id;
    await transaction(async (q) => {
      const [o] = await q(
        'SELECT * FROM team_openings WHERE id=$1 AND NOT closed AND expires>now() FOR UPDATE',
        [id],
      );
      if (!o) fail(409, 'Recruitment closed.');
      if (
        (await q('SELECT 1 FROM members WHERE user_id=$1 AND group_id=$2', [uid, o.group_id]))
          .length
      )
        fail(409, 'Already a member.');
      const a = await q(
        'INSERT INTO applications(opening_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING user_id',
        [id, uid],
      );
      if (a.length) {
        const [g] = await q('SELECT captain FROM groups WHERE id=$1', [o.group_id]);
        await notify(q, g.captain, 'New recruitment application.', '/groups/' + o.group_id);
      }
    });
    res.json({ ok: true });
  });
  app.get('/api/groups/:id/applications', async (r, res) =>
    res.json(
      await transaction(async (q) => {
        const id = param(r);
        await captain(q, id, user(r).id);
        return q(
          "SELECT a.*,u.name,o.position FROM applications a JOIN users u ON u.id=a.user_id JOIN team_openings o ON o.id=a.opening_id WHERE o.group_id=$1 AND a.state='pending' AND NOT o.closed AND o.expires>now()",
          [id],
        );
      }),
    ),
  );
  app.post('/api/groups/:id/applications', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      d = z.object({ opening: uuid, player: uuid, accept: z.boolean() }).parse(r.body);
    await transaction(async (q) => {
      await captain(q, id, uid);
      const a = await q(
        "UPDATE applications a SET state=$4 FROM team_openings o WHERE a.opening_id=$1 AND a.user_id=$2 AND o.id=a.opening_id AND o.group_id=$3 AND NOT o.closed AND o.expires>now() AND a.state='pending' RETURNING a.user_id",
        [d.opening, d.player, id, d.accept ? 'accepted' : 'declined'],
      );
      if (!a.length) fail(409, 'Application unavailable.');
      if (d.accept) {
        await q('INSERT INTO members(group_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [
          id,
          d.player,
        ]);
        await q('UPDATE team_openings SET closed=true WHERE id=$1', [d.opening]);
      }
      await notify(
        q,
        d.player,
        'Your recruitment application was ' + (d.accept ? 'accepted.' : 'declined.'),
        '/groups/' + id,
      );
    });
    res.json({ ok: true });
  });
  app.post('/api/groups/:id/transfer', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      next = uuid.parse(r.body.player);
    await transaction(async (q) => {
      await captain(q, id, uid);
      if (
        !(
          await q(
            "UPDATE members SET role='captain' WHERE group_id=$1 AND user_id=$2 RETURNING user_id",
            [id, next],
          )
        ).length
      )
        fail(400, 'Select a current member.');
      if (uid !== next)
        await q("UPDATE members SET role='member' WHERE group_id=$1 AND user_id=$2", [id, uid]);
      await q('UPDATE groups SET captain=$2 WHERE id=$1', [id, next]);
    });
    res.json({ ok: true });
  });
  app.get('/api/groups/:id/announcements', async (r, res) =>
    res.json(
      await query('SELECT * FROM announcements WHERE group_id=$1 ORDER BY created DESC LIMIT 30', [
        param(r),
      ]),
    ),
  );
  app.post('/api/groups/:id/announcements', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      body = z.string().trim().min(2).max(800).parse(r.body.body);
    await transaction(async (q) => {
      await captain(q, id, uid);
      await q('INSERT INTO announcements(group_id,body) VALUES($1,$2)', [id, body]);
      await q(
        'INSERT INTO notifications(user_id,body,link) SELECT user_id,$2,$3 FROM members WHERE group_id=$1 AND user_id<>$4',
        [id, body, '/groups/' + id, uid],
      );
    });
    res.status(201).json({ ok: true });
  });
}
