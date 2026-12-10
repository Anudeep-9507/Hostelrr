import assert from 'node:assert/strict';
import test from 'node:test';
import { getBedCapacityLimit } from '../src/lib/bedCapacity';

test('bed capacity applies no grace below 50 beds', () => {
  assert.equal(getBedCapacityLimit(49), 49);
  assert.equal(getBedCapacityLimit(1), 1);
});

test('bed capacity applies 10 grace beds from 50 through 99', () => {
  assert.equal(getBedCapacityLimit(50), 60);
  assert.equal(getBedCapacityLimit(51), 61);
  assert.equal(getBedCapacityLimit(99), 109);
});

test('bed capacity applies 25 grace beds from 100 through 149', () => {
  assert.equal(getBedCapacityLimit(100), 125);
  assert.equal(getBedCapacityLimit(101), 126);
  assert.equal(getBedCapacityLimit(149), 174);
});

test('bed capacity applies 50 grace beds from 150 through 199', () => {
  assert.equal(getBedCapacityLimit(150), 200);
  assert.equal(getBedCapacityLimit(151), 201);
  assert.equal(getBedCapacityLimit(199), 249);
});

test('bed capacity applies 100 grace beds from 200 onward', () => {
  assert.equal(getBedCapacityLimit(200), 300);
  assert.equal(getBedCapacityLimit(201), 301);
  assert.equal(getBedCapacityLimit(500), 600);
});

test('bed capacity ignores missing or invalid configured totals', () => {
  assert.equal(getBedCapacityLimit(null), null);
  assert.equal(getBedCapacityLimit(''), null);
  assert.equal(getBedCapacityLimit('invalid'), null);
});
