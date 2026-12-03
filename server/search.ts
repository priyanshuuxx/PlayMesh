import type { Express } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { discover, coords } from './matches.js';
export function searchRoutes(app: Express) {
  app.get('/api/search', async (r, res) => {
    const d = z
      .object({
        ...coords,
        q: z.string().trim().min(1).max(80),
        radius: z.coerce.number().min(1).max(15).default(10),
      })
      .parse(r.query);
    const args = [d.lng, d.lat, d.radius * 1000, '%' + d.q + '%'];
    const nearby = 'ST_DWithin(location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3)';
    const [games, venues, groups, sports, players] = await Promise.all([
      discover({ lat: d.lat, lng: d.lng, radius: d.radius, text: d.q }, r.user?.id),
      query(
        'SELECT id,name,city FROM venues WHERE ' +
          nearby +
          " AND concat_ws(' ',name,city,details->>'activities') ILIKE $4 ORDER BY name LIMIT 24",
        args,
      ),
      query(
        'SELECT id,name,kind,city FROM groups WHERE (location IS NULL AND EXISTS(SELECT 1 FROM venues v WHERE v.city=groups.city AND ST_DWithin(v.location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3)) OR ' +
          nearby +
          ") AND concat_ws(' ',name,description,city) ILIKE $4 ORDER BY name LIMIT 24",
        args,
      ),
      query(
        'SELECT name,category FROM activities WHERE active AND name ILIKE $1 ORDER BY name LIMIT 24',
        [args[3]],
      ),
      r.user
        ? query(
            "SELECT id,name,profile->>'city' city FROM users WHERE NOT suspended AND profile->>'discoverable'='true' AND name ILIKE $1 AND NOT EXISTS(SELECT 1 FROM blocks WHERE user_id=$2 AND target=users.id OR target=$2 AND user_id=users.id) LIMIT 24",
            [args[3], r.user.id],
          )
        : [],
    ]);
    res.json({ games, venues, groups, sports, players });
  });
}
