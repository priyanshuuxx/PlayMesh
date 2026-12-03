import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
await mkdir('.local', { recursive: true });
const pw = randomBytes(24).toString('hex');
try {
  await writeFile(
    '.local/qa.env',
    `POSTGRES_PASSWORD=${pw}\nPLAYMESH_TEST_DATABASE_URL=postgresql://playmesh:${pw}@127.0.0.1:5433/playmesh\nREDIS_URL=redis://127.0.0.1:6380\n`,
    { mode: 0o600, flag: 'wx' },
  );
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
}
