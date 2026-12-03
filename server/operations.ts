import { createHash, randomBytes, randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';
import type { Express } from 'express';
import { z } from 'zod';
import { query, transaction } from './db.js';
import { user, fail, hash } from './security.js';
import { param, uuid, lockMatch, readable } from './matches.js';
export function operations(app: Express) {
  app.post('/api/auth/request-email', async (r, res) => {
    const d = z
      .object({ email: z.email().toLowerCase(), purpose: z.enum(['reset', 'verify']) })
      .parse(r.body);
    if (!process.env.SMTP_URL || !process.env.MAIL_FROM)
      fail(503, 'Email delivery needs SMTP_URL and MAIL_FROM in the local environment.');
    const [u] = await query('SELECT id,email FROM users WHERE email=$1', [d.email]);
    if (u) {
      const raw = randomBytes(32).toString('hex');
      await query("INSERT INTO mail_tokens VALUES($1,$2,$3,now()+interval '30 minutes')", [
        createHash('sha256').update(raw).digest('hex'),
        u.id,
        d.purpose,
      ]);
      await nodemailer.createTransport(process.env.SMTP_URL).sendMail({
        from: process.env.MAIL_FROM,
        to: u.email,
        subject: 'PlayMesh account ' + d.purpose,
        text:
          'Open this link within 30 minutes: ' +
          (process.env.APP_ORIGIN || 'http://127.0.0.1:4173') +
          '/' +
          d.purpose +
          '#' +
          raw,
      });
    }
    res.json({ ok: true });
  });
  app.post('/api/auth/redeem', async (r, res) => {
    const d = z
      .object({
        token: z.string().length(64),
        purpose: z.enum(['reset', 'verify']),
        password: z.string().min(10).max(128).optional(),
      })
      .parse(r.body);
    await transaction(async (q) => {
      const [t] = await q(
        'DELETE FROM mail_tokens WHERE token=$1 AND purpose=$2 AND expires>now() RETURNING user_id',
        [createHash('sha256').update(d.token).digest('hex'), d.purpose],
      );
      if (!t) fail(400, 'Link is invalid or expired.');
      if (d.purpose === 'reset') {
        if (!d.password) fail(400, 'Choose a password with at least 10 characters.');
        await q('UPDATE users SET password=$2 WHERE id=$1', [t.user_id, await hash(d.password!)]);
        await q('DELETE FROM sessions WHERE user_id=$1', [t.user_id]);
      } else await q('UPDATE users SET verified=true WHERE id=$1', [t.user_id]);
      await q('DELETE FROM mail_tokens WHERE user_id=$1 AND purpose=$2', [t.user_id, d.purpose]);
    });
    res.json({ ok: true });
  });
  app.get('/api/venues/:id/sessions', async (r, res) =>
    res.json(
      await query(
        "SELECT s.*,a.name sport,m.title FROM venue_slots s JOIN activities a ON a.id=s.activity_id JOIN matches m ON m.id=s.match_id WHERE s.venue_id=$1 AND s.ends>now() AND m.status<>'cancelled' ORDER BY s.starts",
        [param(r)],
      ),
    ),
  );
  app.post('/api/venues/:id/sessions', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      d = z
        .object({
          title: z.string().min(3).max(120),
          activity_id: z.coerce.number().int().positive(),
          starts: z.iso.datetime(),
          ends: z.iso.datetime(),
          price: z.coerce.number().min(0),
          capacity: z.coerce.number().int().min(2).max(200),
        })
        .parse(r.body);
    if (+new Date(d.starts) <= Date.now() || +new Date(d.starts) >= +new Date(d.ends))
      fail(400, 'Choose a valid future time slot.');
    res.status(201).json(
      await transaction(async (q) => {
        if (
          !(await q('SELECT id FROM venues WHERE id=$1 AND owner_id=$2 FOR UPDATE', [id, uid]))
            .length
        )
          fail(403, 'Only the venue owner can publish availability.');
        if (
          (
            await q(
              "SELECT 1 FROM venue_slots s JOIN matches m ON m.id=s.match_id WHERE s.venue_id=$1 AND s.starts<$3 AND s.ends>$2 AND m.status<>'cancelled'",
              [id, d.starts, d.ends],
            )
          ).length
        )
          fail(409, 'This session overlaps existing availability.');
        const [m] = await q(
          `INSERT INTO matches(host_id,activity_id,venue_id,title,starts,ends,capacity,price,skill,status,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'All levels','confirmed','{"venueConfirmed":true}') RETURNING id`,
          [uid, d.activity_id, id, d.title, d.starts, d.ends, d.capacity, d.price],
        );
        await q(
          'INSERT INTO venue_slots(venue_id,activity_id,starts,ends,price,match_id) VALUES($1,$2,$3,$4,$5,$6)',
          [id, d.activity_id, d.starts, d.ends, d.price, m.id],
        );
        return m;
      }),
    );
  });
  app.put('/api/venues/:id/favourite', async (r, res) => {
    const uid = user(r).id,
      id = param(r);
    if (z.boolean().parse(r.body.saved))
      await query('INSERT INTO favourites VALUES($1,$2) ON CONFLICT DO NOTHING', [uid, id]);
    else await query('DELETE FROM favourites WHERE user_id=$1 AND venue_id=$2', [uid, id]);
    res.json({ ok: true });
  });
  app.get('/api/favourites', async (r, res) =>
    res.json(
      await query(
        'SELECT v.id,v.name,v.city FROM venues v JOIN favourites f ON f.venue_id=v.id WHERE f.user_id=$1',
        [user(r).id],
      ),
    ),
  );
  app.get('/api/matches/:id/roster', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      m = await readable(id, uid);
    if (m.host_id !== uid && m.participation !== 'confirmed') fail(403, 'Participants only.');
    res.json(
      await query(
        "SELECT u.id,u.name,p.checked_in,p.contributed,p.assignment,coalesce(array_agg(c.item) FILTER(WHERE c.item IS NOT NULL),'{}') equipment FROM participants p JOIN users u ON u.id=p.user_id LEFT JOIN contributions c ON c.match_id=p.match_id AND c.user_id=u.id WHERE p.match_id=$1 AND p.status='confirmed' GROUP BY u.id,p.checked_in,p.contributed,p.assignment ORDER BY u.name",
        [id],
      ),
    );
  });
  app.post('/api/matches/:id/equipment', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      m = await readable(id, uid);
    if (m.participation !== 'confirmed') fail(403, 'Confirmed players only.');
    await query('INSERT INTO contributions VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
      id,
      uid,
      z.string().trim().min(1).max(100).parse(r.body.item),
    ]);
    res.json({ ok: true });
  });
  app.post('/api/matches/:id/check-in', async (r, res) => {
    const uid = user(r).id,
      id = param(r);
    res.json(
      await transaction(async (q) => {
        const m = await lockMatch(q, id);
        if (
          m.status === 'cancelled' ||
          Date.now() < +new Date(m.starts) - 30 * 60000 ||
          Date.now() > +new Date(m.ends)
        )
          fail(409, 'Check-in opens 30 minutes before play and closes at the end.');
        if (m.host_id === uid && !r.body?.code) {
          await q('INSERT INTO attendance_codes VALUES($1,$2) ON CONFLICT DO NOTHING', [
            id,
            String(randomInt(100000, 1000000)),
          ]);
          return (await q('SELECT code FROM attendance_codes WHERE match_id=$1', [id]))[0];
        }
        const [p] = await q(
          "UPDATE participants SET checked_in=true WHERE match_id=$1 AND user_id=$2 AND status='confirmed' AND EXISTS(SELECT 1 FROM attendance_codes WHERE match_id=$1 AND code=$3) RETURNING checked_in",
          [id, uid, z.string().length(6).parse(r.body.code)],
        );
        return p ?? fail(400, 'Check your code and reservation.');
      }),
    );
  });
  app.get('/api/me/attendance', async (r, res) => {
    res.json(
      (
        await query(
          "SELECT count(*)::int completed,count(*) FILTER(WHERE checked_in)::int attended FROM participants p JOIN matches m ON m.id=p.match_id WHERE p.user_id=$1 AND p.status='confirmed' AND m.status<>'cancelled' AND m.ends<=now()",
          [user(r).id],
        )
      )[0],
    );
  });
  app.put('/api/matches/:id/result', async (r, res) => {
    const id = param(r),
      uid = user(r).id,
      result = z.string().trim().min(1).max(300).parse(r.body.result);
    const saved = await query(
      "UPDATE matches SET details=details||jsonb_build_object('result',$3::text) WHERE id=$1 AND host_id=$2 AND ends<=now() AND status<>'cancelled' RETURNING id",
      [id, uid, result],
    );
    if (!saved.length) fail(403, 'Only the organiser of a finished game can record a result.');
    res.json({ ok: true });
  });
  app.get('/api/matches/:id/reviews', async (r, res) => {
    const id = param(r);
    await readable(id, r.user?.id);
    res.json(
      await query(
        'SELECT rating,sportsmanship,organisation,venue_quality,body FROM reviews WHERE match_id=$1 ORDER BY user_id LIMIT 200',
        [id],
      ),
    );
  });
  app.post('/api/matches/:id/review', async (r, res) => {
    const uid = user(r).id,
      id = param(r),
      d = z
        .object({
          rating: z.coerce.number().int().min(1).max(5),
          sportsmanship: z.coerce.number().int().min(1).max(5).optional(),
          organisation: z.coerce.number().int().min(1).max(5).optional(),
          venue_quality: z.coerce.number().int().min(1).max(5).optional(),
          body: z.string().trim().min(1).max(1000),
        })
        .parse(r.body);
    const [v] = await query(
      "INSERT INTO reviews(match_id,user_id,rating,body,sportsmanship,organisation,venue_quality) SELECT m.id,$2,$3,$4,$5,$6,$7 FROM matches m JOIN participants p ON p.match_id=m.id WHERE m.id=$1 AND p.user_id=$2 AND p.checked_in AND m.ends<=now() AND m.status<>'cancelled' ON CONFLICT(match_id,user_id) DO UPDATE SET rating=excluded.rating,body=excluded.body,sportsmanship=excluded.sportsmanship,organisation=excluded.organisation,venue_quality=excluded.venue_quality RETURNING rating",
      [
        id,
        uid,
        d.rating,
        d.body,
        d.sportsmanship ?? null,
        d.organisation ?? null,
        d.venue_quality ?? null,
      ],
    );
    res.json(v ?? fail(403, 'Reviews require attendance at a finished game.'));
  });
}
