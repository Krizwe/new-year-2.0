import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('./index.html', import.meta.url));

export function createApp(checkDatabase: () => Promise<void>) {
  return createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }

    const path = request.url?.split('?')[0];
    if (path === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
      return;
    }

    if (path === '/api/health') {
      let available = true;
      try {
        await checkDatabase();
      } catch {
        available = false;
      }
      response.writeHead(available ? 200 : 503, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      }).end(JSON.stringify({ database: available ? 'ok' : 'unavailable' }));
      return;
    }

    response.writeHead(404).end();
  });
}
