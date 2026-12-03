import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { z } from 'zod';
import { realtime } from './realtime.js';
import { app } from './app.js';
import { authenticate } from './security.js';
import { canChat } from './community.js';
import { migrate } from './db.js';
import { sweep } from './making.js';
await migrate();
const http = createServer(app),
  io = new Server(http, { maxHttpBufferSize: 12000 });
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
  const vite = await createServer({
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
}
http.listen(Number(process.env.PORT || 4173), '127.0.0.1', () =>
  console.log('PlayMesh listening at http://127.0.0.1:' + (process.env.PORT || 4173)),
);
