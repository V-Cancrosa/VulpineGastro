import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../src/server.mjs';
import { workDateWarsaw } from '../src/drivers.mjs';

const OWNER = 'wlasciciel@example.com';

async function startServer(t) {
  const directory = mkdtempSync(join(tmpdir(), 'vulpine-drivers-'));
  const server = createAppServer({
    dbPath: join(directory, 'test.sqlite'),
    ownerEmails: [OWNER],
    mailSender: null,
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
  return (path, { user, cookie, ...init } = {}) => fetch(`${base}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(user ? { 'x-test-user': user } : {}),
      ...(cookie ? { cookie } : {}),
      ...init.headers,
    },
  });
}

const post = (body) => ({ method: 'POST', body: JSON.stringify(body) });

async function setUp(t) {
  const api = await startServer(t);
  await api('/api/users/piatkowo', { user: OWNER, method: 'PUT', body: JSON.stringify({ role: 'punkt', locationId: 'location-1' }) });
  await api('/api/users/rataje', { user: OWNER, method: 'PUT', body: JSON.stringify({ role: 'punkt', locationId: 'location-2' }) });
  const config = await (await api('/api/config', { user: OWNER })).json();
  const driver = config.employees.find((employee) => employee.role === 'kierowca');
  const cook = config.employees.find((employee) => employee.role === 'kucharz');
  return { api, driver, cook, vehicle: config.vehicles[0] };
}

async function loginWithQr(api, driver, user = 'piatkowo') {
  const issued = await api(`/api/employees/${driver.id}/login-link`, { user, ...post({}) });
  assert.equal(issued.status, 200);
  const { url } = await issued.json();
  const token = new URL(url).searchParams.get('logowanie');
  const used = await api('/api/login-link/use', post({ token }));
  assert.equal(used.status, 200);
  const cookie = used.headers.get('set-cookie').split(';')[0];
  assert.match(used.headers.get('set-cookie'), /Max-Age=2592000/);
  return { cookie, token };
}

test('dzień pracy liczy się do 6:00 rano czasu polskiego', () => {
  assert.equal(workDateWarsaw(new Date('2026-12-08T23:30:00Z')), '2026-12-08'); // 00:30 w Polsce
  assert.equal(workDateWarsaw(new Date('2026-12-09T13:00:00Z')), '2026-12-09');
});

test('kierowca loguje telefon kodem QR z punktu; kod jest jednorazowy', async (t) => {
  const { api, driver } = await setUp(t);
  const { cookie, token } = await loginWithQr(api, driver);
  const again = await api('/api/login-link/use', post({ token }));
  assert.equal(again.status, 401);
  const config = await (await api('/api/config', { cookie })).json();
  assert.equal(config.user.role, 'kierowca');
  assert.equal(config.user.label, driver.name);
  assert.deepEqual(config.employees, []);
  const state = await (await api('/api/driver', { cookie })).json();
  assert.equal(state.checkin.locationId, 'location-1');
  assert.equal(state.shift, null);
});

test('kierowca nie ma dostępu do kart, grafiku ani kont', async (t) => {
  const { api, driver } = await setUp(t);
  const { cookie } = await loginWithQr(api, driver);
  for (const path of ['/api/cards?locationId=location-1', '/api/schedules?from=2026-12-01', '/api/users', '/api/driver-shifts']) {
    assert.equal((await api(path, { cookie })).status, 403, path);
  }
});

test('kod QR tylko dla kierowcy; link do skopiowania tylko dla biura', async (t) => {
  const { api, driver, cook } = await setUp(t);
  assert.equal((await api(`/api/employees/${cook.id}/login-link`, { user: 'piatkowo', ...post({}) })).status, 404);
  assert.equal((await api(`/api/employees/${driver.id}/login-link`, { user: 'piatkowo', ...post({ kind: 'link' }) })).status, 403);
  const link = await api(`/api/employees/${driver.id}/login-link`, { user: OWNER, ...post({ kind: 'link' }) });
  assert.equal(link.status, 200);
  const token = new URL((await link.json()).url).searchParams.get('logowanie');
  const used = await api('/api/login-link/use', post({ token }));
  assert.equal(used.status, 200);
  const cookie = used.headers.get('set-cookie').split(';')[0];
  // link od biura nie potwierdza obecności na punkcie
  assert.equal((await (await api('/api/driver', { cookie })).json()).checkin, null);
});

test('zmiana kierowcy: stan auta na start, miejsce auta na koniec, widoczne dla punktu i biura', async (t) => {
  const { api, driver, vehicle } = await setUp(t);
  const { cookie } = await loginWithQr(api, driver);
  const missing = await api('/api/driver/start', { cookie, ...post({ locationId: 'location-1', vehicleId: vehicle.id, mechanicalOk: false }) });
  assert.equal(missing.status, 400);
  const started = await api('/api/driver/start', { cookie, ...post({
    locationId: 'location-1', vehicleId: vehicle.id, mechanicalOk: false, issues: 'Stuka lewe koło', km: '120500',
  }) });
  assert.equal(started.status, 201);
  const { shift } = await started.json();
  assert.equal(shift.mechanicalOk, false);
  assert.equal(shift.startKm, 120500);
  assert.ok(shift.checkinAt, 'start po skanie QR na tym punkcie ma potwierdzenie obecności');
  assert.equal((await api('/api/driver/start', { cookie, ...post({ locationId: 'location-1', mechanicalOk: true }) })).status, 409);

  assert.equal((await api('/api/driver/end', { cookie, ...post({ parkedAt: '' }) })).status, 400);
  assert.equal((await api('/api/driver/end', { cookie, ...post({ parkedAt: 'Parking', km: 100 }) })).status, 400);
  const ended = await api('/api/driver/end', { cookie, ...post({ parkedAt: 'Parking za punktem, kluczyki w kasetce', km: 120610 }) });
  assert.equal(ended.status, 200);
  assert.equal((await ended.json()).shift.status, 'closed');

  const point = await (await api('/api/driver-shifts', { user: 'piatkowo' })).json();
  assert.equal(point.length, 1);
  assert.equal(point[0].parkedAt, 'Parking za punktem, kluczyki w kasetce');
  assert.equal(point[0].startIssues, 'Stuka lewe koło');
  assert.equal((await (await api('/api/driver-shifts', { user: 'rataje' })).json()).length, 0);
  assert.equal((await (await api('/api/driver-shifts', { user: OWNER })).json()).length, 1);
});
