import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import * as cashfree from '../supabase/functions/_shared/cashfree.ts';
import * as checkout from '../src/lib/cashfreeCheckout.ts';

const cashfreeWebhook = await import('../supabase/functions/_shared/cashfreeWebhook.ts').catch(() => ({} as Record<string, any>));

const projectRef = 'sandbox-project-ref';
const productionProjectRef = 'lfgouwvdwxlkirqqlwmt';
const sandboxConfig = {
  cashfreeEnvironment: 'sandbox',
  applicationEnvironment: 'sandbox',
  supabaseUrl: `https://${projectRef}.supabase.co`,
  expectedProjectRef: projectRef,
  cashfreeAppId: 'TEST-app-id',
  cashfreeSecretKey: 'never-print-this-test-secret',
};

test('Cashfree configuration selects only the endpoint matching explicit sandbox or production mode', () => {
  assert.equal(typeof cashfree.resolveCashfreeRuntimeConfiguration, 'function');
  const resolve = cashfree.resolveCashfreeRuntimeConfiguration!;
  assert.deepEqual(resolve(sandboxConfig), {
    environment: 'sandbox',
    baseUrl: 'https://sandbox.cashfree.com/pg',
    projectRef,
  });
  assert.deepEqual(resolve({
    ...sandboxConfig,
    cashfreeEnvironment: 'production',
    applicationEnvironment: 'production',
    supabaseUrl: `https://${productionProjectRef}.supabase.co`,
    expectedProjectRef: productionProjectRef,
    cashfreeAppId: 'PROD-app-id',
  }), {
    environment: 'production',
    baseUrl: 'https://api.cashfree.com/pg',
    projectRef: productionProjectRef,
  });
});

test('Cashfree configuration fails closed for missing, invalid, mismatched, or production-project sandbox config', () => {
  const resolve = cashfree.resolveCashfreeRuntimeConfiguration!;
  assert.equal(typeof resolve, 'function');
  for (const invalid of [
    { ...sandboxConfig, cashfreeEnvironment: undefined },
    { ...sandboxConfig, cashfreeEnvironment: 'staging' },
    { ...sandboxConfig, applicationEnvironment: 'production' },
    { ...sandboxConfig, expectedProjectRef: 'different-project' },
    { ...sandboxConfig, supabaseUrl: `https://${productionProjectRef}.supabase.co`, expectedProjectRef: productionProjectRef },
    { ...sandboxConfig, cashfreeAppId: 'PROD-app-id' },
  ]) assert.throws(() => resolve(invalid));
});

test('payment-attempt API path encodes the order and exact Cashfree payment ID', () => {
  assert.equal(cashfree.cashfreeOrderPaymentPath!('order/1', 'payment 2'), '/orders/order%2F1/payments/payment%202');
});

test('frontend checkout mode is explicit and can be checked against backend mode', () => {
  assert.equal(typeof checkout.resolveCashfreeSdkMode, 'function');
  const resolveMode = checkout.resolveCashfreeSdkMode!;
  assert.equal(resolveMode('sandbox'), 'sandbox');
  assert.equal(resolveMode('production'), 'production');
  assert.throws(() => resolveMode(undefined));
  assert.throws(() => resolveMode('staging'));
  assert.equal(typeof checkout.assertCashfreeEnvironmentMatch, 'function');
  assert.doesNotThrow(() => checkout.assertCashfreeEnvironmentMatch!('sandbox', 'sandbox'));
  assert.throws(() => checkout.assertCashfreeEnvironmentMatch!('sandbox', 'production'));
});

const reserved = { orderId: 'hrsub_order_1', amountPaise: 429892, currency: 'INR' };
const success = {
  cf_payment_id: 'payment_1', order_id: reserved.orderId, payment_status: 'SUCCESS',
  order_amount: 4298.92, payment_amount: 4298.92, payment_currency: 'INR',
};
const successOrder = { order_id: reserved.orderId, order_status: 'PAID', order_amount: 4298.92, order_currency: 'INR' };

