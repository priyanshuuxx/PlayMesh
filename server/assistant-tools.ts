import { z } from 'zod';
import { query, type Row } from './db.js';
import { discover, readable, uuid } from './matches.js';
import { fail } from './security.js';
import { balance } from './making.js';
const nearby = z
  .object({
    sport: z.string().max(80).optional(),
    budget: z.number().min(0).max(100000).optional(),
    radius: z.number().min(1).max(15).default(10),
    after: z.iso.datetime().optional(),
    before: z.iso.datetime().optional(),
  })
  .strict();
const game = z.object({ match: uuid }).strict(),
  none = z.object({}).strict();
type Result = {
  text: string;
  matches?: Row[];
  items?: { label: string; link?: string }[];
  proposal?: Row;
};
const resultSchema = z.object({
  text: z.string().max(1800),
  matches: z
    .array(
      z.object({
        id: uuid,
        title: z.string(),
        venue: z.string(),
        starts: z.string(),
        price: z.coerce.number(),
        slots: z.number().int(),
      }),
    )
    .max(5)
    .optional(),
  items: z
    .array(
      z.object({
        label: z.string(),
        link: z
          .string()
          .regex(/^\/(matches|venues|groups)\//)
          .optional(),
      }),
    )
    .max(20)
    .optional(),
  proposal: z
    .object({
      activity_id: z.number().int(),
      radius: z.number(),
      budget: z.number(),
      minutes: z.number().int(),
      skill: z.literal('All levels'),
      format: z.enum(['Partner', 'Group']),
      lat: z.number(),
      lng: z.number(),
    })
    .optional(),
});
export const toolNames = [
  'searchMatches',
  'searchVenues',
  'findAvailablePlayers',
  'findCompatibleTeams',
  'checkMatchAvailability',
  'checkUserSchedule',
  'calculateMatchCost',
  'suggestBalancedTeams',
  'proposeMatch',
] as const;
const gameTools = new Set(['checkMatchAvailability', 'calculateMatchCost', 'suggestBalancedTeams']);
export const declarations = toolNames.map((name) => ({
  name,
  description: {
    searchMatches: 'Find available public games',
    searchVenues: 'Find nearby public venues',
    findAvailablePlayers: 'Check aggregate current interest without identifying people',
    findCompatibleTeams: 'Find public teams for a sport in the local city',
    checkMatchAvailability: 'Check available slots for a game',
    checkUserSchedule: 'Show the signed-in player’s upcoming games',
    calculateMatchCost: 'Calculate a game’s listed contribution and estimated total',
    suggestBalancedTeams: 'Balance the current organiser’s players',
    proposeMatch: 'Prepare an availability request for user approval',
  }[name],
  parameters: {
    type: 'OBJECT',
    properties: gameTools.has(name)
      ? { match: { type: 'STRING', description: 'A match UUID from earlier search results' } }
      : name === 'checkUserSchedule'
        ? {}
        : {
            sport: { type: 'STRING' },
            budget: { type: 'NUMBER' },
            radius: { type: 'NUMBER' },
            after: { type: 'STRING' },
            before: { type: 'STRING' },
          },
    ...(gameTools.has(name) ? { required: ['match'] } : {}),
  },
}));
export async function runTool(
  name: string,
  args: unknown,
  uid: string,
  location: { lat: number; lng: number },
) {
  let result: Result;
  if (gameTools.has(name)) {
    const { match } = game.parse(args),
      m = await readable(match, uid);
    if (name === 'suggestBalancedTeams') {
      if (m.host_id !== uid) fail(403, 'Organiser permission required.');
      const sides = balance(
        await query(
          "SELECT u.id,u.name,u.profile->>'skill' skill FROM participants p JOIN users u ON u.id=p.user_id WHERE p.match_id=$1 AND p.status='confirmed'",
          [match],
        ),
      );
      result = {
        text: 'Suggested teams from self-reported skill.',
        items: sides.map((side, i) => ({
          label: 'Team ' + (i + 1) + ' · ' + side.map((p) => p.name).join(', '),
        })),
      };
    } else if (name === 'calculateMatchCost') {
      result = {
        text: m.details.pricePending
          ? 'The organiser has not confirmed pricing.'
          : 'Listed contribution is ₹' +
            m.price +
            ' per player. Total at capacity is ₹' +
            m.price * m.capacity +
            '.',
      };
    } else
      result = {
        text:
          m.status +
          ' · ' +
          Math.max(0, m.capacity - m.players - m.reserved) +
          ' available places.',
        items: [{ label: m.title, link: '/matches/' + match }],
      };
  } else if (name === 'checkUserSchedule') {
    none.parse(args);
    const rows = await query(
      "SELECT m.id,m.title,m.starts FROM matches m JOIN participants p ON p.match_id=m.id WHERE p.user_id=$1 AND p.status='confirmed' AND m.ends>now() AND m.status<>'cancelled' ORDER BY starts LIMIT 20",
      [uid],
    );
    result = {
      text: rows.length ? 'Your upcoming games.' : 'Your schedule is open.',
      items: rows.map((m) => ({
        label: m.title + ' · ' + new Date(m.starts).toISOString(),
        link: '/matches/' + m.id,
      })),
    };
  } else {
    const f = nearby.parse(args),
      geo = [location.lng, location.lat, f.radius * 1000];
    if (name === 'searchMatches') {
      const rows = await discover({ ...f, ...location, open: 'true' }, uid);
      result = {
        text: rows.length
          ? 'These games fit your search.'
          : 'No open games fit these preferences. Express interest in Instant Play.',
        matches: rows
          .slice(0, 5)
          .map((m) => ({
            id: m.id,
            title: m.title,
            venue: m.venue,
            starts: new Date(m.starts).toISOString(),
            price: m.price,
            slots: m.capacity - m.players - m.reserved,
          })),
      };
    } else if (name === 'searchVenues') {
      const rows = await query(
        'SELECT id,name,city FROM venues WHERE ST_DWithin(location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3) ORDER BY ST_Distance(location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography) LIMIT 20',
        geo,
      );
      result = {
        text: rows.length
          ? 'Nearby public venues. Check the venue page for published availability.'
          : 'No venues in this area.',
        items: rows.map((v) => ({ label: v.name + ' · ' + v.city, link: '/venues/' + v.id })),
      };
    } else if (name === 'findCompatibleTeams') {
      const rows = await query(
        "SELECT g.id,g.name,g.city FROM groups g JOIN activities a ON a.id=g.activity_id WHERE g.kind='team' AND ($4='' OR a.name=$4) AND EXISTS(SELECT 1 FROM venues v WHERE lower(v.city)=lower(g.city) AND ST_DWithin(v.location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3)) ORDER BY g.name LIMIT 20",
        [...geo, f.sport || ''],
      );
      result = {
        text: 'Teams in cities with nearby venues.',
        items: rows.map((g) => ({ label: g.name + ' · ' + g.city, link: '/groups/' + g.id })),
      };
    } else if (name === 'findAvailablePlayers') {
      const rows = await query(
        "SELECT a.name,count(DISTINCT i.user_id)::int n FROM intents i JOIN activities a ON a.id=i.activity_id WHERE ends>now() AND proposal IS NULL AND ($4='' OR a.name=$4) AND ST_DWithin(location,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3) GROUP BY a.name HAVING count(DISTINCT user_id)>=5 ORDER BY n DESC LIMIT 20",
        [...geo, f.sport || ''],
      );
      result = {
        text: rows.length
          ? 'Current nearby demand.'
          : 'No publishable groups of five or more available players.',
        items: rows.map((r) => ({ label: r.name + ' · ' + r.n + ' players' })),
      };
    } else if (name === 'proposeMatch') {
      const [a] = await query('SELECT id,name FROM activities WHERE name=$1', [f.sport || '']);
      if (!a) fail(400, 'Specify a supported activity.');
      if (f.after && Date.parse(f.after) > Date.now() + 60000)
        fail(
          400,
          'Instant Play requests start when approved. For a later time, host a scheduled game.',
        );
      const minutes = f.before ? Math.floor((Date.parse(f.before) - Date.now()) / 60000) : 60;
      if (minutes < 30 || minutes > 720)
        fail(400, 'Choose a window between 30 minutes and 12 hours.');
      result = {
        text:
          'Activate a ' +
          minutes +
          ' minute ' +
          a.name +
          ' request within ' +
          f.radius +
          ' km and a ₹' +
          (f.budget ?? 0) +
          ' budget?',
        proposal: {
          activity_id: a.id,
          ...location,
          radius: f.radius,
          budget: f.budget ?? 0,
          minutes,
          skill: 'All levels',
          format: 'Group',
        },
      };
    } else return fail(400, 'Unsupported assistant action.');
  }
  return resultSchema.parse(result);
}
