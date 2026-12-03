import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migration = await readFile(new URL('../supabase/migrations/20261130105000_hostel_subscription_agreement_management.sql', import.meta.url), 'utf8');
const agreements = await readFile(new URL('../supabase/migrations/20261129100000_hostel_subscription_agreements.sql', import.meta.url), 'utf8');
const cashfreePayments = await readFile(new URL('../supabase/migrations/20261127160000_cashfree_subscription_payments.sql', import.meta.url), 'utf8');
const pricing = await readFile(new URL('../supabase/migrations/20261128154242_subscription_pricing_management.sql', import.meta.url), 'utf8');
const adminApi = await readFile(new URL('../supabase/functions/admin-api/index.ts', import.meta.url), 'utf8');
const cashfreeWebhook = await readFile(new URL('../supabase/functions/cashfree-subscription-webhook/index.ts', import.meta.url), 'utf8');
const cashfreeVerify = await readFile(new URL('../supabase/functions/verify-subscription-payment/index.ts', import.meta.url), 'utf8');
const supabaseApi = await readFile(new URL('../src/lib/supabaseAPI.ts', import.meta.url), 'utf8');
const compact = (value: string) => value.toLowerCase().replace(/\s+/g, '');

test('agreement save is admin-only and validates the submitted count against every bed row', () => {
  const sql = compact(migration);
  assert.match(sql, /admin_save_hostel_subscription_agreement\(p_hostel_iduuid,p_payloadjsonb\)/);
  assert.match(sql, /ifnotpublic\.is_platform_admin\(\)then/);
  assert.match(sql, /selectcount\(\*\)::integerintov_bedsfrompublic\.bedswherehostel_id=p_hostel_id/);
  assert.match(sql, /v_expected_bedsisdistinctfromv_beds/);
  assert.match(adminApi, /action === 'subscription_agreement_save'/);
  assert.match(adminApi, /admin_save_hostel_subscription_agreement/);
  assert.match(adminApi, /inventory_beds: inventoryResult\.count \|\| 0/);
});

test('agreement revisions retain database-enforced immutable terms and bounded trial days', () => {
  assert.match(migration, /trial_days smallint NOT NULL DEFAULT 14/i);
  assert.match(migration, /CHECK \(trial_days BETWEEN 0 AND 90\)/i);
  assert.match(agreements, /to_jsonb\(NEW\) - 'status'\) IS DISTINCT FROM \(to_jsonb\(OLD\) - 'status'\)/i);
  assert.match(agreements, /Agreement revision terms are immutable/i);
  assert.match(migration, /public\.transition_hostel_subscription_agreement_revision\(v_agreement\.id, v_revision_id, 'effective'\)/i);
  assert.match(migration, /p_new_status = 'effective'[\s\S]*h\.user_id = auth\.uid\(\)/i);
});

test('agreement edits schedule at paid-period end and do not update a paid period', () => {
  const sql = compact(migration);
  assert.match(sql, /whenv_subscription\.statusin\('active','suspended'\)andv_subscription\.current_period_end>now\(\)thenv_subscription\.current_period_end/);
  const save = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement'), migration.indexOf('-- For hostels with an enabled agreement'));
  assert.doesNotMatch(save, /SET[^;]*current_period_(?:start|end)\s*=/i);
  assert.match(save, /IF NOT v_has_subscription[\s\S]*INSERT INTO public\.hostel_subscriptions/i);
  assert.match(save, /v_existing_scheduled\.effective_from <= now\(\)[\s\S]*v_existing_scheduled\.id, 'effective'/i);
  assert.match(migration, /v_revision\.status = 'scheduled' AND v_revision\.effective_from <= now\(\)[\s\S]*v_revision\.id, 'effective'/i);
});

test('new agreement quote snapshots and payment confirmation retain exact paise', () => {
  const sql = compact(migration);
  assert.match(sql, /'base_amount_paise',v_base_paise/);
  assert.match(sql, /'additional_charges_paise',v_charges_paise/);
  assert.match(sql, /'total_paise',v_total_paise/);
  assert.match(sql, /p_order_amount\*100<>trunc\(p_order_amount\*100\)/);
  assert.match(sql, /p_order_amount\*100<>v_amount_paise/);
  assert.doesNotMatch(sql, /round\(p_order_amount,2\)/);
  assert.match(migration, /ALTER COLUMN amount_inr TYPE numeric\(12,2\)/i);
  assert.match(migration, /ALTER COLUMN effective_amount_inr TYPE numeric\(12,2\)/i);
});