test('payment attempt verification requires the matching successful attempt and paid canonical order', () => {
  assert.equal(typeof cashfreeWebhook.cashfreePaymentAttemptMatches, 'function');
  const matches = cashfreeWebhook.cashfreePaymentAttemptMatches!;
  assert.equal(matches({ reserved, eventPaymentId: 'payment_1', attempt: success, order: successOrder }), true);
  assert.equal(matches({ reserved, eventPaymentId: 'payment_old', attempt: { ...success, cf_payment_id: 'payment_old', payment_status: 'FAILED' }, order: successOrder }), false);
  assert.equal(matches({ reserved, eventPaymentId: 'payment_1', attempt: { ...success, order_id: 'another_order' }, order: successOrder }), false);
  assert.equal(matches({ reserved, eventPaymentId: 'payment_1', attempt: { ...success, payment_amount: 4298.91 }, order: successOrder }), false);
  assert.equal(matches({ reserved, eventPaymentId: 'payment_1', attempt: { ...success, payment_currency: 'USD' }, order: successOrder }), false);
  assert.equal(matches({ reserved, eventPaymentId: 'payment_1', attempt: success, order: { ...successOrder, order_status: 'ACTIVE' } }), false);
  assert.equal(matches({ reserved, eventPaymentId: 'payment_1', attempt: success, order: { ...successOrder, order_amount: 4298.91 } }), false);
});

test('webhook idempotency key is stable across retries and changes when payment state changes', async () => {
  assert.equal(typeof cashfreeWebhook.cashfreeWebhookEventKey, 'function');
  const makeKey = cashfreeWebhook.cashfreeWebhookEventKey!;
  const event = { type: 'PAYMENT_SUCCESS_WEBHOOK', orderId: reserved.orderId, cfPaymentId: 'payment_1', paymentStatus: 'SUCCESS', amount: 4298.92, currency: 'INR' };
  assert.equal(await makeKey(event), await makeKey(event));
  assert.notEqual(await makeKey(event), await makeKey({ ...event, paymentStatus: 'FAILED' }));
});

test('new webhook replay migration protects rows and exposes only service-role RPCs', async () => {
  const entries = await readdir(new URL('../supabase/migrations/', import.meta.url));
  const migrationNames = entries.filter(name => name.includes('cashfree_webhook_idempotency') && name.endsWith('.sql'));
  assert.equal(migrationNames.length, 1);
  const sql = await readFile(new URL(`../supabase/migrations/${migrationNames[0]}`, import.meta.url), 'utf8');
  assert.match(sql, /CREATE TABLE public\.subscription_cashfree_webhook_events/i);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /subscription_cashfree_webhook_events_service_role_all/i);
  assert.match(sql, /claim_subscription_cashfree_webhook_event/i);
  assert.match(sql, /finish_subscription_cashfree_webhook_event/i);
  assert.match(sql, /confirm_subscription_cashfree_payment_from_webhook/i);
  assert.match(sql, /claim_token text NOT NULL/i);
  assert.match(sql, /claim_token = excluded\.claim_token/i);
  assert.match(sql, /claim_token IS DISTINCT FROM p_claim_token/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.claim_subscription_cashfree_webhook_event\([\s\S]*?FROM PUBLIC, anon, authenticated/i);
});

test('webhook verifies canonical attempt before calling final database confirmation and claims replays first', async () => {
  const source = await readFile(new URL('../supabase/functions/cashfree-subscription-webhook/index.ts', import.meta.url), 'utf8');
  assert.match(source, /claim_subscription_cashfree_webhook_event/);
  assert.match(source, /cashfreeOrderPaymentPath/);
  assert.match(source, /cashfreePaymentAttemptMatches/);
  assert.match(source, /confirm_subscription_cashfree_payment_from_webhook/);
  assert.match(source, /claimToken = crypto\.randomUUID\(\)/);
  assert.ok(source.indexOf("const { data: claim") < source.indexOf('const attempt = await cashfreeRequest'));
  assert.ok(source.indexOf('if (!cashfreePaymentAttemptMatches') < source.indexOf('confirm_subscription_cashfree_payment_from_webhook'));
});

test('browser and order-recovery confirmation fetch an exact successful attempt before database confirmation', async () => {
  const source = await readFile(new URL('../supabase/functions/_shared/subscriptionPayments.ts', import.meta.url), 'utf8');
  assert.match(source, /cashfreeOrderPaymentsPath/);
  assert.match(source, /cashfreeOrderPaymentPath/);
  assert.match(source, /cashfreePaymentAttemptMatches/);
  assert.match(source, /p_cf_payment_id: String\(verified\.attempt\.cf_payment_id\)/);
  assert.match(source, /findVerifiedSuccessfulPaymentAttempt\(payment, order\)/);
});
