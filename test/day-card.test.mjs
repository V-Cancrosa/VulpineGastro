import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addPerson, cardIssues, dayStarted, finishPerson, roundedTime, startDay, switchRole,
} from '../public/day-card-model.js';

function blankCard() {
  return {
    id: 'location-1:2026-12-08', locationId: 'location-1', workDate: '2026-12-08', status: 'open',
    previousCash: 1000, countedCash: null, workers: [], fuel: [], purchases: [], doughBatches: [], sales: [], ownerCash: [],
  };
}

test('godzina startu zaokrąglona do 5 minut', () => {
  assert.equal(roundedTime(new Date(2026, 11, 8, 14, 2)), '14:00');
  assert.equal(roundedTime(new Date(2026, 11, 8, 14, 3)), '14:05');
  assert.equal(roundedTime(new Date(2026, 11, 8, 23, 58)), '00:00');
});

test('start dnia dodaje kucharza, bez kasetki karta zgłasza błąd', () => {
  const card = blankCard();
  assert.equal(cardIssues(card)[0].key, 'start');
  startDay(card, { name: 'Anna Nowak', employeeId: 'e1' }, '14:05');
  assert.ok(dayStarted(card));
  assert.equal(card.workers[0].checkIn, '2026-12-08T14:05');
  const issues = cardIssues(card);
  assert.ok(issues.some((issue) => issue.key === 'opening-cash' && issue.level === 'error'));
  card.openingCash = 990;
  card.cheeseStart = 5;
  card.doughStock = { start: { small: 1 }, staff: {}, end: {} };
  const after = cardIssues(card);
  assert.ok(!after.some((issue) => issue.level === 'error'));
  assert.ok(after.some((issue) => issue.key === 'opening-cash' && issue.message.includes('-10,00')));
});

test('osoba raz na stanowisko i bez dwóch otwartych wpisów', () => {
  const card = blankCard();
  addPerson(card, { name: 'Jan Kowalski' }, 'kierowca', '16:00');
  assert.throws(() => addPerson(card, { name: 'jan kowalski' }, 'kierowca', '17:00'), /już na stanowisku/);
  assert.throws(() => addPerson(card, { name: 'Jan Kowalski' }, 'pomoc', '17:00'), /Zmień stanowisko/);
});

test('zmiana stanowiska kończy wpis i otwiera nowy o tej samej godzinie', () => {
  const card = blankCard();
  const driver = addPerson(card, { name: 'Jan Kowalski' }, 'kierowca', '16:00');
  const help = switchRole(card, driver.id, 'pomoc', '20:30');
  assert.equal(driver.checkOut, '2026-12-08T20:30');
  assert.equal(help.checkIn, '2026-12-08T20:30');
  assert.equal(help.role, 'pomoc');
  assert.equal(help.switchedFrom, driver.id);
  finishPerson(card, help.id, '01:00');
  assert.equal(help.checkOut, '2026-12-09T01:00');
  assert.throws(() => switchRole(card, help.id, 'kucharz', '01:30'), /godzinę wyjścia/);
});
