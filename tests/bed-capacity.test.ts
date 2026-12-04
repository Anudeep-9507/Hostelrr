import assert from 'node:assert/strict';
import test from 'node:test';
import { getBedCapacityLimit } from '../src/lib/bedCapacity';

test('bed capacity has no grace at or below 200 beds', () => {
  assert.equal(getBedCapacityLimit(200), 200);
  assert.equal(getBedCapacityLimit(150), 150);
});

test('bed capacity adds 50 grace beds only above 200 beds', () => {
  assert.equal(getBedCapacityLimit(201), 251);
  assert.equal(getBedCapacityLimit(500), 550);
});

test('bed capacity ignores missing or invalid configured totals', () => {
  assert.equal(getBedCapacityLimit(null), null);
  assert.equal(getBedCapacityLimit(''), null);
  assert.equal(getBedCapacityLimit('invalid'), null);
});
