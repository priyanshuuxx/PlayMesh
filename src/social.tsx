import { LocationPreview, PlacePicker } from './maps';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { EditVenue } from './owner';
import { GroupManagement } from './management';
import { MapPin, Zap, Users } from 'lucide-react';
import {
  useApp,
  useData,
  api,
  Form,
  Guard,
  Status,
  Act,
  cost,
  when,
  mediaUrl,
  needsMediaCredentials,
  type Data,
} from './shared';
import { Chat, Gallery, levels, localTime } from './games';
export function Instant() {
  const { me, location, toast } = useApp(),
    activities = useData('/activities'),
    venues = useData('/venues'),
    intents = useData('/intents', !!me),
    nav = useNavigate();
  return (
    <main className="wrap">
      <Guard>
        <span className="kicker">ON YOUR SCHEDULE</span>
        <h1>Instant Play</h1>
        <p>Tell nearby players when you can play. Your availability expires automatically.</p>
        <div className="columns">
          <section className="panel">
            <h2>
              <Zap /> I’m ready to play
            </h2>
            {activities.data && (
              <Form
                fields={[
                  {
                    name: 'activity_id',
                    label: 'Sport',
                    options: activities.data.map((a: Data) => [String(a.id), a.name]),
                  },
                  {
                    name: 'format',
                    label: 'Find',
                    options: [
                      ['Group', 'A group'],
                      ['Partner', 'One partner or opponent'],
                    ],
                  },
                  {
                    name: 'starts',
                    label: 'Available from (optional)',
                    type: 'datetime-local',
                    required: false,
                  },
                  {
                    name: 'venue_id',
                    label: 'Preferred venue',
                    options: [
                      ['', 'Any nearby venue'],
                      ...(venues.data || []).map((v: Data) => [v.id, v.name]),
                    ],
                  },
                  {
                    name: 'minutes',
                    label: 'Available for (minutes)',
                    type: 'number',
                    min: 30,
                    max: 720,
                    default: 60,
                  },
                  {
                    name: 'radius',
                    label: 'Radius (km)',
                    type: 'number',
                    min: 1,
                    max: 15,
                    default: 5,
                  },
                  {
                    name: 'budget',
                    label: 'Maximum budget (₹)',
                    type: 'number',
                    min: 0,
                    default: 150,
                  },
                  { name: 'skill', label: 'Skill level', options: levels },
                  { name: 'equipment', label: 'Equipment you can bring', required: false },
                ]}
                button="Activate availability"
                submit={async (d) => {
                  if (location.lat == null) throw Error('Choose your playing area first.');
                  const v = await api('/intents', 'POST', {
                    ...d,
                    starts: d.starts ? new Date(d.starts).toISOString() : undefined,
                    venue_id: d.venue_id || undefined,
                    lat: location.lat,
                    lng: location.lng,
                  });
                  if (v.proposal) nav('/matches/' + v.proposal);
                  else toast('Availability saved. We’ll notify you when a group forms.');
                }}
              />
            )}
          </section>
          <aside className="panel">
            <h2>Your availability</h2>
            <Status q={intents} empty="You have no active play requests.">
              {(rows) =>
                rows.map((i: Data) => (
                  <div key={i.id}>
                    <h3>{i.sport}</h3>
                    <IntentOptions id={i.id} />
                    <p>Until {when(i.ends)}</p>
                    {i.proposal && <Link to={'/matches/' + i.proposal}>Review proposal</Link>}
                    <Act secondary onClick={() => api('/intents/' + i.id, 'DELETE')}>
                      Deactivate
                    </Act>
                  </div>
                ))
              }
            </Status>
            <h3>Play Anything</h3>
            <p>See open places across all activities in your area.</p>
            <Link to="/play-anything">Find available games</Link>
          </aside>
        </div>
      </Guard>
    </main>
  );
}
export function Directory({ kind }: { kind: 'team' | 'community' | 'venue' | 'player' }) {
  const { me, location } = useApp(),
    nav = useNavigate(),
    [params] = useSearchParams(),
    [search, setSearch] = useState(params.get('q') || ''),
    [radius, setRadius] = useState(''),
    [create, setCreate] = useState(false),
    act = useData('/activities'),
    isGroup = kind === 'team' || kind === 'community',
    path = isGroup ? '/groups?kind=' + kind : kind === 'player' ? '/players?' : '/venues?',
    q = useData(
      path +
        '&q=' +
        encodeURIComponent(search) +
        (radius && location.lat != null
          ? '&lat=' + location.lat + '&lng=' + location.lng + '&radius=' + radius
          : ''),
      kind !== 'player' || !!me,
    );
  const name = {
    team: 'Teams',
    community: 'Communities',
    venue: 'Venues',
    player: 'Player discovery',
  }[kind];
  const content = (
    <>
      <div className="sectionhead">
        <div>
          <span className="kicker">LOCAL NETWORK</span>
          <h1>{name}</h1>
        </div>
        {kind !== 'player' &&
          (kind === 'venue' ? (
            <Link className="btn" to="/venues/new">
              Add venue
            </Link>
          ) : (
            <button className="btn" onClick={() => setCreate(!create)}>
              Create {kind}
            </button>
          ))}
      </div>
      <label className="search">
        Search
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={'Search ' + name.toLowerCase()}
        />
      </label>
      {kind !== 'player' && location.lat != null && (
        <label>
          Distance from {location.city}
          <select value={radius} onChange={(e) => setRadius(e.target.value)}>
            <option value="">All locations</option>
            {[1, 3, 5, 10, 15].map((n) => (
              <option key={n} value={n}>
                {n} km
              </option>
            ))}
          </select>
        </label>
      )}
      {create && (
        <Guard>
          <div className="panel narrow">
            <Form
              fields={[
                { name: 'name', label: 'Name' },
                { name: 'city', label: 'City' },
                {
                  name: 'activity_id',
                  label: 'Activity',
                  options: (act.data || []).map((a: Data) => [String(a.id), a.name]),
                },
                { name: 'description', label: 'About', type: 'textarea' },
              ]}
              button={'Create ' + kind}
              submit={async (d) => {
                const g = await api('/groups', 'POST', {
                  ...d,
                  kind,
                  lat: location.lat,
                  lng: location.lng,
                });
                nav('/groups/' + g.id);
              }}
            />
          </div>
        </Guard>
      )}
      <Status q={q}>
        {(rows) => (
          <div className="grid">
            {rows.map((g: Data) => (
              <article className="panel" key={g.id}>
                {kind === 'venue' && g.image && (
                  <img
                    className="gallery"
                    src={mediaUrl(g.image)}
                    crossOrigin={needsMediaCredentials(g.image) ? 'use-credentials' : undefined}
                    alt={g.name}
                  />
                )}
                <span className="kicker">{g.sport || kind}</span>
                <h2>{g.name}</h2>
                <p>
                  <MapPin />
                  {g.city}
                  {g.distance != null &&
                    ' · ' + Number(g.distance).toFixed(1) + ' km straight-line'}
                </p>
                {g.description && <p>{g.description}</p>}
                {isGroup && (
                  <p>
                    <Users />
                    {g.members} members
                  </p>
                )}
                {kind === 'player' ? (
                  <Act
                    secondary
                    onClick={async () => {
                      if (confirm('Block this player?'))
                        await api('/blocks', 'POST', { target: g.id });
                    }}
                  >
                    Block player
                  </Act>
                ) : (
                  <Link to={(isGroup ? '/groups/' : '/venues/') + g.id}>View {kind}</Link>
                )}
              </article>
            ))}
          </div>
        )}
      </Status>
    </>
  );
  return <main className="wrap">{kind === 'player' ? <Guard>{content}</Guard> : content}</main>;
}
export function VenueNew() {
  const { location } = useApp(),
    nav = useNavigate();
  const [picked, setPicked] = useState<Data | null>(null);
  const place = picked ?? location;
  return (
    <main className="wrap narrow">
      <Guard>
        <h1>Add a venue</h1>
        <p>Use the public meeting location. Venue owners can publish sessions here.</p>
        <div className="panel">
          <Form
            fields={[
              { name: 'name', label: 'Venue name' },
              { name: 'address', label: 'Public address' },
              { name: 'facilities', label: 'Facilities and equipment', required: false },
              { name: 'hours', label: 'Opening hours', required: false },
            ]}
            button="Add venue"
            submit={async (d) =>
              nav(
                '/venues/' +
                  (
                    await api('/venues', 'POST', {
                      ...d,
                      city: place.city,
                      lat: place.lat,
                      lng: place.lng,
                    })
                  ).id,
              )
            }
          >
            <PlacePicker
              cityLabel="City"
              cityRequired={false}
              value={place}
              onChange={(next) =>
                setPicked((previous) => ({
                  ...previous,
                  ...next,
                  city: next.city || previous?.city || location.city || '',
                }))
              }
            />
          </Form>
        </div>
      </Guard>
    </main>
  );
}
export function Venue() {
  const { id = '' } = useParams(),
    { me } = useApp(),
    q = useData('/venues/' + id),
    slots = useData('/venues/' + id + '/sessions'),
    fav = useData('/favourites', !!me),
    act = useData('/activities'),
    nav = useNavigate();
  return (
    <main className="wrap">
      <Status q={q}>
        {(v: Data) => (
          <>
            <span className="kicker">
              {v.verified
                ? 'Verified venue'
                : v.owner_id
                  ? 'Owner-managed venue'
                  : 'Player-suggested venue'}
            </span>
            <h1>{v.name}</h1>
            <LocationPreview place={v} />
            <p>
              <MapPin />
              {v.address}, {v.city}
            </p>
            <p>
              {[
                v.details.facilities,
                v.details.hours,
                v.details.activities,
                v.details.stations ? v.details.stations + ' stations' : '',
                v.details.publicContact,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {me && (
              <Act
                secondary
                onClick={() =>
                  api('/venues/' + id + '/favourite', 'PUT', {
                    saved: !fav.data?.some((r: Data) => r.id === id),
                  })
                }
              >
                {fav.data?.some((r: Data) => r.id === id) ? 'Remove favourite' : 'Favourite venue'}
              </Act>
            )}
            <div className="columns">
              <div className="panel">
                <h2>Published sessions</h2>
                <Status q={slots} empty="No owner-published sessions available.">
                  {(rows) =>
                    rows.map((s: Data) => (
                      <Link className="row" key={s.id} to={'/matches/' + s.match_id}>
                        {s.title} · {when(s.starts)} · {cost(s.price)}
                      </Link>
                    ))
                  }
                </Status>
                {v.owner_id === me?.id && act.data && (
                  <>
                    <h3>Publish a session</h3>
                    <Form
                      fields={[
                        { name: 'title', label: 'Session title' },
                        {
                          name: 'activity_id',
                          label: 'Sport or game',
                          options: act.data.map((a: Data) => [String(a.id), a.name]),
                        },
                        {
                          name: 'starts',
                          label: 'Start time',
                          type: 'datetime-local',
                          default: localTime(new Date(Date.now() + 86400000)),
                        },
                        {
                          name: 'ends',
                          label: 'End time',
                          type: 'datetime-local',
                          default: localTime(new Date(Date.now() + 90000000)),
                        },
                        {
                          name: 'price',
                          label: 'Price per player (₹)',
                          type: 'number',
                          min: 0,
                          default: 0,
                        },
                        {
                          name: 'capacity',
                          label: 'Places available',
                          type: 'number',
                          min: 2,
                          max: 200,
                          default: 4,
                        },
                      ]}
                      button="Publish available session"
                      submit={async (d) =>
                        nav(
                          '/matches/' +
                            (
                              await api('/venues/' + id + '/sessions', 'POST', {
                                ...d,
                                starts: new Date(d.starts).toISOString(),
                                ends: new Date(d.ends).toISOString(),
                              })
                            ).id,
                        )
                      }
                    />
                  </>
                )}
              </div>
              <aside>
                <Gallery kind="venue" id={id} owner={!!me && me.id === v.owner_id} />
                {me && me.id === v.owner_id && <EditVenue v={v} />}
              </aside>
            </div>
          </>
        )}
      </Status>
    </main>
  );
}
export function Group() {
  const { id = '' } = useParams(),
    { me, toast } = useApp(),
    q = useData('/groups/' + id),
    games = useData('/my-games', !!me),
    ch = useData('/challenges');
  return (
    <main className="wrap">
      <Status q={q}>
        {(g: Data) => {
          const member = g.members.some((m: Data) => m.id === me?.id),
            owner = g.captain === me?.id;
          return (
            <>
              <span className="kicker">
                {g.sport} · {g.kind}
              </span>
              <h1>{g.name}</h1>
              <p>
                {g.description} · {g.city}
              </p>
              {!member &&
                (me ? (
                  <Act onClick={() => api('/groups/' + id + '/join', 'POST')}>
                    {g.request === 'pending'
                      ? 'Membership requested'
                      : g.request === 'invited'
                        ? 'Accept invitation'
                        : g.details.approval
                          ? 'Request membership'
                          : 'Join ' + g.kind}
                  </Act>
                ) : (
                  <Link to={'/login?next=/groups/' + id}>Sign in to join</Link>
                ))}
              <div className="columns">
                <div className="panel">
                  <h2>Members</h2>
                  {g.members.map((m: Data) => (
                    <div className="row" key={m.id}>
                      <b>{m.name}</b>
                      <span>{m.role}</span>
                      {m.id !== g.captain && (owner || m.id === me?.id) && (
                        <Act
                          secondary
                          onClick={async () => {
                            if (confirm('Remove membership?'))
                              await api('/groups/' + id + '/members/' + m.id, 'DELETE');
                          }}
                        >
                          Remove
                        </Act>
                      )}
                    </div>
                  ))}
                  {owner && g.kind === 'team' && (
                    <>
                      <h3>Open team challenge</h3>
                      {games.data?.some(
                        (m: Data) => m.host_id === me?.id && m.sport === g.sport,
                      ) ? (
                        <Form
                          fields={[
                            {
                              name: 'match_id',
                              label: 'Hosted game',
                              options: games.data
                                .filter((m: Data) => m.host_id === me?.id && m.sport === g.sport)
                                .map((m: Data) => [m.id, m.title]),
                            },
                          ]}
                          button="Publish challenge"
                          submit={async (d) => {
                            await api('/challenges', 'POST', { ...d, source: id });
                            toast('Challenge published.');
                          }}
                        />
                      ) : (
                        <Link to="/host">Host a game to challenge another team</Link>
                      )}
                      {ch.data
                        ?.filter((c: Data) => c.source !== id && c.status === 'open')
                        .map((c: Data) => (
                          <p key={c.id}>
                            {c.team} · {c.title}{' '}
                            <Act
                              onClick={() =>
                                api('/challenges/' + c.id + '/accept', 'POST', { team: id })
                              }
                            >
                              Accept challenge
                            </Act>
                          </p>
                        ))}
                    </>
                  )}
                </div>
                {member && <Chat kind="group" id={id} />}
              </div>
              <GroupManagement g={g} />
              <Gallery kind="group" id={id} owner={owner} />
              {g.kind === 'team' && <Gallery kind="logo" id={id} owner={owner} />}
            </>
          );
        }}
      </Status>
    </main>
  );
}

function IntentOptions({ id }: { id: string }) {
  const q = useData('/intents/' + id + '/opportunities');
  return (
    <details>
      <summary>Compatible games and recruitment</summary>
      <Status q={q}>
        {(d) => (
          <>
            {!d.matches.length && !d.openings.length && !d.players.length && (
              <p>No current listings fit this request.</p>
            )}
            {d.players.map((p: Data) => (
              <p key={p.id}>
                {p.name} · {p.distance_km === 0 ? 'Under 0.5 km' : 'About ' + p.distance_km + ' km'}{' '}
                straight-line between playing areas
              </p>
            ))}
            {d.matches.map((m: Data) => (
              <Link className="row" key={m.id} to={'/matches/' + m.id}>
                {m.title} · {cost(m.price)}
              </Link>
            ))}
            {d.openings.map((g: Data) => (
              <Link className="row" key={g.id + g.position} to={'/groups/' + g.id}>
                {g.name} · {g.position}
              </Link>
            ))}
          </>
        )}
      </Status>
    </details>
  );
}
