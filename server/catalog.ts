import { PrismaClient } from '@prisma/client';
import { cached } from './cache.js';
import { query } from './db.js';
const client = process.env.DATABASE_URL ? new PrismaClient() : null;
export async function listActivities() {
  return cached('activities', 60, async () =>
    client
      ? client.activity.findMany({ where: { active: true }, orderBy: { id: 'asc' } })
      : query('SELECT * FROM activities WHERE active ORDER BY id'),
  );
}
