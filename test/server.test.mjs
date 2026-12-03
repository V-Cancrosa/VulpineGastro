import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../src/server.mjs';

function sampleCard() {
  return {
    id: 'location-1:2026-11-18',
    locationId: 'location-1',
    workDate: '2026-11-18',
    status: 'open',
    closedAt: null,
    previousCash: 120,
    countedCash: 120,
    cashVerifiedBy: 'A. Kucharz',
    workers: [{
      id: 'worker-1',
      name: 'A. Kucharz',
      role: 'kucharz',
      checkIn: '2026-11-18T14:00',
      checkOut: '',
      trips: 0,
    }],
    fuel: [],
    purchases: [],
    doughBatches: [{ small: 1, medium: 2, large: 3 }],
    sales: [{ channel: 'Uber', payment: 'Karta', amount: 4500 }],
    ownerCash: [],
  };
}

async function startTestServer(t, serverOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'vulpine-pizza-'));
  const server = createAppServer({ dbPath: join(directory, 'test.sqlite'), ...serverOptions });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    rmSync(directory, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('card API saves versions, rejects stale writes and preserves the latest card', async (t) => {
  const baseUrl = await startTestServer(t);
  const endpoint = `${baseUrl}/api/cards/location-1/2026-11-18`;
  const initialCard = sampleCard();

  const firstResponse = await fetch(endpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, card: initialCard }),
  });
  assert.equal(firstResponse.status, 200);
  const first = await firstResponse.json();
  assert.equal(first.version, 1);

  const staleResponse = await fetch(endpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, card: { ...initialCard, cashVerifiedBy: 'inna osoba' } }),
  });
  assert.equal(staleResponse.status, 409);

  const latestResponse = await fetch(endpoint);
  assert.equal(latestResponse.status, 200);
  const latest = await latestResponse.json();
  assert.equal(latest.version, 1);
  assert.equal(latest.card.cashVerifiedBy, 'A. Kucharz');

  const updatedResponse = await fetch(endpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: 1,
      card: { ...initialCard, cashVerifiedBy: 'Zmieniono' },
    }),
  });
  assert.equal(updatedResponse.status, 200);
  assert.equal((await updatedResponse.json()).version, 2);
});

test('card API rejects invalid business values and lists cards by work week', async (t) => {
  const baseUrl = await startTestServer(t);
  const endpoint = `${baseUrl}/api/cards/location-1/2026-11-18`;
  const invalidCard = sampleCard();
  invalidCard.sales[0].amount = -50;
  const invalidResponse = await fetch(endpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, card: invalidCard }),
  });
  assert.equal(invalidResponse.status, 400);

  const validResponse = await fetch(endpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, card: sampleCard() }),
  });
  assert.equal(validResponse.status, 200);

  const listResponse = await fetch(`${baseUrl}/api/cards?from=2026-11-16&to=2026-11-22`);
  assert.equal(listResponse.status, 200);
  const cards = await listResponse.json();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].workDate, '2026-11-18');
});

test('payroll approval requires a closed week and marks later card edits as stale', async (t) => {
  const baseUrl = await startTestServer(t);
  const cardEndpoint = `${baseUrl}/api/cards/location-1/2026-11-18`;
  const approvalEndpoint = `${baseUrl}/api/payroll-approvals`;
  const payoutEndpoint = `${baseUrl}/api/payouts`;
  const openCard = sampleCard();
  const savedCard = await fetch(cardEndpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, card: openCard }),
  });
  assert.equal(savedCard.status, 200);

  const prematureApproval = await fetch(approvalEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weekStart: '2026-11-16', managerName: 'Manager' }),
  });
  assert.equal(prematureApproval.status, 409);

  const closedCard = {
    ...openCard,
    status: 'closed',
    closedAt: '2026-11-19T02:00:00.000Z',
    workers: [{ ...openCard.workers[0], checkOut: '2026-11-18T22:00' }],
  };
  const closedResponse = await fetch(cardEndpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 1, card: closedCard }),
  });
  assert.equal(closedResponse.status, 200);

  const prematurePayout = await fetch(payoutEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      weekStart: '2026-11-16',
      employeeKey: 'kucharz:a. kucharz',
      managerName: 'Manager',
      paymentMethod: 'gotowka',
    }),
  });
  assert.equal(prematurePayout.status, 409);

  const approvalResponse = await fetch(approvalEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weekStart: '2026-11-16', managerName: 'Manager' }),
  });
  assert.equal(approvalResponse.status, 201);
  const approval = (await approvalResponse.json()).approval;
  assert.equal(approval.isCurrent, true);
  assert.equal(approval.snapshot.totalAmount, 144);

  const payoutResponse = await fetch(payoutEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      weekStart: '2026-11-16',
      employeeKey: 'kucharz:a. kucharz',
      managerName: 'Manager',
      paymentMethod: 'gotowka',
    }),
  });
  assert.equal(payoutResponse.status, 201);
  const payout = (await payoutResponse.json()).payout;
  assert.equal(payout.amount, 144);
  assert.equal(payout.managerName, 'Manager');

  const duplicatePayout = await fetch(payoutEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      weekStart: '2026-11-16',
      employeeKey: 'kucharz:a. kucharz',
      managerName: 'Manager',
      paymentMethod: 'gotowka',
    }),
  });
  assert.equal(duplicatePayout.status, 409);

  const duplicateResponse = await fetch(approvalEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weekStart: '2026-11-16', managerName: 'Manager' }),
  });
  assert.equal(duplicateResponse.status, 409);

  const changedCard = { ...closedCard, sales: [{ channel: 'Uber', payment: 'Karta', amount: 5000 }] };
  const changedResponse = await fetch(cardEndpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 2, card: changedCard }),
  });
  assert.equal(changedResponse.status, 200);

  const staleResponse = await fetch(`${approvalEndpoint}?from=2026-11-16`);
  assert.equal(staleResponse.status, 200);
  assert.equal((await staleResponse.json()).approval.isCurrent, false);
  const payoutListResponse = await fetch(`${payoutEndpoint}?from=2026-11-16`);
  assert.equal(payoutListResponse.status, 200);
  assert.equal((await payoutListResponse.json()).length, 1);
});

