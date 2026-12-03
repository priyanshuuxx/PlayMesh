import { MapView, directions, validPoint } from './maps';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp, useData, Act, Form, api, when, cost, Status, type Data } from './shared';
export function Challenges() {
  const { me, location } = useApp(),
    [radius, setRadius] = useState(15),
    q = useData(
      '/challenges' +
        (validPoint(location)
          ? '?lat=' + location.lat + '&lng=' + location.lng + '&radius=' + radius
          : ''),
    ),
    teams = useData('/groups?kind=team'),
    games = useData('/my-games', !!me),
    [creating, setCreate] = useState(false),
    [map, setMap] = useState(false),
    mine = (teams.data || []).filter((g: Data) => g.captain === me?.id),
    owned = (games.data || []).filter(
      (m: Data) => m.host_id === me?.id && m.status === 'recruiting',
    );
  return (
    <main className="wrap">
      <div className="sectionhead">
        <h1>Team challenges</h1>
        {mine.length > 0 && (
          <button className="btn" onClick={() => setCreate(!creating)}>
            New challenge
          </button>
        )}
      </div>
      {validPoint(location) && (
        <label>
          Challenge radius (km)
          <input
            type="number"
            min="1"
            max="15"
            value={radius}
            onChange={(e) => setRadius(Math.min(15, Math.max(1, +e.target.value)))}
          />
        </label>
      )}
      <button className="outline" onClick={() => setMap(!map)}>
        {map ? 'Hide challenge map' : 'Show challenge map'}
      </button>
      {map && (
        <MapView
          point={location.lat != null ? location : q.data?.[0] || {}}
          rows={(q.data || []).map((c: Data) => ({ ...c, href: '/matches/' + c.match_id }))}
        />
      )}
      {!mine.length && (
        <p>
          <Link to="/teams">Create or manage a team</Link> to organise a challenge.
        </p>
      )}
      {creating &&
        (owned.length ? (
          <div className="panel">
            <Form
              fields={[
                {
                  name: 'source',
                  label: 'Your team',
                  options: mine.map((g: Data) => [g.id, g.name]),
                },
                {
                  name: 'match_id',
                  label: 'Your public game',
                  options: owned.map((m: Data) => [m.id, m.title]),
                },
                {
                  name: 'directed_to',
                  label: 'Opponent',
                  options: [
                    ['', 'Open challenge'],
                    ...(teams.data || [])
                      .filter((g: Data) => g.captain !== me?.id)
                      .map((g: Data) => [g.id, g.name]),
                  ],
                },
                { name: 'category', label: 'Type', options: ['Friendly', 'Competitive'] },
                {
                  name: 'teamSize',
                  label: 'Players per team',
                  type: 'number',
                  min: 1,
                  max: 100,
                  default: 5,
                },
              ]}
              button="Publish challenge"
              submit={async (d) => {
                await api('/challenges', 'POST', { ...d, directed_to: d.directed_to || null });
                setCreate(false);
              }}
            />
          </div>
        ) : (
          <Link to="/host">Host a new game for this challenge</Link>
        ))}
      <Status q={q} empty="No team challenges published yet.">
        {(rows) => (
          <div className="grid">
            {rows.map((c: Data) => {
              const own = mine.find((g: Data) =>
                  [c.source, c.target, c.directed_to].includes(g.id),
                ),
                eligible = mine.filter(
                  (g: Data) =>
                    g.sport === c.sport &&
                    g.id !== c.source &&
                    (!c.directed_to || c.directed_to === g.id),
                ),
                manage = (action: string, d: Data = {}) =>
                  api('/challenges/' + c.id + '/manage', 'POST', { action, ...d });
              return (
                <article className="panel" key={c.id}>
                  <span className="kicker">
                    {c.details.category || 'Friendly'} · {c.status}
                  </span>
                  <h2>
                    {c.team} vs {c.opponent || 'open opponent'}
                  </h2>
                  <Link to={'/matches/' + c.match_id}>{c.title}</Link>
                  <p>
                    {c.venue} · {when(c.starts)}{' '}
                    {c.distance_km != null && (
                      <>· {Number(c.distance_km).toFixed(1)} km straight-line </>
                    )}
                    · <a href={directions(c)}>Route directions</a>
                  </p>
                  <p>
                    {c.details.teamSize || Math.floor(c.capacity / 2)} per side ·{' '}
                    {cost(Number(c.price) * (c.details.teamSize || Math.floor(c.capacity / 2)))} per
                    team
                  </p>
                  {c.result && <p>Result · {c.result}</p>}
                  {c.status === 'open' && eligible.length > 0 && (
                    <Form
                      fields={[
                        {
                          name: 'team',
                          label: 'Accept as',
                          options: eligible.map((g: Data) => [g.id, g.name]),
                        },
                      ]}
                      button="Accept challenge"
                      submit={(d) => api('/challenges/' + c.id + '/accept', 'POST', d)}
                    />
                  )}
                  {own &&
                    +new Date(c.starts) > Date.now() &&
                    ['open', 'accepted'].includes(c.status) && (
                      <Act
                        secondary
                        onClick={async () => {
                          if (confirm('Close this challenge?'))
                            await manage(
                              own.id === c.directed_to && c.status === 'open' ? 'reject' : 'cancel',
                            );
                        }}
                      >
                        Close challenge
                      </Act>
                    )}
                  {own &&
                    c.status === 'accepted' &&
                    (+new Date(c.starts) > Date.now() ? (
                      <details>
                        <summary>Reschedule</summary>
                        <Form
                          fields={[
                            { name: 'starts', label: 'Proposed time', type: 'datetime-local' },
                          ]}
                          button="Propose time"
                          submit={(d) =>
                            manage('reschedule', { starts: new Date(d.starts).toISOString() })
                          }
                        />
                        {c.proposed_start && (
                          <p>
                            Proposed {when(c.proposed_start)}{' '}
                            {own.id !== c.proposer && (
                              <Act onClick={() => manage('confirm-time')}>Approve time</Act>
                            )}
                          </p>
                        )}
                      </details>
                    ) : (
                      +new Date(c.ends) <= Date.now() && (
                        <>
                          <Form
                            fields={[
                              { name: 'text', label: 'Sportsmanship feedback' },
                              {
                                name: 'rating',
                                label: 'Rating',
                                options: ['5', '4', '3', '2', '1'],
                              },
                            ]}
                            button="Submit feedback"
                            submit={(d) => manage('feedback', d)}
                          />
                          {own.id === c.source && (
                            <Form
                              fields={[{ name: 'text', label: 'Score or result' }]}
                              button="Save result"
                              submit={(d) => manage('result', d)}
                            />
                          )}
                        </>
                      )
                    ))}{' '}
                </article>
              );
            })}
          </div>
        )}
      </Status>
    </main>
  );
}