test('pending Cashfree orders resume before renewal eligibility using the original row', () => {
  const reserve = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order_priced'), migration.indexOf('CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment'));
  const requestKeyLookup = reserve.indexOf('WHERE hostel_id = p_hostel_id AND request_key = p_request_key');
  const crossKeyPendingLookup = reserve.indexOf("WHERE hostel_id = p_hostel_id AND status = 'pending'");
  const renewalCheck = reserve.indexOf('subscription_cashfree_renewal_window_open');
  assert.ok(requestKeyLookup >= 0 && crossKeyPendingLookup > requestKeyLookup);
  assert.ok(renewalCheck > crossKeyPendingLookup);
  assert.match(reserve.slice(requestKeyLookup, crossKeyPendingLookup), /RETURN v_order\.id/i);
  assert.match(reserve.slice(crossKeyPendingLookup, renewalCheck), /RETURN v_order\.id/i);
  assert.match(reserve, /SELECT \* INTO v_hostel FROM public\.hostels WHERE id = p_hostel_id FOR UPDATE/i);
});

test('agreement quotes and bed count mutations lock the hostel before inventory access', () => {
  const sql = compact(migration);
  assert.match(sql, /createtriggerlock_hostel_bed_inventorybeforeinsertordeleteorupdateofhostel_idonpublic\.beds/);
  assert.match(sql, /createorreplacefunctionpublic\.lock_hostel_bed_inventory\(\)/);
  assert.match(sql, /whereid=new\.hostel_idforupdate/);
  assert.match(sql, /whereid=old\.hostel_idforupdate/);
  assert.match(sql, /whereidin\(old\.hostel_id,new\.hostel_id\)orderbyidforupdate/);
  for (const name of ['admin_save_hostel_subscription_agreement', 'quote_hostel_subscription_price', 'reserve_subscription_cashfree_order_priced']) {
    const start = migration.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
    const next = migration.indexOf('CREATE OR REPLACE FUNCTION public.', start + 1);
    const body = migration.slice(start, next < 0 ? undefined : next);
    assert.match(body, /SELECT \* INTO v_hostel FROM public\.hostels WHERE id = p_hostel_id FOR UPDATE/i, `${name} must lock before bed count or quote`);
  }
  // Existing add/edit/copy/delete flows mutate public.beds directly; the database trigger protects all of them.
  assert.match(supabaseApi, /\.from\('beds'\)\.insert\(bedsToInsert\)/);
  assert.match(supabaseApi, /\.from\('beds'\)\s*\.delete\(\)/);
  assert.match(supabaseApi, /\.from\('beds'\)\.insert\(beds\)/);
  assert.match(supabaseApi, /\.from\('beds'\)\.update\(/);
});

test('paise pricing covers fractional bed rates, charges, percentage rounding, and fixed discounts', () => {
  const sql = compact(migration);
  assert.match(sql, /v_base_paise:=v_beds::numeric\*v_revision\.price_per_bed_paise::numeric/);
  assert.match(sql, /sum\(\(charge->>'amount_paise'\)::numeric\)/);
  assert.match(sql, /v_discount_paise:=round\(v_subtotal_paise\*v_revision\.discount_percentage\/100\)/);
  assert.match(sql, /v_discount_paise:=v_revision\.discount_amount_paise/);

  // 3 beds x ₹10.25 + ₹99.99 = ₹130.74; 12.5% is 1,634.25 paise,
  // explicitly rounded to 1,634 paise. Fixed discounts remain exact paise.
  const basePaise = 3n * 1025n;
  const subtotalPaise = basePaise + 9999n;
  const percentageDiscountPaise = (subtotalPaise * 1250n + 5000n) / 10000n;
  assert.equal(basePaise, 3075n);
  assert.equal(subtotalPaise, 13074n);
  assert.equal(percentageDiscountPaise, 1634n);
  assert.equal(subtotalPaise - 1000n, 12074n);
});

test('Cashfree verification and webhook use the same amount validation path', () => {
  assert.match(cashfreeVerify, /confirmVerifiedOrder\(serviceClient, payment, order\)/);
  assert.match(cashfreeWebhook, /cashfreePaymentAttemptMatches/);
  assert.match(cashfreeWebhook, /confirm_subscription_cashfree_payment_from_webhook/);
  assert.match(cashfreeWebhook, /cashfreeRupeesToPaise\(orderAmount\)/);
  assert.match(cashfreeWebhook, /payloadPaise !== reservedPaise/);
});

test('INR scale migration is exact for the existing integer-valued amount columns', () => {
  assert.match(cashfreePayments, /amount_inr integer NOT NULL/i);
  assert.match(pricing, /ADD COLUMN IF NOT EXISTS effective_amount_inr integer/i);
  assert.match(pricing, /ADD COLUMN IF NOT EXISTS recurring_amount_inr integer/i);
  assert.match(pricing, /discount_amount_inr integer NOT NULL/i);
  assert.match(migration, /amount_inr TYPE numeric\(12,2\) USING amount_inr::numeric\(12,2\)/i);
  assert.match(migration, /discount_amount_inr TYPE numeric\(12,2\) USING discount_amount_inr::numeric\(12,2\)/i);
  assert.match(migration, /effective_amount_inr TYPE numeric\(12,2\) USING effective_amount_inr::numeric\(12,2\)/i);
  assert.match(migration, /recurring_amount_inr TYPE numeric\(12,2\) USING recurring_amount_inr::numeric\(12,2\)/i);
});

test('new hostel inserts defer trial dates and create the disabled agreement placeholder', () => {
  const trigger = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.start_hostel_subscription_trial'),
    migration.indexOf('CREATE OR REPLACE FUNCTION public.hostel_subscription_can_write'),
  );
  assert.match(trigger, /INSERT INTO public\.hostel_subscription_agreements\(hostel_id, enabled\)[\s\S]*VALUES \(NEW\.id, false\)/i);
  assert.doesNotMatch(trigger, /INSERT INTO public\.hostel_subscriptions/i);
  assert.doesNotMatch(trigger, /trial_started_at|trial_ends_at|make_interval/i);
  assert.match(migration, /a\.hostel_id = p_hostel_id AND NOT a\.enabled[\s\S]*NOT EXISTS \([\s\S]*hostel_subscriptions s[\s\S]*s\.hostel_id = p_hostel_id/i);
  assert.match(migration, /IF NOT v_has_subscription AND EXISTS[\s\S]*initial subscription agreement has not been configured/i);
});

test('first agreement save starts an uninitialized trial once, using revision trial_days', () => {
  const save = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement'),
    migration.indexOf('-- For hostels with an enabled agreement'),
  );
  assert.match(save, /IF NOT v_has_subscription[\s\S]*subscription_cashfree_orders o[\s\S]*o\.status = 'paid'[\s\S]*subscription_payment_submissions s[\s\S]*s\.status = 'approved'[\s\S]*CASE WHEN v_trial_days = 0 THEN 'expired' ELSE 'trialing' END[\s\S]*CASE WHEN v_trial_days = 0 THEN now\(\) - interval '1 microsecond' ELSE now\(\) END[\s\S]*now\(\) \+ make_interval\(days => v_trial_days\)/i);
  assert.match(save, /ELSIF v_subscription\.status = 'trialing'[\s\S]*v_subscription\.trial_started_at IS NULL[\s\S]*v_subscription\.trial_ends_at IS NULL[\s\S]*current_period_start IS NULL[\s\S]*current_period_end IS NULL[\s\S]*trial_ends_at = now\(\) \+ make_interval\(days => v_trial_days\)/i);
  assert.match(save, /WHERE id = v_subscription\.id[\s\S]*AND status = 'trialing'[\s\S]*AND trial_started_at IS NULL[\s\S]*AND current_period_start IS NULL[\s\S]*AND current_period_end IS NULL/i);
  assert.ok(save.indexOf('INSERT INTO public.hostel_subscription_agreement_revisions') < save.indexOf('UPDATE public.hostel_subscriptions'));
  assert.match(save, /SELECT \* INTO v_hostel FROM public\.hostels WHERE id = p_hostel_id FOR UPDATE/i);
  assert.match(migration, /IF v_subscription\.status = 'trialing'[\s\S]*v_subscription\.trial_started_at IS NULL[\s\S]*initial subscription agreement has not been configured/i);
});

