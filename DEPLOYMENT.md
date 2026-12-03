# PlayMesh deployment guide

This repository is prepared for a Vercel static frontend, a Render Node web service, Neon PostgreSQL with PostGIS, and optional Upstash Redis. The Vercel rewrites proxy `/api/*` and `/uploads/*` to the separate Render service while keeping browser requests on the Vercel origin. That preserves the existing HttpOnly refresh and media cookies without storing JWTs in browser storage. Socket.IO connects directly to Render using the public `VITE_SOCKET_URL` value and the existing short-lived bearer token.

No deployment, account changes, or Git push has been performed as part of this preparation.

## Repository settings

The repository is a single npm project at its root (`.`). Use Node 24 and npm. The committed platform files are `vercel.json` and `render.yaml`.

### Vercel frontend

1. In Vercel, import the PlayMesh GitHub repository as a **new project**. Do not select the CodeArena project.
2. Set the Root Directory to `.` and the framework preset to **Vite**.
3. Set Node.js to 24 in Project Settings → General → Node.js Version.
4. Use these build settings (also encoded in `vercel.json`):

   - Install: `npm ci && npm run prisma:generate`
   - Build: `npm run build`
   - Output directory: `dist`

5. In Project Settings → Environment Variables, add `VITE_SOCKET_URL` for Production with the Render service origin, for example `https://playmesh-api-priyanshuuxx.onrender.com`. This value is public and contains no credential.
6. Leave `VITE_API_URL` unset or empty. The Vercel rewrites send the API and image requests to Render. Do not put `GEMINI_API_KEY`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, SMTP credentials, or any other backend secret in Vercel `VITE_*` variables.
7. The SPA fallback in `vercel.json` serves `index.html` for client routes and page refreshes. The API and upload rewrites precede that fallback.

The Render service name in `render.yaml` is `playmesh-api-priyanshuuxx`, so the rewrite and CSP host are prepared for `https://playmesh-api-priyanshuuxx.onrender.com`. If Render assigns a different public hostname, update both Render host destinations and the matching host in the Content-Security-Policy value in `vercel.json`, then rebuild the Vercel project. Vercel's static rewrite destinations are not runtime environment-variable substitutions.

Vercel preview deployments use different origins. Add any preview origin that should access the API to Render's `CORS_ORIGINS`; production should use the stable production Vercel domain.

### Render backend

1. In Render, create a **new Blueprint/service** from the PlayMesh repository and its `render.yaml`. Do not edit or reuse CodeArena's service.
2. Confirm the web service is on the **Free** plan, Root Directory is `.`, and Auto Deploy is disabled until you choose to enable it.
3. The blueprint uses:

   - Build: `npm ci && npm run prisma:generate && npm run build`
   - Start: `npm run start`
   - Health check: `/api/health`
   - Node: `24.22.1`
   - Host: `0.0.0.0`; Render supplies `PORT`

4. Add these environment values in the new PlayMesh service only. Render marks secret values in its dashboard; do not paste them into chat or commit them.

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon pooled PostgreSQL URL with TLS required (`sslmode=require`) |
   | `REDIS_URL` | Upstash TLS Redis URL beginning `rediss://`; optional if using synchronous in-process maintenance |
   | `JWT_SECRET` | Keep the Blueprint generated value; if creating manually, use a cryptographically random secret of at least 32 bytes |
   | `APP_ORIGIN` | Exact production Vercel origin, e.g. `https://playmesh.vercel.app`, no trailing slash |
   | `CORS_ORIGINS` | Comma-separated exact origins: production Vercel origin and, if you will open the Render-hosted fallback UI, its Render origin |
   | `COOKIE_SECURE` | `true` |
   | `COOKIE_SAME_SITE` | `strict` (the configured Vercel rewrite makes browser API requests same-origin) |
   | `COOKIE_PARTITIONED` | `false` |
   | `TRUST_PROXY` | `true` |
   | `WORKER_MODE` | `embedded` when `REDIS_URL` is configured |
   | `GEMINI_API_KEY` | Your existing Gemini key, entered only in Render's backend environment settings |
   | `GEMINI_MODEL` | Optional; defaults to `gemini-3.5-flash-lite` |
   | `SMTP_URL`, `MAIL_FROM` | Optional; see the email limitation below |

`PORT`, `HOST`, and `NODE_ENV` are provided by the Blueprint/Render runtime. Do not set a fixed production port. On startup the server applies numbered SQL migrations, including `CREATE EXTENSION IF NOT EXISTS postgis`, before listening. `/api/health` checks the database and PostGIS extension.

### Neon PostgreSQL and PostGIS

