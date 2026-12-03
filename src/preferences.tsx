import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, Act, Card, Form, Status, useApp, useData, type Data, Guard } from './shared';
import { levels } from './games';
export function Preferences() {
  const { me, location, toast } = useApp(),
    activities = useData('/activities'),
    subs = useData('/subscriptions', !!me);
  const [skills, setSkills] = useState<Record<number, string>>(() =>
    Object.fromEntries((me?.profile.sports || []).map((s: Data) => [s.activity_id, s.skill])),
  );
  if (!me) return null;
  const p = me.profile;
  return (
    <>
      <section className="panel">
        <h2>Playing preferences</h2>
        <Form
          fields={[
            {
              name: 'desktopAlerts',
              label: 'Browser alerts while PlayMesh is open',
              type: 'checkbox',
              required: false,
              default: p.desktopAlerts,
            },
            {
              name: 'quietFrom',
              label: 'Quiet hours begin (local time)',
              type: 'time',
              required: false,
              default: p.quietFrom,
            },
            {
              name: 'quietUntil',
              label: 'Quiet hours end (local time)',
              type: 'time',
              required: false,
              default: p.quietUntil,
            },
            { name: 'locality', label: 'Locality', default: p.locality, required: false },
            {
              name: 'radius',
              label: 'Maximum travel radius (km)',
              type: 'number',
              min: 1,
              max: 15,
              default: p.radius || 10,
            },
            {
              name: 'budget',
              label: 'Typical budget (₹)',
              type: 'number',
              min: 0,
              default: p.budget ?? 150,
            },
            {
              name: 'availability',
              label: 'Typical availability',
              required: false,
              default: p.availability,
            },
            {
              name: 'position',
              label: 'Preferred playing positions',
              required: false,
              default: p.position,
            },
            {
              name: 'newCity',
              label: 'New City Mode · prioritise beginner-friendly games',
              type: 'checkbox',
              required: false,
              default: p.newCity,
            },
            {
              name: 'notify',
              label: 'Notify me of games matching saved searches',
              type: 'checkbox',
              required: false,
              default: p.notify ?? true,
            },
          ]}
          submit={async (d) => {
            if (Boolean(d.quietFrom) !== Boolean(d.quietUntil))
              throw Error('Set both quiet-hour times or leave both empty.');
            if (
              d.desktopAlerts &&
              (!('Notification' in window) ||
                (await Notification.requestPermission()) !== 'granted')
            )
              throw Error('Enable browser notifications or clear the browser alerts option.');
            await api('/preferences', 'PUT', {
              ...d,
              sports: Object.entries(skills)
                .filter(([, s]) => s)
                .map(([id, skill]) => ({ activity_id: Number(id), skill })),
            });
            toast('Playing preferences saved.');
          }}
        >
          <details>
            <summary>Skill by activity</summary>
            {activities.data?.map((a: Data) => (
              <label key={a.id}>
                {a.name}
                <select
                  value={skills[a.id] || ''}
                  onChange={(e) => setSkills({ ...skills, [a.id]: e.target.value })}
                >
                  <option value="">No preference</option>
                  {levels.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </label>
            ))}
          </details>
        </Form>
      </section>
      <section className="panel">
        <h2>Saved search alerts</h2>
        {activities.data && (
          <Form
            fields={[
              {
                name: 'activity_id',
                label: 'Activity',
                options: activities.data.map((a: Data) => [String(a.id), a.name]),
              },
              {
                name: 'budget',
                label: 'Maximum price (₹)',
                type: 'number',
                min: 0,
                default: p.budget ?? 150,
              },
              {
                name: 'radius',
                label: 'Radius (km)',
                type: 'number',
                min: 1,
                max: 15,
                default: p.radius ?? 10,
              },
            ]}
            button="Save search alert"
            submit={async (d) => {
              await api('/subscriptions', 'POST', { ...d, lat: location.lat, lng: location.lng });
              toast('Search alert saved.');
            }}
          />
        )}
        {subs.data?.map((s: Data) => (
          <div className="row" key={s.activity_id}>
            {s.name} · {s.radius} km · ₹{s.budget}
            <Act secondary onClick={() => api('/subscriptions/' + s.activity_id, 'DELETE')}>
              Remove alert
            </Act>
          </div>
        ))}
      </section>
    </>
  );
}
export function Recommendations() {
  const { location, me } = useApp(),
    q = useData(
      '/recommendations?lat=' + location.lat + '&lng=' + location.lng,
      !!me && location.lat != null,
    );
  if (!me || !q.data?.length) return null;
  return (
    <section className="feed">
      <h2>Recommended for you</h2>
      <div className="grid">
        {q.data.slice(0, 3).map((m: Data) => (
          <div key={m.id}>
            <Card m={m} />
            <small>{m.reason}</small>
          </div>
        ))}
      </div>
    </section>
  );
}
export function PlayAnything() {
  const { location } = useApp(),
    [params, setParams] = useState(''),
    q = useData(
      '/matches?lat=' + location.lat + '&lng=' + location.lng + '&open=true&' + params,
      !!params && location.lat != null,
    ),
    demand = useData('/demand?lat=' + location.lat + '&lng=' + location.lng, location.lat != null);
  return (
    <main className="wrap">
      <h1>Play Anything</h1>
      <p>Find an open game that fits your time and budget.</p>
      <div className="columns">
        <section className="panel">
          <Form
            fields={[
              {
                name: 'minutes',
                label: 'Free for the next (minutes)',
                type: 'number',
                min: 30,
                max: 1440,
                default: 120,
              },
              {
                name: 'category',
                label: 'Setting',
                options: [
                  ['', 'Any setting'],
                  ['Indoor', 'Indoor'],
                  ['Outdoor', 'Outdoor'],
                  ['Gaming', 'Gaming café'],
                ],
              },
              {
                name: 'radius',
                label: 'Radius (km)',
                type: 'number',
                min: 1,
                max: 15,
                default: 10,
              },
              { name: 'budget', label: 'Maximum price (₹)', type: 'number', min: 0, default: 150 },
            ]}
            button="Find a game"
            submit={async (d) => {
              const p = new URLSearchParams({
                category: d.category,
                budget: d.budget,
                radius: d.radius,
                endsBefore: new Date(Date.now() + Number(d.minutes) * 60000).toISOString(),
              });
              setParams(p.toString());
            }}
          />
        </section>
        <section className="panel">
          <h2>Nearby demand</h2>
          <Status q={demand} empty="No activity has five available players nearby yet.">
            {(rows) =>
              rows.map((r: Data) => (
                <p key={r.name}>
                  {r.name} · {r.players} players interested
                </p>
              ))
            }
          </Status>
          <Link to="/instant">Express interest in playing</Link>
        </section>
      </div>
      {params && (
        <Status q={q} empty="No games fit this time window. Try Instant Play to find a partner.">
          {(rows) => (
            <div className="grid">
              {rows.map((m: Data) => (
                <Card key={m.id} m={m} />
              ))}
            </div>
          )}
        </Status>
      )}
    </main>
  );
}
