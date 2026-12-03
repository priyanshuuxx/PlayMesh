import type { Express, Request, Response } from 'express';
import type { Server } from 'socket.io';
import { authenticate } from './security.js';
import { query } from './db.js';
export function realtime(app: Express, io: Server) {
  // The socket event only invalidates cached data. Each following HTTP read checks current permissions.
  io.on('connection', (socket) => {
    const uid = (socket.request as Request).user?.id;
    if (uid) socket.join('user:' + uid);
  });
  app.set('announce', async (room: string) => {
    const users = await query(
      "SELECT user_id FROM participants WHERE match_id=$1 AND status<>'cancelled' UNION SELECT host_id FROM matches WHERE id=$1",
      [room],
    );
    for (const u of users) if (u.user_id) io.to('user:' + u.user_id).emit('refresh');
    io.to('match:' + room).emit('changed');
  });
}
