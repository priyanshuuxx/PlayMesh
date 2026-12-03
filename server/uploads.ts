import { randomUUID } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import type { Express } from 'express';
import { query, transaction, type Query } from './db.js';
import { user, fail } from './security.js';
import { param, readable } from './matches.js';

export const uploadDir = path.resolve(process.env.UPLOAD_DIR || '.local/uploads');
await mkdir(uploadDir, { recursive: true });
const receive = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
}).single('photo');
const targets = {
  match: {
    table: 'matches',
    owner: 'host_id',
    column: 'match_id',
    limit: 5,
    width: 1600,
    height: 900,
  },
  venue: {
    table: 'venues',
    owner: 'owner_id',
    column: 'venue_id',
    limit: 10,
    width: 1600,
    height: 900,
  },
  group: {
    table: 'groups',
    owner: 'captain',
    column: 'group_id',
    limit: 1,
    width: 1200,
    height: 600,
  },
  logo: {
    table: 'groups',
    owner: 'captain',
    column: 'group_id',
    limit: 1,
    width: 256,
    height: 256,
  },
  profile: { table: 'users', owner: 'id', column: 'profile_id', limit: 1, width: 256, height: 256 },
};
const kindSchema = z.enum(['match', 'venue', 'group', 'logo', 'profile']);
type Kind = z.infer<typeof kindSchema>;
async function own(q: Query, kind: Kind, id: string, uid: string) {
  const t = targets[kind];
  if (
    !(
      await q('SELECT id FROM ' + t.table + ' WHERE id=$1 AND ' + t.owner + '=$2 FOR UPDATE', [
        id,
        uid,
      ])
    ).length
  )
    fail(403, 'Only the owner can manage photographs.');
}
const usage = (kind: Kind) => (['match', 'venue'].includes(kind) ? 'gallery' : kind);
function files(name: string) {
  return [path.join(uploadDir, name), path.join(uploadDir, 'thumb-' + name)];
}
async function discard(name: string) {
  await Promise.all(files(name).map((file) => unlink(file).catch(() => {})));
}
export function uploadRoutes(app: Express) {
  app.get('/api/photos/:kind/:id', async (r, res) => {
    const kind = kindSchema.parse(r.params.kind),
      id = param(r);
    if (kind === 'match') await readable(id, r.user?.id);
    if (
      kind === 'profile' &&
      id !== r.user?.id &&
      !(await query("SELECT 1 FROM users WHERE id=$1 AND profile->>'discoverable'='true'", [id]))
        .length
    )
      fail(404, 'Profile unavailable.');
    res.json(
      await query(
        'SELECT id,path,rank FROM photos WHERE ' +
          targets[kind].column +
          '=$1 AND usage=$2 AND NOT hidden ORDER BY rank,id',
        [id, usage(kind)],
      ),
    );
  });
  app.post(
    '/api/photos/:kind/:id',
    (r, _, next) => {
      user(r);
      next();
    },
    receive,
    async (r, res) => {
      const kind = kindSchema.parse(r.params.kind),
        id = param(r),
        uid = user(r).id,
        t = targets[kind];
      if (!r.file) fail(400, 'Choose a photograph.');
      const image = sharp(r.file!.buffer, { limitInputPixels: 32000000 });
      const meta = await image.metadata().catch(() => fail(400, 'Invalid photograph.'));
      if (!['jpeg', 'png', 'webp'].includes(meta.format ?? ''))
        fail(400, 'Choose JPEG, PNG or WebP.');
      const file = randomUUID() + '.webp';
      let previous: string | undefined;
      try {
        const result = await transaction(async (q) => {
          await own(q, kind, id, uid);
          const existing = await q(
            'SELECT path,rank FROM photos WHERE ' +
              t.column +
              '=$1 AND usage=$2 ORDER BY rank DESC',
            [id, usage(kind)],
          );
          if (existing.length >= t.limit && t.limit !== 1) fail(400, 'Gallery limit reached.');
          if (t.limit === 1 && existing.length) {
            previous = path.basename(existing[0].path);
            await q('DELETE FROM photos WHERE path=$1', [existing[0].path]);
          }
          const [large, thumb] = files(file);
          await image
            .clone()
            .rotate()
            .resize({
              width: t.width,
              height: t.height,
              fit: kind === 'profile' ? 'cover' : kind === 'logo' ? 'contain' : 'inside',
              withoutEnlargement: false,
              background: '#ffffff',
            })
            .webp({ quality: 82 })
            .toFile(large);
          await image
            .clone()
            .rotate()
            .resize(320, 240, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 75 })
            .toFile(thumb);
          return (
            await q(
              'INSERT INTO photos(owner_id,' +
                t.column +
                ',path,rank,usage) VALUES($1,$2,$3,$4,$5) RETURNING id,path',
              [uid, id, '/uploads/' + file, (existing[0]?.rank ?? -1) + 1, usage(kind)],
            )
          )[0];
        });
        if (previous) await discard(previous);
        res.status(201).json(result);
      } catch (e) {
        await discard(file);
        throw e;
      }
    },
  );
  app.put('/api/photos/:kind/:id/order', async (r, res) => {
    const kind = kindSchema.parse(r.params.kind),
      id = param(r),
      uid = user(r).id,
      ids = z.array(z.uuid()).max(10).parse(r.body.ids);
    await transaction(async (q) => {
      await own(q, kind, id, uid);
      const photos = await q(
        'SELECT id FROM photos WHERE ' + targets[kind].column + '=$1 AND usage=$2 AND NOT hidden',
        [id, usage(kind)],
      );
      if (
        photos.length !== ids.length ||
        new Set(ids).size !== ids.length ||
        !photos.every((p) => ids.includes(p.id))
      )
        fail(409, 'Gallery changed. Reload and retry.');
      for (const [i, p] of ids.entries()) await q('UPDATE photos SET rank=$2 WHERE id=$1', [p, i]);
    });
    res.json({ ok: true });
  });
  app.delete('/api/photos/:id', async (r, res) => {
    const [f] = await query('DELETE FROM photos WHERE id=$1 AND owner_id=$2 RETURNING path', [
      param(r),
      user(r).id,
    ]);
    if (!f) fail(404, 'Photograph was not found.');
    await discard(path.basename(f.path));
    res.json({ ok: true });
  });
}
