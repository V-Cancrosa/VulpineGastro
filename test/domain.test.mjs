import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyPay, hourlyRate, validateCard } from '../src/domain.mjs';

function card(overrides = {}) {
  return {
    locationId: 'location-1',
    workDate: '2026-11-18',
    status: 'open',
    workers: [],
    fuel: [],
    purchases: [],
    doughBatches: [],
    sales: [],
    ownerCash: [],
    ...overrides,
  };
}

test('chef and kitchen assistant premiums apply only at full turnover steps above 4000', () => {
  assert.equal(hourlyRate({ role: 'kucharz' }, 3999), 17);
  assert.equal(hourlyRate({ role: 'kucharz' }, 4499.99), 17);
  assert.equal(hourlyRate({ role: 'kucharz' }, 4500), 18);
  assert.equal(hourlyRate({ role: 'kucharz' }, 5000), 19);
  assert.equal(hourlyRate({ role: 'pomoc' }, 4999.99), 15);
  assert.equal(hourlyRate({ role: 'pomoc' }, 5000), 16);
  assert.equal(hourlyRate({ role: 'pomoc' }, 6000), 17);
});

test('driver daily premium uses trips per actual shift hour, including a shift crossing midnight', () => {
  const driver = {
    role: 'kierowca',
    trips: 18,
    checkIn: '2026-11-18T18:00',
    checkOut: '2026-11-19T00:00',
  };
  assert.equal(hourlyRate(driver, 0), 14);
  assert.deepEqual(dailyPay(driver, card({ workers: [driver] })), {
    hours: 6,
    rate: 14,
    amount: 84,
  });
  assert.equal(hourlyRate({ ...driver, trips: 17 }, 0), 13);
});

test('card validation rejects mismatched routes and invalid business entries', () => {
  assert.match(validateCard(card(), 'location-2', '2026-11-18'), /nie zgadza się/);
  assert.match(validateCard(card({ workDate: '2026-02-30' }), 'location-1', '2026-02-30'), /data/);
  assert.match(validateCard(card({
    sales: [{ channel: 'Uber', payment: 'Gotówka', amount: -1 }],
  }), 'location-1', '2026-11-18'), /nieujemna/);
  assert.match(validateCard(card({
    doughBatches: [{ small: 1.5, medium: 0, large: 0 }],
  }), 'location-1', '2026-11-18'), /całkowitymi/);
});

test('a closed day requires a verified cash count, a cook and a checkout for every worker', () => {
  const closedCard = card({
    status: 'closed',
    closedAt: '2026-11-19T02:00:00.000Z',
    countedCash: 120,
    cashVerifiedBy: 'A. Kucharz',
    workers: [{
      id: 'worker-1',
      name: 'A. Kucharz',
      role: 'kucharz',
      checkIn: '2026-11-18T14:00',
      checkOut: '',
    }],
  });
  assert.match(validateCard(closedCard, 'location-1', '2026-11-18'), /godzinę wyjścia/);
  closedCard.workers[0].checkOut = '2026-11-18T22:00';
  assert.equal(validateCard(closedCard, 'location-1', '2026-11-18'), null);
});

test('fuel records accept LPG, petrol or mixed fuel and reject unknown types', () => {
  const driver = {
    id: 'driver-1',
    name: 'Kierowca',
    role: 'kierowca',
    checkIn: '2026-11-18T14:00',
    checkOut: '',
    trips: 0,
  };
  for (const fuelType of ['lpg', 'petrol', 'both']) {
    assert.equal(validateCard(card({
      workers: [driver],
      fuel: [{ id: fuelType, workerId: driver.id, fuelType, amount: 100, liters: 10 }],
    }), 'location-1', '2026-11-18'), null);
  }
  assert.match(validateCard(card({
    workers: [driver],
    fuel: [{ id: 'fuel-1', workerId: driver.id, fuelType: 'diesel', amount: 100 }],
  }), 'location-1', '2026-11-18'), /rodzaj paliwa/);
  assert.equal(validateCard(card({
    workers: [driver],
    fuel: [{
      id: 'fuel-mixed',
      workerId: driver.id,
      fuelType: 'both',
      amount: 125.5,
      lpgAmount: 100,
      petrolAmount: 25.5,
      lpgLiters: 20,
      petrolLiters: 4,
    }],
  }), 'location-1', '2026-11-18'), null);
  assert.match(validateCard(card({
    workers: [driver],
    fuel: [{
      id: 'fuel-mixed',
      workerId: driver.id,
      fuelType: 'both',
      amount: 125.5,
      lpgAmount: 100,
      petrolAmount: 20,
    }],
  }), 'location-1', '2026-11-18'), /Suma kwot LPG i benzyny/);
});
