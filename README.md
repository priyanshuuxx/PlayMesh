# playmesh.

**Never Play Alone.** PlayMesh helps adults find nearby people and places for physical sports and in-person gaming. A player picks a playing area, compares distance, time, price and open places, then reserves a place or explicitly joins a waitlist.

## Run locally

Use Node 24, npm, PostgreSQL with PostGIS, and a private `.env` based on `.env.example`. From the repository root, prepare a fresh checkout once:

```sh
npm ci
npm run prisma:generate
cp .env.example .env
# Set DATABASE_URL to the local PlayMesh database before continuing.
brew services start postgresql@18
npm run migrate
# Optional: add fictional Indore demo listings.
npm run seed
```

For each normal run, open a terminal in the repository and execute:

```sh
npm run dev
```

This starts the Express API and Vite frontend together on `http://127.0.0.1:4173`. The server applies any pending migrations before listening. The local PostgreSQL service must be running; Homebrew keeps it independent of the terminal window. If it has been stopped, start it with `brew services start postgresql@18`.

Check database and PostGIS readiness with:

```sh
curl --fail http://127.0.0.1:4173/api/health
```

Stop the app with **Ctrl+C in the terminal running `npm run dev`**. PlayMesh closes its sockets, Vite watcher, and database pool on shutdown. To stop PostgreSQL separately when you no longer need the app, run `brew services stop postgresql@18`; this does not stop PostgreSQL 16 on port 5432.

If the app reports that port 4173 is in use, check the owner with `lsof -nP -iTCP:4173 -sTCP:LISTEN`. Stop a PlayMesh instance from its own terminal with Ctrl+C. Do not terminate an unrecognized process. To use another free port, run `PORT=4174 npm run dev` and open `http://127.0.0.1:4174`.

The production entry point serves the compiled API and static client.

For the Vercel + Render + Neon + Upstash deployment setup and its free-tier limits, see [DEPLOYMENT.md](DEPLOYMENT.md).

```sh
npm run build
npm start
```

PlayMesh requires PostgreSQL 16 or later with PostGIS 3.4 or later. Database schema changes are applied from `migrations/` at startup. Configure `DATABASE_URL` before running the app. Back up the database before applying schema changes.

### Demo accounts

Seeding creates adult player, venue-owner and administrator accounts, fictional Indore venues, paid and free activities, a full session, a waiting player, teams, challenges, recruitment, weekly games and a completed game. The generated sign-in details are in `.local/demo-login.txt`, readable by your local account. You can supply your own `DEMO_PASSWORD` before the first seed. Repeat seeding preserves existing games. Games have real timestamps and age out.

Run `npm run seed -- --clear` to remove demo records. This explicitly removes seeded games and their associated participation. Run the seed again for fresh dates. For an empty deployment, run migrations and add categories through an administrator or load the catalogue with the clear command. Keep credentials, uploads and database files out of version control.

### Separate PostgreSQL and Redis

Install PostgreSQL 18 and PostGIS 3.7 (or compatible PostgreSQL 16 with PostGIS 3.4+) with Homebrew. Start PostgreSQL on port 5434 if another service uses the default port. Create the `playmesh` role and database, then enable PostGIS as a local PostgreSQL administrator with `CREATE EXTENSION postgis`. Copy `.env.example` to `.env`, set a private password in `DATABASE_URL`, then run `npm run migrate` and `npm run dev`. Demo data is optional and only added by `npm run seed`. The Compose profile is separate and uses port 5433.

