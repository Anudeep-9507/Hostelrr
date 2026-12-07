import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getAdminSubscriptionStatus } from '../src/lib/adminSubscriptionStatus';

const migration = await readFile(new URL('../supabase/migrations/20261207071837_assign_trial_without_agreement.sql', import.meta.url), 'utf8');
const appContext = await readFile(new URL('../src/context/AppContext.tsx', import.meta.url), 'utf8');
const adminApi = await readFile(new URL('../supabase/functions/admin-api/index.ts', import.meta.url), 'utf8');

test('scheduled paid period becomes active as trial ends', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  assert.equal(getAdminSubscriptionStatus({
    status: 'trialing', trial_ends_at: '2026-12-07T11:59:00Z',
    current_period_start: '2026-12-07T11:59:00Z', current_period_end: '2027-01-07T11:59:00Z',
  }, now), 'active');
  assert.equal(getAdminSubscriptionStatus({
    status: 'trialing', trial_ends_at: '2026-12-07T11:59:00Z',
    current_period_start: '2026-12-07T12:01:00Z', current_period_end: '2027-01-07T12:01:00Z',
  }, now), 'expired');
});

test('admin end-trial promotes a paid period that already started', () => {
  assert.match(migration, /v_paid_period_active := v_sub\.status='trialing'[\s\S]*current_period_start<=now\(\) AND v_sub\.current_period_end>now\(\)/);
  assert.match(migration, /IF v_paid_period_active THEN[\s\S]*status='active'/);
  assert.match(migration, /Paid access has started; the trial can only be ended/);
});

test('automatic activation is idempotently scheduled and owner access refreshes at period boundaries', () => {
  assert.match(migration, /WHERE status='trialing'[\s\S]*trial_ends_at<=now\(\)[\s\S]*current_period_start<=now\(\)[\s\S]*current_period_end>now\(\)/);
  assert.match(migration, /hostelrr-subscription-trial-activation','\* \* \* \* \*'/);
  assert.match(appContext, /boundaries = subscriptionOverview\.writable === true[\s\S]*\[trialEnd, paidStart, paidEnd\]/);
  assert.match(appContext, /void syncStateWithDb\(\)/);
  assert.match(adminApi, /current_period_start \|\| ''\)\.getTime\(\) <= now[\s\S]*return 'active'/);
});
