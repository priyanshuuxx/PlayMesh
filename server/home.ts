import type { Express } from 'express';
import { z } from 'zod';
import { coords } from './matches.js';
import { query } from './db.js';
export function homeRoutes(app: Express) {
  app.get('/api/home', async (r, res) => {
    const d = z
        .object({ ...coords, radius: z.coerce.number().min(1).max(15).default(10) })
        .parse(r.query),
      args = [d.lng, d.lat, d.radius * 1000, r.user?.id ?? null];
    const rows = await query(
      `SELECT m.id,m.title,m.starts,m.price,m.capacity-m.existing_players-(SELECT count(*) FROM participants p WHERE p.match_id=m.id AND (p.status='confirmed' OR p.status='offered' AND p.expires>now())) slots,v.name venue,v.id venue_id,a.category,m.details,(s.id IS NOT NULL) session,c.id challenge FROM matches m JOIN venues v ON v.id=m.venue_id JOIN activities a ON a.id=m.activity_id LEFT JOIN venue_slots s ON s.match_id=m.id LEFT JOIN challenges c ON c.match_id=m.id AND c.status='open' AND c.directed_to IS NULL WHERE m.visibility='public' AND NOT m.moderated AND m.status IN ('confirmed','recruiting') AND m.starts>now() AND ST_DWithin(v.location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.user_id=$4 AND b.target=m.host_id OR b.target=$4 AND b.user_id=m.host_id) ORDER BY m.starts LIMIT 200`,
      args,
    );
    const open = rows.filter((m) => Number(m.slots) > 0);
    res.json({
      urgent: open.filter((m) => Number(m.slots) <= 2).slice(0, 3),
      free: open.filter((m) => Number(m.price) === 0).slice(0, 3),
      soon: open.filter((m) => +new Date(m.starts) - Date.now() < 86400000).slice(0, 3),
      gaming: open.filter((m) => m.category === 'Gaming').slice(0, 3),
      sessions: open.filter((m) => m.session).slice(0, 3),
      challenges: rows.filter((m) => m.challenge).slice(0, 3),
    });
  });
}
