import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
process.env.PLAYMESH_DATA = 'memory://';
process.env.DATABASE_URL = process.env.PLAYMESH_TEST_DATABASE_URL || process.env.DATABASE_URL || '';
process.env.GEMINI_API_KEY = '';
const { query, migrate, close, transaction } = await import('../server/db.js');
const { app } = await import('../server/app.js');
const { reserve, discover, replace, lockMatch } = await import('../server/matches.js');
const { sweep, balance } = await import('../server/making.js');
const http = request(app),
  pw = randomBytes(16).toString('hex');
let actor = '',
  uid = '',
  venue = '',
  activity = 0,
  mid = '',
  users: string[] = [],
  winner = '',
  spare = '';
const start = new Date(Date.now() + 86400000).toISOString(),
  end = new Date(Date.now() + 90000000).toISOString();
const auth = () => ({ Authorization: 'Bearer ' + actor });
before(async () => {
  await migrate();
  const a = await http
    .post('/api/auth/register')
    .send({ name: 'Host', email: 'host@example.test', password: pw, adult: true, role: 'owner' });
  assert.equal(a.status, 200);
  actor = a.body.token;
  uid = (await http.get('/api/me').set(auth())).body.id;
  const catalog = await http.get('/api/activities').expect(200);
  assert.equal(catalog.body.length, 20);
  activity = catalog.body.find((a: { name: string }) => a.name === 'Tennis').id;
  venue = (
    await http
      .post('/api/venues')
      .set(auth())
      .send({ name: 'Public court', address: 'Park', city: 'Test City', lat: 12, lng: 77 })
  ).body.id;
  const m = await http.post('/api/matches').set(auth()).send({
    title: 'Test rally',
    venue_id: venue,
    activity_id: activity,
    starts: start,
    ends: end,
    capacity: 3,
    price: 50,
    skill: 'All levels',
  });
  assert.equal(m.status, 201, JSON.stringify(m.body));
  mid = m.body.id;
  users = (
    await query(
      "INSERT INTO users(name,email,password,role) SELECT 'Player '||i,i||'@example.test','disabled','player' FROM generate_series(1,100)i RETURNING id",
    )
  ).map((u) => u.id);
});
after(close);
test('auth, privacy, discovery and owner boundaries', async () => {
  assert.equal((await http.get('/api/me')).status, 401);
  assert.equal((await http.get('/api/admin').set(auth())).status, 403);
  assert.equal((await http.get('/api/matches/' + mid)).body.title, 'Test rally');
  assert.equal((await discover({ lat: 12, lng: 77, radius: 1 })).length, 1);
  assert.equal((await discover({ lat: 13, lng: 77, radius: 15 })).length, 0);
  assert.equal((await discover({ lat: 12, lng: 77, budget: 49 })).length, 0);
  assert.equal(
    (
      await http
        .post('/api/auth/register')
        .send({ email: 'b@example.test', name: 'Bob', password: pw, role: 'admin', adult: true })
    ).status,
    400,
  );
});
test('100 simultaneous reservation attempts take exactly two free seats', async () => {
  const t = performance.now();
  const r = await Promise.allSettled(users.map((id) => reserve(mid, id, false)));
  assert.equal(r.filter((v) => v.status === 'fulfilled').length, 2);
  assert.ok(r.filter((v) => v.status === 'rejected').every((v) => v.reason.status === 409));
  winner = users[r.findIndex((v) => v.status === 'fulfilled')];
  spare = users[r.findIndex((v) => v.status === 'rejected')];
  assert.equal((await reserve(mid, winner, false)).status, 'confirmed');
  const [n] = await query(
    "SELECT count(*)::int n,count(DISTINCT user_id)::int distinct_n FROM participants WHERE match_id=$1 AND status='confirmed'",
    [mid],
  );
  assert.deepEqual(n, { n: 3, distinct_n: 3 });
  console.log('Concurrent reservations elapsed ms', Math.round(performance.now() - t));
});
test('waitlist promotion and expiry release capacity exactly once', async () => {
  await reserve(mid, spare, true);
  await transaction(async (q) => {
    const m = await lockMatch(q, mid);
    await q("UPDATE participants SET status='cancelled' WHERE match_id=$1 AND user_id=$2", [
      mid,
      winner,
    ]);
    await replace(q, m);
    await replace(q, m);
  });
  assert.equal(
    (
      await query('SELECT status FROM participants WHERE match_id=$1 AND user_id=$2', [mid, spare])
    )[0].status,
    'offered',
  );
  await assert.rejects(() => reserve(mid, winner, false));
  await query(
    "UPDATE participants SET expires=now()-interval '1 minute' WHERE match_id=$1 AND user_id=$2",
    [mid, spare],
  );
  await sweep();
  await reserve(mid, winner, false);
  assert.equal(
    (
      await query(
        "SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND body LIKE 'A place%'",
        [spare],
      )
    )[0].n,
    1,
  );
});
test('automatic partner proposal requires both players and venue consent', async () => {
  const a = await http
    .post('/api/auth/register')
    .send({ name: 'Guest', email: 'guest@example.test', password: pw, adult: true });
  const second = { Authorization: 'Bearer ' + a.body.token };
  const d = {
    lat: 12,
    lng: 77,
    activity_id: activity,
    radius: 2,
    budget: 100,
    minutes: 60,
    format: 'Partner',
    skill: 'All levels',
  };
  assert.equal((await http.post('/api/intents').set(auth()).send(d)).body.proposal, null);
  const r = await http.post('/api/intents').set(second).send(d);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.proposal);
  const url = '/api/matches/' + r.body.proposal;
  assert.equal((await http.get(url)).status, 404);
  assert.equal((await http.post(url + '/confirm-venue').set(auth())).status, 409);
  for (const h of [auth(), second])
    assert.equal((await http.post(url + '/join').set(h)).body.status, 'confirmed');
  assert.equal((await http.post(url + '/confirm-venue').set(auth())).status, 200);
});
test('group chat, valid photos and invalid file rejection', async () => {
  const g = await http.post('/api/groups').set(auth()).send({
    kind: 'team',
    name: 'Rally team',
    city: 'Test',
    activity_id: activity,
    description: 'Club',
  });
  assert.equal(g.status, 201);
  assert.equal(
    (
      await http
        .post('/api/chat/group/' + g.body.id)
        .set(auth())
        .send({ body: 'Meet at the court.' })
    ).status,
    201,
  );
  assert.equal((await http.get('/api/chat/group/' + g.body.id)).status, 401);
  assert.equal((await http.get('/api/chat/group/' + g.body.id).set(auth())).body.length, 1);
  const bad = await http
    .post('/api/photos/match/' + mid)
    .set(auth())
    .attach('photo', Buffer.from('hello'), 'photo.jpg');
  assert.equal(bad.status, 400);
  const good = await http
    .post('/api/photos/match/' + mid)
    .set(auth())
    .attach('photo', 'public/assets/images/sports/tennis.jpg');
  assert.equal(good.status, 201, JSON.stringify(good.body));
  assert.equal((await http.delete('/api/photos/' + good.body.id).set(auth())).status, 200);
});
test('session overlap, Gemini failure and approval enforcement', async () => {
  const d = {
    title: 'Owner session',
    activity_id: activity,
    starts: start,
    ends: end,
    price: 40,
    capacity: 2,
  };
  const path = '/api/venues/' + venue + '/sessions';
  assert.equal((await http.post(path).set(auth()).send(d)).status, 201);
  assert.equal((await http.post(path).set(auth()).send(d)).status, 409);
  assert.equal(
    (await http.post('/api/assistant').set(auth()).send({ text: 'tennis', lat: 12, lng: 77 }))
      .status,
    503,
  );
  assert.equal(
    (
      await http
        .post('/api/assistant/approve')
        .set(auth())
        .send({ message: 1, match: mid, approved: false })
    ).status,
    400,
  );
  assert.equal(
    (
      await http
        .post('/api/assistant/approve')
        .set(auth())
        .send({ message: 1, match: mid, approved: true })
    ).status,
    403,
  );
  assert.ok((await discover({ lat: 12, lng: 77 })).length >= 2);
  assert.deepEqual(
    balance([
      { id: 'a', skill: 'Advanced' },
      { id: 'b', skill: 'Intermediate' },
      { id: 'c', skill: 'Beginner' },
    ])
      .map((s) => s.length)
      .sort(),
    [1, 2],
  );
});
test('spatial index and radius on 5000 synthetic venues', async () => {
  await query(
    "INSERT INTO venues(name,city,address,location) SELECT 'Court '||i,'Test','Park',ST_SetSRID(ST_MakePoint(77+(i%100)*0.03,12+(i/100)*0.03),4326) FROM generate_series(1,5000)i",
  );
  await query('ANALYZE venues');
  const plan = await query(
    'EXPLAIN ANALYZE SELECT id FROM venues WHERE ST_DWithin(location,ST_SetSRID(ST_MakePoint(77,12),4326)::geography,1500)',
  );
  const lines = plan.map((r) => r['QUERY PLAN']).join('\n');
  assert.match(lines, /venues_geo/);
  console.log(lines);
  const [d] = await query(
    'SELECT ST_Distance(ST_MakePoint(77,12)::geography,ST_MakePoint(77,12.01)::geography) meters',
  );
  assert.ok(d.meters > 1100 && d.meters < 1110);
});
test('approval, invitation, cancellation, role checks and reconfirmation', async () => {
  const login = await http
    .post('/api/auth/login')
    .send({ email: 'guest@example.test', password: pw });
  const guest = { Authorization: 'Bearer ' + login.body.token },
    guestId = (await http.get('/api/me').set(guest)).body.id;
  const base = {
    title: 'Approval doubles',
    activity_id: activity,
    venue_id: venue,
    starts: new Date(Date.now() + 2 * 86400000).toISOString(),
    ends: new Date(Date.now() + 2 * 86400000 + 3600000).toISOString(),
    price: 60,
    capacity: 4,
    skill: 'Beginner',
    approval_required: true,
  };
  const create = await http.post('/api/matches').set(auth()).send(base);
  assert.equal(create.status, 201);
  const path = '/api/matches/' + create.body.id;
  assert.equal((await http.post(path + '/join').set(guest)).body.status, 'pending');
  assert.equal(
    (
      await http
        .post(path + '/decision')
        .set(guest)
        .send({ player: guestId, action: 'approve' })
    ).status,
    403,
  );
  assert.equal(
    (
      await http
        .post(path + '/decision')
        .set(auth())
        .send({ player: guestId, action: 'approve' })
    ).status,
    200,
  );
  assert.equal(
    (
      await http
        .put(path + '/roster')
        .set(auth())
        .send({ player: guestId, side: 1, contributed: true })
    ).status,
    200,
  );
  assert.equal(
    (
      await http
        .post(path + '/equipment')
        .set(guest)
        .send({ item: 'Rackets' })
    ).status,
    200,
  );
  assert.equal(
    (
      await http
        .patch(path)
        .set(auth())
        .send({ ...base, price: 65 })
    ).status,
    200,
  );
  assert.equal((await http.get(path).set(guest)).body.participation, 'invited');
  assert.equal((await http.post(path + '/join').set(guest)).body.status, 'confirmed');
  assert.equal((await http.post(path + '/cancel').set(auth())).status, 200);
  assert.equal((await http.get(path)).body.status, 'cancelled');
});
test('team recruitment, captain transfer, notifications, reports and account deletion', async () => {
  const credentials = { email: 'team-player@example.test', password: pw };
  const register = await http
    .post('/api/auth/register')
    .send({ ...credentials, adult: true, name: 'Team player' });
  const player = { Authorization: 'Bearer ' + register.body.token };
  const playerId = (await http.get('/api/me').set(player)).body.id;
  const [g] = await query("SELECT id FROM groups WHERE name='Rally team'");
  const gp = '/api/groups/' + g.id;
  const op = await http
    .post(gp + '/openings')
    .set(auth())
    .send({ position: 'Partner', description: 'Bring racket', expires: end });
  assert.equal(op.status, 201);
  assert.equal((await http.post('/api/openings/' + op.body.id + '/apply').set(player)).status, 200);
  assert.equal((await http.get(gp + '/applications').set(auth())).body.length, 1);
  assert.equal(
    (
      await http
        .post(gp + '/applications')
        .set(auth())
        .send({ opening: op.body.id, player: playerId, accept: true })
    ).status,
    200,
  );
  assert.equal(
    (
      await http
        .post(gp + '/announcements')
        .set(auth())
        .send({ body: 'Welcome to practice' })
    ).status,
    201,
  );
  assert.equal((await http.get(gp).set(player)).body.members.length, 2);
  assert.equal(
    (
      await http
        .post(gp + '/transfer')
        .set(auth())
        .send({ player: playerId })
    ).status,
    200,
  );
  assert.equal(
    (
      await http
        .post(gp + '/announcements')
        .set(auth())
        .send({ body: 'Invalid' })
    ).status,
    403,
  );
  assert.equal(
    (
      await http
        .post('/api/reports')
        .set(player)
        .send({ subject: 'venue:' + venue, reason: 'Incorrect opening hours' })
    ).status,
    201,
  );
  assert.equal((await http.get('/api/notifications').set(player)).body.length, 2);
  assert.equal((await http.delete('/api/me').set(player).send({ password: pw })).status, 200);
  assert.equal((await http.get('/api/me').set(player)).status, 401);
});
test('rotate refresh tokens, revoke previous session and prevent token reuse', async () => {
  const a = await http.post('/api/auth/login').send({ email: 'host@example.test', password: pw });
  const cookies = a.get('Set-Cookie') ?? [];
  const refresh = cookies.find((value) => value.startsWith('pm_refresh='));
  assert.ok(refresh, 'Login must issue a refresh cookie');
  const cookie = refresh.split(';')[0];
  const fresh = await http.post('/api/auth/refresh').set('Cookie', cookie);
  assert.equal(fresh.status, 200);
  assert.equal((await http.post('/api/auth/refresh').set('Cookie', cookie)).status, 401);
  assert.equal(
    (await http.get('/api/me').set({ Authorization: 'Bearer ' + a.body.token })).status,
    401,
  );
  assert.equal(
    (await http.get('/api/me').set({ Authorization: 'Bearer ' + fresh.body.token })).status,
    200,
  );
});
test('consensual merge transfers a roster once and preserves the cancelled source', async () => {
  const reg = await http
    .post('/api/auth/login')
    .send({ email: 'guest@example.test', password: pw });
  const other = { Authorization: 'Bearer ' + reg.body.token };
  const base = {
    title: 'Merge rally',
    activity_id: activity,
    venue_id: venue,
    starts: new Date(Date.now() + 3 * 86400000).toISOString(),
    ends: new Date(Date.now() + 3 * 86400000 + 3600000).toISOString(),
    price: 0,
    capacity: 4,
    skill: 'All levels',
  };
  const a = await http.post('/api/matches').set(auth()).send(base),
    b = await http.post('/api/matches').set(other).send(base);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const path = '/api/matches/' + a.body.id + '/merge',
    body = { target: b.body.id };
  const proposal = await http.post(path).set(auth()).send(body);
  assert.equal(proposal.body.pending, 1, JSON.stringify(proposal.body));
  assert.equal((await http.post(path).set(other).send(body)).body.merged, b.body.id);
  assert.equal((await http.get('/api/matches/' + b.body.id)).body.players, 2);
  assert.equal((await http.get('/api/matches/' + a.body.id)).body.status, 'cancelled');
});
test('team challenges require a compatible captain and exclusive acceptance', async () => {
  const reg = await http
    .post('/api/auth/login')
    .send({ email: 'guest@example.test', password: pw });
  const other = { Authorization: 'Bearer ' + reg.body.token };
  const data = {
    kind: 'team',
    city: 'Test City',
    activity_id: activity,
    description: 'Local team',
  };
  const [g, h] = await Promise.all([
    http
      .post('/api/groups')
      .set(auth())
      .send({ ...data, name: 'First team' }),
    http
      .post('/api/groups')
      .set(other)
      .send({ ...data, name: 'Second team' }),
  ]);
  const c = await http
    .post('/api/challenges')
    .set(auth())
    .send({ source: g.body.id, match_id: mid, directed_to: h.body.id });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const p = '/api/challenges/' + c.body.id + '/accept';
  assert.equal((await http.post(p).set(auth()).send({ team: h.body.id })).status, 409);
  assert.equal((await http.post(p).set(other).send({ team: h.body.id })).status, 200);
  assert.equal((await http.post(p).set(other).send({ team: h.body.id })).status, 409);
});
test('saved alerts, owner offer, consented AI tools and private inputs', async () => {
  const { runTool } = await import('../server/assistant-tools.js');
  const loc = { lat: 12, lng: 77 };
  const found = await runTool('searchMatches', { sport: 'Tennis' }, uid, loc);
  assert.ok(found.matches?.length);
  assert.ok((await runTool('checkUserSchedule', {}, uid, loc)).items?.length);
  await assert.rejects(() => runTool('suggestBalancedTeams', { match: mid }, spare, loc));
  await assert.rejects(() => runTool('searchMatches', { sql: 'arbitrary' }, uid, loc));
  const proposal = await runTool('proposeMatch', { sport: 'Tennis', budget: 80 }, uid, loc);
  assert.equal(proposal.proposal?.budget, 80);
  const d = { ...loc, activity_id: activity, budget: 100, radius: 5 };
  assert.equal((await http.post('/api/subscriptions').set(auth()).send(d)).status, 200);
  assert.equal((await http.get('/api/subscriptions').set(auth())).body[0].name, 'Tennis');
  assert.equal((await http.delete('/api/subscriptions/' + activity).set(auth())).status, 200);
  const [session] = await query(
    "SELECT s.match_id FROM venue_slots s JOIN matches m ON m.id=s.match_id WHERE m.host_id=$1 AND m.title='Owner session'",
    [uid],
  );
  assert.equal(
    (
      await http
        .post('/api/matches/' + session.match_id + '/offer')
        .set(auth())
        .send({ price: 20 })
    ).status,
    200,
  );
  assert.equal(Number((await http.get('/api/matches/' + session.match_id)).body.price), 20);
});
test('100 authenticated HTTP join requests across connections reserve exactly two spots', async () => {
  const jwt = (await import('jsonwebtoken')).default;
  const { readFile } = await import('node:fs/promises');
  const secret = process.env.JWT_SECRET || (await readFile('.local/jwt', 'utf8'));
  const [m] = await query(
    "INSERT INTO matches(host_id,activity_id,venue_id,title,starts,ends,capacity,price,skill) VALUES($1,$2,$3,'HTTP contention',now()+interval '8 days',now()+interval '8 days 1 hour',3,0,'All levels') RETURNING id",
    [uid, activity, venue],
  );
  await query("INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,'confirmed')", [
    m.id,
    uid,
  ]);
  const sessions = await query(
    "INSERT INTO sessions(user_id,token,expires) SELECT id,'qa-'||id,now()+interval '1 hour' FROM users WHERE id=ANY($1::uuid[]) RETURNING id,user_id",
    [users],
  );
  const t = performance.now();
  const result = await Promise.all(
    sessions.map((s) =>
      http
        .post('/api/matches/' + m.id + '/join')
        .set(
          'Authorization',
          'Bearer ' + jwt.sign({ sid: s.id }, secret, { subject: s.user_id, expiresIn: 600 }),
        )
        .send({}),
    ),
  );
  assert.equal(result.filter((r) => r.status === 200).length, 2);
  assert.equal(result.filter((r) => r.status === 409).length, 98);
  const [n] = await query(
    "SELECT count(*)::int total,count(DISTINCT user_id)::int individuals FROM participants WHERE match_id=$1 AND status='confirmed'",
    [m.id],
  );
  assert.deepEqual(n, { total: 3, individuals: 3 });
  console.log('100 authenticated HTTP joins elapsed ms', Math.round(performance.now() - t));
});
test('draft privacy, idempotent recurrence and designated eligibility', async () => {
  const login = await http
    .post('/api/auth/login')
    .send({ email: 'guest@example.test', password: pw });
  const guest = { Authorization: 'Bearer ' + login.body.token };
  const d = {
    title: 'Scheduled practice',
    starts: new Date(Date.now() + 11 * 86400000).toISOString(),
    ends: new Date(Date.now() + 11 * 86400000 + 3600000).toISOString(),
    activity_id: activity,
    venue_id: venue,
    capacity: 4,
    existing_players: 1,
    price: 0,
    skill: 'All levels',
    eligibility: 'women-only',
    attested: true,
    repeat: 2,
    request_id: crypto.randomUUID(),
    draft: true,
  };
  const m = await http.post('/api/matches').set(auth()).send(d);
  assert.equal(m.status, 201);
  assert.equal(m.body.ids.length, 2);
  assert.deepEqual((await http.post('/api/matches').set(auth()).send(d)).body.ids, m.body.ids);
  const url = '/api/matches/' + m.body.id;
  assert.equal((await http.get(url)).status, 404);
  assert.equal(
    (
      await http
        .patch(url)
        .set(auth())
        .send({ ...d, draft: false })
    ).status,
    200,
  );
  assert.equal(
    (
      await http
        .post(url + '/join')
        .set(guest)
        .send({})
    ).status,
    409,
  );
  assert.equal(
    (
      await http
        .post(url + '/join')
        .set(guest)
        .send({ attested: true })
    ).status,
    200,
  );
  assert.equal((await http.get(url)).body.players, 3);
});
test('assistant provider contract uses database tools, rejects forged actions and persists approval', async () => {
  const nativeFetch = global.fetch;
  process.env.GEMINI_API_KEY = 'local-fixture';
  global.fetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: 'proposeMatch',
                    args: { sport: 'Tennis', radius: 3, budget: 50 },
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200 },
    );
  try {
    const [u] = await query("SELECT id FROM users WHERE email='guest@example.test'");
    await query('DELETE FROM intents WHERE user_id=$1', [u.id]);
    const login = await http
      .post('/api/auth/login')
      .send({ email: 'guest@example.test', password: pw });
    const guest = { Authorization: 'Bearer ' + login.body.token };
    const r = await http
      .post('/api/assistant')
      .set(guest)
      .send({ text: 'Help me form a tennis group', lat: 12, lng: 77 });
    assert.equal(r.status, 200);
    assert.equal((await http.get('/api/intents').set(guest)).body.length, 0);
    const history = (await http.get('/api/assistant').set(guest)).body.history;
    const body = { message: history.at(-1).id, approved: true };
    assert.equal((await http.post('/api/assistant/activate').set(auth()).send(body)).status, 403);
    const approved = await http.post('/api/assistant/activate').set(guest).send(body);
    assert.equal(approved.status, 200);
    assert.deepEqual(
      (await http.post('/api/assistant/activate').set(guest).send(body)).body,
      approved.body,
    );
    assert.equal((await http.get('/api/intents').set(guest)).body.length, 1);
  } finally {
    global.fetch = nativeFetch;
    process.env.GEMINI_API_KEY = '';
  }
});
test('directory search, preferred venue, team approval and media owner checks', async () => {
  assert.equal((await http.get('/api/search?q=Tennis&lat=12&lng=77')).status, 200);
  assert.equal((await http.get('/api/home?lat=12&lng=77')).status, 200);
  const d = {
    name: 'Private membership',
    kind: 'community',
    city: 'Test City',
    activity_id: activity,
    description: 'An approval-based circle',
    lat: 12,
    lng: 77,
  };
  const g = await http.post('/api/groups').set(auth()).send(d);
  const base = '/api/groups/' + g.body.id;
  assert.equal(
    (
      await http
        .put(base + '/settings')
        .set(auth())
        .send({ approval: true, availability: 'Weekends', skill: 'Beginner' })
    ).status,
    200,
  );
  const login = await http
      .post('/api/auth/login')
      .send({ email: 'guest@example.test', password: pw }),
    guest = { Authorization: 'Bearer ' + login.body.token };
  assert.equal((await http.post(base + '/join').set(guest)).body.state, 'pending');
  const pending = await http.get(base + '/requests').set(auth());
  assert.equal(
    (
      await http
        .post(base + '/requests')
        .set(auth())
        .send({ player: pending.body[0].id, action: 'accept' })
    ).status,
    200,
  );
  assert.equal(
    (
      await http
        .post('/api/photos/group/' + g.body.id)
        .set(guest)
        .attach('photo', 'public/assets/images/sports/tennis.jpg')
    ).status,
    403,
  );
  assert.equal((await http.get('/api/chat/group/' + g.body.id).set(guest)).status, 200);
});
test('local SMTP verification and password reset consume each link once', async () => {
  const { localMailbox } = await import('./local-mail.js');
  const mailbox = await localMailbox();
  const oldUrl = process.env.SMTP_URL,
    oldFrom = process.env.MAIL_FROM;
  process.env.SMTP_URL = mailbox.url;
  process.env.MAIL_FROM = 'playmesh@example.test';
  try {
    const email = 'mail-test@example.test',
      password = randomBytes(18).toString('hex');
    const registered = await http
      .post('/api/auth/register')
      .send({ email, password, name: 'Mail tester', adult: true });
    assert.equal(registered.status, 200);
    for (const purpose of ['verify', 'reset']) {
      assert.equal(
        (await http.post('/api/auth/request-email').send({ email, purpose })).status,
        200,
      );
      const token = mailbox.messages
        .at(-1)
        ?.replace(/=\r?\n/g, '')
        .match(/#([0-9a-f]{64})/)?.[1];
      assert.ok(token, 'Local SMTP message contains the redemption link');
      const body = {
        token,
        purpose,
        ...(purpose === 'reset' ? { password: password + 'new' } : {}),
      };
      assert.equal((await http.post('/api/auth/redeem').send(body)).status, 200);
      assert.equal((await http.post('/api/auth/redeem').send(body)).status, 400);
    }
    assert.equal(
      (await http.get('/api/me').set('Authorization', 'Bearer ' + registered.body.token)).status,
      401,
    );
    assert.equal(
      (await http.post('/api/auth/login').send({ email, password: password + 'new' })).status,
      200,
    );
  } finally {
    if (oldUrl === undefined) delete process.env.SMTP_URL;
    else process.env.SMTP_URL = oldUrl;
    if (oldFrom === undefined) delete process.env.MAIL_FROM;
    else process.env.MAIL_FROM = oldFrom;
    await mailbox.close();
  }
});
test('only attended players review finished games and only the organiser records scores', async () => {
  const [m] = await query(
    "INSERT INTO matches(host_id,activity_id,venue_id,title,starts,ends,capacity,price,skill,status) VALUES($1,$2,$3,'Finished practice',now()-interval '2 hours',now()-interval '1 hour',4,0,'All levels','completed') RETURNING id",
    [uid, activity, venue],
  );
  const path = '/api/matches/' + m.id;
  const body = {
    rating: 4,
    sportsmanship: 5,
    organisation: 4,
    venue_quality: 3,
    body: 'Well organised practice.',
  };
  assert.equal(
    (
      await http
        .post(path + '/review')
        .set(auth())
        .send(body)
    ).status,
    403,
  );
  await query(
    "INSERT INTO participants(match_id,user_id,status,checked_in) VALUES($1,$2,'confirmed',true)",
    [m.id, uid],
  );
  assert.equal(
    (
      await http
        .post(path + '/review')
        .set(auth())
        .send(body)
    ).status,
    200,
  );
  assert.equal((await http.get(path + '/reviews')).body[0].venue_quality, 3);
  assert.equal(
    (
      await http
        .put(path + '/result')
        .set(auth())
        .send({ result: '6–4' })
    ).status,
    200,
  );
  assert.equal((await http.get(path)).body.details.result, '6–4');
  assert.equal((await http.get('/api/me/attendance').set(auth())).body.attended, 1);
});
test('nearby directories return straight-line distances and exclude distant venues', async () => {
  const venues = await http.get('/api/venues?q=Public%20court&lat=12&lng=77&radius=1');
  assert.equal(venues.status, 200);
  assert.equal(venues.body[0].distance, 0);
  assert.deepEqual(
    (await http.get('/api/venues?q=Public%20court&lat=13&lng=77&radius=1')).body,
    [],
  );
  const groups = await http.get('/api/groups?kind=community&lat=12&lng=77&radius=1');
  assert.equal(groups.status, 200);
  assert.ok(groups.body.some((r: { name: string }) => r.name === 'Private membership'));
});

test('place lookup caches results and falls back to local addresses on provider refusal', async (t) => {
  const fetcher = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      features: [
        {
          geometry: { coordinates: [77.25, 12.5] },
          properties: { name: 'North Park', city: 'Test City' },
        },
      ],
    }),
  );
  const lookup = () => http.get('/api/places/search?q=North%20Park');
  const first = await lookup();
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.places[0], {
    city: 'Test City',
    label: 'North Park, Test City',
    lat: 12.5,
    lng: 77.25,
  });
  await lookup();
  assert.equal(fetcher.mock.callCount(), 1);
  const reverse = await http.get('/api/places/reverse?lat=12.500001&lng=77.250001');
  assert.equal(reverse.body.label, 'North Park, Test City');
  fetcher.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  const local = await http.get('/api/places/search?q=Public%20court');
  assert.equal(local.body.offline, true);
  assert.equal(local.body.places[0].lat, 12);
  assert.deepEqual((await http.get('/api/places/reverse?lat=12&lng=77')).body, {
    city: 'Test City',
    label: 'Park, Test City',
  });
  assert.equal(fetcher.mock.callCount(), 3);
});

