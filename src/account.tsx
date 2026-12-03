import { Moderation } from './owner';
import { Preferences } from './preferences';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useApp, useData, api, Form, Guard, Status, Act, type Data } from './shared';
import { levels, Gallery } from './games';
export function Auth({ mode }: { mode: string }) {
  const nav = useNavigate(),
    [p] = useSearchParams(),
    { signIn, toast } = useApp(),
    reg = mode === 'register',
    login = mode === 'login',
    mail = mode === 'forgot',
    reset = mode === 'reset';
  const name = reg
    ? 'Create your account'
    : login
      ? 'Welcome back'
      : mail
        ? 'Recover your account'
        : reset
          ? 'Reset password'
          : 'Verify email';
  return (
    <main className="wrap">
      <div className="authbox">
        <img src="/assets/images/auth/basketball.jpg" alt="Players on a basketball court" />
        <div>
          <span className="kicker">PLAYMESH ACCOUNT</span>
          <h1>{name}</h1>
          <Form
            key={mode}
            fields={[
              ...(reg ? [{ name: 'name', label: 'Your name' }] : []),
              ...(reg || login || mail ? [{ name: 'email', label: 'Email', type: 'email' }] : []),
              ...(reg || login || reset
                ? [
                    {
                      name: 'password',
                      label: reg || reset ? 'Password (at least 10 characters)' : 'Password',
                      type: 'password',
                    },
                  ]
                : []),
              ...(reg
                ? [
                    {
                      name: 'role',
                      label: 'Account type',
                      options: [
                        ['player', 'Player'],
                        ['owner', 'Venue owner'],
                      ] as [string, string][],
                    },
                    { name: 'adult', label: 'I am 18 or older', type: 'checkbox' },
                  ]
                : []),
            ]}
            button={reg ? 'Create account' : login ? 'Sign in' : mail ? 'Send reset link' : name}
            submit={async (d) => {
              if (reg || login) {
                const result = await api('/auth/' + mode, 'POST', d);
                await signIn(result.token);
                const next = p.get('next');
                nav(
                  next?.startsWith('/') && !next.startsWith('//') ? next : reg ? '/profile' : '/',
                );
              } else if (mail) {
                await api('/auth/request-email', 'POST', { email: d.email, purpose: 'reset' });
                toast('Check your inbox if this account exists.');
              } else {
                await api('/auth/redeem', 'POST', {
                  ...d,
                  purpose: mode,
                  token: window.location.hash.slice(1),
                });
                nav('/login');
              }
            }}
          />
          {login && (
            <p>
              <Link to="/forgot">Forgot password?</Link>
            </p>
          )}
          <p>
            <Link
              to={
                (reg ? '/login' : '/register') +
                (p.get('next') ? '?next=' + encodeURIComponent(p.get('next')!) : '')
              }
            >
              {reg ? 'Already registered? Sign in' : 'Create a player or venue-owner account'}
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
function AttendanceSummary() {
  const q = useData('/me/attendance');
  return (
    <Status q={q}>
      {(d) => (
        <p>
          Attendance recorded at {d.attended} of {d.completed} finished games you were confirmed
          for.
        </p>
      )}
    </Status>
  );
}
export function Profile() {
  const { me, location, signOut, toast } = useApp(),
    nav = useNavigate();
  const [del, setDel] = useState(false);
  return (
    <main className="wrap narrow">
      <Guard>
        {me && (
          <>
            <span className="kicker">{me.role} account</span>
            <h1>Player profile</h1>
            <Link to="/location?from=/profile">Choose my playing area</Link>
            {location.city && <p>Playing near {location.label || location.city}</p>}
            <AttendanceSummary />
            <Gallery kind="profile" id={me.id} owner />
            <div className="panel">
              <Form
                fields={[
                  { name: 'name', label: 'Display name', default: me.name },
                  { name: 'city', label: 'City', default: me.profile.city, required: false },
                  {
                    name: 'sport',
                    label: 'Preferred activity',
                    default: me.profile.sport,
                    required: false,
                  },
                  {
                    name: 'skill',
                    label: 'Self-reported skill',
                    options: levels,
                    default: me.profile.skill,
                  },
                  {
                    name: 'equipment',
                    label: 'Equipment you own',
                    default: me.profile.equipment,
                    required: false,
                  },
                  {
                    name: 'discoverable',
                    type: 'checkbox',
                    label: 'List me in player discovery',
                    default: me.profile.discoverable,
                    required: false,
                  },
                  {
                    name: 'replacement',
                    type: 'checkbox',
                    label: 'Offer me replacement places while available',
                    default: me.profile.replacement,
                    required: false,
                  },
                ]}
                submit={async (d) => {
                  await api('/me', 'PUT', d);
                  toast('Profile saved.');
                }}
              />
            </div>
            <Preferences />
            <section className="panel">
              <h2>Email verification</h2>
              {me.verified ? (
                <p>Verified</p>
              ) : (
                <Act
                  secondary
                  onClick={async () => {
                    await api('/auth/request-email', 'POST', {
                      email: me.email,
                      purpose: 'verify',
                    });
                    toast('Verification email requested.');
                  }}
                >
                  Send verification email
                </Act>
              )}
            </section>
            <div className="actions">
              <Act
                secondary
                onClick={async () => {
                  await signOut();
                  nav('/');
                }}
              >
                Sign out
              </Act>
              <button onClick={() => setDel(!del)}>Delete account</button>
            </div>
            {del && (
              <Form
                fields={[{ name: 'password', label: 'Confirm password', type: 'password' }]}
                button="Permanently delete account"
                submit={async (d) => {
                  if (confirm('Permanently delete your account and cancel your hosted games?')) {
                    await api('/me', 'DELETE', d);
                    await signOut();
                    nav('/');
                  }
                }}
              />
            )}
          </>
        )}
      </Guard>
    </main>
  );
}
export function Assistant() {
  const { me, location } = useApp(),
    q = useData('/assistant', !!me);
  return (
    <main className="wrap narrow">
      <Guard>
        <h1>PlayMesh Assistant</h1>
        <Status q={q}>
          {(d: Data) => (
            <div className="panel">
              {!d.enabled ? (
                <>
                  <h3>Gemini is disabled</h3>
                  <p>
                    Set GEMINI_API_KEY in the project’s local environment to enable assisted search.
                  </p>
                  <Link to="/explore">Browse nearby games</Link>
                </>
              ) : (
                <>
                  <p>Describe your sport, budget, distance and available time.</p>
                  {d.history.map((h: Data) => (
                    <article key={h.id}>
                      <b>{h.role === 'user' ? 'You' : 'PlayMesh'}</b>
                      <p>{h.payload.text}</p>
                      {h.payload.action && !h.payload.applied && (
                        <Act
                          onClick={async () => {
                            if (confirm(h.payload.text))
                              await api('/assistant/execute', 'POST', {
                                message: h.id,
                                approved: true,
                              });
                          }}
                        >
                          Approve action
                        </Act>
                      )}
                      {h.payload.applied && <p>Action completed.</p>}
                      {h.payload.items?.map((item: Data, i: number) => (
                        <p key={i}>
                          {item.link ? <Link to={item.link}>{item.label}</Link> : item.label}
                        </p>
                      ))}
                      {h.payload.proposal && !h.payload.applied && (
                        <Act
                          secondary
                          onClick={async () => {
                            if (confirm(h.payload.text)) {
                              await api('/assistant/activate', 'POST', {
                                message: h.id,
                                approved: true,
                              });
                            }
                          }}
                        >
                          Approve availability request
                        </Act>
                      )}
                      {h.payload.matches?.map((m: Data) => (
                        <div key={m.id}>
                          <Link to={'/matches/' + m.id}>{m.title}</Link>
                          <Act
                            secondary
                            onClick={async () => {
                              if (confirm('Join ' + m.title + '?'))
                                await api('/assistant/approve', 'POST', {
                                  message: h.id,
                                  match: m.id,
                                  approved: true,
                                });
                            }}
                          >
                            Approve join
                          </Act>
                        </div>
                      ))}
                    </article>
                  ))}
                  <Form
                    fields={[{ name: 'text', label: 'Your request', type: 'textarea' }]}
                    button="Find games"
                    submit={(d) =>
                      api('/assistant', 'POST', { ...d, lat: location.lat, lng: location.lng })
                    }
                  />
                </>
              )}
            </div>
          )}
        </Status>
      </Guard>
    </main>
  );
}
export function Notices() {
  const { me } = useApp(),
    q = useData('/notifications', !!me);
  return (
    <main className="wrap narrow">
      <Guard>
        <h1>Notifications</h1>
        <Act secondary onClick={() => api('/notifications/read', 'PUT')}>
          Mark all read
        </Act>
        <Status q={q} empty="You’re all caught up.">
          {(rows) =>
            rows.map((r: Data) => (
              <Link className="row" key={r.id} to={r.link || '/my-games'}>
                {!r.seen && <b>New</b>}
                {r.body}
              </Link>
            ))
          }
        </Status>
      </Guard>
    </main>
  );
}
export function Admin() {
  const { me } = useApp(),
    q = useData('/admin', me?.role === 'admin');
  return (
    <main className="wrap">
      <Guard>
        <h1>Administration</h1>
        {me?.role === 'admin' && <Moderation />}
        {me?.role === 'admin' ? (
          <Status q={q}>
            {(d) =>
              Object.entries(d).map(([k, rows]) => (
                <section className="panel" key={k}>
                  <h2>{k}</h2>
                  {(rows as Data[]).map((r) => (
                    <div key={r.id} className="row">
                      <span>{r.name || r.reason || r.action + ' · ' + r.subject}</span>
                      {k !== 'audit' && (
                        <Act
                          secondary
                          onClick={async () => {
                            const action =
                              k === 'users'
                                ? r.suspended
                                  ? 'restore'
                                  : 'suspend'
                                : k === 'venues'
                                  ? 'verify'
                                  : 'resolve';
                            if (confirm(action + ' this record?'))
                              await api('/admin', 'POST', { action, id: r.id });
                          }}
                        >
                          {k === 'users'
                            ? r.suspended
                              ? 'Restore'
                              : 'Suspend'
                            : k === 'venues'
                              ? r.verified
                                ? 'Verified'
                                : 'Verify'
                              : r.resolved
                                ? 'Resolved'
                                : 'Resolve'}
                        </Act>
                      )}
                    </div>
                  ))}
                </section>
              ))
            }
          </Status>
        ) : (
          <p>Administrator access required.</p>
        )}
      </Guard>
    </main>
  );
}
