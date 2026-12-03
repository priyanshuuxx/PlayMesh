import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { z } from 'zod';
import { realtime } from './realtime.js';
import { app } from './app.js';
import { authenticate } from './security.js';
import { canChat } from './community.js';
import { close as closeDatabase, migrate } from './db.js';
import { sweep } from './making.js';
import { closeCache } from './cache.js';
import type { ViteDevServer } from 'vite';
import { allowsWebOrigin } from './origins.js';
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PlayMesh cannot start: PORT must be an integer between 1 and 65535.');
  process.exit(1);
}
try {
  await migrate();
} catch (error) {
  console.error(
    'PlayMesh could not initialize PostgreSQL or apply migrations. Check DATABASE_URL, ensure PostgreSQL is running, and confirm PostGIS is enabled. The original error follows.',
  );
  console.error(error);
  await closeDatabase().catch((closeError) => console.error('Database shutdown failed:', closeError));
  process.exit(1);
}
const http = createServer(app),
  io = new Server(http, {
    maxHttpBufferSize: 12000,
    cors: {
      origin: (origin, callback) => callback(null, Boolean(origin && allowsWebOrigin(origin))),
      credentials: true,
    },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      callback(null, !origin || allowsWebOrigin(origin));
    },
  });
let vite: ViteDevServer | undefined;
let closeWorker: (() => Promise<void>) | undefined;
app.set('io', io);
io.use(async (socket, next) => {
  const req = socket.request as express.Request;
  req.headers.authorization = 'Bearer ' + socket.handshake.auth.token;
  await authenticate(req, {} as express.Response, () => {});
  if (!req.user) return next(new Error('Sign in required'));
  next();
});
realtime(app, io);
io.on('connection', (socket) => {
  socket.on('room', async (input) => {
    try {
      const v = z.object({ kind: z.enum(['match', 'group']), id: z.uuid() }).parse(input);
      const r = socket.request as express.Request;
      r.user = undefined;
      await authenticate(r, {} as express.Response, () => {});
      if (!r.user) return socket.disconnect(true);
      await canChat(v.kind, v.id, (r.user as { id: string }).id);
      for (const room of socket.rooms)
        if (room !== socket.id && !room.startsWith('user:')) await socket.leave(room);
      await socket.join(v.kind + ':' + v.id);
    } catch {
      socket.emit('denied');
    }
  });
});
if (process.env.NODE_ENV === 'development') {
  const { createServer } = await import('vite');
  vite = await createServer({
    server: { middlewareMode: true, hmr: { server: http } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static('dist'));
  app.get('/{*path}', (_, res) => res.sendFile(path.resolve('dist/index.html')));
}
if (!process.env.REDIS_URL) {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await sweep();
    } catch (e) {
      console.error('Maintenance failed', e);
    } finally {
      busy = false;
    }
  }, 30000).unref();
} else if (process.env.WORKER_MODE === 'embedded') {
  try {
    const { startWorker } = await import('./worker.js');
    closeWorker = await startWorker({ migrateFirst: false });
  } catch (error) {
    console.error('PlayMesh could not start its embedded Redis worker. Check REDIS_URL and Redis availability.');
    console.error(error);
    await closeDatabase().catch((closeError) => console.error('Database shutdown failed:', closeError));
    process.exit(1);
  }
}
let shuttingDown = false;
async function shutdown(signal?: NodeJS.Signals, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (signal) console.log(`Received ${signal}; shutting down PlayMesh.`);
  const results = await Promise.allSettled([
    new Promise<void>((resolve) => io.close(() => resolve())),
    ...(vite ? [vite.close()] : []),
    ...(closeWorker ? [closeWorker()] : []),
  ]);
  try {
    await closeDatabase();
  } catch (error) {
    results.push({ status: 'rejected', reason: error });
  }
  for (const result of results)
    if (result.status === 'rejected') console.error('PlayMesh shutdown failed:', result.reason);
  try {
    await closeCache();
  } catch (error) {
    console.error('PlayMesh cache shutdown failed:', error);
  }
  process.exitCode = results.some((result) => result.status === 'rejected') ? 1 : exitCode;
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGHUP', () => void shutdown('SIGHUP'));
http.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `PlayMesh cannot listen on ${host}:${port}: the port is already in use. Check its owner with: lsof -nP -iTCP:${port} -sTCP:LISTEN. Stop a prior PlayMesh run with Ctrl+C in its original terminal; do not terminate an unrecognized process. You can choose another port with PORT=4174 npm run dev.`,
    );
  } else {
  console.error(`PlayMesh HTTP server failed on ${host}:${port}:`, error);
  }
  void shutdown(undefined, 1);
});
http.listen(port, host, () => console.log(`PlayMesh listening on ${host}:${port}`));
