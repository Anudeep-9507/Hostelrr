import assert from 'node:assert/strict';
import test from 'node:test';
import { getBedCapacityLimit } from '../src/lib/bedCapacity';

test('bed capacity applies no grace at or below 50 beds', () => {
  assert.equal(getBedCapacityLimit(50), 50);
  assert.equal(getBedCapacityLimit(1), 1);
});

test('bed capacity applies 10 grace beds above 50 through 100', () => {
  assert.equal(getBedCapacityLimit(51), 61);
  assert.equal(getBedCapacityLimit(100), 110);
});

test('bed capacity applies 50 grace beds above 100 through 200', () => {
  assert.equal(getBedCapacityLimit(101), 151);
  assert.equal(getBedCapacityLimit(200), 250);
});

test('bed capacity applies 100 grace beds above 200', () => {
  assert.equal(getBedCapacityLimit(201), 301);
  assert.equal(getBedCapacityLimit(500), 600);
});

test('bed capacity ignores missing or invalid configured totals', () => {
  assert.equal(getBedCapacityLimit(null), null);
  assert.equal(getBedCapacityLimit(''), null);
  assert.equal(getBedCapacityLimit('invalid'), null);
});
