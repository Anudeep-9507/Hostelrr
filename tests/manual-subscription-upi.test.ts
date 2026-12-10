import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migration = await readFile(new URL('../supabase/migrations/20261210103423_manual_subscription_upi_payments.sql', import.meta.url), 'utf8');
const adminApi = await readFile(new URL('../supabase/functions/admin-api/index.ts', import.meta.url), 'utf8');
const adminDetail = await readFile(new URL('../src/pages/AdminSubscriptionDetail.tsx', import.meta.url), 'utf8');
const ownerPage = await readFile(new URL('../src/pages/Subscription.tsx', import.meta.url), 'utf8');
const supabaseApi = await readFile(new URL('../src/lib/supabaseAPI.ts', import.meta.url), 'utf8');

test('each immutable agreement revision stores its selected payment method separately', () => {
  assert.match(migration, /hostel_subscription_agreement_payment_methods/);
  assert.match(migration, /payment_method text NOT NULL CHECK \(payment_method IN \('cashfree','manual_upi'\)\)/);
  assert.match(migration, /admin_save_hostel_subscription_agreement_legacy/);
  assert.match(migration, /payment_method',v_method/);
  assert.match(migration, /PERFORM public\.quote_hostel_subscription_price_internal\(p_hostel_id\)/);
  assert.match(migration, /current_period_end=v_end/);
});

test('manual UPI quotes exclude Cashfree recovery and Cashfree checkout is rejected server-side', () => {
  assert.match(migration, /IF v_method='manual_upi' THEN/);
  assert.match(migration, /'payment_processing_charge_paise',0/);
  assert.match(migration, /This agreement uses Manual UPI\. Cashfree checkout is disabled/);
  assert.match(migration, /reserve_subscription_cashfree_order_priced_legacy/);
});

test('manual dues support partial instalments with database-enforced outstanding balance', () => {
  assert.match(migration, /CREATE TABLE public\.subscription_manual_dues/);
  assert.match(migration, /amount_received_paise bigint NOT NULL DEFAULT 0/);
  assert.match(migration, /'partially_paid'/);
  assert.match(migration, /CREATE TABLE public\.subscription_manual_payment_transactions/);
  assert.match(migration, /p_amount_paise > v_due\.amount_due_paise-v_due\.amount_received_paise/);
  assert.match(migration, /amount_received_paise=amount_received_paise\+p_amount_paise/);
});

test('owner can see manual due balance and does not get Cashfree checkout controls', () => {
  assert.match(supabaseApi, /get_hostel_manual_subscription_due/);
  assert.match(ownerPage, /getHostelManualSubscriptionDue/);
  assert.match(ownerPage, /quoteDetails\?\.payment_method === 'manual_upi'/);
  assert.match(ownerPage, /quoteDetails\?\.payment_method !== 'manual_upi'/);
  assert.match(ownerPage, /Remaining:/);
  assert.match(ownerPage, /manualDue\.status === 'paid'/);
  assert.match(ownerPage, /latestPayment\?\.status === 'pending'/);
  assert.match(ownerPage, /latestPayment\?\.status === 'pending'/);
});

test('admin agreement toggle, instalment recording, and WhatsApp reminder use owner contact', () => {
  assert.match(adminDetail, /paymentMethod:'manual_upi'/);
  assert.match(adminDetail, /paymentMethod:'cashfree'/);
  assert.match(adminDetail, /Record instalment/);
  assert.match(adminDetail, /Remind on WhatsApp/);
  assert.match(adminDetail, /getWhatsAppUrl\(ownerPhone/);
  assert.match(adminApi, /subscription_manual_payment_record/);
  assert.match(adminApi, /manual_dues:/);
});

test('legacy one-shot manual payment workflow is no longer present', () => {
  assert.doesNotMatch(migration, /CREATE TABLE public\.subscription_manual_payments/);
  assert.doesNotMatch(adminDetail, /Confirm manual payment received/);
  assert.doesNotMatch(adminDetail, /showManualPayment/);
});
