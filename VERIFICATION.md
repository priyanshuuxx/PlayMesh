# Local verification

Latest verification: 3 December 2026. The application was checked locally with Node.js 24.18.0, PostgreSQL 18.7, PostGIS 3.7.0, and Chrome. No deployment or remote repository operations were performed.

| Check | Result |
|---|---|
| ESLint | `npm run lint` passed. |
| TypeScript and production build | `npm run build` passed, including client and server compilation. |
| Unit tests | `npm run unit`: 1 test passed. |
| PostgreSQL/PostGIS integration | `npm test`: 22 tests passed against an isolated temporary database; the runner removed that database afterward. |
| Browser journeys | `npm run e2e`: 12 tests passed against a separate seeded test database using the Express/Vite development middleware. |
| Responsive discovery | Browser tests passed at 360, 390, 768, 1024 and 1440 pixels; the 360-pixel homepage had no horizontal overflow. |
| Route smoke | Chrome rendered a visible main region for all 35 declared routes, with no uncaught JavaScript errors. |
| Live dev and production render | Chrome visibly rendered the homepage and 10 demo game cards on both servers. Both `/api/health` endpoints returned 200 with PostGIS 3.7.0. Neither page had console, runtime or local HTTP errors. Production CSP remained strict; the dev CSP permits Vite's React-refresh bootstrap only in development. |

## Blank-screen regression

Express Helmet applied `script-src 'self'` before Vite served its development HTML. That policy blocked Vite's inline React-refresh preamble, so `@vitejs/plugin-react` stopped before React mounted the page. Development now allows that bootstrap through a development-only CSP rule; production does not allow inline scripts. A Playwright regression test checks the development CSP, the visible homepage heading, the favicon response and browser console errors. A separate journey verifies the homepage after account registration, when the browser has an authenticated session.

The same browser run exposed that harmless `GET /api/auth/state` requests were counted against the 30-per-minute auth mutation limiter. That read-only endpoint is exempt; login, refresh, registration and other auth requests remain limited. The full browser suite passed after this change.

## Data, location and assistant coverage

PostgreSQL integration tests exercise authentication, owner permissions, match participation and waitlists, matchmaking, chat, photo access, team challenges, feedback, consented assistant tools, geospatial distance and radius queries, and provider-failure fallbacks. Browser flows cover venue registration, photo upload, paid sessions, location selection, map markers, zoom, directions, discovery maps, Gaming Hub and challenges. The browser map suite simulates tile refusal to verify the manual-location fallback. A separate local map check recorded successful OpenStreetMap tile responses with the application referrer and provider cache headers.

The local Gemini key was verified without printing it. A live check on an isolated PostgreSQL database confirmed `gemini-3.5-flash-lite` tool calling, match search, proposal persistence, rejection without approval, and activation after explicit approval. The old `gemini-2.5-flash` default returned 404 although the key was accepted; `gemini-3.8-flash` returned 503 during this check. The default and `.env.example` now use the successfully verified `gemini-3.5-flash-lite`. The temporary test database was removed. SMTP delivery still requires a local provider configuration.

The background replacement worker was tested with an isolated harness because `npm run test:worker` is configured for PostgreSQL on port 5433 and Redis on port 6380. The isolated run used a temporary database on the local PostgreSQL 18 port 5434 and a volatile Redis process bound to loopback. Two outbox events produced one replacement offer; the temporary database and Redis process were cleaned up. Docker services were not touched.

## npm vulnerability findings

The live registry audit originally reported 25 vulnerable package entries (7 high, 18 moderate, 0 critical). These are affected package nodes in dependency chains, not 25 unrelated root causes. The repository currently lists every package under `dependencies`, so npm labels even test and CLI tooling as production dependencies. Source usage shows that Jest and its globbing chain are only used by `npm run unit`; the Prisma CLI is used by `npm run prisma:generate`. `@prisma/client` is used at runtime, but it is separate from the affected Prisma CLI configuration chain.

| Chain | Actual PlayMesh exposure | Action |
|---|---|---|
| `socket.io-client@4.8.4` → `engine.io-client@6.6.8` → nested `ws@8.21.3` (3 high entries) | PlayMesh imports the Socket.IO client in browser code. The vulnerable `ws` copy is its Node transport; the browser build uses the browser transport. A Node process connecting to a hostile WebSocket peer could still hit the `ws` memory-exhaustion issue. | Added a root `ws@^8.23.1` pin and npm `$ws` override. All Socket.IO server and client branches now resolve `ws@8.23.1`; Socket.IO remains at 4.8.4. This removed the three `ws`-chain entries. The upstream fix is in `ws@8.23.0+` ([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)). |
| `prisma@6.19.3` → `@prisma/config@6.19.3` → `deepmerge-ts@7.1.5` and `effect@3.21.0` (4 high entries in npm's chain count) | The `deepmerge-ts` issue requires cyclic JavaScript object graphs; the `effect` issue requires a crafted string reaching a multi-span `Schema.TemplateLiteral`. Neither package is imported by PlayMesh request handlers. They are in the local Prisma CLI/config path, where inputs come from developer-authored project configuration. This is a local tooling risk, not a demonstrated remote API path. | Left Prisma 6 and its pinned transitive versions unchanged. The npm fix proposes Prisma 7.10.1, a major upgrade. `deepmerge-ts` is fixed in 8.0.0 ([advisory](https://github.com/advisories/GHSA-ggr8-5vv4-36mx)); `effect` is fixed in 3.22.1, but Prisma pins 3.21.0 ([advisory](https://github.com/Effect-TS/effect/security/advisories/GHSA-7589-6fvf-x4pw)). No cross-version overrides were forced. |
| Jest, `glob`, `minimatch`, and `test-exclude` chain (18 moderate entries) | These are test-runner dependencies, not imported by application source. Jest uses the repository's fixed `**/tests/*.spec.cjs` pattern. The flagged glob/minimatch cases require attacker-controlled patterns or rely on timeout/cancellation behavior; PlayMesh does not accept user patterns through an app route. Installed examples include `glob@13.0.7`, `glob@10.5.0`, `minimatch@10.2.6`, and `minimatch@9.0.9`. | No override or downgrade applied. The audit offers Jest 30.4.2, lower than the installed 30.5.2, and newer glob/minimatch majors would cross the consumers' declared ranges. Review again when Jest publishes compatible patched dependencies. See [glob's abort advisory](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [glob's ignore-pattern advisory](https://github.com/advisories/GHSA-qxr8-q827-836c), and [minimatch's pattern-amplification advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249). |

After the `ws` fix, the live registry audit reports 22 package entries (4 high, 18 moderate, 0 critical). No Prisma major upgrade, Jest downgrade, or Socket.IO version change was made. Re-run `npm audit` when the upstream Prisma and Jest dependency ranges are updated.

The live PlayMesh database contains only the approved fictional Indore demo seed. The original PGlite files and backups remain untouched. Integration and browser suites use isolated temporary databases.
