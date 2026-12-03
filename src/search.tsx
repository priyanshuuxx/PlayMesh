import { useSearchParams, Link } from 'react-router-dom';
import { useData, useApp, Status, Card, type Data } from './shared';
export function SearchPage() {
  const [params, setParams] = useSearchParams(),
    term = params.get('q') || '',
    { location } = useApp();
  const q = useData(
    '/search?' +
      new URLSearchParams({ q: term, lat: String(location.lat), lng: String(location.lng) }),
    !!term.trim() && location.lat != null,
  );
  return (
    <main className="wrap">
      <h1>Search PlayMesh</h1>
      <label>
        Games, sports, players, teams, venues and communities
        <input
          value={term}
          maxLength={80}
          onChange={(e) =>
            setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })
          }
        />
      </label>
      {!!term.trim() && (
        <Status q={q}>
          {(d) => (
            <>
              {Object.values(d).every((a) => Array.isArray(a) && !a.length) && (
                <div className="empty">No matches for this search.</div>
              )}
              {d.games.length > 0 && (
                <section>
                  <h2>Games</h2>
                  <div className="grid">
                    {d.games.map((m: Data) => (
                      <Card key={m.id} m={m} />
                    ))}
                  </div>
                </section>
              )}
              {['sports', 'venues', 'groups', 'players']
                .filter((k) => d[k].length)
                .map((k) => (
                  <section key={k} className="panel">
                    <h2>{k === 'groups' ? 'Teams and communities' : k}</h2>
                    {d[k].map((r: Data) => (
                      <Link
                        key={r.id || r.name}
                        className="row"
                        to={
                          k === 'sports'
                            ? '/explore?sport=' + encodeURIComponent(r.name)
                            : k === 'players'
                              ? '/players?q=' + encodeURIComponent(r.name)
                              : '/' + k + '/' + r.id
                        }
                      >
                        {r.name}
                        <span>{r.city || r.category}</span>
                      </Link>
                    ))}
                  </section>
                ))}
            </>
          )}
        </Status>
      )}
    </main>
  );
}
