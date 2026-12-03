import { useState } from 'react';
import { PlacePicker } from './maps';
import { Link } from 'react-router-dom';
import {
  Act,
  api,
  Form,
  Guard,
  Status,
  useApp,
  useData,
  when,
  cost,
  mediaUrl,
  needsMediaCredentials,
  type Data,
} from './shared';
export function Owner() {
  const { me } = useApp(),
    q = useData('/owner', me?.role === 'owner');
  return (
    <main className="wrap">
      <Guard>
        <h1>Venue management</h1>
        {me?.role === 'owner' ? (
          <Status q={q}>
            {(d) => (
              <>
                <Link className="btn" to="/venues/new">
                  Register venue
                </Link>
                <h2>Your venues</h2>
                {d.venues.length === 0 && <p>No venues registered yet.</p>}
                {d.venues.map((v: Data) => (
                  <Link className="row" key={v.id} to={'/venues/' + v.id}>
                    {v.name}
                    <span>
                      {v.city} ·{' '}
                      {v.verified
                        ? 'Verified'
                        : v.verification_requested
                          ? 'Under review'
                          : 'Owner managed'}
                    </span>
                  </Link>
                ))}
                <h2>Session participation</h2>
                {d.sessions.map((m: Data) => (
                  <article className="panel" key={m.id}>
                    <Link to={'/matches/' + m.id}>{m.title}</Link>
                    <p>
                      {when(m.starts)} · {m.venue} · {m.players}/{m.capacity} · {cost(m.price)} ·{' '}
                      {m.status}
                    </p>
                    {m.status !== 'cancelled' &&
                      +new Date(m.starts) > Date.now() &&
                      Number(m.price) > 0 && (
                        <Form
                          fields={[
                            {
                              name: 'price',
                              label: 'Last-minute offer (₹ per person)',
                              type: 'number',
                              min: 0,
                              step: '.01',
                              max: +m.price - 0.01,
                            },
                          ]}
                          button="Publish lower price"
                          submit={(d) => api('/matches/' + m.id + '/offer', 'POST', d)}
                        />
                      )}
                  </article>
                ))}
              </>
            )}
          </Status>
        ) : (
          <p>Sign in with a venue-owner account to manage venues.</p>
        )}
      </Guard>
    </main>
  );
}
export function EditVenue({ v }: { v: Data }) {
  const { toast } = useApp();
  const [picked, setPicked] = useState<Data>(v);
  const [editing, setEditing] = useState(false);
  return (
    <section className="panel">
      <details onToggle={(e) => setEditing(e.currentTarget.open)}>
        <summary>Edit venue information</summary>
        <Form
          fields={[
            { name: 'name', label: 'Venue name', default: v.name },
            { name: 'address', label: 'Public address', default: v.address },
            {
              name: 'facilities',
              label: 'Facilities and equipment',
              required: false,
              default: v.details.facilities,
            },
            { name: 'hours', label: 'Opening hours', required: false, default: v.details.hours },
            {
              name: 'activities',
              label: 'Supported sports, games and consoles',
              required: false,
              default: v.details.activities,
            },
            {
              name: 'stations',
              label: 'Available courts or gaming stations',
              type: 'number',
              min: 0,
              default: v.details.stations || 0,
            },
            {
              name: 'publicContact',
              label: 'Contact to publish (optional)',
              required: false,
              default: v.details.publicContact,
            },
          ]}
          submit={async (d) => {
            await api('/venues/' + v.id, 'PATCH', {
              ...d,
              city: picked.city,
              lat: picked.lat,
              lng: picked.lng,
            });
            toast('Venue updated.');
          }}
        >
          {editing && <PlacePicker cityLabel="City" value={picked} onChange={setPicked} />}
        </Form>
      </details>
      {!v.verified && (
        <Act
          secondary
          onClick={async () => {
            await api('/venues/' + v.id + '/verification', 'POST');
            toast('Verification requested.');
          }}
        >
          Request verification
        </Act>
      )}
    </section>
  );
}
export function Moderation() {
  const q = useData('/moderation');
  return (
    <Status q={q}>
      {(d) => (
        <>
          <p>
            {d.stats.users} accounts · {d.stats.games} games · {d.stats.open_reports} open reports
          </p>
          {['photos', 'matches', 'categories'].map((k) => (
            <details key={k} className="panel">
              <summary>
                {k === 'photos'
                  ? 'Image moderation'
                  : k === 'matches'
                    ? 'Listing moderation'
                    : 'Activity categories'}
              </summary>
              {d[k].map((r: Data) => {
                const visible = k === 'categories' ? r.active : !(r.hidden || r.moderated);
                return (
                  <div key={r.id} className="row">
                    {k === 'photos' && visible ? (
                      <img
                        className="preview"
                        src={mediaUrl(r.path)}
                        crossOrigin={needsMediaCredentials(r.path) ? 'use-credentials' : undefined}
                        alt="Uploaded photograph for review"
                      />
                    ) : (
                      r.title || r.name || 'Hidden photograph'
                    )}
                    <Act
                      secondary
                      onClick={async () => {
                        if (confirm((visible ? 'Hide' : 'Restore') + ' this item?'))
                          await api('/moderation', 'POST', {
                            kind: k === 'photos' ? 'photo' : k === 'matches' ? 'match' : 'category',
                            id: r.id,
                            visible: !visible,
                          });
                      }}
                    >
                      {visible ? 'Hide' : 'Restore'}
                    </Act>
                  </div>
                );
              })}
            </details>
          ))}
          <section className="panel">
            <h2>Add activity</h2>
            <Form
              fields={[
                { name: 'name', label: 'Activity name' },
                { name: 'category', label: 'Setting', options: ['Indoor', 'Outdoor', 'Gaming'] },
                { name: 'minimum', label: 'Minimum players', type: 'number', min: 2, max: 200 },
                { name: 'rules', label: 'Rules and equipment', required: false },
              ]}
              button="Create category"
              submit={(d) => api('/activities', 'POST', d)}
            />
          </section>
        </>
      )}
    </Status>
  );
}
