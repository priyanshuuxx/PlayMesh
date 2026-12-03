import 'dotenv/config';
import pg from 'pg';
import { readFile, readdir } from 'node:fs/promises';
export type Row = Record<string, any>;
export type Query = (sql: string, params?: any[]) => Promise<Row[]>;
if (!process.env.DATABASE_URL)
  throw new Error('DATABASE_URL is required. Configure local PostgreSQL with PostGIS.');
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10000,
});
export const query: Query = async (sql, params = []) =>
  (await pool.query(sql, params)).rows;
export async function transaction<T>(work: (q: Query) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const result = await work(async (s, p = []) => (await c.query(s, p)).rows);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
export async function migrate() {
  const files = (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort();
  await transaction(async (q) => {
    await q("SET LOCAL lock_timeout = '30s'");
    await q('SELECT pg_advisory_xact_lock(72839401)');
    await q(
      'CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY, applied timestamptz DEFAULT now())',
    );
    for (const file of files) {
      if ((await q('SELECT 1 FROM migrations WHERE name=$1', [file])).length) continue;
      const sql = await readFile('migrations/' + file, 'utf8');
      for (const statement of sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        await q(statement);
      await q('INSERT INTO migrations(name) VALUES($1)', [file]);
    }
  });
}
export async function close() {
  await pool.end();
}