test('repeat agreement saves preserve initialized trials and paid subscriptions', () => {
  const save = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement'),
    migration.indexOf('-- For hostels with an enabled agreement'),
  );
  const trialInit = save.slice(save.indexOf('IF NOT v_has_subscription'));
  assert.match(trialInit, /ELSIF v_subscription\.status = 'trialing'[\s\S]*trial_started_at IS NULL/i);
  assert.doesNotMatch(trialInit, /SET status\s*=\s*'trialing'/i);
  assert.doesNotMatch(save, /UPDATE public\.hostel_subscriptions[\s\S]*SET[\s\S]*current_period_start\s*=/i);
  assert.doesNotMatch(save, /UPDATE public\.hostel_subscriptions[\s\S]*SET[\s\S]*current_period_end\s*=/i);
  assert.doesNotMatch(save, /UPDATE public\.hostel_subscriptions[\s\S]*SET[\s\S]*trial_ends_at[\s\S]*WHERE[\s\S]*status\s*<>\s*'trialing'/i);
  assert.match(save, /AND status = 'trialing'[\s\S]*AND trial_started_at IS NULL[\s\S]*AND current_period_start IS NULL[\s\S]*AND current_period_end IS NULL/i);
});

test('zero-day agreement gives no trial access while positive durations retain exact trial days', () => {
  const save = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement'),
    migration.indexOf('-- For hostels with an enabled agreement'),
  );
  assert.match(save, /CASE WHEN v_trial_days = 0 THEN 'expired' ELSE 'trialing' END/i);
  assert.match(save, /CASE WHEN v_trial_days = 0 THEN now\(\) - interval '1 microsecond' ELSE now\(\) END/i);
  assert.match(save, /now\(\) \+ make_interval\(days => v_trial_days\)/i);
  assert.match(migration, /s\.status IN \('trialing', 'active'\) AND s\.trial_ends_at > now\(\)/i);
  assert.match(migration, /v_trial_days NOT BETWEEN 0 AND 90/i);
});

