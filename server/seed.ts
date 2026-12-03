import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { migrate, close, transaction } from './db.js';
import { extendDemo } from './demo.js';
import { hash } from './security.js';
await migrate();
const catalogue = [
  ['Football', 'Outdoor', 10],
  ['Cricket', 'Outdoor', 12],
  ['Badminton', 'Indoor', 2],
  ['Basketball', 'Outdoor', 6],
  ['Tennis', 'Outdoor', 2],
  ['Volleyball', 'Outdoor', 6],
  ['Table tennis', 'Indoor', 2],
  ['Chess', 'Indoor', 2],
  ['Pool', 'Gaming', 2],
  ['Bowling', 'Gaming', 2],
  ['Squash', 'Indoor', 2],
  ['EA Sports FC', 'Gaming', 2],
  ['Box cricket', 'Outdoor', 8],
  ['Carrom', 'Indoor', 2],
  ['Snooker', 'Gaming', 2],
  ['PlayStation', 'Gaming', 2],
  ['Xbox', 'Gaming', 2],
  ['Tekken', 'Gaming', 2],
  ['Mortal Kombat', 'Gaming', 2],
  ['Local racing', 'Gaming', 2],
];
const names = [
  'Aarav',
  'Maya',
  'Kabir',
  'Nisha',
  'Vihaan',
  'Zoya',
  'Rohan',
  'Tara',
  'Aditi',
  'Arjun',
  'Isha',
  'Dev',
  'Ananya',
  'Vikram',
];
const fixtures = [
  ['Football', 'Evening five-a-side', 'The Green Yard', 'Vijay Nagar', 22.753, 75.891, 10, 8, 120],
  ['Badminton', 'Doubles after work', 'Rally Badminton Club', 'Palasia', 22.728, 75.884, 4, 3, 80],
  ['Cricket', 'Weekend box cricket', 'Boundary Box', 'Scheme 54', 22.747, 75.885, 12, 8, 150],
  ['Basketball', 'Open court pickup', 'Northside Courts', 'Scheme 78', 22.766, 75.901, 10, 6, 0],
  [
    'EA Sports FC',
    'Couch co-op night',
    'Replay Gaming Lounge',
    'Vijay Nagar',
    22.752,
    75.894,
    4,
    2,
    100,
  ],
  ['Tennis', 'Morning singles rally', 'Baseline Courts', 'Palasia', 22.731, 75.886, 2, 2, 90],
  ['Chess', 'Sunday chess circle', 'Neighbourhood Club', 'Saket', 22.732, 75.896, 8, 5, 0],
  ['Pool', 'Friendly doubles', 'Corner Pocket', 'Saket', 22.738, 75.893, 4, 2, 60],
] as const;
const password = process.env.DEMO_PASSWORD || randomBytes(15).toString('base64url');
const pw = await hash(password);
let created = false;
await transaction(async (q) => {
  for (const [name, category, min] of catalogue)
    await q(
      'INSERT INTO activities(name,category,minimum) VALUES($1,$2,$3) ON CONFLICT(name) DO NOTHING',
      [name, category, min],
    );
  if (process.argv.includes('--clear')) {
    await q('DELETE FROM matches WHERE demo');
    await q(
      'DELETE FROM venues WHERE demo AND NOT EXISTS(SELECT 1 FROM matches WHERE venue_id=venues.id)',
    );
    await q('DELETE FROM groups WHERE captain IN (SELECT id FROM users WHERE demo)');
    await q('DELETE FROM users WHERE demo');
    return;
  }
  if ((await q('SELECT id FROM users WHERE demo LIMIT 1')).length) {
    await extendDemo(q);
    return;
  }
  const ids: string[] = [];
  for (const [i, name] of names.entries()) {
    const [u] = await q(
      'INSERT INTO users(name,email,password,role,profile,demo) VALUES($1,$2,$3,$4,$5,true) RETURNING id',
      [
        name,
        name.toLowerCase() + '@playmesh.example',
        pw,
        i === 12 ? 'owner' : i === 13 ? 'admin' : 'player',
        JSON.stringify({
          city: 'Indore',
          discoverable: true,
          skill: i % 2 ? 'Beginner' : 'Intermediate',
        }),
      ],
    );
    ids.push(u.id);
  }
  for (const [
    i,
    [sport, title, venue, area, lat, lng, capacity, count, price],
  ] of fixtures.entries()) {
    const [a] = await q('SELECT id FROM activities WHERE name=$1', [sport]);
    const [v] = await q(
      "INSERT INTO venues(owner_id,name,city,address,location,demo) VALUES($1,$2,'Indore',$3,ST_SetSRID(ST_MakePoint($4,$5),4326),true) RETURNING id",
      [ids[12], venue, area, lng, lat],
    );
    const starts = new Date(Date.now() + (3 + i * 4) * 3600000),
      ends = new Date(+starts + 3600000);
    const [m] = await q(
      'INSERT INTO matches(host_id,activity_id,venue_id,title,description,starts,ends,capacity,price,skill,details,demo) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true) RETURNING id',
      [
        ids[i],
        a.id,
        v.id,
        title,
        'A friendly local session. Meet at the entrance ten minutes before play.',
        starts,
        ends,
        capacity,
        price,
        i % 3 === 1 ? 'Beginner' : 'All levels',
        JSON.stringify({
          equipment: sport === 'Badminton' ? 'Bring a racket' : 'Equipment provided',
          format: sport === 'Football' ? '5 vs 5' : 'Open play',
        }),
      ],
    );
    for (let j = 0; j < count; j++)
      await q("INSERT INTO participants VALUES($1,$2,'confirmed')", [m.id, ids[(i + j) % 12]]);
    if (i === 0) {
      for (const kind of ['team', 'community']) {
        const [g] = await q(
          'INSERT INTO groups(kind,name,description,city,activity_id,captain) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
          [
            kind,
            kind === 'team' ? 'Northside FC' : 'Indore Weekend Players',
            'Open to local players of every level.',
            'Indore',
            a.id,
            ids[0],
          ],
        );
        await q("INSERT INTO members VALUES($1,$2,'captain')", [g.id, ids[0]]);
      }
    }
  }
  await extendDemo(q);
  created = true;
});
if (created && !process.env.DEMO_PASSWORD)
  await writeFile(
    '.local/demo-login.txt',
    'Player: aarav@playmesh.example\nOwner: ananya@playmesh.example\nAdmin: vikram@playmesh.example\nPassword: ' +
      password +
      '\n',
    { mode: 0o600 },
  );
await close();
console.log(created ? 'Demo seeded. Credentials are local.' : 'Seed operation complete.');
