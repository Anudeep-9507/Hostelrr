import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(
  new URL('../supabase/migrations/20261209065413_restore_joining_based_billing_anchor.sql', import.meta.url),
  'utf8',
);
const supabaseApi = readFileSync(new URL('../src/lib/supabaseAPI.ts', import.meta.url), 'utf8');
const paymentUtils = readFileSync(new URL('../src/lib/utils.ts', import.meta.url), 'utf8');

test('recurring SQL generation anchors to the original resident join date', () => {
  assert.match(migration, /extract\(day from v_resident\.join_date\)/i);
  assert.doesNotMatch(migration, /extract\(day from v_last_cycle_start\)/i);
  assert.match(migration, /v_new_cycle_end := v_next_cycle_start - 1/i);
  assert.match(migration, /v_due_date := v_new_cycle_start/i);
});

test('first-cycle SQL paths preserve the correct joining-based anchor', () => {
  assert.match(migration, /extract\(day from p_join_date\)/i);
  assert.match(migration, /extract\(day from p_confirmed_date\)/i);
  assert.match(migration, /public\.add_resident\(/i);
  assert.match(migration, /public\.confirm_move_in\(/i);
});

test('migration leaves monthly-fixed billing on calendar-month boundaries', () => {
  assert.match(migration, /monthly_fixed remains calendar-month based/i);
  assert.match(migration, /date_trunc\('month', v_new_cycle_start\)/i);
  assert.match(migration, /public\._compute_due_date\(/i);
});

test('late tagging treats payments plus discounts as the settled balance', () => {
  assert.match(migration, /paid_amount \+ COALESCE\(discount_amount, 0\) >= total_amount/i);
  assert.match(migration, /paid_amount \+ COALESCE\(discount_amount, 0\) < total_amount/i);
});

test('frontend next-due projection uses the same permanent joining-based anchor', () => {
  assert.match(supabaseApi, /getNextJoiningBasedCycleStart\(sortedAll\[0\]\.cycle_start, r\.join_date\)/);
  assert.match(supabaseApi, /getInitialJoiningBasedCycleStart\(r\.join_date \|\| today, today\)/);
  assert.match(paymentUtils, /const openCycles = cycles\.filter\(cycle =>/);
  assert.match(paymentUtils, /Number\(cycle\.total_amount\).*Number\(cycle\.paid_amount\).*Number\(cycle\.discount_amount/);
});
