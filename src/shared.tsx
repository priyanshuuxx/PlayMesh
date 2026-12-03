import { createContext, useContext, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery, QueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { CalendarDays, MapPin, Users, Clock3 } from 'lucide-react';
export type Data = Record<string, any>;
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 15000 } },
});
export let token = '';
export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || undefined;
export const mediaUrl = (path?: string) =>
  path?.startsWith('/uploads/') && API_BASE ? API_BASE + path : path || '';
export const needsMediaCredentials = (path?: string) => Boolean(API_BASE && path?.startsWith('/uploads/'));
export function setToken(t: string) {
  token = t;
}
let refreshing: Promise<boolean> | undefined;
export function refresh() {
  return (refreshing ??= (async () => {
    try {
      const r = await fetch(API_BASE + '/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      token = r.ok ? (await r.json()).token : '';
      return !!token;
    } finally {
      refreshing = undefined;
    }
  })());
}
export async function api(
  path: string,
  method = 'GET',
  body?: unknown,
  retry = true,
): Promise<any> {
  const form = body instanceof FormData;
  let r: Response;
  try {
    r = await fetch(API_BASE + '/api' + path, {
      method,
      credentials: 'include',
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(!form && body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? (form ? body : JSON.stringify(body)) : undefined,
    });
  } catch {
    throw Error('Cannot reach PlayMesh right now. The free backend may be waking up; please retry shortly.');
  }
  if (r.status === 401 && retry && token && !path.startsWith('/auth') && (await refresh()))
    return api(path, method, body, false);
  let d: any;
  try {
    d = await r.json();
  } catch {
    throw Error(
      r.status === 502 || r.status === 503 || r.status === 504
        ? 'PlayMesh is starting after a period of inactivity. Please retry in a moment.'
        : 'PlayMesh returned an unexpected response. Please retry shortly.',
    );
  }
  if (!r.ok) throw Error(d.error || 'Request failed.');
  return d;
}
export const useData = (path: string, enabled = true) =>
  useQuery({ queryKey: [path], queryFn: () => api(path), enabled });
export const Ctx = createContext<{
  me: Data | null;
  location: Data;
  setLocation: (l: Data) => void;
  toast: (s: string) => void;
  signIn: (s: string) => Promise<void>;
  signOut: () => Promise<void>;
}>({} as any);
export const useApp = () => useContext(Ctx);
export const when = (s: string) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(s));
export const cost = (p: unknown) => (Number(p) ? '₹' + Number(p).toLocaleString('en-IN') : 'Free');
export function fallback(sport: string) {
  const key = sport.toLowerCase().replaceAll(' ', '-');
  return (
    '/assets/images/sports/' +
    ([
      'football',
      'cricket',
      'badminton',
      'basketball',
      'tennis',
      'volleyball',
      'table-tennis',
      'chess',
      'pool',
      'bowling',
      'squash',
    ].includes(key)
      ? key
      : key.includes('cricket')
        ? 'cricket'
        : ['snooker'].includes(key)
          ? 'pool'
          : 'console') +
    '.jpg'
  );
}
export function Price({ m }: { m: Data }) {
  return (
    <strong>
      {m.details?.pricePending ? 'Price pending' : cost(m.price)}
      {Number(m.price) > 0 && <small> / player</small>}
    </strong>
  );
}
export function Card({ m }: { m: Data }) {
  const slots = Math.max(0, m.capacity - m.players - m.reserved);
  return (
    <Link to={'/matches/' + m.id} className="card">
      <div className="cardphoto">
        <img
          loading="lazy"
          src={mediaUrl(m.image || fallback(m.sport))}
          crossOrigin={needsMediaCredentials(m.image) ? 'use-credentials' : undefined}
          alt={m.image ? m.venue : m.sport + ' category photograph'}
        />
        <span className="sporttag">{m.sport}</span>
        {!m.image && <small>Illustrative</small>}
      </div>
      <div className="cardbody">
        <div className="cardtop">
          <span className={'availability ' + (slots <= 2 ? 'urgent' : '')}>
            {!['confirmed', 'recruiting'].includes(m.status)
              ? String(m.status).replace(/^./, (c) => c.toUpperCase())
              : slots === 0
                ? 'Full · Waitlist open'
                : slots + ' spots left'}
          </span>
          <span>{m.skill}</span>
        </div>
        <h3>{m.title}</h3>
        <p>
          <MapPin />
          {m.venue}
          {m.distance !== undefined
            ? ' · ' + Number(m.distance).toFixed(1) + ' km straight-line'
            : ''}
        </p>
        <p>
          <CalendarDays />
          {when(m.starts)}
        </p>
        <p>
          <Clock3 />
          {Math.round((+new Date(m.ends) - +new Date(m.starts)) / 60000)} min ·{' '}
          {m.details.equipment || 'Ask organiser about equipment'}
        </p>
        <footer>
          <span>
            <Users />
            {m.players}/{m.capacity} players
          </span>
          <Price m={m} />
        </footer>
      </div>
    </Link>
  );
}
export function Status({
  q,
  children,
  empty = 'No results yet.',
}: {
  q: any;
  children: (d: any) => ReactNode;
  empty?: string;
}) {
  if (q.isPending)
    return (
      <div className="skeleton" role="status">
        Loading…
      </div>
    );
  if (q.isError)
    return (
      <div className="notice" role="alert">
        {q.error.message} <button onClick={() => q.refetch()}>Retry</button>
      </div>
    );
  if (Array.isArray(q.data) && !q.data.length) return <div className="empty">{empty}</div>;
  return <>{children(q.data)}</>;
}
export function Guard({ children }: { children: ReactNode }) {
  const { me } = useApp(),
    l = useLocation();
  return me ? (
    <>{children}</>
  ) : (
    <div className="panel narrow">
      <h2>Sign in to play</h2>
      <p>Your account keeps your games, groups and messages together.</p>
      <Link className="btn" to={'/login?next=' + encodeURIComponent(l.pathname + l.search)}>
        Sign in
      </Link>
    </div>
  );
}
export type Field = {
  name: string;
  label: string;
  type?: string;
  options?: (string | [string, string])[];
  default?: any;
  required?: boolean;
  min?: number | string;
  max?: number | string;
  step?: string;
  onSelect?: (value: string) => void;
};
export function Form({
  fields,
  submit,
  button = 'Save',
  children,
}: {
  fields: Field[];
  submit: (d: Data) => Promise<unknown>;
  button?: string;
  children?: ReactNode;
}) {
  const {
    register,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<Data>();
  const [error, setError] = useState('');
  return (
    <form
      className="fields"
      onSubmit={handleSubmit(async (data) => {
        setError('');
        try {
          await submit(data);
          await cache.invalidateQueries();
        } catch (e) {
          setError((e as Error).message);
        }
      })}
    >
      {fields.map((f) => (
        <label key={f.name} className={f.type === 'checkbox' ? 'check' : ''}>
          {f.type !== 'checkbox' && f.label}
          {f.options ? (
            <select
              {...register(f.name, { onChange: (e) => f.onSelect?.(e.target.value) })}
              defaultValue={f.default}
              required={f.required !== false}
            >
              {f.options.map((o) => {
                const [v, l] = Array.isArray(o) ? o : [o, o];
                return (
                  <option key={v} value={v}>
                    {l}
                  </option>
                );
              })}
            </select>
          ) : f.type === 'textarea' ? (
            <textarea
              {...register(f.name)}
              defaultValue={f.default}
              required={f.required !== false}
            />
          ) : (
            <input
              {...register(f.name)}
              type={f.type || 'text'}
              defaultValue={f.type === 'checkbox' ? undefined : f.default}
              defaultChecked={f.type === 'checkbox' ? !!f.default : undefined}
              required={f.required !== false}
              min={f.min}
              max={f.max}
              step={f.step}
            />
          )}{' '}
          {f.type === 'checkbox' && f.label}
        </label>
      ))}
      {children}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn" disabled={isSubmitting}>
        {isSubmitting ? 'Saving…' : button}
      </button>
    </form>
  );
}
export function Act({
  children,
  onClick,
  secondary = false,
}: {
  children: ReactNode;
  onClick: () => Promise<unknown>;
  secondary?: boolean;
}) {
  const [busy, set] = useState(false),
    { toast } = useApp();
  return (
    <button
      disabled={busy}
      className={secondary ? 'btn secondary' : 'btn'}
      onClick={async () => {
        set(true);
        try {
          await onClick();
          await cache.invalidateQueries();
        } catch (e) {
          toast((e as Error).message);
        } finally {
          set(false);
        }
      }}
    >
      {children}
    </button>
  );
}