| Environment setting | Use |
|---|---|
| PORT, APP_ORIGIN | HTTP listener and origin used in verification and reset emails |
| DATABASE_URL | PostgreSQL connection string. Required for all app processes. |
| PG_ADMIN_URL | Optional local administrator connection used by the isolated integration test runner to create a temporary database. |
| REDIS_URL | Redis catalogue cache and BullMQ scheduling |
| JWT_SECRET | Shared signing secret for multi-process use. Local development creates a private random secret when omitted |
| COOKIE_SECURE | Set true when serving through HTTPS. Local loopback HTTP defaults to false |
| SMTP_URL, MAIL_FROM | Optional SMTP delivery for account verification and password recovery |
| GEMINI_API_KEY, GEMINI_MODEL | Optional Gemini access and model choice |
| UPLOAD_DIR | Local image storage, defaulting to .local/uploads |
| VITE_API_URL, VITE_SOCKET_URL | Optional public frontend origins; keep VITE_API_URL blank when using the Vercel API rewrites. |
| CORS_ORIGINS | Comma-separated, exact browser origins allowed to call the server. |
| COOKIE_SAME_SITE, COOKIE_PARTITIONED | Cookie policy; the provided Vercel rewrites keep browser API requests same-origin. |
| WORKER_MODE | Set to `embedded` to run the BullMQ worker within the web process when Redis is configured. |
| DEMO_PASSWORD | Optional initial seed account password |

## Application workflows

- **Discovery.** Browse as a guest, search across games and groups, select a city or map point, and filter by radius, time, price, skill, setting, equipment, format and remaining places. Map labels use straight-line distance. New City Mode prioritises welcoming activities. Play Anything searches across activities during a time window.
- **Hosting.** Create drafts, private games, designated sessions, direct or approval-based participation, recurring weekly occurrences, prices and equipment requirements. Organisers can account for people attending without app accounts. Important edits invite participants to reconfirm. Players can save games and share a public link.
- **Participation.** Reserve, waitlist, accept an offer, leave, volunteer equipment, chat, check in, review an attended game record a final score and view attendance and match history. Organisers can record contributions, adjust teams and correct attendance.
- **Matchmaking.** Instant Play supports immediate or scheduled availability, budget, radius, level, equipment, preferred venue and partner or group format. Compatible intents can produce private proposals. Players confirm individually. The venue owner can confirm a free session after all players agree. A published paid session carries its explicitly listed contribution.
- **Teams and communities.** Create or join a group, request membership, invite discoverable players, publish announcements, recruit for positions and transfer captaincy. Team captains can publish open or direct challenges, accept, decline, reschedule with the other captain, record results and give feedback.
- **Venue owners.** Register venues and cafés, maintain facility details, manage photo galleries, publish available sessions and reduced prices, and view confirmed participation.
- **Moderation.** Report a listing, block a player, review photographs and listings, verify venues, suspend accounts, manage categories and inspect administrative audit records.
- **Notifications.** Players can opt into browser alerts while the app is open and set quiet hours in their local time. In-app updates remain available during quiet hours.
- **Assistant.** A bounded Gemini tool call can search application data, check a schedule, estimate costs, find local teams or aggregate demand, and prepare an availability request, invitation or team challenge. Explicit confirmation invokes the same permission and capacity checks as a direct action.

## Architecture and engineering decisions

