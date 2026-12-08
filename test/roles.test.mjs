import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../src/server.mjs';
import { createAccessVerifier } from '../src/auth.mjs';

const OWNER = 'wlasciciel@example.com';

async function startServer(t) {
  const directory = mkdtempSync(join(tmpdir(), 'vulpine-roles-'));
  const server = createAppServer({
    dbPath: join(directory, 'test.sqlite'),
    ownerEmails: [OWNER],
    // W testach tożsamość podaje nagłówek; brak nagłówka = brak logowania.
    resolveUser: async (request) => {
      const email = request.headers.get('x-test-user');
      return email ? { email } : null;
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, user, init = {}) => fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': user } : {}), ...init.headers },
  });
}

function card(locationId) {
  return {
    id: `${locationId}:2026-11-18`, locationId, workDate: '2026-11-18', status: 'open', closedAt: null,
    previousCash: 0, countedCash: null, cashVerifiedBy: '', workers: [], fuel: [], purchases: [],
    doughBatches: [], sales: [], ownerCash: [],
  };
}

test('bez logowania i bez roli API odmawia dostępu', async (t) => {
  const api = await startServer(t);
  assert.equal((await api('/api/config')).status, 401);
  const noRole = await api('/api/config', 'obcy@example.com');
  assert.equal(noRole.status, 403);
  assert.equal((await noRole.json()).code, 'no-role');
  assert.equal((await api('/api/health')).status, 200);
});

test('konto punktu widzi i zapisuje tylko swój punkt, bez funkcji biura', async (t) => {
  const api = await startServer(t);
  const add = await api('/api/users/Piatkowo@Example.com', OWNER, {
    method: 'PUT', body: JSON.stringify({ role: 'punkt', locationId: 'location-1', label: 'Komputer Piątkowo' }),
  });
  assert.equal(add.status, 200);
  assert.equal((await add.json()).user.email, 'piatkowo@example.com');
  const point = 'piatkowo@example.com';

  const config = await (await api('/api/config', point)).json();
  assert.equal(config.user.role, 'punkt');
  assert.deepEqual(config.locations.map((location) => location.id), ['location-1']);

  const put = (locationId, user) => api(`/api/cards/${locationId}/2026-11-18`, user, {
    method: 'PUT', body: JSON.stringify({ expectedVersion: 0, card: card(locationId) }),
  });
  assert.equal((await put('location-1', point)).status, 200);
  assert.equal((await put('location-2', point)).status, 403);
  assert.equal((await api('/api/cards/location-2/2026-11-18', point)).status, 403);
  assert.equal((await put('location-2', OWNER)).status, 200);

  const list = await (await api('/api/cards?from=2026-11-16&to=2026-11-22', point)).json();
  assert.deepEqual(list.map((item) => item.locationId), ['location-1']);
  assert.equal((await api('/api/cards?from=2026-11-16&to=2026-11-22', OWNER).then((r) => r.json())).length, 2);

  assert.equal((await api('/api/schedules?from=2026-11-18&locationId=location-2', point)).status, 403);
  assert.equal((await api('/api/schedules?from=2026-11-18', point)).status, 200);
  // Stan zatwierdzenia tygodniówki punkt może odczytać (trafia na kwitki), ale nie zatwierdzić.
  assert.equal((await api('/api/payroll-approvals?from=2026-11-16', point)).status, 200);
  assert.equal((await api('/api/payroll-approvals', point, { method: 'POST', body: '{}' })).status, 403);
  for (const path of ['/api/notifications', '/api/payouts?from=2026-11-16', '/api/users']) {
    assert.equal((await api(path, point)).status, 403, path);
  }
  assert.equal((await api('/api/schedules', point, { method: 'POST', body: '{}' })).status, 403);
});

