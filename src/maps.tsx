import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { api, type Data } from './shared';
export function validPoint(p: Data) {
  return (
    p.lat !== '' &&
    p.lng !== '' &&
    p.lat != null &&
    p.lng != null &&
    Number.isFinite(+p.lat) &&
    Number.isFinite(+p.lng) &&
    Math.abs(+p.lat) <= 90 &&
    Math.abs(+p.lng) <= 180
  );
}
export const directions = (point: Data) =>
  'https://www.openstreetmap.org/directions?to=' + encodeURIComponent(point.lat + ',' + point.lng);
const attribution =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const pinIcon = L.divIcon({
  className: 'playing-pin',
  html: '<span></span>',
  iconSize: [24, 32],
  iconAnchor: [12, 30],
});
const empty: Data[] = [];
export function MapView({
  rows = empty,
  point,
  pick,
}: {
  rows?: Data[];
  point: Data;
  pick?: (lat: number, lng: number) => void;
}) {
  const node = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    initial = useRef(point),
    action = useRef(pick),
    pin = useRef<L.Marker | null>(null);
  action.current = pick;
  const [state, setState] = useState('loading'),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!node.current) return;
    const p = initial.current;
    const m = L.map(node.current, { worldCopyJump: true }).setView(
      validPoint(p) ? [+p.lat, +p.lng] : [20, 0],
      validPoint(p) ? 13 : 2,
    );
    map.current = m;
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution,
      referrerPolicy: 'strict-origin-when-cross-origin',
      updateWhenIdle: true,
    });
    let failed = false;
    tiles
      .on('loading', () => {
        failed = false;
        setState('loading');
      })
      .on('tileerror', () => {
        failed = true;
        setState('error');
      })
      .on('load', () => setState(failed ? 'error' : 'ready'))
      .addTo(m);
    m.on('click', (e) => action.current?.(e.latlng.lat, e.latlng.wrap().lng));
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(node.current);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
      pin.current = null;
    };
  }, [retry]);
  useEffect(() => {
    const m = map.current;
    if (!m || !validPoint(point)) return;
    const pos: L.LatLngTuple = [+point.lat, +point.lng];
    if (!m.getCenter().equals(pos, 0.000001)) m.setView(pos, Math.max(m.getZoom(), 12));
    if (!pick) return;
    if (!pin.current) {
      pin.current = L.marker(pos, {
        icon: pinIcon,
        draggable: true,
        title: 'Selected location. Drag to move.',
      }).addTo(m);
      pin.current.on('dragend', () => {
        const p = pin.current!.getLatLng().wrap();
        action.current?.(p.lat, p.lng);
      });
    } else pin.current.setLatLng(pos);
  }, [point.lat, point.lng, !!pick, retry]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const markers = L.layerGroup().addTo(m);
    for (const r of rows.filter(validPoint)) {
      const link = document.createElement('a');
      link.textContent = r.title || r.name;
      link.href = r.href || (r.title ? '/matches/' : '/venues/') + r.id;
      L.circleMarker([+r.lat, +r.lng], { radius: 8, color: '#166534', fillOpacity: 1 })
        .addTo(markers)
        .bindPopup(link);
    }
    return () => {
      markers.remove();
    };
  }, [rows, retry]);
  return (
    <div>
      <div className="map" ref={node} aria-label="Interactive map" />
      <div role="status">
        {state === 'loading' ? (
          'Loading map…'
        ) : state === 'error' ? (
          <>
            Map imagery is unavailable. Use search or coordinates.{' '}
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              Retry map
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
export function PlacePicker({
  value,
  onChange,
  cityLabel = 'Area name',
  cityRequired = true,
}: {
  value: Data;
  onChange: (p: Data) => void;
  cityLabel?: string;
  cityRequired?: boolean;
}) {
  const [term, setTerm] = useState(''),
    [cityDraft, setCityDraft] = useState(value.city || ''),
    [results, setResults] = useState<Data[]>([]),
    [status, setStatus] = useState('');
  const serial = useRef(0),
    changedCoord = useRef(false);
  useEffect(() => setCityDraft(value.city || ''), [value.city]);
  useEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  function commit(p: Data) {
    serial.current++;
    setStatus('');
    onChange(p);
    setResults([]);
  }
  async function choose(lat: number, lng: number, accuracy?: number) {
    setResults([]);
    const id = ++serial.current;
    const point = { lat: +lat.toFixed(6), lng: +lng.toFixed(6), city: '', label: '' };
    onChange(point);
    setStatus('Looking up area name…');
    try {
      const info = await api('/places/reverse?lat=' + point.lat + '&lng=' + point.lng);
      if (id !== serial.current) return;
      onChange({ ...point, ...info });
      setStatus(
        (accuracy ? 'Device accuracy about ' + Math.ceil(accuracy) + ' m. ' : '') +
          (info.city ? '' : 'Enter an area name for this point.'),
      );
    } catch {
      if (id === serial.current) setStatus('Area lookup unavailable. Enter the name manually.');
    }
  }
  async function search() {
    const id = ++serial.current;
    setStatus('Searching…');
    setResults([]);
    try {
      const d = await api('/places/search?q=' + encodeURIComponent(term.trim()));
      if (id !== serial.current) return;
      setResults(d.places);
      setStatus(
        d.offline
          ? 'Online lookup unavailable. Showing matching local listings.'
          : d.places.length
            ? 'Choose a search result.'
            : 'No matching place. Select a point or enter coordinates.',
      );
    } catch {
      if (id === serial.current)
        setStatus('Search unavailable. Select a point or enter coordinates.');
    }
  }
  function locate() {
    const id = ++serial.current;
    if (!navigator.geolocation) {
      setStatus('Device location is unavailable. Search or select a point.');
      return;
    }
    setStatus('Waiting for device location…');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (id === serial.current)
          void choose(p.coords.latitude, p.coords.longitude, p.coords.accuracy);
      },
      (e) => {
        if (id === serial.current)
          setStatus(
            (e.code === 1
              ? 'Location permission denied.'
              : e.code === 3
                ? 'Location request timed out.'
                : 'Location unavailable.') + ' Search or select a point.',
          );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }
  return (
    <div className="place-picker">
      <label>
        Search city or locality
        <input
          value={term}
          onChange={(e) => {
            serial.current++;
            setTerm(e.target.value);
            setResults([]);
            setStatus('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (term.trim().length >= 2) void search();
            }
          }}
        />
      </label>
      <div className="actions">
        <button
          className="outline"
          type="button"
          disabled={term.trim().length < 2}
          onClick={search}
        >
          Search places
        </button>
        <button className="outline" type="button" onClick={locate}>
          Use current location
        </button>
      </div>
      {results.map((r, i) => (
        <button
          type="button"
          className="row"
          key={i}
          onClick={() => {
            commit(r);
            setStatus('Location selected.');
          }}
        >
          {r.label}
        </button>
      ))}
      <p>Click the map or drag the pin. Area lookup uses approximate coordinates.</p>
      <MapView point={value} pick={choose} />
      <small>
        Place search ©{' '}
        <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> via Photon
      </small>
      <p role="status">{status}</p>
      <label>
        {cityLabel}
        <input
          required={cityRequired}
          value={cityDraft}
          onChange={(e) => {
            setCityDraft(e.target.value);
            commit({ ...value, city: e.target.value, label: e.target.value });
          }}
          onBlur={(e) => onChange({ ...value, city: e.target.value, label: e.target.value })}
        />
      </label>
      {value.label && value.label !== value.city && <p>{value.label}</p>}
      {(['lat', 'lng'] as const).map((k) => (
        <label key={k}>
          {k === 'lat' ? 'Latitude' : 'Longitude'}
          <input
            required
            type="number"
            step="any"
            min={k === 'lat' ? -90 : -180}
            max={k === 'lat' ? 90 : 180}
            value={value[k] ?? ''}
            onChange={(e) => {
              changedCoord.current = true;
              commit({ ...value, [k]: e.target.value });
            }}
            onBlur={() => {
              changedCoord.current = false;
            }}
          />
        </label>
      ))}
    </div>
  );
}

export function LocationPreview({ place }: { place: Data }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <div className="actions">
        <button type="button" className="outline" onClick={() => setShow(!show)}>
          {show ? 'Hide map' : 'Show location on map'}
        </button>
        <a href={directions(place)} target="_blank" rel="noreferrer">
          Route directions
        </a>
      </div>
      {show && <MapView point={place} rows={[place]} />}
    </div>
  );
}
