import { parseEnv } from 'node:util';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import pg from 'pg';
const env = parseEnv(await readFile('.local/qa.env', 'utf8'));
const url = new URL(env.PLAYMESH_TEST_DATABASE_URL);
if (url.hostname !== '127.0.0.1') throw Error('Loopback database required.');
const pgAdmin = new pg.Client({ connectionString: url.href });
await pgAdmin.connect();
const name = 'playmesh_worker_' + randomBytes(6).toString('hex');
let worker, db;
try {
  await pgAdmin.query('CREATE DATABASE ' + name);
  url.pathname = '/' + name;
  process.env.DATABASE_URL = url.href;
  process.env.REDIS_URL = env.REDIS_URL + '/12';
  db = await import('../server/db.ts');
  await db.migrate();
  const [m] = await db.query(
    "WITH a AS (INSERT INTO activities(name,category) VALUES('Test','Indoor') RETURNING id),v AS (INSERT INTO venues(name,city,address,location) VALUES('QA','QA','QA',ST_MakePoint(1,1)::geography) RETURNING id) INSERT INTO matches(activity_id,venue_id,title,starts,ends,capacity,price,skill) SELECT a.id,v.id,'Worker test',now()+interval '1 hour',now()+interval '2 hours',2,0,'All levels' FROM a,v RETURNING id",
  );
  const [u] = await db.query(
    "INSERT INTO users(name,email,password,role) VALUES('Test','worker@example.test','disabled','player') RETURNING id",
  );
  await db.query("INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,'waitlisted')", [
    m.id,
    u.id,
  ]);
  await db.query(
    "INSERT INTO job_outbox(match_id,kind) VALUES($1,'replacement'),($1,'replacement')",
    [m.id],
  );
  worker = spawn(process.execPath, ['--import', 'tsx', 'server/worker.ts'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: process.env,
  });
  const until = Date.now() + 45000;
  let offered = false;
  while (Date.now() < until) {
    const [row] = await db.query('SELECT status FROM participants WHERE match_id=$1', [m.id]);
    if (row.status === 'offered') {
      offered = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(offered);
  const [n] = await db.query(
    "SELECT count(*)::int n FROM notifications WHERE body LIKE 'A place%'",
  );
  assert.equal(n.n, 1);
  console.log(
    'PostgreSQL outbox → Redis/BullMQ → replacement invitation passed; two events produced one offer.',
  );
} finally {
  if (worker && worker.exitCode == null) {
    const ended = once(worker, 'exit');
    worker.kill();
    await ended;
  }
  await db?.close();
  await pgAdmin.query('DROP DATABASE IF EXISTS ' + name + ' WITH (FORCE)');
  await pgAdmin.end();
}
