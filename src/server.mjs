// Serwer Node do pracy lokalnej (np. w sieci punktu) i do testów.
// Logika API jest wspólna z Cloudflare Workerem — patrz src/api.mjs.
import { createServer as createHttpServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApi, json } from './api.mjs';
import { ensureSchema, nodeSqliteAdapter } from './db.mjs';
import { createEmailSender } from './email.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_PUBLIC_DIR = resolve(ROOT, 'public');
const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
]);

function toWebRequest(request) {
  const protocol = request.socket.encrypted ? 'https' : 'http';
  const url = `${protocol}://${request.headers.host || 'localhost'}${request.url}`;
  const hasBody = !['GET', 'HEAD'].includes(request.method);
  return new Request(url, {
    method: request.method,
    headers: Object.entries(request.headers).flatMap(([name, value]) => (
      Array.isArray(value) ? value.map((item) => [name, item]) : [[name, value]])),
    body: hasBody ? Readable.toWeb(request) : undefined,
    duplex: hasBody ? 'half' : undefined,
  });
}

async function sendWebResponse(response, webResponse) {
  response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers));
  response.end(Buffer.from(await webResponse.arrayBuffer()));
}

function serveStatic(request, response, publicDir) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    return sendWebResponse(response, json(400, { error: 'Nieprawidłowa ścieżka.' }));
  }
  const filePath = resolve(publicDir, pathname === '/' ? 'index.html' : pathname.slice(1));
  if (!filePath.startsWith(`${publicDir}${sep}`) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    return sendWebResponse(response, json(404, { error: 'Nie znaleziono pliku.' }));
  }
  response.writeHead(200, {
    'Content-Type': MIME_TYPES.get(extname(filePath)) ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (request.method === 'HEAD') return response.end();
  return createReadStream(filePath).pipe(response);
}

export function createAppServer({
  dbPath = process.env.VULPINE_DB_PATH || resolve(ROOT, 'data', 'vulpine.sqlite'),
  publicDir = DEFAULT_PUBLIC_DIR,
  mailSender = createEmailSender(),
  managerEmail = process.env.MANAGER_EMAIL || 'vulpescancrosa@gmail.com',
  ownerEmails = (process.env.OWNER_EMAILS || 'vulpescancrosa@gmail.com').split(','),
  // Serwer lokalny nie ma logowania: każde żądanie wykonuje się jako jedno konto
  // (domyślnie właściciel). Na Cloudflare tożsamość daje Cloudflare Access.
  // VULPINE_LOCAL_USER=- wyłącza to i wymaga logowania loginem i hasłem.
  resolveUser = async () => (process.env.VULPINE_LOCAL_USER === '-' ? null
    : { email: process.env.VULPINE_LOCAL_USER || ownerEmails[0] }),
} = {}) {
  const tlsKeyFile = process.env.TLS_KEY_FILE;
  const tlsCertFile = process.env.TLS_CERT_FILE;
  if (Boolean(tlsKeyFile) !== Boolean(tlsCertFile)) {
    throw new Error('Skonfiguruj jednocześnie TLS_KEY_FILE i TLS_CERT_FILE.');
  }
  if (dbPath !== ':memory:') mkdirSync(resolve(dbPath, '..'), { recursive: true });
  const db = nodeSqliteAdapter(new DatabaseSync(dbPath));
  const clients = new Set();
  const broadcast = (event, data) => {
    for (const client of clients) client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const api = createApi({
    db, mailSender, managerEmail, liveEvents: true, broadcast, resolveUser, ownerEmails,
  });
  const ready = ensureSchema(db).then(() => api.ensureSeeded()).then(() => api.deliverPending());

  const handler = async (request, response) => {
    try {
      await ready;
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/api/events') {
        response.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        response.write('retry: 5000\n\n');
        clients.add(response);
        const heartbeat = setInterval(() => response.write(': ping\n\n'), 20_000);
        response.on('close', () => {
          clearInterval(heartbeat);
          clients.delete(response);
        });
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        await sendWebResponse(response, await api.handle(toWebRequest(request)));
        return;
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        await sendWebResponse(response, json(405, { error: 'Metoda niedozwolona.' }));
        return;
      }
      await serveStatic(request, response, publicDir);
    } catch (error) {
      console.error(error);
      if (response.headersSent) response.destroy(error);
      else await sendWebResponse(response, json(500, { error: 'Wystąpił błąd serwera.' }));
    }
  };
  const server = tlsKeyFile
    ? createHttpsServer({ key: readFileSync(tlsKeyFile), cert: readFileSync(tlsCertFile) }, handler)
    : createHttpServer(handler);
  server.on('close', () => db.close());
  return server;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) {
  const server = createAppServer();
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '0.0.0.0';
  const scheme = process.env.TLS_KEY_FILE ? 'https' : 'http';
  server.listen(port, host, () => {
    console.log(`Vulpine Pizza działa na ${scheme}://${host}:${port}`);
    console.log(`Baza danych: ${process.env.VULPINE_DB_PATH || resolve(ROOT, 'data', 'vulpine.sqlite')}`);
    if (!process.env.TLS_KEY_FILE) console.warn('Brak TLS — udostępniaj wyłącznie w zaufanej sieci lokalnej.');
    console.warn('Serwer lokalny nie ma logowania — nie wystawiaj go do publicznego internetu.');
  });
}
