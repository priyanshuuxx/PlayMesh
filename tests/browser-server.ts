import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

if (!process.env.DATABASE_URL || !process.env.PG_ADMIN_URL)
  throw Error('Set DATABASE_URL and PG_ADMIN_URL for isolated browser tests.');
const name = 'playmesh_browser_' + randomBytes(8).toString('hex');
const adminUrl = process.env.PG_ADMIN_URL;
const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
try {
  await admin.query('CREATE DATABASE ' + name);
  const extensionAdmin = new pg.Client({
    connectionString: adminUrl.replace('/postgres', '/' + name),
  });
  await extensionAdmin.connect();
  await extensionAdmin.query('CREATE EXTENSION postgis');
  await extensionAdmin.query('GRANT ALL ON SCHEMA public TO playmesh');
  await extensionAdmin.end();
} finally {
  await admin.end();
}
const url = new URL(process.env.DATABASE_URL);
url.pathname = '/' + name;
process.env.DATABASE_URL = url.href;
process.env.UPLOAD_DIR = await mkdtemp(join(tmpdir(), 'playmesh-browser-uploads-'));
process.env.PORT = '4189';
process.env.NODE_ENV = 'development';
process.env.REDIS_URL = '';
process.env.GEMINI_API_KEY = '';
process.env.DEMO_PASSWORD = randomBytes(24).toString('hex');
const seeded = spawnSync(process.execPath, ['--import', 'tsx', 'server/seed.ts'], {
  stdio: 'inherit',
  env: process.env,
});
if (seeded.status !== 0) throw Error('Browser fixture seeding failed.');
await import('../server/index.js');
const { close } = await import('../server/db.js');

async function cleanup() {
  await close();
  const manager = new pg.Client({ connectionString: adminUrl });
  await manager.connect();
  try {
    await manager.query('DROP DATABASE IF EXISTS ' + name + ' WITH (FORCE)');
  } finally {
    await manager.end();
  }
}
process.once('SIGTERM', () => void cleanup().finally(() => process.exit(0)));
process.once('SIGINT', () => void cleanup().finally(() => process.exit(0)));
