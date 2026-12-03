import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Act, api, cost, Form, Status, useApp, useData, when, type Data } from './shared';
import { localTime } from './games';
export function MatchLobby({ m }: { m: Data }) {
  const { me, toast } = useApp(),
    owner = m.host_id === me?.id,
    id = m.id,
    path = '/matches/' + id;
  const roster = useData(path + '/roster'),
    requests = useData(path + '/requests', owner),
    players = useData('/players?', owner),
    [code, setCode] = useState(''),
    [split, setSplit] = useState(Math.max(1, m.players));
  const available = new Set(
    [
      ...(m.details.equipment || '').split(','),
      ...(roster.data || []).flatMap((p: Data) => p.equipment),
    ].map((item) => String(item).trim().toLowerCase()),
  );
  const required = (m.details.requiredEquipment || '')
    .split(',')
    .map((s: string) => s.trim())
    .filter(Boolean);
  const during =
    Date.now() >= +new Date(m.starts) - 1800000 &&
    Date.now() <= +new Date(m.ends) &&
    m.status !== 'cancelled';
  return (
    <section className="panel">
      <h2>Match lobby</h2>
      {required.length > 0 && (
        <section>
          <h3>Equipment checklist</h3>
          {required.map((item: string) => (
            <p key={item}>
              {item} · {available.has(item.toLowerCase()) ? 'Available' : 'Still needed'}
            </p>
          ))}
        </section>
      )}
      {owner && +new Date(m.ends) <= Date.now() && m.status !== 'cancelled' && (
        <Form
          fields={[{ name: 'result', label: 'Final score or outcome', default: m.details.result }]}
          button="Record result"
          submit={(d) => api(path + '/result', 'PUT', d)}
        />
      )}
      <Status q={roster} empty="No players confirmed yet.">
        {(rows) =>
          rows.map((p: Data) => (
            <div className="row" key={p.id}>
              <span>
                <b>{p.name}</b>
                {p.assignment ? ' · Team ' + p.assignment : ''}
                {p.checked_in ? ' · Checked in' : ''}
                {p.contributed ? ' · Contribution recorded' : ''}
                <br />
                {p.equipment.join(', ')}
              </span>
              {owner && (
                <div className="actions">
                  <Act
                    secondary
                    onClick={() =>
                      api(path + '/roster', 'PUT', {
                        player: p.id,
                        side: p.assignment === 1 ? 2 : 1,
                      })
                    }
                  >
                    Assign team {p.assignment === 1 ? 2 : 1}
                  </Act>
                  {Number(m.price) > 0 && (
                    <Act
                      secondary
                      onClick={() =>
                        api(path + '/roster', 'PUT', { player: p.id, contributed: !p.contributed })
                      }
                    >
                      {p.contributed ? 'Clear contribution' : 'Record contribution'}
                    </Act>
                  )}
                  {Date.now() >= +new Date(m.starts) - 1800000 && (
                    <Act
                      secondary
                      onClick={() =>
                        api(path + '/roster', 'PUT', { player: p.id, checked_in: !p.checked_in })
                      }
                    >
                      Correct attendance
                    </Act>
                  )}
                </div>
              )}
            </div>
          ))
        }
      </Status>
      {m.participation === 'confirmed' && (
        <Form
          fields={[{ name: 'item', label: 'Equipment I can bring' }]}
          button="Volunteer equipment"
          submit={(d) => api(path + '/equipment', 'POST', d)}
        />
      )}
      {during && (
        <>
          <h3>Attendance</h3>
          {owner && (
            <Act
              secondary
              onClick={async () => setCode((await api(path + '/check-in', 'POST', {})).code)}
            >
              Show check-in code
            </Act>
          )}
          {code && (
            <p>
              Check-in code <b>{code}</b>
            </p>
          )}
          <Form
            fields={[{ name: 'code', label: 'On-site check-in code' }]}
            button="Check in"
            submit={(d) => api(path + '/check-in', 'POST', d)}
          />
        </>
      )}
      {+new Date(m.ends) <= Date.now() &&
        roster.data?.find((p: Data) => p.id === me?.id)?.checked_in && (
          <Form
            fields={[
              { name: 'rating', label: 'Overall experience', options: ['5', '4', '3', '2', '1'] },
              ...['Sportsmanship', 'Organisation', 'Venue quality'].map((label) => ({
                name: label.toLowerCase().replace(' ', '_'),
                label,
                options: ['5', '4', '3', '2', '1'],
              })),
              { name: 'body', label: 'Feedback', type: 'textarea' },
            ]}
            button="Save review"
            submit={async (d) => {
              await api(path + '/review', 'POST', d);
              toast('Review saved.');
            }}
          />
        )}
      {Number(m.price) > 0 && (
        <details>
          <summary>Expense calculator</summary>
          <label>
            Players splitting the estimated total of {cost(Number(m.price) * m.capacity)}
            <input
              type="number"
              min="1"
              max={m.capacity}
              value={split}
              onChange={(e) => setSplit(Math.max(1, Math.min(m.capacity, +e.target.value)))}
            />
          </label>
          <p>
            Estimated share {cost(Math.ceil((Number(m.price) * m.capacity * 100) / split) / 100)}{' '}
            each.
          </p>
        </details>
      )}
      {owner && (
        <>
          <h3>Join requests</h3>
          <Status q={requests} empty="No pending requests.">
            {(rows) =>
              rows.map((p: Data) => (
                <div className="row" key={p.user_id}>
                  {p.name}
                  {['approve', 'decline'].map((action) => (
                    <Act
                      key={action}
                      secondary
                      onClick={() => api(path + '/decision', 'POST', { action, player: p.user_id })}
                    >
                      {action}
                    </Act>
                  ))}
                </div>
              ))
            }
          </Status>
          {players.data?.length > 0 && (
            <Form
              fields={[
                {
                  name: 'player',
                  label: 'Invite a discoverable player',
                  options: players.data
                    .filter((p: Data) => p.id !== me?.id)
                    .map((p: Data) => [p.id, p.name]),
                },
              ]}
              button="Send invitation"
              submit={async (d) => {
                await api(path + '/decision', 'POST', { ...d, action: 'invite' });
                toast('Invitation processed.');
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
export function GroupManagement({ g }: { g: Data }) {
  const { me, toast } = useApp(),
    owner = g.captain === me?.id,
    path = '/groups/' + g.id,
    openings = useData(path + '/openings'),
    applications = useData(path + '/applications', owner),
    announcements = useData(path + '/announcements'),
    requests = useData(path + '/requests', owner),
    players = useData('/players?', owner);
  return (
    <section className="panel">
      {owner && (
        <details>
          <summary>Group settings and membership</summary>
          <Form
            fields={[
              {
                name: 'approval',
                label: 'Approve new members',
                type: 'checkbox',
                required: false,
                default: g.details.approval,
              },
              {
                name: 'availability',
                label: 'Typical playing times',
                required: false,
                default: g.details.availability,
              },
              {
                name: 'skill',
                label: 'Group level',
                options: ['All levels', 'Beginner', 'Intermediate', 'Advanced'],
                default: g.details.skill,
              },
            ]}
            submit={(d) => api(path + '/settings', 'PUT', d)}
          />
          {requests.data?.map((r: Data) => (
            <div className="row" key={r.id}>
              {r.name}
              {['accept', 'decline'].map((action) => (
                <Act
                  key={action}
                  onClick={() => api(path + '/requests', 'POST', { player: r.id, action })}
                >
                  {action}
                </Act>
              ))}
            </div>
          ))}
          {players.data?.length > 0 && (
            <Form
              fields={[
                {
                  name: 'player',
                  label: 'Invite a player',
                  options: players.data
                    .filter((p: Data) => !g.members.some((m: Data) => m.id === p.id))
                    .map((p: Data) => [p.id, p.name]),
                },
              ]}
              button="Send group invitation"
              submit={(d) => api(path + '/requests', 'POST', { ...d, action: 'invite' })}
            />
          )}
        </details>
      )}
      <h2>Announcements</h2>
      <Status q={announcements} empty="No announcements yet.">
        {(rows) =>
          rows.map((a: Data) => (
            <p key={a.id}>
              {a.body} <small>{when(a.created)}</small>
            </p>
          ))
        }
      </Status>
      {owner && (
        <Form
          fields={[{ name: 'body', label: 'Announcement' }]}
          button="Publish announcement"
          submit={(d) => api(path + '/announcements', 'POST', d)}
        />
      )}
      {g.kind === 'team' && (
        <>
          <h2>Player recruitment</h2>
          <Status q={openings} empty="No open positions.">
            {(rows) =>
              rows.map((o: Data) => (
                <article key={o.id}>
                  <h3>{o.position}</h3>
                  <p>
                    {o.description} · Until {when(o.expires)}
                  </p>
                  {me &&
                    !g.members.some((m: Data) => m.id === me.id) &&
                    (o.application ? (
                      <span>{o.application}</span>
                    ) : (
                      <Act onClick={() => api('/openings/' + o.id + '/apply', 'POST')}>
                        Apply for place
                      </Act>
                    ))}
                </article>
              ))
            }
          </Status>
          {owner && (
            <>
              <Form
                fields={[
                  { name: 'position', label: 'Position needed' },
                  { name: 'description', label: 'Player requirements' },
                  {
                    name: 'expires',
                    label: 'Applications close',
                    type: 'datetime-local',
                    default: localTime(new Date(Date.now() + 86400000)),
                  },
                ]}
                button="Recruit a player"
                submit={(d) =>
                  api(path + '/openings', 'POST', {
                    ...d,
                    expires: new Date(d.expires).toISOString(),
                  })
                }
              />
              {applications.data?.map((a: Data) => (
                <div className="row" key={a.opening_id + a.user_id}>
                  {a.name} · {a.position}
                  {[true, false].map((accept) => (
                    <Act
                      key={String(accept)}
                      onClick={() =>
                        api(path + '/applications', 'POST', {
                          opening: a.opening_id,
                          player: a.user_id,
                          accept,
                        })
                      }
                    >
                      {accept ? 'Accept' : 'Decline'}
                    </Act>
                  ))}
                </div>
              ))}
            </>
          )}
        </>
      )}
      {owner && g.members.length > 1 && (
        <details>
          <summary>Transfer captaincy</summary>
          <Form
            fields={[
              {
                name: 'player',
                label: 'New captain',
                options: g.members
                  .filter((m: Data) => m.id !== me?.id)
                  .map((m: Data) => [m.id, m.name]),
              },
            ]}
            button="Transfer captaincy"
            submit={async (d) => {
              if (confirm('Transfer your captain permissions?')) {
                await api(path + '/transfer', 'POST', d);
                toast('Captaincy transferred.');
              }
            }}
          />
        </details>
      )}
    </section>
  );
}
export function Messages() {
  const { me } = useApp(),
    rooms = useData('/conversations', !!me);
  return (
    <main className="wrap narrow">
      <h1>Messages</h1>
      {!me ? (
        <Link to="/login?next=/messages">Sign in to view conversations</Link>
      ) : (
        <Status q={rooms} empty="Join a game or community to start a conversation.">
          {(rows) =>
            rows.map((r: Data) => (
              <Link
                className="row"
                key={r.id}
                to={(r.kind === 'match' ? '/matches/' : '/groups/') + r.id}
              >
                {r.name}
                <span>{r.unread ? r.unread + ' unread' : 'Open chat'}</span>
              </Link>
            ))
          }
        </Status>
      )}
    </main>
  );
}
