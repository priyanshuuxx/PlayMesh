import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useApp, useData, when, cost, Status, type Data } from './shared';
const sections: Record<string, string> = {
  soon: 'Starting soon',
  free: 'Free activities',
  urgent: 'Players needed',
  gaming: 'Gaming cafés',
  sessions: 'Venue sessions',
  challenges: 'Team challenges',
};
export function HomeSections() {
  const { location } = useApp(),
    [section, setSection] = useState('soon'),
    q = useData('/home?lat=' + location.lat + '&lng=' + location.lng, location.lat != null);
  return (
    <section className="feed">
      <h2>More ways to play</h2>
      <div className="actions">
        {Object.entries(sections).map(([key, label]) => (
          <button
            className={key === section ? 'btn' : 'outline'}
            aria-pressed={key === section}
            key={key}
            onClick={() => setSection(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <Status q={q}>
        {(d) => (
          <div className="panel">
            {!d[section].length ? (
              <p>No nearby listings in this section.</p>
            ) : (
              d[section].map((m: Data) => (
                <Link
                  key={m.id}
                  className="row"
                  to={
                    section === 'challenges'
                      ? '/challenges'
                      : section === 'gaming'
                        ? '/venues/' + m.venue_id
                        : '/matches/' + m.id
                  }
                >
                  <span>
                    {m.title} · {m.venue}
                  </span>
                  <span>
                    {when(m.starts)} · {cost(m.price)}
                  </span>
                </Link>
              ))
            )}
          </div>
        )}
      </Status>
      <Link to="/play-anything">Find something to play across all activities</Link>
    </section>
  );
}
