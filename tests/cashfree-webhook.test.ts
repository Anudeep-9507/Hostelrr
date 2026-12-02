import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { cashfreeRupeesToPaise, verifyCashfreeWebhookSignature } from '../supabase/functions/_shared/cashfree.ts';

const secret = 'sandbox-test-webhook-secret';
const timestamp = '1732700000000';
const rawBody = new TextEncoder().encode('{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"hrsub_test"}}}');
const signatureFor = (body: Uint8Array) => createHmac('sha256', secret).update(timestamp).update(body).digest('base64');

test('Cashfree webhook signature verifies exact timestamp and raw body', async () => {
  assert.equal(await verifyCashfreeWebhookSignature(rawBody, timestamp, signatureFor(rawBody), secret), true);
});

test('Cashfree webhook signature rejects a body changed after signing', async () => {
  const changedBody = new TextEncoder().encode('{"type":"PAYMENT_FAILED_WEBHOOK"}');
  assert.equal(await verifyCashfreeWebhookSignature(changedBody, timestamp, signatureFor(rawBody), secret), false);
});

test('Cashfree webhook signature rejects malformed Base64', async () => {
  assert.equal(await verifyCashfreeWebhookSignature(rawBody, timestamp, 'not-base64!', secret), false);
});

test('Cashfree amount conversion preserves paise and rejects fractions of a paise', () => {
  assert.equal(cashfreeRupeesToPaise(125.5), 12550);
  assert.equal(cashfreeRupeesToPaise('0.01'), 1);
  assert.equal(cashfreeRupeesToPaise('125.001'), null);
  assert.equal(cashfreeRupeesToPaise('1e2'), null);
});
