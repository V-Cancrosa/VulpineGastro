import assert from 'node:assert/strict';
import test from 'node:test';
import { payrollRows } from '../public/print-payroll.js';

const payFor = (worker) => {
  const hours = (new Date(worker.checkOut) - new Date(worker.checkIn)) / 3_600_000;
  return { hours, rate: 20, amount: hours * 20 };
};

test('zestawienie do wydruku łączy dni pracownika z różnych punktów i odejmuje zaliczki', () => {
  const cards = [
    { workDate: '2026-12-01', locationId: 'location-2', workers: [
      { name: 'Ola', role: 'kucharz', employeeId: 'e1', checkIn: '2026-12-01T14:00', checkOut: '2026-12-01T22:00', advance: 50 },
    ] },
    { workDate: '2026-11-30', locationId: 'location-1', workers: [
      { name: 'Ola', role: 'kucharz', employeeId: 'e1', checkIn: '2026-11-30T14:00', checkOut: '2026-12-01T00:00' },
      { name: 'Jan', role: 'kierowca', checkIn: '2026-11-30T17:00', checkOut: '2026-11-30T21:00', trips: 9 },
    ] },
  ];
  const rows = payrollRows(cards, payFor);
  assert.deepEqual(rows.map((row) => row.name), ['Jan', 'Ola']);
  const ola = rows[1];
  assert.deepEqual(ola.days.map((day) => [day.date, day.locationId, day.from, day.to]), [
    ['2026-11-30', 'location-1', '14:00', '00:00'],
    ['2026-12-01', 'location-2', '14:00', '22:00'],
  ]);
  assert.equal(ola.hours, 18);
  assert.equal(ola.amount, 360);
  assert.equal(ola.advances, 50);
  assert.equal(ola.toPay, 310);
  assert.equal(rows[0].days[0].trips, 9);
});
