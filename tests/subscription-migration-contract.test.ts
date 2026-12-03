import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migration = await readFile(new URL('../supabase/migrations/20261202041946_single_hostel_subscription_agreement.sql', import.meta.url), 'utf8');
const cleanup = await readFile(new URL('../supabase/migrations/20261202045541_single_hostel_subscription_agreement_cleanup.sql', import.meta.url), 'utf8');
const normalized = migration.toLowerCase().replace(/\s+/g, '');
const allMigrations = `${migration}\n${cleanup}`;

test('expand migration adds agreement RPCs without breaking deployed callers', () => {
  assert.match(migration, /^BEGIN;/i);
  assert.match(migration, /COMMIT;\s*$/i);
  assert.doesNotMatch(migration, /DROP (?:TABLE|COLUMN|FUNCTION)|DROP CONSTRAINT/i);
  assert.doesNotMatch(migration, /\bCASCADE\b/i);
  assert.match(migration, /quote_hostel_subscription_price\(p_hostel_id uuid\)/i);
  assert.match(migration, /reserve_subscription_cashfree_order_priced\(p_hostel_id uuid, p_request_key uuid\)/i);
});

test('cleanup migration removes shared pricing schema only in contract phase', () => {
  for (const table of ['subscription_plans','subscription_plan_prices','subscription_discounts','hostel_subscription_price_overrides']) {
    assert.match(cleanup, new RegExp(`DROP TABLE IF EXISTS public\\.${table}`, 'i'));
  }
  assert.match(cleanup, /DROP COLUMN IF EXISTS plan_id/i);
  assert.match(cleanup, /DROP FUNCTION IF EXISTS public\.admin_save_subscription_pricing/i);
  assert.match(cleanup, /DROP FUNCTION IF EXISTS public\.get_hostel_subscription_pricing/i);
  assert.match(cleanup, /CREATE OR REPLACE FUNCTION public\.confirm_subscription_cashfree_payment/i);
  assert.match(cleanup, /CREATE OR REPLACE FUNCTION public\.get_hostel_subscription/i);
  assert.match(cleanup, /CREATE OR REPLACE FUNCTION public\.admin_save_hostel_subscription_agreement/i);
  assert.doesNotMatch(cleanup, /DROP FUNCTION IF EXISTS public\.admin_(?:set|get)_subscription_payment_settings/i);
  assert.doesNotMatch(cleanup, /DROP COLUMN IF EXISTS (?:default_trial_days|upi_vpa|payee_name)/i);
  assert.doesNotMatch(allMigrations.replace(/^\s*--.*$/gm, ''), /\bCASCADE\b/i);
});

test('agreement quote and reservation RPCs have no plan arguments or catalog fallback', () => {
  assert.match(migration, /quote_hostel_subscription_price\(p_hostel_id uuid\)/i);
  assert.match(migration, /reserve_subscription_cashfree_order_priced\(p_hostel_id uuid, p_request_key uuid\)/i);
  assert.doesNotMatch(normalized, /p_plan_id|subscription_plans|quote_hostel_subscription_price_legacy/);
  assert.match(migration, /public\.user_owns_hostel\(p_hostel_id\)/i);
  assert.match(migration, /v_beds <> v_revision\.configured_beds/i);
});

test('cleanup replaces agreement save before removing revision plan columns', () => {
  const saveStart = cleanup.indexOf('CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement');
  const saveEnd = cleanup.indexOf('REVOKE ALL ON FUNCTION public.admin_save_hostel_subscription_agreement', saveStart);
  const dropColumns = cleanup.indexOf('ALTER TABLE public.hostel_subscription_agreement_revisions');
  assert.ok(saveStart > dropColumns);
  assert.ok(saveEnd > saveStart);
  assert.doesNotMatch(cleanup.slice(saveStart, saveEnd), /plan_id|plan_name_snapshot|subscription_plans/i);
  assert.match(migration, /plan_name_snapshot,request_key/);
});

