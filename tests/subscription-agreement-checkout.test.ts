import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const page = await readFile(new URL('../src/pages/Subscription.tsx', import.meta.url), 'utf8');
const adminPage = await readFile(new URL('../src/pages/AdminSubscriptionDetail.tsx', import.meta.url), 'utf8');
const adminApi = await readFile(new URL('../supabase/functions/admin-api/index.ts', import.meta.url), 'utf8');
const createPayment = await readFile(new URL('../supabase/functions/create-subscription-payment/index.ts', import.meta.url), 'utf8');
const supabaseApi = await readFile(new URL('../src/lib/supabaseAPI.ts', import.meta.url), 'utf8');

test('hostels without a subscription row see setup guidance and no checkout', () => {
  assert.match(page, /!subscription \? latestPayment\?\.source === 'lifetime' \? <div[^>]*>Lifetime subscription payment recorded\.<\/div> : <div[^>]*>Your subscription agreement is being configured by Hostelrr\. Please contact support\./);
  assert.doesNotMatch(page, /!subscription[\s\S]{0,500}startPayment/);
});

test('owner pricing and checkout use only the agreement quote', () => {
  assert.match(page, /quoteHostelSubscriptionPrice\(hostelProfile\.id\)/);
  assert.match(page, /agreementPriced = Boolean\(quoteDetails\?\.agreement_revision_id\)/);
  assert.match(page, /Payment processing fee/);
  assert.match(page, /All-inclusive total payable/);
  assert.match(page, /minimumFractionDigits: 2, maximumFractionDigits: 2/);
  assert.match(page, /!paidActive \|\| renewalWindowOpen/);
  assert.match(supabaseApi, /body: \{ hostelId, requestKey \}/);
});

test('pending order resumes from its stored snapshot without catalog inputs', () => {
  assert.match(page, /latestPayment\?\.status === 'pending' \? latestPayment\.pricing : null/);
  assert.match(page, /latestPayment\?\.status === 'pending' \|\| !paidActive \|\| renewalWindowOpen/);
  assert.doesNotMatch(page, /planId|selectedPlan|matched_plan/);
});

test('lifetime subscriptions skip agreement pricing and expiry messaging', () => {
  assert.match(page, /subscription\?\.billing_period === 'lifetime' \|\| latestPayment\?\.source === 'lifetime'/);
  assert.match(page, /lifetimeActive \? 'Lifetime access' :/);
  assert.match(page, /!lifetimePlan && !quoting && !quote/);
  assert.match(page, /latestPayment\?\.source === 'lifetime' \? <div[^>]*>Lifetime subscription payment recorded\./);
  assert.doesNotMatch(page, /valid for 10 years|No recurring payment is due|Valid through: <strong>/);
});

test('Cashfree creation calls the planless reservation RPC and trusts its amount snapshot', () => {
  assert.match(createPayment, /reserve_subscription_cashfree_order_priced[\s\S]*p_hostel_id: body\.hostelId,[\s\S]*p_request_key: body\.requestKey/);
  assert.doesNotMatch(createPayment, /planId|p_plan_id/);
  assert.match(createPayment, /order_amount: order\.amount_inr/);
  assert.match(createPayment, /agreement_revision_id: string \| null/);
  assert.match(createPayment, /pricing_snapshot: Record<string, unknown>/);
});

test('admin agreement editor uses configured hostel capacity and saves immutable revision terms', () => {
  assert.match(adminApi, /action === 'subscription_agreement_save'[\s\S]*admin_save_hostel_subscription_agreement/);
  assert.match(adminApi, /inventory_beds: inventoryResult\.count \|\| 0/);
  assert.match(adminApi, /agreement_revisions: agreementRevisions/);
  assert.match(adminPage, /const agreementBeds = Number\(hostel\?\.total_beds \|\| 0\)/);
  assert.match(adminPage, /configured_beds: agreementBeds/);
  assert.match(adminPage, /callAdmin\('subscription_agreement_save', \{ hostelId: hostel\.id, payload \}\)/);
  assert.match(adminPage, /price_per_bed_paise: perBedPaise/);
  assert.match(adminPage, /getPeriodPricePerBedPaise\(perBedPaise, agreementForm\.billingPeriod\)/);
  assert.match(adminPage, /monthly_price_per_bed_paise/);
  assert.match(adminPage, /trial_days: trialDays/);
  assert.match(adminPage, /additional_charges: previewCharges/);
  assert.match(adminPage, /agreementRevisions\.map/);
  assert.match(adminPage, /Pricing preview/);
});

test('active backend no longer reads shared catalog pricing', () => {
  assert.doesNotMatch(adminApi, /subscription_plans|subscription_plan_prices|subscription_discounts|hostel_subscription_price_overrides|plan_id/);
  assert.doesNotMatch(supabaseApi, /HostelSubscriptionSelection|planId|getHostelSubscriptionPricing/);
});