test('manager event stream receives an update after a card save', async (t) => {
  const baseUrl = await startTestServer(t);
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  t.after(async () => {
    controller.abort();
    try {
      await reader.cancel();
    } catch {
      // The abort may already have closed the stream.
    }
  });
  const initial = await reader.read();
  assert.match(new TextDecoder().decode(initial.value), /retry: 5000/);

  const eventPromise = (async () => {
    let text = '';
    while (!text.includes('card-updated')) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('Zamknięto strumień przed otrzymaniem zdarzenia.');
      text += new TextDecoder().decode(chunk.value);
    }
    return text;
  })();
  const saveResponse = await fetch(`${baseUrl}/api/cards/location-1/2026-11-18`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, card: sampleCard() }),
  });
  assert.equal(saveResponse.status, 200);

  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('Brak zdarzenia na żywo.')), 2000);
  });
  const eventText = await Promise.race([
    eventPromise,
    timeoutPromise,
  ]);
  clearTimeout(timeoutId);
  assert.match(eventText, /location-1:2026-11-18/);
});

test('server exposes the installable offline app shell and four-point configuration', async (t) => {
  const baseUrl = await startTestServer(t);
  const [pageResponse, manifestResponse, configResponse] = await Promise.all([
    fetch(`${baseUrl}/`),
    fetch(`${baseUrl}/manifest.webmanifest`),
    fetch(`${baseUrl}/api/config`),
  ]);
  assert.equal(pageResponse.status, 200);
  const page = await pageResponse.text();
  assert.match(page, /Karta Dnia/);
  assert.match(page, /href="\.\/style\.css"/);
  assert.match(page, /src="\.\/app\.js"/);
  assert.match(page, /\.hidden \{ display: none !important; \}/);
  assert.match(page, /data-role="kucharz"/);
  assert.match(page, /data-employee-search/);
  assert.doesNotMatch(page, /name="checkInDate"/);
  assert.match(page, /name="checkIn" type="time"/);
  assert.match(page, /id="scheduleForm"/);
  assert.doesNotMatch(page, /name="trips"/);
  assert.match(page, /name="fuelType"/);
  assert.match(page, /name="lpgAmount"/);
  assert.match(page, /name="petrolAmount"/);
  assert.equal(manifestResponse.status, 200);
  assert.equal(configResponse.status, 200);
  const config = await configResponse.json();
  assert.equal(config.locations.length, 4);
  assert.equal(config.vehicles.length, 8);
  assert.equal(new Set(config.vehicles.map((vehicle) => vehicle.registration)).size, 8);
  assert.ok(config.vehicles.every((vehicle) => /^DEMO-[A-HJ-NPR-Z0-9]{6}$/.test(vehicle.registration)));
  assert.ok(config.vehicles.every((vehicle) => vehicle.fuel === 'LPG'));
  assert.equal(config.employees.length, 14);
  assert.equal(config.employees.filter((employee) => employee.role === 'kucharz').length, 2);
  assert.equal(config.employees.filter((employee) => employee.role === 'pomoc').length, 2);
  assert.equal(config.employees.filter((employee) => employee.role === 'kierowca').length, 10);
  assert.equal(new Set(config.employees.map((employee) => employee.id)).size, 14);
  assert.ok(config.employees.every((employee) => typeof employee.phone === 'string'));
});

