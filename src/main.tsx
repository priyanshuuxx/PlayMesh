import { io } from 'socket.io-client';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link, NavLink, useLocation } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  MapPin,
  ChevronDown,
  Bell,
  UserRound,
  Menu,
  Activity,
  Compass,
  PlusSquare,
  CalendarDays,
  House,
  X,
} from 'lucide-react';
import {
  Ctx,
  api,
  useData,
  cache,
  setToken,
  token,
  refresh,
  SOCKET_URL,
  type Data,
} from './shared';
import { Discovery, LocationPage } from './discovery';
import { Detail, MyGames, Host } from './games';
import { Instant, Directory, Group, Venue, VenueNew } from './social';
import { Admin, Assistant, Auth, Profile, Notices } from './account';
import { PlayAnything } from './preferences';
import { Challenges } from './challenges';
import { SearchPage } from './search';
import { Owner } from './owner';
import { Messages } from './management';
import { BrowserNotices } from './browser-notices';
import './style.css';
function Brand() {
  return (
    <Link className="brand" to="/" aria-label="PlayMesh home">
      <i>
        <Activity strokeWidth={3} />
      </i>
      playmesh<span>.</span>
    </Link>
  );
}
function Shell() {
  const [ready, setReady] = useState(false),
    [signed, setSigned] = useState(false),
    [menu, setMenu] = useState(false),
    [message, toast] = useState(''),
    route = useLocation();
  const [selected, setSelected] = useState<Data>(() => {
    try {
      return JSON.parse(localStorage.getItem('pm-location') || 'null') || {};
    } catch {
      return {};
    }
  });
  const places = useData('/locations?q='),
    self = useData('/me', signed);
  useEffect(() => {
    api('/auth/state')
      .then((state) => (state.session ? refresh() : false))
      .then((ok) => {
        setSigned(ok);
        setReady(true);
      })
      .catch(() => setReady(true));
  }, []);
  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [route.pathname]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => toast(''), 5000);
    return () => clearTimeout(timer);
  }, [message]);
  const location = selected.lat != null ? selected : places.data?.[0] || {};
  const me = signed ? self.data || null : null;
  useEffect(() => {
    if (!signed) return;
    const socket = io(SOCKET_URL, {
      auth: (callback) => callback({ token }),
      reconnection: true,
      reconnectionDelayMax: 10000,
    });
    const update = () => {
      for (const key of ['/notifications', '/my-games', '/matches', '/conversations'])
        cache.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(key) });
    };
    socket.on('refresh', update);
    return () => {
      socket.disconnect();
    };
  }, [signed]);
  const signIn = async (s: string) => {
    setToken(s);
    setSigned(true);
    await cache.fetchQuery({ queryKey: ['/me'], queryFn: () => api('/me'), staleTime: 0 });
  };
  const signOut = async () => {
    await api('/auth/logout', 'POST');
    setToken('');
    setSigned(false);
    cache.clear();
  };
  return (
    <Ctx.Provider
      value={{
        me,
        location,
        setLocation: (l) => {
          setSelected(l);
          localStorage.setItem('pm-location', JSON.stringify(l));
        },
        toast,
        signIn,
        signOut,
      }}
    >
      <BrowserNotices me={me} />
      <header>
        <div className="navwrap">
          <Brand />
          <div className="divider" />
          <Link className="place" to="/location">
            <MapPin />
            {location.city || 'Choose area'}
            <ChevronDown />
          </Link>
          <nav>
            {[
              ['/explore', 'Explore'],
              ['/teams', 'Teams'],
              ['/venues', 'Venues'],
              ['/gaming', 'Gaming Hub'],
            ].map(([p, l]) => (
              <NavLink key={p} to={p}>
                {l}
              </NavLink>
            ))}
          </nav>
          <div className="navend">
            <Link className="iconbutton" to="/notifications" aria-label="Notifications">
              <Bell />
            </Link>
            <Link className="login" to={me ? '/profile' : '/login'}>
              <UserRound />
              {me ? me.name : 'Sign in'}
            </Link>
            <button
              className="iconbutton"
              aria-label="More navigation"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </div>
        {menu && (
          <div className="drop">
            {[
              ['/instant', 'Instant Play'],
              ['/play-anything', 'Play Anything'],
              ['/search', 'Search all PlayMesh'],
              ['/challenges', 'Team challenges'],
              ['/host', 'Host a game'],
              ['/my-games', 'My games'],
              ['/saved', 'Saved games'],
              ['/messages', 'Messages'],
              ['/communities', 'Communities'],
              ['/players', 'Player discovery'],
              ['/assistant', 'PlayMesh Assistant'],
              ['/teams', 'Teams'],
              ['/venues', 'Venues'],
              ['/gaming', 'Gaming Hub'],
              ...(me?.role === 'owner' ? [['/owner', 'Venue management']] : []),
              ...(me?.role === 'admin' ? [['/admin', 'Administration']] : []),
            ].map(([p, l]) => (
              <Link onClick={() => setMenu(false)} key={p} to={p}>
                {l}
              </Link>
            ))}
          </div>
        )}
      </header>
      {!ready || (signed && self.isPending) ? (
        <main className="wrap skeleton">Loading PlayMesh…</main>
      ) : (
        <Routes>
          <Route path="/" element={<Discovery home />} />
          <Route path="/explore" element={<Discovery />} />
          <Route path="/gaming" element={<Discovery gaming />} />
          <Route path="/location" element={<LocationPage />} />
          <Route path="/matches/:id" element={<Detail />} />
          <Route path="/matches/:id/edit" element={<Host />} />
          <Route path="/host" element={<Host />} />
          <Route path="/my-games" element={<MyGames />} />
          <Route path="/history" element={<MyGames history />} />
          <Route path="/saved" element={<MyGames saved />} />
          <Route path="/play-anything" element={<PlayAnything />} />
          <Route path="/instant" element={<Instant />} />
          <Route path="/teams" element={<Directory key="teams" kind="team" />} />
          <Route path="/communities" element={<Directory key="communities" kind="community" />} />
          <Route path="/players" element={<Directory key="players" kind="player" />} />
          <Route path="/venues" element={<Directory key="venues" kind="venue" />} />
          <Route path="/venues/new" element={<VenueNew />} />
          <Route path="/venues/:id" element={<Venue />} />
          <Route path="/groups/:id" element={<Group />} />
          <Route path="/notifications" element={<Notices />} />
          <Route path="/challenges" element={<Challenges />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/assistant" element={<Assistant />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/owner" element={<Owner />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/profile" element={<Profile />} />
          {['register', 'login', 'forgot', 'reset', 'verify'].map((m) => (
            <Route key={m} path={'/' + m} element={<Auth mode={m} />} />
          ))}
          {['about', 'privacy', 'guidelines'].map((m) => (
            <Route
              key={m}
              path={'/' + m}
              element={
                <main className="wrap narrow">
                  <h1>
                    {
                      {
                        about: 'About PlayMesh',
                        privacy: 'Privacy',
                        guidelines: 'Community guidelines',
                      }[m]
                    }
                  </h1>
                  <p>
                    {
                      {
                        about:
                          'Discover. Connect. Compete. PlayMesh connects adults with nearby sports and in-person gaming sessions.',
                        privacy:
                          'Public game and venue locations are visible to guests. Player discovery is opt-in. Your playing area stays in this browser unless you publish an intent. Signed-in users can edit their profile, block players and delete their account.',
                        guidelines:
                          'Join only if you are 18 or older. Meet at a public venue, disclose costs before play, respect other players and report misleading listings. A reservation records participation. Confirm expenses directly with the organiser.',
                      }[m]
                    }
                  </p>
                </main>
              }
            />
          ))}
          <Route
            path="*"
            element={
              <main className="wrap">
                <h1>Page not found</h1>
                <Link to="/explore">Explore games</Link>
              </main>
            }
          />
        </Routes>
      )}
      <footer className="sitefoot">
        <Brand />
        <div>
          <Link to="/about">About</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/guidelines">Community guidelines</Link>
        </div>
        <Demo />
      </footer>
      <div className="bottomnav">
        {[
          [House, '/', 'Home'],
          [Compass, '/explore', 'Explore'],
          [PlusSquare, '/host', 'Host'],
          [CalendarDays, '/my-games', 'My games'],
          [UserRound, '/profile', 'Profile'],
        ].map(([Icon, p, l]: any) => (
          <NavLink end key={p} to={p}>
            <Icon />
            {l}
          </NavLink>
        ))}
      </div>
      {message && (
        <div className="toast" role="status">
          {message}
          <button aria-label="Dismiss" onClick={() => toast('')}>
            <X />
          </button>
        </div>
      )}
    </Ctx.Provider>
  );
}
function Demo() {
  const q = useData('/info');
  return q.data?.demo ? (
    <small className="demotag">Development data · Fictional listings</small>
  ) : null;
}
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <QueryClientProvider client={cache}>
      <Shell />
    </QueryClientProvider>
  </BrowserRouter>,
);
