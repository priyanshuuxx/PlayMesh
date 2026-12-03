import { createServer } from 'node:net';
import { once } from 'node:events';

export async function localMailbox() {
  const messages: string[] = [];
  const server = createServer((socket) => {
    let buffer = '',
      data = false,
      body: string[] = [];
    socket.setEncoding('utf8');
    socket.write('220 local.test ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let boundary: number;
      while ((boundary = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (data) {
          if (line !== '.') {
            body.push(line);
            continue;
          }
          messages.push(body.join('\n'));
          body = [];
          data = false;
          socket.write('250 Accepted\r\n');
          continue;
        }
        if (line.startsWith('DATA')) {
          data = true;
          socket.write('354 Send message\r\n');
        } else if (line === 'QUIT') socket.end('221 Goodbye\r\n');
        else socket.write('250 local.test\r\n');
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Local mailbox did not bind.');
  return {
    url: 'smtp://127.0.0.1:' + address.port,
    messages,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