test('menadżer ma biuro, ale konta zmienia tylko serwis', async (t) => {
  const api = await startServer(t);
  await api('/api/users/szef@example.com', OWNER, { method: 'PUT', body: JSON.stringify({ role: 'menadzer' }) });
  const manager = 'szef@example.com';
  const config = await (await api('/api/config', manager)).json();
  assert.equal(config.locations.length, 4);
  assert.equal((await api('/api/notifications', manager)).status, 200);
  assert.equal((await api('/api/users', manager)).status, 403);
  assert.equal((await api('/api/users/x@example.com', manager, { method: 'PUT', body: JSON.stringify({ role: 'serwis' }) })).status, 403);

  assert.equal((await api('/api/users/p@example.com', OWNER, { method: 'PUT', body: JSON.stringify({ role: 'punkt' }) })).status, 400);
  assert.equal((await api(`/api/users/${OWNER}`, OWNER, { method: 'PUT', body: JSON.stringify({ role: 'punkt', locationId: 'location-1' }) })).status, 409);
  const users = await (await api('/api/users', OWNER)).json();
  assert.deepEqual(users.owners, [OWNER]);
  assert.deepEqual(users.users.map((user) => user.email), ['szef@example.com']);
  assert.equal((await api('/api/users/szef@example.com', OWNER, { method: 'DELETE' })).status, 200);
  assert.equal((await api('/api/config', manager)).status, 403);
});

test('weryfikator Cloudflare Access przyjmuje tylko poprawnie podpisany token', async () => {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
  const fetchImpl = async () => new Response(JSON.stringify({ keys: [jwk] }));
  const verify = createAccessVerifier({ teamDomain: 'zespol.cloudflareaccess.com', aud: 'aud-1', fetchImpl });
  const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
  const sign = async (payload, kid = 'k1') => {
    const head = `${b64({ alg: 'RS256', kid })}.${b64(payload)}`;
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(head));
    return `${head}.${Buffer.from(signature).toString('base64url')}`;
  };
  const now = Math.floor(Date.now() / 1000);
  const good = { aud: ['aud-1'], iss: 'https://zespol.cloudflareaccess.com', exp: now + 600, email: 'Punkt@Example.com' };
  assert.deepEqual(await verify(await sign(good)), { email: 'punkt@example.com' });
  assert.equal(await verify(await sign({ ...good, aud: ['inna'] })), null);
  assert.equal(await verify(await sign({ ...good, exp: now - 600 })), null);
  assert.equal(await verify(await sign({ ...good, iss: 'https://obcy.cloudflareaccess.com' })), null);
  const token = await sign(good);
  const tampered = token.replace(/\.([^.]+)\./, `.${b64({ ...good, email: 'szef@example.com' })}.`);
  assert.equal(await verify(tampered), null);
  assert.equal(await verify('nie-token'), null);
});

