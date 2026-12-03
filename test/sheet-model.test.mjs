import assert from 'node:assert/strict';
import test from 'node:test';
import {
  doughSummary, driverBalance, isOrderDay, mileage, ORDER_CATALOG, orderList, salesTable,
  validateSheetFields, virtualCash,
} from '../public/sheet-model.js';

const driver = {
  id: 'w1', role: 'kierowca', name: 'Kierowca', advance: 50,
  odometerStart: 610738, odometerEnd: 610840,
  ledger: { float: 200, cash: 135.28, staffFood: 0, groceries: 0, carService: 0, parking: 5 },
};
const card = {
  locationId: 'location-1',
  workers: [driver],
  fuel: [{ workerId: 'w1', amount: 119.49 }],
  doughBatches: [{ small: 48, medium: 0, large: 0 }, { small: 0, medium: 20, large: 0 }, { small: 4, medium: 6, large: 10 }],
  doughStock: { start: { small: 75, medium: 55, large: 20 }, end: { small: 86, medium: 56, large: 13 } },
  sales: [
    { channel: 'Pyszne', payment: 'Gotówka', amount: 43.89, count: 1 },
    { channel: 'Pyszne', payment: 'Zapłacone', amount: 1747, count: 26 },
    { channel: 'Na miejscu / wynos', payment: 'Karta', amount: 688.3, count: 12 },
  ],
  ownerCash: [{ amount: 100 }],
  purchases: [{ paidFrom: 'point_cash', amount: 30 }, { paidFrom: 'company_card', amount: 999 }],
  previousCash: 3257.06,
  cashPayouts: 1766.27,
  stockCounts: { 'makro-ser-2kg': 20, 'ali-baba-majonez': 2 },
};

test('bilans kierowcy liczy „Do oddania” jak arkusz', () => {
  const balance = driverBalance(driver, card);
  assert.equal(balance.fuel, 119.49);
  assert.equal(balance.handOver, Math.round((200 + 135.28 - 5 - 119.49 - 50) * 100) / 100);
  assert.equal(mileage(driver), 102);
});

test('ciasto: zeszło = start + wsady − koniec', () => {
  const summary = doughSummary(card);
  assert.deepEqual(summary.made, { small: 52, medium: 26, large: 10 });
  assert.deepEqual(summary.used, { small: 41, medium: 25, large: 17 });
});

test('sprzedaż grupowana po kanale i formie płatności', () => {
  const pyszne = salesTable(card).find((row) => row.channel === 'Pyszne');
  assert.equal(pyszne.total, 1790.89);
  assert.equal(pyszne.orders, 27);
  assert.equal(pyszne.amount.Zapłacone, 1747);
});

test('stan wirtualny kasetki', () => {
  assert.equal(virtualCash(card), Math.round((3257.06 + 43.89 + 100 - 50 - 119.49 - 1766.27 - 30) * 100) / 100);
  assert.equal(virtualCash({ ...card, previousCash: null }), null);
});

test('lista zamówień i dni zamówień', () => {
  const list = orderList(card);
  assert.equal(list.length, 2);
  assert.equal(list.find((item) => item.id === 'makro-ser-2kg').toOrder, 20);
  assert.equal(orderList(card, { overrides: { 'location-1': { 'makro-ser-2kg': 25 } } })[0].toOrder >= 0, true);
  assert.equal(new Set(ORDER_CATALOG.map((item) => item.id)).size, ORDER_CATALOG.length);
  assert.equal(isOrderDay('2026-11-30'), true);
  assert.equal(isOrderDay('2026-12-04'), true);
  assert.equal(isOrderDay('2026-12-03'), false);
});

test('walidacja pól z arkusza', () => {
  assert.equal(validateSheetFields(card), null);
  assert.match(validateSheetFields({ ...card, stockCounts: { nieznane: 1 } }), /nieznaną/);
  assert.match(validateSheetFields({ ...card, workers: [{ ...driver, odometerEnd: 1 }] }), /Przebieg/);
  assert.match(validateSheetFields({ ...card, cheeseStart: -1 }), /sera/);
  assert.match(validateSheetFields({ ...card, sales: [{ count: 1.5 }] }), /zamówień/);
});
