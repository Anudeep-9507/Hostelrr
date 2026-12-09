import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { enforceJoinSubmissionRateLimit } from '../supabase/functions/resident-photo/join-rate-limit.ts';

test('join submission rate limit allows up to 10 requests per IP window', async () => {
  let consumedHash = '';
  const result = await enforceJoinSubmissionRateLimit(
    '  203.0.113.10  ',
    async (ip) => 'hash:' + ip,
    async (hash) => {
      consumedHash = hash;
      return { data: 10, error: null };
    },
  );

  assert.deepEqual(result, { allowed: true });
  assert.equal(consumedHash, 'hash:203.0.113.10');
});

test('join submission rate limit rejects requests above the existing quota', async () => {
  const result = await enforceJoinSubmissionRateLimit(
    '203.0.113.10',
    async (ip) => 'hash:' + ip,
    async () => ({ data: 11, error: null }),
  );

  assert.deepEqual(result, {
    allowed: false,
    status: 429,
    message: 'Too many join requests. Try again later.',
  });
});

test('join submission rate limit fails closed when trusted client IP is unavailable', async () => {
  let consumeCalled = false;
  const result = await enforceJoinSubmissionRateLimit(
    null,
    async (ip) => ip,
    async () => {
      consumeCalled = true;
      return { data: 1, error: null };
    },
  );

  assert.equal(result.allowed, false);
  assert.equal(result.status, 503);
  assert.equal(consumeCalled, false);
});

test('join-submit rate-limits no-photo attempts before validation while photo intents retain their quota', () => {
  const source = readFileSync(
    new URL('../supabase/functions/resident-photo/index.ts', import.meta.url),
    'utf8',
  );
  const intentStart = source.indexOf("if (action === 'join-intent')");
  const submitStart = source.indexOf("if (action === 'join-submit')");
  const intentRateLimit = source.indexOf("admin.rpc('consume_join_photo_rate_limit'", intentStart);
  const uploadIdDeclaration = source.indexOf("const uploadId = String(body.uploadId || '')", submitStart);
  const noPhotoGuard = source.indexOf('if (!uploadId)', uploadIdDeclaration);
  const submitRateLimit = source.indexOf('enforceJoinSubmissionRateLimit(', noPhotoGuard);
  const requestValidation = source.indexOf('const request = body.request || {}', submitStart);
  const requestInsert = source.indexOf("admin.rpc('create_join_request_with_photo_intent_v2'", submitStart);

  assert.notEqual(intentStart, -1);
  assert.notEqual(submitStart, -1);
  assert.ok(intentRateLimit > intentStart && intentRateLimit < submitStart);
  assert.ok(uploadIdDeclaration > submitStart);
  assert.ok(noPhotoGuard > uploadIdDeclaration);
  assert.ok(submitRateLimit > noPhotoGuard);
  assert.ok(requestValidation > submitRateLimit);
  assert.ok(requestInsert > submitRateLimit);
});