test('logowanie loginem i hasłem: hasło tymczasowe, zmiana, wylogowanie, blokada', async (t) => {
  const api = await startServer(t);
  const put = await api('/api/users/gorki', OWNER, {
    method: 'PUT', body: JSON.stringify({ role: 'punkt', locationId: 'location-3', password: 'tymczasowe-1' }),
  });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).user.mustChange, true);
  await api('/api/users/szef1', OWNER, { method: 'PUT', body: JSON.stringify({ role: 'szef', password: 'szef-haslo-1' }) });

  const loginAs = (login, password, remember = false) => api('/api/login', null, {
    method: 'POST', body: JSON.stringify({ login, password, remember }),
  });
  assert.equal((await loginAs('gorki', 'zle-haslo')).status, 401);
  const ok = await loginAs('Gorki', 'tymczasowe-1', true);
  assert.equal(ok.status, 200);
  const cookieHeader = ok.headers.get('set-cookie');
  assert.match(cookieHeader, /vg_session=.+HttpOnly.+SameSite=Strict.+Max-Age=2592000/);
  const cookie = cookieHeader.split(';')[0];
  const withSession = (path, init = {}) => api(path, null, { ...init, headers: { cookie } });

  const config = await (await withSession('/api/config')).json();
  assert.equal(config.user.role, 'punkt');
  assert.equal(config.user.mustChange, true);
  assert.deepEqual(config.locations.map((l) => l.name), ['Górki']);
  assert.equal((await withSession('/api/cards?from=2026-11-16&to=2026-11-22')).status, 403);

  assert.equal((await withSession('/api/password', { method: 'POST', body: JSON.stringify({ current: 'x', password: 'nowe-haslo-123' }) })).status, 400);
  assert.equal((await withSession('/api/password', { method: 'POST', body: JSON.stringify({ current: 'tymczasowe-1', password: 'krotkie' }) })).status, 400);
  assert.equal((await withSession('/api/password', { method: 'POST', body: JSON.stringify({ current: 'tymczasowe-1', password: 'nowe-haslo-123' }) })).status, 200);
  assert.equal((await withSession('/api/cards?from=2026-11-16&to=2026-11-22')).status, 200);
  assert.equal((await loginAs('gorki', 'tymczasowe-1')).status, 401);
  const short = await loginAs('gorki', 'nowe-haslo-123');
  assert.doesNotMatch(short.headers.get('set-cookie'), /Max-Age/);

  // szef ma biuro i konta
  const boss = (await loginAs('szef1', 'szef-haslo-1')).headers.get('set-cookie').split(';')[0];
  const bossConfig = await (await api('/api/config', null, { headers: { cookie: boss } })).json();
  assert.equal(bossConfig.user.role, 'szef');
  assert.equal(bossConfig.locations.length, 4);

  assert.equal((await withSession('/api/logout', { method: 'POST' })).status, 200);
  assert.equal((await withSession('/api/config')).status, 401);

  for (let i = 0; i < 5; i += 1) await loginAs('gorki', 'zle');
  assert.equal((await loginAs('gorki', 'nowe-haslo-123')).status, 429);
});

test('zamknięty dzień: punkt prosi o otwarcie, biuro otwiera', async (t) => {
  const api = await startServer(t);
  await api('/api/users/piatkowo', OWNER, { method: 'PUT', body: JSON.stringify({ role: 'punkt', locationId: 'location-1' }) });
  await api('/api/users/menadzer', OWNER, { method: 'PUT', body: JSON.stringify({ role: 'menadzer' }) });
  const point = 'piatkowo';
  const closedCard = {
    ...card('location-1'), status: 'closed', closedAt: '2026-11-19T01:30:00.000Z', countedCash: 100, cashVerifiedBy: 'Anna Kucharz',
    workers: [{ id: 'w1', name: 'Anna Kucharz', role: 'kucharz', checkIn: '2026-11-18T14:00', checkOut: '2026-11-19T01:00', trips: 0 }],
  };
  const path = '/api/cards/location-1/2026-11-18';
  assert.equal((await api(path, point, { method: 'PUT', body: JSON.stringify({ expectedVersion: 0, card: closedCard }) })).status, 200);
  const edit = await api(path, point, { method: 'PUT', body: JSON.stringify({ expectedVersion: 1, card: { ...closedCard, status: 'open' } }) });
  assert.equal(edit.status, 409);
  assert.equal((await api(`${path}/reopen`, point, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await api(`${path}/reopen-request`, point, { method: 'POST', body: '{}' })).status, 400);
  const asked = await api(`${path}/reopen-request`, point, { method: 'POST', body: JSON.stringify({ reason: 'Brak tankowania' }) });
  assert.equal(asked.status, 200);
  const list = await (await api('/api/reopen-requests', 'menadzer')).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].reason, 'Brak tankowania');
  const opened = await api(`${path}/reopen`, 'menadzer', { method: 'POST', body: '{}' });
  assert.equal(opened.status, 200);
  const result = await opened.json();
  assert.equal(result.card.status, 'open');
  assert.equal(result.card.reopenRequest, undefined);
  assert.equal(result.card.reopenHistory[0].accepted, true);
  assert.equal(result.version, 3);
  const fix = await api(path, point, { method: 'PUT', body: JSON.stringify({ expectedVersion: 3, card: result.card }) });
  assert.equal(fix.status, 200);
});
