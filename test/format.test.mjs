import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateTime,
  formatDateTimeInput,
  formatMoney,
  formatNumber,
  parseDateTime24,
  parseLocalizedDecimal,
  parseTime24,
} from '../public/format.js';

test('Polish amount input accepts comma decimals and grouped thousands', () => {
  assert.equal(parseLocalizedDecimal('12,50'), 12.5);
  assert.equal(parseLocalizedDecimal('1 234,56'), 1234.56);
  assert.equal(parseLocalizedDecimal('1\u00a0234,56'), 1234.56);
  assert.equal(parseLocalizedDecimal(',75'), 0.75);
  assert.equal(parseLocalizedDecimal('12.50'), null);
  assert.equal(parseLocalizedDecimal('-1,00'), null);
  assert.equal(parseLocalizedDecimal('1,234'), null);
  assert.equal(parseLocalizedDecimal('', 2), null);
});

test('amounts and hours render with Polish grouping and decimal comma', () => {
  assert.equal(formatNumber(1234.5), '1\u00a0234,50');
  assert.equal(formatNumber(12.5, 2, false), '12,50');
  assert.equal(formatMoney(1234.5), '1\u00a0234,50 zł');
  assert.match(formatDateTime('2026-11-18T23:07'), /23:07/);
});

test('24-hour time fields parse strictly and support shifts ending the next day', () => {
  assert.equal(parseTime24('14:00'), '14:00');
  assert.equal(parseTime24('2:00'), null);
  assert.equal(parseTime24('24:00'), null);
  assert.equal(parseDateTime24('2026-11-19 02:00'), '2026-11-19T02:00');
  assert.equal(parseDateTime24('2026-02-30 02:00'), null);
  assert.equal(parseDateTime24('2026-11-19 2:00'), null);
  assert.equal(formatDateTimeInput('2026-11-19T02:00'), '2026-11-19 02:00');
});