1. Create a new Neon project dedicated to PlayMesh. Do not use or change any CodeArena database.
2. Choose a region close to the Render service. Copy the pooled connection string from Neon and set it as Render `DATABASE_URL`. Keep the host, database, user, password, and query parameters intact; the URL must require TLS (`sslmode=require`). Never put this URL in Vercel.
3. In Neon SQL Editor, run:

   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```

4. The first Render start applies all files in `migrations/`. Do not manually run only part of the application schema. Existing local data is not copied automatically; use a separately reviewed `pg_dump`/restore process if migrating records.
5. Optional fictional Indore demo listings can be added by running `npm run seed` from a trusted local checkout with the Neon URL in a private local `.env`. Do not run `npm run seed -- --clear` on a database containing real data.

Neon's current Free plan includes 100 compute-unit-hours and 1 GB storage per project, 5 GB public transfer per month, and suspends compute after five minutes idle. Check usage in the Neon console; when a quota is exhausted, database access can stop until the next period.

### Upstash Redis and background jobs

1. Create a separate Upstash Redis database for PlayMesh in a region close to Render.
2. Copy its TLS/`rediss://` connection string into Render `REDIS_URL`; do not use a REST URL/token in this variable.
3. Keep `WORKER_MODE=embedded`. Render's Free plan does not offer free background-worker services, so the Blueprint starts the BullMQ worker inside PlayMesh's single web process. If Redis is omitted, the existing in-process fallback continues maintenance synchronously.

Upstash's current Free Redis allowance is 500,000 commands per month, 250 MB of data and 10 GB bandwidth. BullMQ needs a Redis-compatible TCP connection. Verify the worker smoke test after configuration before depending on waitlist replacement or periodic jobs; free hosting sleep/restarts can delay scheduled work. The free Render service must stay at one instance because this project uses one Socket.IO server and the embedded worker.

## Security and optional integrations

- API requests and private `/uploads/*` images go through Vercel same-origin rewrites. Keep the existing secure HttpOnly cookies enabled; do not replace them with localStorage tokens. Socket.IO is the only browser connection configured directly to Render and carries the short-lived bearer token via the Socket.IO auth handshake.
- Render accepts only exact `APP_ORIGIN`/`CORS_ORIGINS` values. Update the list if the Vercel production domain changes. Preview origins are not wildcarded.
- Gemini is called by the backend only. Put `GEMINI_API_KEY` in Render; never prefix it with `VITE_`.
- SMTP-based account email is optional in the current code. Render Free blocks outbound SMTP ports 25, 465 and 587, so verification and password-reset email cannot be relied on through typical SMTP on this plan. Reliable email needs an HTTPS email API integration or a host that permits the chosen mail transport.
- User-uploaded photos currently live on the Render filesystem. `UPLOAD_DIR=/tmp/playmesh-uploads` is temporary; Render Free files are lost on restart, redeploy, or spin-down. The upload endpoint can work during an active instance, but uploaded images are not durable. Cloudinary currently offers a free plan without a card and supports authenticated assets, but PlayMesh does not yet integrate an object-storage adapter. Before accepting real user uploads, add and test private, signed Cloudinary storage/delivery (or another persistent object store) and keep its secret on Render. Do not treat public unsigned image URLs as a substitute for the existing access checks.
- Render Free web services spin down after 15 minutes without inbound traffic and can take about a minute to start again. The project surfaces retry-friendly messages for unavailable/cold API responses and Socket.IO reconnects, but interactive chat and periodic jobs are unavailable while the service sleeps. Free instances also have ephemeral storage and limited monthly shared instance hours.
- Render describes Free instances as suitable for testing and hobby projects, not production. The included instance hours are shared by the workspace, and Render states outbound bandwidth beyond its included amount can be billed. Monitor usage and do not treat the Free plan as a guaranteed zero-cost production service.
- Vercel Hobby is free but intended for personal, non-commercial use. Confirm that PlayMesh's public use fits Vercel's current terms before using the Hobby plan. Usage caps may pause features until reset. Gemini, Neon, Upstash, Cloudinary and hosting free limits can change; recheck each dashboard before launch.

## Local preparation checks

From the project root:

```sh
npm ci
npm run prisma:generate
npm run lint
npm run unit
npm test
npm run e2e
npm run build
```

The integration and browser suites require isolated local PostgreSQL/PostGIS fixtures; the worker test additionally requires the isolated QA Redis service. Do not point test scripts at a production database. Local commands do not deploy anything.

## Post-deploy checklist

1. Visit the Vercel production URL and refresh `/explore`, `/location`, `/login`, and a match-detail route directly.
2. Open `https://<render-host>/api/health`; confirm `status: ok` and a PostGIS version. Also test `/api/health` via the Vercel URL to verify rewrites.
3. Register a test account, sign in, reload the page, and sign out. Confirm refresh and media cookies appear as Secure, HttpOnly, host-only cookies scoped to the Vercel host.
4. Test discovery, map tiles and OSM attribution, creating/joining a game, and Socket.IO notifications/messages in two sessions.
5. Test Gemini after setting its Render secret. Test uploads only after persistent object storage integration; the current local upload path is ephemeral on Render Free.
6. Check Render logs, Neon usage, Upstash usage and Vercel deployment headers. Never share logs containing request data or secret environment values.
