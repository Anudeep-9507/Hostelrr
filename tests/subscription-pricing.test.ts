import assert from 'node:assert/strict';
import test from 'node:test';
import { getAgreementChargeValidity, getBillingMonths, getConfirmedSubscriptionPeriod, isSubscriptionRenewalWindowOpen, istCalendarDateBoundary, parseInrToPaise, parsePercentageBasisPoints, percentageDiscountPaise, getPeriodPricePerBedPaise } from '../src/lib/subscriptionPricing';
import { normalizeMonthlyRecurringRevenue } from '../supabase/functions/admin-api/subscriptionPricing';

test('billing periods map to the supported calendar-month durations', () => {
  assert.deepEqual(['monthly','quarterly','half_yearly','yearly'].map(getBillingMonths), [1,3,6,12]);
  assert.equal(getBillingMonths('weekly'), null);
});


test('per-bed monthly rate scales with the selected billing period', () => {
  assert.deepEqual(['monthly','quarterly','half_yearly','yearly'].map(period =>
    getPeriodPricePerBedPaise(2500, period)), [2500,7500,15000,30000]);
  assert.equal(getPeriodPricePerBedPaise(null, 'quarterly'), null);
  assert.equal(getPeriodPricePerBedPaise(2500, 'weekly'), null);
  assert.equal(getPeriodPricePerBedPaise(Number.MAX_SAFE_INTEGER, 'quarterly'), null);
});
test('agreement INR inputs preserve paise and reject fractions smaller than one paise', () => {
  assert.equal(parseInrToPaise('0.29'), 29);
  assert.equal(parseInrToPaise('125.90'), 12590);
  assert.equal(parseInrToPaise('12.345'), null);
  assert.equal(parseInrToPaise('90071992547410.00'), null);
});

test('percentage discounts round once to the nearest whole paise', () => {
  assert.equal(parsePercentageBasisPoints('12.50'), 1250);
  assert.equal(percentageDiscountPaise(13074, 1250), 1634);
  assert.equal(parsePercentageBasisPoints('100.01'), null);
});

test('discount date boundaries include the selected IST end date', () => {
  assert.equal(new Date(istCalendarDateBoundary('2026-12-31', 1)).toISOString(), '2026-12-31T18:30:00.000Z');
});

test('agreement charge validity handles all-time toggles and inclusive IST date ranges safely', () => {
  assert.deepEqual(getAgreementChargeValidity(true, '', ''), {
    valid_all_time: true, valid_starts_at: null, valid_ends_at: null,
  });
  assert.deepEqual(getAgreementChargeValidity(false, '', ''), {
    valid_all_time: false, valid_starts_at: null, valid_ends_at: null,
  });
  assert.deepEqual(getAgreementChargeValidity(false, '2026-12-05', '2026-12-05'), {
    valid_all_time: false,
    valid_starts_at: '2026-12-05T00:00:00+05:30',
    valid_ends_at: '2026-12-06T00:00:00+05:30',
  });
  assert.equal(getAgreementChargeValidity(false, '2026-12-06', '2026-12-05').valid_starts_at, null);
  assert.equal(getAgreementChargeValidity(false, 'invalid', '2026-12-05').valid_ends_at, null);
});

test('renewal opens during the final three IST calendar days', () => {
  const now = new Date('2026-11-28T12:00:00+05:30');
  assert.equal(isSubscriptionRenewalWindowOpen('2026-12-02T00:00:00+05:30', now), false);
  assert.equal(isSubscriptionRenewalWindowOpen('2026-12-01T23:59:59+05:30', now), true);
  assert.equal(isSubscriptionRenewalWindowOpen(null, now), false);
});

test('MRR uses agreement recurring values normalized by billing period', () => {
  assert.deepEqual([1,3,6,12].map(months => normalizeMonthlyRecurringRevenue(1200 * months, months)), [1200,1200,1200,1200]);
});

test('confirmed payments start trials immediately and extend from a future paid period', () => {
  const confirmedAt = new Date('2026-11-28T10:00:00Z');
  const trial = getConfirmedSubscriptionPeriod({ confirmedAt, billingMonths: 3, isTrialing: true,
    existingPaidPeriodEnd: new Date('2026-12-12T10:00:00Z') });
  assert.equal(trial.startsAt.toISOString(), confirmedAt.toISOString());
  const renewal = getConfirmedSubscriptionPeriod({ confirmedAt, billingMonths: 1, isTrialing: false,
    existingPaidPeriodEnd: new Date('2026-12-31T10:00:00Z') });
  assert.equal(renewal.startsAt.toISOString(), '2026-12-31T10:00:00.000Z');
  assert.equal(renewal.endsAt.toISOString(), '2027-01-31T10:00:00.000Z');
});
