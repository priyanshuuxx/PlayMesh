import { MapView, LocationPreview } from './maps';
import { useEffect, useState } from 'react';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { MatchLobby } from './management';
import { io } from 'socket.io-client';
import { CalendarDays, Clock3, MapPin, Users, Bookmark, Share2, Camera } from 'lucide-react';
import {
  api,
  cache,
  token,
  useApp,
  useData,
  Form,
  Guard,
  Status,
  Card,
  Act,
  Price,
  when,
  fallback,
  mediaUrl,
  needsMediaCredentials,
  SOCKET_URL,
  type Data,
  type Field,
} from './shared';
export const levels = ['All levels', 'Beginner', 'Intermediate', 'Advanced'];
export const localTime = (v: Date) =>
  new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export function Host() {
  const { id } = useParams(),
    activities = useData('/activities'),
    venues = useData('/venues'),
    game = useData('/matches/' + id, !!id),
    nav = useNavigate();
  const [venueId, setVenueId] = useState('');
  const [requestId] = useState(() => crypto.randomUUID());
  const m = game.data || {},
    tomorrow = new Date(Date.now() + 86400000);
  const fields: Field[] = [
    { name: 'title', label: 'Game title', default: m.title },
    {
      name: 'activity_id',
      label: 'Activity',
      options: activities.data?.map((a: Data) => [String(a.id), a.name]),
      default: m.activity_id,
    },
    {
      name: 'venue_id',
      label: 'Venue',
      options: venues.data?.map((v: Data) => [v.id, v.name + ' · ' + v.city]),
      default: m.venue_id,
      onSelect: setVenueId,
    },
    {
      name: 'starts',
      label: 'Starts (local time)',
      type: 'datetime-local',
      default: localTime(m.starts ? new Date(m.starts) : tomorrow),
    },
    {
      name: 'ends',
      label: 'Ends (local time)',
      type: 'datetime-local',
      default: localTime(m.ends ? new Date(m.ends) : new Date(+tomorrow + 3600000)),
    },
    {
      name: 'capacity',
      label: 'Total players including you',
      type: 'number',
      min: 2,
      max: 200,
      default: m.capacity || 6,
    },
    {
      name: 'price',
      label: 'Contribution per player (₹)',
      type: 'number',
      min: 0,
      step: '.01',
      default: m.price || 0,
    },
    { name: 'format', label: 'Format', default: m.details?.format || 'Open play' },
    { name: 'skill', label: 'Skill level', options: levels, default: m.skill },
    {
      name: 'equipment',
      label: 'Equipment to bring or available',
      required: false,
      default: m.details?.equipment,
    },
    {
      name: 'description',
      type: 'textarea',
      label: 'About this game',
      required: false,
      default: m.description,
    },
    { name: 'rules', label: 'Game rules', required: false, default: m.details?.rules },
    {
      name: 'existing_players',
      label: 'Other players already coming without accounts',
      type: 'number',
      min: 0,
      max: 199,
      default: m.existing_players || 0,
    },
    { name: 'roles', label: 'Preferred positions', required: false, default: m.details?.roles },
    {
      name: 'requiredEquipment',
      label: 'Required equipment (comma separated)',
      required: false,
      default: m.details?.requiredEquipment,
    },
    {
      name: 'groundCost',
      label: 'Total ground cost (₹)',
      type: 'number',
      min: 0,
      default: m.details?.groundCost || 0,
    },
    {
      name: 'extraCost',
      label: 'Other disclosed costs (₹)',
      type: 'number',
      min: 0,
      default: m.details?.extraCost || 0,
    },
    {
      name: 'cancellationHours',
      label: 'Requested cancellation notice (hours)',
      type: 'number',
      min: 0,
      max: 720,
      default: m.details?.cancellationHours || 0,
    },
    {
      name: 'eligibility',
      label: 'Session eligibility',
      options: [
        ['open', 'Open to adults'],
        ['women-only', 'Women-only session'],
      ],
      default: m.eligibility,
    },
    {
      name: 'attested',
      label: 'I meet the eligibility requirement for a designated session',
      type: 'checkbox',
      required: false,
    },
    {
      name: 'draft',
      label: 'Save as draft',
      type: 'checkbox',
      required: false,
      default: m.status === 'draft',
    },
    {
      name: 'approval_required',
      label: 'Require organiser approval',
      type: 'checkbox',
      required: false,
      default: m.approval_required,
    },
    {
      name: 'visibility',
      label: 'Visibility',
      options: ['public', 'private'],
      default: m.visibility,
    },
    ...(!id
      ? [
          {
            name: 'repeat',
            label: 'Weekly occurrences',
            type: 'number',
            min: 1,
            max: 12,
            default: 1,
          },
        ]
      : []),
  ];
  return (
    <main className="wrap narrow">
      <Guard>
        <h1>{id ? 'Edit game' : 'Host a game'}</h1>
        <p>Set the time, meeting place and player requirements.</p>
        <Link to="/venues/new">Add a venue</Link>
        <div className="panel">
          {activities.data && venues.data && (!id || game.data) ? (
            <Form
              fields={fields}
              button={id ? 'Save changes' : 'Create game'}
              submit={async (d) => {
                const result = await api(
                  id ? '/matches/' + id : '/matches',
                  id ? 'PATCH' : 'POST',
                  {
                    ...d,
                    request_id: requestId,
                    starts: new Date(d.starts).toISOString(),
                    ends: new Date(d.ends).toISOString(),
                  },
                );
                nav('/matches/' + (id || result.id));
              }}
            >
              {venues.data.length > 0 && (
                <LocationPreview
                  place={
                    venues.data.find((v: Data) => v.id === (venueId || m.venue_id)) ||
                    venues.data[0]
                  }
                />
              )}
            </Form>
          ) : (
            <p>Loading game setup…</p>
          )}
        </div>
      </Guard>
    </main>
  );
}
export function Chat({ kind, id }: { kind: string; id: string }) {
  const path = '/chat/' + kind + '/' + id,
    q = useData(path),
    [text, setText] = useState('');
  useEffect(() => {
    if (q.data) api(path + '/read', 'POST').catch(() => {});
  }, [path, q.data]);
  useEffect(() => {
    const s = io(SOCKET_URL, {
      auth: (callback) => callback({ token }),
      reconnection: true,
      reconnectionDelayMax: 10000,
    });
    s.on('connect', () => s.emit('room', { kind, id }));
    s.on('changed', () => cache.invalidateQueries({ queryKey: [path] }));
    return () => {
      s.disconnect();
    };
  }, [path, id, kind]);
  return (
    <section className="panel">
      <h2>Group chat</h2>
      <Status q={q} empty="Start the conversation.">
        {(rows) =>
          rows.map((m: Data) => (
            <p key={m.id}>
              <b>{m.name || 'Former player'}</b> <small>{when(m.created)}</small>
              <br />
              {m.body}
            </p>
          ))
        }
      </Status>
      <label>
        Message
        <input maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Act
        onClick={async () => {
          await api(path, 'POST', { body: text });
          setText('');
        }}
      >
        Send message
      </Act>
    </section>
  );
}
export function Gallery({ kind, id, owner }: { kind: string; id: string; owner: boolean }) {
  const path = '/photos/' + kind + '/' + id,
    q = useData(path),
    { toast } = useApp(),
    [pending, setPending] = useState<File[]>([]),
    [busy, setBusy] = useState(false),
    [previews, setPreviews] = useState<string[]>([]);
  useEffect(() => {
    const urls = pending.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [pending]);
  const upload = async () => {
    setBusy(true);
    let completed = 0;
    try {
      for (const f of pending) {
        const d = new FormData();
        d.append('photo', f);
        await api(path, 'POST', d);
        completed++;
      }
      toast('Photographs saved.');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setPending((p) => p.slice(completed));
      setBusy(false);
      await cache.invalidateQueries();
    }
  };
  const choose = (files: File[]) =>
    setPending(['profile', 'logo', 'group'].includes(kind) ? files.slice(0, 1) : files);
  const label =
    kind === 'profile'
      ? 'Profile photograph'
      : kind === 'group'
        ? 'Cover photograph'
        : kind === 'logo'
          ? 'Team logo'
          : 'Photo gallery';
  return (
    <section className="panel">
      <h2>{label}</h2>
      {q.data?.map((p: Data, i: number) => (
        <div key={p.id}>
          <img
            className="gallery"
            src={mediaUrl(p.path)}
            crossOrigin={needsMediaCredentials(p.path) ? 'use-credentials' : undefined}
            alt={label}
          />
          {owner && (
            <div className="actions">
              <Act
                secondary
                onClick={async () => {
                  if (confirm('Remove this photograph?')) await api('/photos/' + p.id, 'DELETE');
                }}
              >
                Remove photo
              </Act>
              {i > 0 && (
                <Act
                  secondary
                  onClick={async () => {
                    const ids = q.data.map((x: Data) => x.id);
                    ids.splice(i, 1);
                    ids.unshift(p.id);
                    await api(path + '/order', 'PUT', { ids });
                  }}
                >
                  Make cover
                </Act>
              )}
              {i > 0 && (
                <Act
                  secondary
                  onClick={async () => {
                    const ids = q.data.map((x: Data) => x.id);
                    [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
                    await api(path + '/order', 'PUT', { ids });
                  }}
                >
                  Move earlier
                </Act>
              )}
            </div>
          )}
        </div>
      ))}
      {owner ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            choose(Array.from(e.dataTransfer.files));
          }}
        >
          <label>
            <Camera /> Select or drop photos
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple={['match', 'venue'].includes(kind)}
              onChange={(e) => choose(Array.from(e.target.files || []))}
            />
          </label>
          {previews.map((url) => (
            <img className="preview" src={url} key={url} alt="Selected upload preview" />
          ))}
          {pending.length > 0 && (
            <div className="actions">
              <button className="btn" disabled={busy} onClick={upload}>
                {busy ? 'Uploading…' : 'Upload photos'}
              </button>
              <button disabled={busy} onClick={() => setPending([])}>
                Clear selection
              </button>
            </div>
          )}
        </div>
      ) : (
        !q.data?.length && <p>No photographs uploaded.</p>
      )}
    </section>
  );
}
function Feedback({ m }: { m: Data }) {
  const q = useData('/matches/' + m.id + '/reviews');
  return (
    <section className="panel">
      <h2>Game result and feedback</h2>
      {m.details.result && <p>{m.details.result}</p>}
      <Status q={q} empty="No participant reviews yet.">
        {(rows) =>
          rows.map((r: Data, i: number) => (
            <article key={i}>
              <b>{r.rating}/5 overall</b>
              <p>{r.body}</p>
              <small>
                {[
                  ['Sportsmanship', r.sportsmanship],
                  ['Organisation', r.organisation],
                  ['Venue', r.venue_quality],
                ]
                  .filter(([, v]) => v)
                  .map(([k, v]) => k + ' ' + v + '/5')
                  .join(' · ')}
              </small>
            </article>
          ))
        }
      </Status>
    </section>
  );
}
export function Detail() {
  const { id = '' } = useParams(),
    q = useData('/matches/' + id),
    { me, toast } = useApp(),
    mergeOptions = useData('/matches/' + id + '/merge-options', !!me && q.data?.host_id === me.id),
    [params] = useSearchParams(),
    [bal, setBal] = useState<Data[][]>(),
    [report, setReport] = useState(false),
    [attested, setAttest] = useState(false),
    [showMap, setShowMap] = useState(false);
  return (
    <main className="wrap">
      <Link to="/explore">‹ Explore games</Link>
      <Status q={q}>
        {(m: Data) => {
          const owner = !!me && m.host_id === me.id,
            joined = m.participation === 'confirmed',
            active = +new Date(m.starts) > Date.now() && m.status !== 'cancelled',
            slots = m.capacity - m.players - m.reserved;
          return (
            <>
              <div className="detailpic">
                <img
                  src={mediaUrl(m.image || fallback(m.sport))}
                  crossOrigin={needsMediaCredentials(m.image) ? 'use-credentials' : undefined}
                  alt={m.image ? m.venue : m.sport + ' category photograph'}
                />
                {!m.image && <span>Illustrative category photo</span>}
              </div>
              <div className="columns">
                <div>
                  <span className="kicker">
                    {m.sport} · {m.details.format}
                  </span>
                  <h1>{m.title}</h1>
                  <p>
                    Organised by {m.organiser || 'Former player'} · {m.skill}
                  </p>
                  <div className="panel">
                    <h2>Game details</h2>
                    <p>{m.description}</p>
                    <p>
                      <CalendarDays />
                      {when(m.starts)}
                    </p>
                    <p>
                      <Clock3 />
                      {Math.round((+new Date(m.ends) - +new Date(m.starts)) / 60000)} minutes
                    </p>
                    <p>
                      <MapPin />
                      <Link to={'/venues/' + m.venue_id}>{m.venue}</Link> · {m.address}, {m.city}
                    </p>
                    <a
                      href={'https://www.openstreetmap.org/directions?to=' + m.lat + ',' + m.lng}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Get directions
                    </a>
                    <div>
                      <button
                        className="textbtn"
                        aria-expanded={showMap}
                        onClick={() => setShowMap(!showMap)}
                      >
                        {showMap ? 'Hide map' : 'Show venue on map'}
                      </button>
                      {showMap && <MapView point={m} rows={[m]} />}
                    </div>
                    <h3>Equipment & rules</h3>
                    <p>{m.details.equipment || 'Ask the organiser about equipment.'}</p>
                    {m.details.rules && <p>{m.details.rules}</p>}
                    {m.details.requiredEquipment && (
                      <p>Required equipment · {m.details.requiredEquipment}</p>
                    )}
                    {m.details.roles && <p>Preferred positions · {m.details.roles}</p>}
                    {m.details.cancellationHours > 0 && (
                      <p>Requested cancellation notice · {m.details.cancellationHours} hours</p>
                    )}
                    {(m.details.groundCost > 0 || m.details.extraCost > 0) && (
                      <p>
                        Ground cost ₹{m.details.groundCost} · Additional expenses ₹
                        {m.details.extraCost}
                      </p>
                    )}
                  </div>
                  {+new Date(m.ends) <= Date.now() && <Feedback m={m} />}
                  <Gallery kind="match" id={id} owner={owner} />
                  {(joined || owner) && <MatchLobby m={m} />}
                  {joined && <Chat kind="match" id={id} />}
                </div>
                <aside>
                  <div className="panel booking">
                    <span className="kicker">{m.status.toUpperCase()}</span>
                    <h2>
                      <Price m={m} />
                    </h2>
                    <p>
                      <Users />
                      {m.players} of {m.capacity} confirmed · {slots} open
                    </p>
                    <p>
                      {m.details.venueConfirmed ? 'Venue confirmed' : 'Venue confirmation pending'}
                    </p>
                    {m.eligibility === 'women-only' && !joined && (
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={attested}
                          onChange={(e) => setAttest(e.target.checked)}
                        />
                        I meet the women-only session requirement.
                      </label>
                    )}
                    {!me ? (
                      <Link className="btn" to={'/login?next=/matches/' + id}>
                        Sign in to join
                      </Link>
                    ) : (
                      active &&
                      (!joined ? (
                        <Act
                          onClick={async () => {
                            const r = await api('/matches/' + id + '/join', 'POST', {
                              waitlist: slots <= 0,
                              attested,
                            });
                            toast(
                              r.status === 'waitlisted'
                                ? 'You joined the waitlist.'
                                : r.status === 'pending'
                                  ? 'Join request sent.'
                                  : 'Your place is confirmed.',
                            );
                          }}
                        >
                          {m.participation === 'pending'
                            ? 'Request pending'
                            : m.participation === 'waitlisted'
                              ? 'On waitlist'
                              : m.participation === 'offered'
                                ? 'Accept offered place'
                                : slots <= 0
                                  ? 'Join waitlist'
                                  : m.approval_required && m.participation !== 'invited'
                                    ? 'Request to join'
                                    : 'Confirm my place'}
                        </Act>
                      ) : (
                        <b>Your place is confirmed.</b>
                      ))
                    )}
                    {me &&
                      !owner &&
                      active &&
                      ['confirmed', 'offered', 'waitlisted', 'pending'].includes(
                        m.participation,
                      ) && (
                        <Act
                          secondary
                          onClick={async () => {
                            if (confirm('Give up this place?'))
                              await api('/matches/' + id + '/leave', 'POST');
                          }}
                        >
                          Leave game
                        </Act>
                      )}
                    {me && (
                      <Act
                        secondary
                        onClick={() => api('/matches/' + id + '/save', 'PUT', { saved: !m.saved })}
                      >
                        <Bookmark />
                        {m.saved ? 'Unsave' : 'Save game'}
                      </Act>
                    )}
                    <Act
                      secondary
                      onClick={async () => {
                        await navigator.clipboard.writeText(window.location.href);
                        toast('Game link copied.');
                      }}
                    >
                      <Share2 />
                      Copy game link
                    </Act>
                    <a
                      className="btn secondary"
                      href={
                        'https://wa.me/?text=' +
                        encodeURIComponent(
                          m.title + ' ' + window.location.origin + '/matches/' + id,
                        )
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      Share on WhatsApp
                    </a>
                    {owner && active && (
                      <>
                        <Link to={'/matches/' + id + '/edit'}>Edit game</Link>
                        <Act
                          secondary
                          onClick={async () => {
                            if (confirm('Cancel this game for everyone?'))
                              await api('/matches/' + id + '/cancel', 'POST');
                          }}
                        >
                          Cancel game
                        </Act>
                        <Act
                          secondary
                          onClick={async () => setBal(await api('/matches/' + id + '/balance'))}
                        >
                          Balance teams
                        </Act>
                        {bal?.map((team, i) => (
                          <p key={i}>
                            <b>Team {i + 1}</b> {team.map((p) => p.name).join(', ')}
                          </p>
                        ))}
                      </>
                    )}
                    {me && m.status === 'proposal' && me.id === m.venue_owner && (
                      <Act onClick={() => api('/matches/' + id + '/confirm-venue', 'POST')}>
                        Confirm free venue session
                      </Act>
                    )}
                    {me && (
                      <button className="textbtn" onClick={() => setReport(!report)}>
                        Report listing
                      </button>
                    )}
                    {report && (
                      <Form
                        fields={[{ name: 'reason', label: 'Reason for report' }]}
                        submit={async (d) => {
                          await api('/reports', 'POST', { subject: 'match:' + id, ...d });
                          setReport(false);
                          toast('Report submitted.');
                        }}
                        button="Submit report"
                      />
                    )}
                  </div>
                  {me && active && (owner || params.has('merge')) && (
                    <div className="panel">
                      <h3>Combine compatible games</h3>
                      {params.get('merge') && (
                        <Link to={'/matches/' + params.get('merge')}>Review destination game</Link>
                      )}
                      {mergeOptions.data?.map((o: Data) => (
                        <p key={o.id}>
                          {o.title}{' '}
                          <Act
                            secondary
                            onClick={async () => {
                              await api('/matches/' + id + '/merge', 'POST', { target: o.id });
                              toast('Merge sent for approval.');
                            }}
                          >
                            Propose merge
                          </Act>
                        </p>
                      ))}
                      {params.get('merge') && (
                        <Act
                          secondary
                          onClick={() =>
                            api('/matches/' + id + '/decline-merge', 'POST', {
                              target: params.get('merge'),
                            })
                          }
                        >
                          Decline merge
                        </Act>
                      )}
                      <Form
                        fields={[
                          {
                            name: 'target',
                            label: 'Destination game ID',
                            default: params.get('merge'),
                          },
                        ]}
                        button="Approve merge"
                        submit={async (d) => {
                          const result = await api('/matches/' + id + '/merge', 'POST', d);
                          toast(
                            result.merged
                              ? 'Games combined.'
                              : result.pending + ' approvals remaining.',
                          );
                        }}
                      />
                    </div>
                  )}
                </aside>
              </div>
            </>
          );
        }}
      </Status>
    </main>
  );
}
export function MyGames({
  saved = false,
  history = false,
}: {
  saved?: boolean;
  history?: boolean;
}) {
  const { me } = useApp(),
    q = useData(saved ? '/saved' : '/my-games', !!me),
    favourites = useData('/favourites', !!me && saved);
  const records = q.data?.filter(
    (m: Data) =>
      saved ||
      history ===
        (+new Date(m.ends) <= Date.now() ||
          m.status === 'cancelled' ||
          m.participation === 'cancelled'),
  );
  return (
    <main className="wrap">
      <Guard>
        <h1>{saved ? 'Saved games' : history ? 'Match history' : 'My games'}</h1>
        <div className="actions">
          <Link to="/my-games">Upcoming games</Link>
          <Link to="/history">Match history</Link>
          <Link to="/saved">Saved games</Link>
        </div>
        <Status
          q={{ ...q, data: records }}
          empty="No games here yet. Explore nearby games to get started."
        >
          {(rows) => (
            <div className="grid">
              {rows.map((m: Data) => (
                <Card key={m.id} m={m} />
              ))}
            </div>
          )}
        </Status>
        {saved && (
          <section className="panel">
            <h2>Favourite venues</h2>
            <Status q={favourites} empty="No favourite venues yet.">
              {(rows) =>
                rows.map((v: Data) => (
                  <Link className="row" key={v.id} to={'/venues/' + v.id}>
                    {v.name} · {v.city}
                  </Link>
                ))
              }
            </Status>
          </section>
        )}
      </Guard>
    </main>
  );
}