test('team challenges and opted-in players use the selected playing radius', async () => {
  const sport = (
    await query(
      "INSERT INTO activities(name,category,minimum) VALUES('Geo fixture','Outdoor',2) RETURNING id",
    )
  )[0];
  const peer = users[50];
  await query('UPDATE users SET profile=profile || \'{"discoverable":true}\' WHERE id=$1', [peer]);
  const points = await query(
    `INSERT INTO intents(user_id,activity_id,location,radius,budget,starts,ends,skill,details)
 SELECT id,$3,ST_SetSRID(ST_MakePoint(77,CASE WHEN id=$1 THEN 12 ELSE 12.02 END),4326)::geography,15,100,now(),now()+interval '1 hour','All levels','{"format":"Partner"}' FROM users WHERE id IN ($1,$2) RETURNING id,user_id`,
    [uid, peer, sport.id],
  );
  const url = '/api/intents/' + points.find((p) => p.user_id === uid)!.id + '/opportunities';
  const near = await http.get(url).set(auth());
  assert.equal(near.status, 200);
  assert.equal(near.body.players[0].distance_km, 2);
  assert.equal(near.body.players[0].lat, undefined);
  await query('UPDATE intents SET radius=1 WHERE activity_id=$1 AND user_id=$2', [sport.id, peer]);
  assert.deepEqual((await http.get(url).set(auth())).body.players, []);
  const group = (
    await query(
      "INSERT INTO groups(name,kind,captain,activity_id,description,city) VALUES('Geo squad','team',$1,$2,'Test','Test City') RETURNING id",
      [uid, activity],
    )
  )[0];
  const [game] = await query(
    "INSERT INTO matches(host_id,activity_id,venue_id,title,starts,ends,capacity,price,skill,status) VALUES($1,$2,$3,'Geo fixture',now()+interval '1 day',now()+interval '2 days',10,0,'All levels','recruiting') RETURNING id",
    [uid, activity, venue],
  );
  const challenge = (
    await query('INSERT INTO challenges(source,match_id) VALUES($1,$2) RETURNING id', [
      group.id,
      game.id,
    ])
  )[0];
  const listed = await http.get('/api/challenges?lat=12.02&lng=77&radius=15');
  assert.equal(listed.status, 200);
  const c = listed.body.find((item: { id: string }) => item.id === challenge.id);
  assert.ok(c.distance_km > 2 && c.distance_km < 2.3);
  assert.ok(
    !(await http.get('/api/challenges?lat=12.02&lng=77&radius=1')).body.some(
      (item: { id: string }) => item.id === challenge.id,
    ),
  );
});