test('manager can save a shift and car assignment, and queues email when SMTP is unavailable', async (t) => {
  const baseUrl = await startTestServer(t);
  const config = await (await fetch(`${baseUrl}/api/config`)).json();
  const driver = config.employees.find((employee) => employee.role === 'kierowca');
  const vehicle = config.vehicles[0];
  const create = (overrides = {}) => fetch(`${baseUrl}/api/schedules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      employeeId: driver.id,
      locationId: 'location-1',
      workDate: '2026-11-18',
      scheduledStart: '14:00',
      vehicleId: vehicle.id,
      managerName: 'Manager Test',
      ...overrides,
    }),
  });
  const response = await create();
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.schedule.employeeId, driver.id);
  assert.equal(result.schedule.registration, vehicle.registration);
  assert.equal(result.notification.recipient, 'vulpescancrosa@gmail.com');
  assert.equal(result.notification.status, 'pending');
  assert.match(result.notification.lastError, /SMTP/);
  const invalidTime = await create({ workDate: '2026-11-20', scheduledStart: '25:00' });
  assert.equal(invalidTime.status, 400);

  const schedulesResponse = await fetch(`${baseUrl}/api/schedules?from=2026-11-18&to=2026-11-18&locationId=location-1`);
  assert.equal(schedulesResponse.status, 200);
  const schedules = await schedulesResponse.json();
  assert.equal(schedules.length, 1);
  assert.equal(schedules[0].employeeName, driver.name);
  assert.equal(schedules[0].locationName, 'Piątkowo');

  const unchanged = await create({ managerName: 'Inny manager' });
  assert.equal((await unchanged.json()).unchanged, true);
  assert.equal((await (await fetch(`${baseUrl}/api/notifications`)).json()).length, 1);

  const collision = await create({
    employeeId: config.employees.find((employee) => employee.role === 'kierowca' && employee.id !== driver.id).id,
  });
  assert.equal(collision.status, 409);

  const phoneResponse = await fetch(`${baseUrl}/api/employees/${encodeURIComponent(driver.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '+48 123 456 789' }),
  });
  assert.equal(phoneResponse.status, 200);
  const savedPhone = await (await phoneResponse.json()).employee;
  assert.equal(savedPhone.phone, '+48 123 456 789');
});

test('configured mail sender receives a schedule email and notification is marked sent', async (t) => {
  const sentMessages = [];
  const baseUrl = await startTestServer(t, {
    mailSender: { sendMail: async (message) => { sentMessages.push(message); } },
  });
  const config = await (await fetch(`${baseUrl}/api/config`)).json();
  const employee = config.employees.find((item) => item.role === 'kucharz');
  const response = await fetch(`${baseUrl}/api/schedules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      employeeId: employee.id,
      locationId: 'location-2',
      workDate: '2026-11-19',
      scheduledStart: '15:30',
      managerName: 'Manager Test',
    }),
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.notification.status, 'sent');
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].to, 'vulpescancrosa@gmail.com');
  assert.match(sentMessages[0].text, /Planowane wejście: 15:30/);
});

test('demo staff and vehicle directory stays stable after a server restart', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'vulpine-directory-'));
  const dbPath = join(directory, 'directory.sqlite');
  let server = createAppServer({ dbPath });
  const start = () => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  };
  t.after(async () => {
    if (server.listening) await stop();
    rmSync(directory, { recursive: true, force: true });
  });

  await start();
  const firstUrl = `http://127.0.0.1:${server.address().port}/api/config`;
  const first = await (await fetch(firstUrl)).json();
  await stop();

  server = createAppServer({ dbPath });
  await start();
  const secondUrl = `http://127.0.0.1:${server.address().port}/api/config`;
  const second = await (await fetch(secondUrl)).json();
  assert.deepEqual(second.vehicles, first.vehicles);
  assert.deepEqual(second.employees, first.employees);
});

test('API odrzuca puste lub nieobiektowe ciała żądań kodem 400 zamiast 500', async (t) => {
  const baseUrl = await startTestServer(t);
  for (const [path, body] of [
    ['/api/cards/location-1/2026-11-18', 'null'],
    ['/api/payroll-approvals', '[]'],
    ['/api/payouts', '"tekst"'],
  ]) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: path.startsWith('/api/cards') ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    assert.equal(response.status, 400, path);
  }
});

test('karta z sekcjami z arkusza przechodzi walidację i zapisuje się', async (t) => {
  const baseUrl = await startTestServer(t);
  const card = {
    ...sampleCard(),
    cheeseStart: 20,
    cheeseEnd: 12.5,
    cashPayouts: 100,
    doughStock: { start: { small: 75, medium: 55, large: 20 }, end: { small: 70 } },
    stockCounts: { 'makro-ser-2kg': 18 },
    sales: [{ channel: 'Pyszne', payment: 'Zapłacone', amount: 1747, count: 26 }],
  };
  const response = await fetch(`${baseUrl}/api/cards/location-1/2026-11-18`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, card }),
  });
  assert.equal(response.status, 200);
  const bad = await fetch(`${baseUrl}/api/cards/location-1/2026-11-18`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 1, card: { ...card, stockCounts: { nieznana: 1 } } }),
  });
  assert.equal(bad.status, 400);
});
