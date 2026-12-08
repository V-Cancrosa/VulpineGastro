import assert from 'node:assert/strict';
import test from 'node:test';
import { payrollByPoint, payrollRows } from '../public/print-payroll.js';

const payFor = (worker) => {
  const hours = (new Date(worker.checkOut) - new Date(worker.checkIn)) / 3_600_000;
  return { hours, rate: 20, amount: hours * 20 };
};

const cards = [
  { workDate: '2026-12-01', locationId: 'location-1', workers: [
    { name: 'Ola', role: 'pomoc', checkIn: '2026-12-01T14:00', checkOut: '2026-12-01T22:00', advance: 50 },
  ] },
  { workDate: '2026-11-30', locationId: 'location-1', workers: [
    { name: 'Ola', role: 'kierowca', checkIn: '2026-11-30T14:00', checkOut: '2026-12-01T00:00' },
    { name: 'Jan', role: 'kierowca', checkIn: '2026-11-30T17:00', checkOut: '2026-11-30T21:00' },
  ] },
  { workDate: '2026-11-30', locationId: 'location-3', workers: [
    { name: 'Ewa', role: 'kucharz', employeeId: 'e9', checkIn: '2026-11-30T14:00', checkOut: '2026-11-30T20:00' },
  ] },
];

test('zestawienie: osoba zmieniająca stanowisko to jeden wiersz, zaliczka w dniu pobrania, sortowanie od najwyższej wypłaty', () => {
  const rows = payrollRows(cards, payFor);
  assert.deepEqual(rows.map((row) => row.name), ['Ola', 'Ewa', 'Jan']);
  const ola = rows[0];
  assert.deepEqual(ola.roles, ['pomoc', 'kierowca']);
  assert.deepEqual(ola.days.map((day) => [day.date, day.role, day.from, day.to, day.advance, day.toPay]), [
    ['2026-11-30', 'kierowca', '14:00', '00:00', 0, 200],
    ['2026-12-01', 'pomoc', '14:00', '22:00', 50, 110],
  ]);
  assert.equal(ola.hours, 18);
  assert.equal(ola.amount, 360);
  assert.equal(ola.advances, 50);
  assert.equal(ola.toPay, 310);
});

test('listy i kwitki są osobno dla każdego punktu, puste punkty pomijane', () => {
  const locations = [{ id: 'location-1', name: 'Piątkowo' }, { id: 'location-2', name: 'Rataje' }, { id: 'location-3', name: 'Górki' }];
  const groups = payrollByPoint(cards, payFor, locations);
  assert.deepEqual(groups.map((group) => [group.location.name, group.rows.map((row) => row.name)]), [
    ['Piątkowo', ['Ola', 'Jan']],
    ['Górki', ['Ewa']],
  ]);
});
