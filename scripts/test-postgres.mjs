import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL to a local PostgreSQL database.');
const base = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1', '::1'].includes(base.hostname))
  throw Error('Tests only run against a local PostgreSQL instance.');
const name = 'playmesh_test_' + randomBytes(8).toString('hex');
const adminUrl = process.env.PG_ADMIN_URL || new URL('/postgres', base).href;
const manager = new pg.Client({ connectionString: adminUrl });
await manager.connect();
try {
  await manager.query('CREATE DATABASE ' + name);
  base.pathname = '/' + name;
  const extensionAdmin = new pg.Client({ connectionString: adminUrl.replace('/postgres', '/' + name) });
  await extensionAdmin.connect();
  await extensionAdmin.query('CREATE EXTENSION postgis');
  await extensionAdmin.query('GRANT ALL ON SCHEMA public TO playmesh');
  await extensionAdmin.end();
  const child = spawn(process.execPath, ['--import', 'tsx', '--test', 'tests/core.test.ts'], {
    stdio: 'inherit',
    env: { ...process.env, PLAYMESH_TEST_DATABASE_URL: base.href },
  });
  process.exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
} finally {
  await manager.query('DROP DATABASE IF EXISTS ' + name + ' WITH (FORCE)');
  await manager.end();
}
