import assert from 'node:assert/strict';
import test from 'node:test';
import { currentWorkDate } from '../public/sheet-grid.js';

test('dzień pracy 14:00–02:00: po północy karta dotyczy poprzedniej daty', () => {
  assert.equal(currentWorkDate(new Date(2026, 11, 8, 1, 30)), '2026-12-07');
  assert.equal(currentWorkDate(new Date(2026, 11, 8, 5, 59)), '2026-12-07');
  assert.equal(currentWorkDate(new Date(2026, 11, 8, 6, 0)), '2026-12-08');
  assert.equal(currentWorkDate(new Date(2026, 11, 8, 14, 0)), '2026-12-08');
  assert.equal(currentWorkDate(new Date(2027, 0, 1, 2, 0)), '2026-12-31');
});