test('zero-day marker is excluded from trial and paid-expiry reminders', () => {
  const reminders = migration.slice(
    migration.lastIndexOf('CREATE OR REPLACE FUNCTION public.create_subscription_expiry_reminders'),
    migration.indexOf('REVOKE ALL ON FUNCTION public.create_subscription_expiry_reminders', migration.lastIndexOf('CREATE OR REPLACE FUNCTION public.create_subscription_expiry_reminders')),
  );
  assert.match(reminders, /s\.status='expired' AND s\.current_period_end IS NULL[\s\S]*s\.trial_ends_at - s\.trial_started_at = interval '1 microsecond'/i);
  assert.match(reminders, /s\.status IN \('trialing','active','expired'\)/i);
  assert.match(migration, /CASE WHEN v_trial_days = 0 THEN 'expired' ELSE 'trialing' END[\s\S]*CASE WHEN v_trial_days = 0 THEN now\(\) - interval '1 microsecond'/i);
});

test('payment after a zero-day agreement activates the expired subscription using reserved terms', () => {
  const confirm = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment'),
    migration.indexOf('REVOKE ALL ON FUNCTION public.confirm_subscription_cashfree_payment'),
  );
  assert.match(confirm, /v_period_start := CASE WHEN v_subscription\.status = 'trialing' THEN now\(\)[\s\S]*ELSE greatest\(now\(\), coalesce\(v_subscription\.current_period_end, now\(\)\)\)/i);
  assert.match(confirm, /UPDATE public\.hostel_subscriptions SET[\s\S]*status = 'active'[\s\S]*current_period_start = CASE/i);
  assert.match(confirm, /v_amount_paise := coalesce\(v_order\.amount_paise, v_order\.amount_inr \* 100\)/i);
  assert.match(confirm, /p_order_amount \* 100 <> v_amount_paise/i);
});

test('existing hostel rows are not backfilled or rewritten for deferred trial initialization', () => {
  assert.doesNotMatch(migration, /^UPDATE public\.hostel_subscriptions\b/im);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.start_hostel_subscription_trial\(\)[\s\S]*?ON CONFLICT \(hostel_id\) DO NOTHING/i);
  assert.match(migration, /WHERE id = v_subscription\.id[\s\S]*AND trial_started_at IS NULL/i);
});
