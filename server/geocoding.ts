import type { Express } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { coords } from './matches.js';

type Place = { city: string; label: string; lat: number; lng: number };
const feature = z.object({
  geometry: z.object({ coordinates: z.tuple([coords.lng, coords.lat]) }),
  properties: z.object({
    name: z.string().optional(),
    city: z.string().optional(),
    district: z.string().optional(),
    county: z.string().optional(),
    state: z.string().optional(),
    country: z.string().optional(),
  }),
});
const cache = new Map<string, { places: Place[]; expires: number }>();
let nextCall = 0;
let blockedUntil = 0;
const pending = new Map<string, Promise<Place[]>>();
async function photon(path: string, params: Record<string, string>) {
  const url = new URL(path, process.env.PHOTON_URL || 'https://photon.komoot.io');
  url.search = new URLSearchParams(params).toString();
  const hit = cache.get(url.href);
  if (hit && hit.expires > Date.now()) return hit.places;
  const inFlight = pending.get(url.href);
  if (inFlight) return inFlight;
  const now = Date.now();
  if (now < blockedUntil || nextCall - now > 3000) throw Error('Geocoder unavailable');
  const start = Math.max(now, nextCall);
  nextCall = start + 1000;
  const load = (async () => {
    if (start > now) await new Promise((resolve) => setTimeout(resolve, start - now));
    if (Date.now() < blockedUntil) throw Error('Geocoder unavailable');
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': 'PlayMesh/0.1 local sports discovery', Accept: 'application/json' },
    });
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) {
        const retry = response.headers.get('retry-after');
        const until =
          retry && !/^\d+$/.test(retry) ? Date.parse(retry) : Date.now() + Number(retry) * 1000;
        blockedUntil = Math.max(Date.now() + 60000, Number.isFinite(until) ? until : 0);
      }
      throw Error('Geocoder unavailable');
    }
    const data = z.object({ features: z.array(feature) }).parse(await response.json());
    const places: Place[] = [];
    for (const { geometry, properties: p } of data.features) {
      const city = p.city || p.district || p.name || p.county || p.state;
      if (!city) continue;
      const label = [
        ...new Set([p.name, p.district, city, p.state, p.country].filter(Boolean)),
      ].join(', ');
      places.push({ city, label, lng: geometry.coordinates[0], lat: geometry.coordinates[1] });
    }
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(url.href, { places, expires: Date.now() + 86400000 });
    return places;
  })();
  pending.set(url.href, load);
  try {
    return await load;
  } finally {
    pending.delete(url.href);
  }
}
export function geocoding(app: Express) {
  app.get('/api/places/search', async (r, res) => {
    const q = z.string().trim().min(2).max(100).parse(r.query.q);
    const local = await query(
      `SELECT DISTINCT city,concat_ws(', ',address,city) label,ST_Y(location::geometry) lat,ST_X(location::geometry) lng FROM venues WHERE concat_ws(' ',address,city,name) ILIKE $1 ORDER BY label LIMIT 8`,
      ['%' + q + '%'],
    );
    let remote: Place[] = [],
      offline = false;
    try {
      remote = await photon('/api/', { q, limit: '6' });
    } catch {
      offline = true;
    }
    res.json({ places: [...remote, ...local], offline });
  });
  app.get('/api/places/reverse', async (r, res) => {
    const { lat, lng } = z.object(coords).parse(r.query);
    try {
      const [place] = await photon('/reverse', { lat: lat.toFixed(4), lon: lng.toFixed(4) });
      if (place) return res.json({ city: place.city, label: place.label });
    } catch {}
    const [local] = await query(
      "SELECT city,concat_ws(', ',address,city) label FROM venues WHERE ST_DWithin(location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,250) ORDER BY ST_Distance(location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography) LIMIT 1",
      [lng, lat],
    );
    res.json(local || { city: '', label: '' });
  });
}
