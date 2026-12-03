import type { Query } from './db.js';
export async function extendDemo(q: Query) {
  const [fixture] = await q(
    "SELECT m.*,v.location FROM matches m JOIN venues v ON v.id=m.venue_id WHERE m.demo AND m.title='Evening five-a-side' LIMIT 1",
  );
  if (!fixture) return;
  const [captain] = await q("SELECT id FROM users WHERE demo AND email='maya@playmesh.example'");
  const [group] = await q("SELECT id FROM groups WHERE name='Northside FC' AND captain=$1", [
    fixture.host_id,
  ]);
  if (!captain || !group) return;
  const [existing] = await q("SELECT id FROM groups WHERE name='Eastside United' AND captain=$1", [
    captain.id,
  ]);
  if (existing) return;
  const [team] = await q(
    "INSERT INTO groups(kind,name,description,city,activity_id,captain,location) SELECT 'team','Eastside United','Local friendly football team',v.city,$2,$3,v.location FROM venues v WHERE v.id=$1 RETURNING id",
    [fixture.venue_id, fixture.activity_id, captain.id],
  );
  await q("INSERT INTO members VALUES($1,$2,'captain')", [team.id, captain.id]);
  await q(
    'UPDATE groups g SET location=v.location FROM venues v WHERE v.id=$1 AND g.captain=$2 AND g.location IS NULL',
    [fixture.venue_id, fixture.host_id],
  );
  await q(
    'INSERT INTO challenges(source,match_id,details) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [group.id, fixture.id, JSON.stringify({ teamSize: 5, category: 'Friendly' })],
  );
  await q(
    "INSERT INTO team_openings(group_id,position,description,expires) VALUES($1,'Goalkeeper','Bring gloves for a friendly practice.',now()+interval '7 days')",
    [team.id],
  );
  await q(
    "INSERT INTO notifications(user_id,body,link) VALUES($1,'Your demo team has an open challenge.','/challenges')",
    [fixture.host_id],
  );
  await q(
    "INSERT INTO intents(user_id,activity_id,location,radius,budget,starts,ends,skill,details) SELECT $1,$2,location,5,150,now(),now()+interval '2 hours','Beginner',$3 FROM venues WHERE id=$4 ON CONFLICT DO NOTHING",
    [
      captain.id,
      fixture.activity_id,
      JSON.stringify({ format: 'Group', equipment: 'Football' }),
      fixture.venue_id,
    ],
  );
  const [full] = await q("SELECT id FROM matches WHERE demo AND title='Morning singles rally'");
  if (full)
    await q(
      "INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,'waitlisted') ON CONFLICT DO NOTHING",
      [full.id, captain.id],
    );
  for (const days of [-7, 7, 14]) {
    const [m] = await q(
      `INSERT INTO matches(host_id,activity_id,venue_id,title,description,starts,ends,capacity,price,skill,status,details,demo)
 SELECT host_id,activity_id,venue_id,'Weekly football practice',description,starts+$2*interval '1 day',ends+$2*interval '1 day',capacity,price,skill,CASE WHEN $2<0 THEN 'completed' ELSE 'recruiting' END,details,true FROM matches WHERE id=$1 RETURNING id`,
      [fixture.id, days],
    );
    await q(
      "INSERT INTO participants(match_id,user_id,status,checked_in) SELECT $2,user_id,'confirmed',$3 FROM participants WHERE match_id=$1 AND status='confirmed'",
      [fixture.id, m.id, days < 0],
    );
  }
}
