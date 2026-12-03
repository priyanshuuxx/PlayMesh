import { HomeSections } from './home';
import { Recommendations } from './preferences';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MapView, PlacePicker, validPoint } from './maps';
import 'leaflet/dist/leaflet.css';
import {
  Compass,
  LocateFixed,
  MapPin,
  Search,
  SlidersHorizontal,
  Map as MapIcon,
  List,
  Plus,
  Zap,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react';
import { useApp, useData, Status, Card, Form, fallback, type Data } from './shared';
export { MapView } from './maps';
export function LocationPage() {
  const { location, setLocation } = useApp(),
    [pin, setPin] = useState<Data | null>(null),
    nav = useNavigate(),
    [params] = useSearchParams();
  const value = pin ?? location;
  return (
    <main className="wrap narrow">
      <h1>Choose your playing area</h1>
      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          if (!validPoint(value) || !value.city?.trim()) return;
          setLocation({ ...value, lat: +value.lat, lng: +value.lng });
          nav(params.get('from') === '/profile' ? '/profile' : '/explore');
        }}
      >
        <PlacePicker value={value} onChange={setPin} />
        <button className="btn">Use this area</button>
      </form>
    </main>
  );
}
export function Discovery({ home = false, gaming = false }: { home?: boolean; gaming?: boolean }) {
  const { location } = useApp(),
    [params, setParams] = useSearchParams(),
    nav = useNavigate(),
    [show, setShow] = useState(false),
    [slide, setSlide] = useState(0),
    act = useData('/activities');
  const p = new URLSearchParams(params);
  p.set('lat', String(location.lat));
  p.set('lng', String(location.lng));
  if (gaming) p.set('category', 'Gaming');
  const q = useData('/matches?' + p, location.lat != null);
  function change(key: string, val: string) {
    const n = new URLSearchParams(params);
    if (val) n.set(key, val);
    else n.delete(key);
    if (key !== 'page') n.delete('page');
    setParams(n, { replace: true });
  }
  const slides = ['football', 'basketball', 'tennis'];
  const sport = params.get('sport') || '';
  return (
    <main className="wrap">
      {home && (
        <section
          className="hero"
          style={{
            backgroundImage:
              'linear-gradient(90deg,rgba(8,25,18,.94),rgba(9,27,18,.67) 43%,rgba(7,19,13,.03) 83%),url(/assets/images/hero/' +
              slides[slide] +
              '.jpg)',
          }}
        >
          <div>
            <span className="eyebrow">
              <span className="dash" />
              LOCAL SPORTS & GAMING
            </span>
            <h1>
              Never Play
              <br />
              <em>Alone.</em>
            </h1>
            <p>
              Find nearby games, meet your teammates,
              <br />
              and get out to play.
            </p>
            <div className="actions">
              <Link className="btn lime" to="/explore">
                <Compass />
                Explore games
              </Link>
              <Link className="btn glass" to="/host">
                <Plus />
                Host a game
              </Link>
            </div>
          </div>
          <div className="slidebuttons">
            {slides.map((s, i) => (
              <button
                key={s}
                aria-label={'Show ' + s + ' photograph'}
                aria-pressed={i === slide}
                onClick={() => setSlide(i)}
              />
            ))}
          </div>
        </section>
      )}
      {home && (
        <section className="sports">
          <div className="sectionhead">
            <h2>Browse by sport</h2>
            <Link to="/explore">
              All activities <ChevronRight />
            </Link>
          </div>
          <div className="sportsrow">
            {(act.data || []).slice(0, 8).map((a: Data) => (
              <button
                className="sport"
                key={a.id}
                onClick={() => nav('/explore?sport=' + encodeURIComponent(a.name))}
              >
                <img alt="" src={fallback(a.name)} />
                <b>{a.name}</b>
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="feed">
        <div className="sectionhead">
          <div>
            {!home && <span className="kicker">{gaming ? 'PHYSICAL GAMING' : 'DISCOVERY'}</span>}
            <h1 className={home ? 'sectiontitle' : ''}>
              {gaming ? 'Gaming Hub' : home ? 'Nearby games' : 'Explore games'}
            </h1>
            <p>
              {location.city ? 'Around ' + (location.label || location.city) + ' · ' : ''}Within{' '}
              {params.get('radius') || 10} km straight-line distance
            </p>
          </div>
          <button
            className="outline"
            onClick={() => change('view', params.get('view') === 'map' ? '' : 'map')}
          >
            {params.get('view') === 'map' ? <List /> : <MapIcon />}
            {params.get('view') === 'map' ? 'List view' : 'Map view'}
          </button>
        </div>
        <div className="toolbar">
          <label className="search">
            <Search />
            <input
              aria-label="Search games"
              placeholder="Search games, sports or venues"
              value={params.get('text') || ''}
              onChange={(e) => change('text', e.target.value)}
            />
          </label>
          <select
            aria-label="Filter by sport"
            disabled={!act.data?.length}
            value={sport}
            onChange={(e) => change('sport', e.target.value)}
          >
            <option value="">
              {act.data?.length
                ? `All ${act.data.length} ${act.data.length === 1 ? 'activity' : 'activities'}`
                : act.isPending
                  ? 'Loading activities…'
                  : act.isError
                    ? 'Activities unavailable'
                    : 'No activities available'}
            </option>
            {act.data?.map((a: Data) => (
              <option key={a.id}>{a.name}</option>
            ))}
          </select>
          <select
            aria-label="Sort games"
            value={params.get('sort') || 'soon'}
            onChange={(e) => change('sort', e.target.value)}
          >
            {[
              ['soon', 'Starting soon'],
              ['nearest', 'Nearest first'],
              ['price', 'Lowest price'],
              ['slots', 'Most open spots'],
              ['recent', 'Recently added'],
            ].map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <button className="outline" onClick={() => setShow(!show)} aria-expanded={show}>
            <SlidersHorizontal />
            Filters
          </button>
        </div>
        {show && (
          <div className="filterbox">
            <label>
              Setting
              <select
                value={params.get('category') || ''}
                onChange={(e) => change('category', e.target.value)}
              >
                <option value="">Any setting</option>
                {['Outdoor', 'Indoor', 'Gaming'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Minimum open places
              <input
                type="number"
                min={0}
                max={200}
                value={params.get('minSlots') || ''}
                onChange={(e) => change('minSlots', e.target.value)}
              />
            </label>
            <label>
              Format
              <input
                value={params.get('format') || ''}
                onChange={(e) => change('format', e.target.value)}
                placeholder="Open play, 5 vs 5…"
              />
            </label>
            <label>
              Equipment available
              <input
                value={params.get('equipment') || ''}
                onChange={(e) => change('equipment', e.target.value)}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={params.get('verified') === 'true'}
                onChange={(e) => change('verified', e.target.checked ? 'true' : '')}
              />
              Venue confirmed
            </label>
            {[
              ['radius', 'Radius (km)', 'number', 1, 15],
              ['budget', 'Max ₹ per player', 'number', 0, 100000],
              ['after', 'From', 'datetime-local'],
              ['before', 'Until', 'datetime-local'],
            ].map(([k, l, t, min, max]) => (
              <label key={k}>
                {l}
                <input
                  type={String(t)}
                  min={min}
                  max={max}
                  defaultValue={t === 'number' ? params.get(String(k)) || '' : undefined}
                  onChange={(e) =>
                    change(
                      String(k),
                      t === 'datetime-local' && e.target.value
                        ? new Date(e.target.value).toISOString()
                        : e.target.value,
                    )
                  }
                />
              </label>
            ))}
            <label>
              Level
              <select
                value={params.get('skill') || ''}
                onChange={(e) => change('skill', e.target.value)}
              >
                <option value="">Any level</option>
                {['All levels', 'Beginner', 'Intermediate', 'Advanced'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={params.get('open') === 'true'}
                onChange={(e) => change('open', e.target.checked ? 'true' : '')}
              />{' '}
              Open spots only
            </label>
          </div>
        )}
        {location.lat == null ? (
          <Link className="btn" to="/location">
            Choose your playing area
          </Link>
        ) : q.data?.length === 0 ? (
          <div className="empty">
            {params.get('view') === 'map' && <MapView rows={[]} point={location} />}
            <h3>No games match this search</h3>
            <p>Register your availability or bring players together by hosting.</p>
            <Link to="/instant">Activate Instant Play</Link> · <Link to="/host">Host a game</Link>
          </div>
        ) : (
          <Status q={q}>
            {(rows) =>
              params.get('view') === 'map' ? (
                <MapView rows={rows} point={location} />
              ) : (
                <div className="grid">
                  {rows.map((m: Data) => (
                    <Card m={m} key={m.id} />
                  ))}
                </div>
              )
            }
          </Status>
        )}
        <div className="actions">
          {Number(params.get('page') || 1) > 1 && (
            <button onClick={() => change('page', String(Number(params.get('page')) - 1))}>
              <ChevronLeft />
              Previous
            </button>
          )}
          {q.data?.length === 24 && (
            <button onClick={() => change('page', String(Number(params.get('page') || 1) + 1))}>
              Next page
              <ChevronRight />
            </button>
          )}
        </div>
      </section>
      {home && <Recommendations />}
      {home && <HomeSections />}
      {home && (
        <div className="instant-strip">
          <Zap />
          <div>
            <h2>Ready to play now?</h2>
            <p>Set your availability and find compatible players nearby.</p>
          </div>
          <Link className="btn lime" to="/instant">
            Instant Play
          </Link>
        </div>
      )}
    </main>
  );
}