React, TypeScript, React Router, TanStack Query, React Hook Form, Tailwind, Leaflet and Socket.IO provide the browser application. Express owns authentication, validation and mutations. Prisma provides the external database catalogue model. Parameterised SQL handles PostGIS queries, permissions, transactions and row locking. Numbered SQL migrations are the database source of truth.

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : authenticates
    USERS ||--o{ MATCHES : hosts
    ACTIVITIES ||--o{ MATCHES : classifies
    VENUES ||--o{ MATCHES : hosts
    VENUES ||--o{ VENUE_SLOTS : publishes
    MATCHES ||--o{ PARTICIPANTS : reserves
    USERS ||--o{ PARTICIPANTS : joins
    USERS ||--o{ INTENTS : expresses
    MATCHES ||--o{ INTENTS : proposed_for
    GROUPS ||--o{ MEMBERS : includes
    USERS ||--o{ MEMBERS : belongs
    GROUPS ||--o{ CHALLENGES : issues
    MATCHES ||--o{ MESSAGES : contains
    GROUPS ||--o{ MESSAGES : contains
    USERS ||--o{ NOTIFICATIONS : receives
    USERS ||--o{ ASSISTANT_HISTORY : approves
```

### Concurrency and recovery

Joining locks the match and the requesting player inside a PostgreSQL transaction. The match lock serializes seat allocation. The user lock permits schedule-conflict checks across different matches. A composite primary key enforces one participation record per user and game. Capacity includes organiser-declared existing players, confirmed accounts and unexpired offers. An explicit waitlist request creates a waiting record when capacity runs out.

Cancellation in worker mode writes a transactional outbox entry. The dispatcher uses its UUID as the BullMQ job ID. The replacement job locks the match, expires outdated offers, prioritises its waitlist and offers available places to compatible opt-in players. An offer reserves capacity for ten minutes. Embedded mode runs the same replacement service in process. Periodic maintenance handles reminders, expirations and saved-search alerts.

### Deterministic matching and consent

The formation service checks common activity, format, skill, travel radius to a candidate venue, overlapping availability, equipment rules and blocked-user relationships. It orders candidates deterministically and creates a proposal in the same transaction that claims the intents. Proposed prices remain pending until the venue confirms the free session. Scores and team balance use self-reported preferences. Merging requires compatible public schedules, known participants and affirmative votes from everyone affected. The transfer and closure of the superseded game are atomic.

### Authentication and privacy

Passwords use salted scrypt. Access tokens are short-lived. Refresh tokens rotate on use, travel in an HttpOnly cookie and are stored as digests. Media requests have a separately scoped HttpOnly cookie. Reset tokens expire and are consumed transactionally. Private chat reads and writes require current membership. Public discovery exposes venues deliberately published by organisers. Opt-in player listings omit precise player coordinates. Venue verification and attendance record specific platform actions.

### Assistant execution

The server sends conversation context and a finite list of tool declarations to Gemini. It validates the chosen tool and its parameters, resolves the user from the session and executes application queries. Search results contain database IDs. Approval endpoints re-read the signed-in user’s stored proposal, validate its ownership and execute it against current state. Missing provider configuration returns an actionable message while ordinary discovery continues to work.

## Migrations and API reference

The migrations in `migrations/` cover the core domain, owner operations, participation approvals, unread messages, uploads and subscriptions, challenges, moderation, background job outbox, hosting requirements, merge decisions, group geography, membership requests and multi-category feedback. Each migration is recorded on successful completion. The API reference lists registered endpoints and representative requests in [API.md](API.md).

## Testing

```sh
npm run lint
npm run build
npm run unit
npm test
npm run e2e
npm run qa:up
npm run test:postgres
npm run test:worker
npm run qa:down
```

The browser suite uses locally installed Chrome and a separate seeded database. The PostgreSQL suite creates and drops a uniquely named QA database, and the worker check uses a separate Redis logical database. See [VERIFICATION.md](VERIFICATION.md) for measured results and limits.

## Photography and remaining limitations

The local library includes 29 licensed photographs. The [image manifest](public/assets/image-manifest.json) records the photographer, source page, licence, dimensions and intended use for each asset. Listing fallbacks are labelled illustrative. Uploads are validated by decoding, processed through Sharp, stripped of EXIF and stored with generated filenames and thumbnails.

Maps use Leaflet with attributed OpenStreetMap raster tiles. Chrome sends the app origin with tile requests and respects the provider’s cache headers. City and locality search uses Photon on explicit submission. Pin selection and device location use reverse lookup. If a service is unavailable, existing venue addresses and manual input remain available while the app server is running. No map account, API key or subscription is required. For a private Photon instance, set `PHOTON_URL` in the server environment to its base URL and restart PlayMesh. Device location requires browser permission and localhost or HTTPS. Reported GPS accuracy depends on the device. Nearby filters use PostGIS straight-line distance. Follow the directions link for a route. [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/) · [Photon service terms](https://github.com/komoot/photon#photon)  SMTP and live Gemini require locally configured credentials. Real-money payments and route-time estimation are outside the product scope. Future work includes integration with venue inventory providers and broader assistive-technology testing.