test('cleanup keeps hostel deletion protections without retired plan dependencies', () => {
  const start = cleanup.indexOf('CREATE OR REPLACE FUNCTION public.guard_hostel_delete_with_history');
  const end = cleanup.indexOf('$function$;', start);
  const droppedPlanReferences = /subscription_discounts|hostel_subscription_price_overrides|\b(?:plan_id|pricing_bed_count|scheduled_plan_id|admin_assigned_plan_id)\b/i;
  const guard = cleanup.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(guard, /SECURITY DEFINER/i);
  assert.match(guard, /SET search_path = pg_catalog, public, pg_temp/i);
  assert.doesNotMatch(guard, droppedPlanReferences);
  for (const table of ['beds', 'rooms', 'floors', 'owner_notes', 'hostel_error_reports', 'onboarding',
    'resident_photo_uploads', 'join_photo_upload_intents', 'bed_layout_templates', 'residents',
    'payment_cycles', 'payments', 'activity_logs', 'subscription_payment_submissions',
    'subscription_cashfree_orders', 'subscription_reminder_deliveries', 'join_requests',
    'hostel_subscription_agreements', 'subscription_admin_audit']) {
    assert.match(guard, new RegExp(`public\\.${table}`, 'i'));
  }
  assert.match(cleanup, /REVOKE ALL ON FUNCTION public\.guard_hostel_delete_with_history\(\) FROM PUBLIC, anon, authenticated, service_role/i);
  assert.doesNotMatch(cleanup, /DROP TRIGGER|CREATE TRIGGER/i);
  assert.ok(start < cleanup.indexOf('DROP TABLE IF EXISTS public.subscription_discounts'));
});

test('cleanup replaces planless reservation before dropping temporary snapshot column', () => {
  const start = cleanup.indexOf('CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order_priced');
  const end = cleanup.indexOf('$function$;', start);
  const dropSnapshotColumn = cleanup.indexOf('DROP COLUMN IF EXISTS plan_name_snapshot');
  const reservation = cleanup.slice(start, end);
  assert.ok(start >= 0 && end > start && start < dropSnapshotColumn);
  assert.doesNotMatch(reservation, /plan_name_snapshot|plan_id|subscription_plans/i);
  assert.match(cleanup, /REVOKE ALL ON FUNCTION public\.reserve_subscription_cashfree_order_priced\(uuid, uuid\) FROM PUBLIC, anon/i);
  assert.match(cleanup, /GRANT EXECUTE ON FUNCTION public\.reserve_subscription_cashfree_order_priced\(uuid, uuid\) TO authenticated/i);
  assert.match(reservation, /status = 'pending'[\s\S]*?IF FOUND THEN RETURN v_order\.id; END IF;[\s\S]*?subscription_cashfree_renewal_window_open/i);
});

test('cleanup replacement function bodies no longer depend on retired plan objects', () => {
  const bodies = [...cleanup.matchAll(/CREATE OR REPLACE FUNCTION[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/gi)];
  const retiredObjectReference = /subscription_plans|subscription_plan_prices|subscription_discounts|hostel_subscription_price_overrides|plan_name_snapshot|\b(?:plan_id|pricing_bed_count|scheduled_plan_id|admin_assigned_plan_id)\b/i;
  assert.ok(bodies.length > 0);
  for (const [, body] of bodies) assert.doesNotMatch(body, retiredObjectReference);
});

test('pending order reuse precedes renewal checks and returns the existing row', () => {
  const pending = normalized.indexOf("select*intov_orderfrompublic.subscription_cashfree_orderswherehostel_id=p_hostel_idandstatus='pending'");
  const renewal = normalized.indexOf('subscription_cashfree_renewal_window_open');
  assert.ok(pending >= 0 && renewal > pending);
  assert.match(migration, /IF FOUND THEN RETURN v_order\.id; END IF;[\s\S]*?subscription_cashfree_renewal_window_open/i);
});

test('Cashfree order rows and immutable JSON snapshots are preserved', () => {
  assert.doesNotMatch(cleanup, /DROP TABLE[^;]*subscription_cashfree_orders/i);
  assert.doesNotMatch(allMigrations, /SET[^;]*pricing_snapshot/i);
  assert.match(migration, /pricing_snapshot\)/i);
  assert.match(migration, /plan_name_snapshot,request_key/);
  assert.match(migration, /'Hostel subscription agreement'/);
  assert.match(allMigrations, /amount_paise/);
  assert.match(cleanup, /p_order_amount\*100<>v_amount_paise/);
  assert.match(cleanup, /v_order\.agreement_revision_id IS NOT NULL AND NOT EXISTS/);
});

test('owner subscription response handles a missing subscription without inventing a quote', () => {
  assert.match(cleanup, /LEFT JOIN public\.hostel_subscriptions/i);
  assert.match(cleanup, /'subscription',to_jsonb\(s\)/i);
  assert.match(cleanup, /'bed_count',\(SELECT count\(\*\) FROM public\.beds/i);
  assert.match(migration, /The hostel subscription agreement is not configured/i);
});

test('reminder timing and zero-day exclusion stay intact with agreement wording', () => {
  assert.match(cleanup, /create_subscription_expiry_reminders\(\)/i);
  assert.match(cleanup, /trial_ends_at - s\.trial_started_at = interval '1 microsecond'/i);
  assert.match(cleanup, /Open your subscription page to renew/);
  assert.doesNotMatch(cleanup, /View plans to renew/i);
});
