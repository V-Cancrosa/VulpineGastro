// Cloudflare Worker: pliki z public/ serwuje Workers Static Assets, a /api/* obsługuje
// ten sam moduł API co serwer Node, z bazą D1 (binding DB).
// Logowanie zapewnia Cloudflare Access ustawiony przed tą domeną (patrz README).
import { createApi, json } from './api.mjs';
import { d1Adapter, ensureSchema } from './db.mjs';

let schemaReady = null;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (url.pathname === '/api/events') {
      // Brak stałego połączenia (SSE) w Workerze — aplikacja odświeża dane cyklicznie.
      return json(404, { error: 'Podgląd na żywo jest realizowany przez odświeżanie.' });
    }
    const db = d1Adapter(env.DB);
    schemaReady ??= ensureSchema(db).catch((error) => {
      schemaReady = null;
      throw error;
    });
    await schemaReady;
    const api = createApi({
      db,
      mailSender: null,
      managerEmail: env.MANAGER_EMAIL || 'vulpescancrosa@gmail.com',
      liveEvents: false,
    });
    return api.handle(request);
  },
};
