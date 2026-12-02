import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAppOrigin, UnapprovedOriginError } from '../supabase/functions/_shared/appOrigins.ts';

const allowlist = 'https://app.hostelrr.in,http://localhost:3000';

test('selects the exact production origin from the shared allowlist', () => {
  assert.equal(resolveAppOrigin(allowlist, 'https://app.hostelrr.in'), 'https://app.hostelrr.in');
});

test('selects localhost development origin on port 3000', () => {
  assert.equal(resolveAppOrigin(allowlist, 'http://localhost:3000'), 'http://localhost:3000');
});

test('rejects unapproved, missing, and lookalike request origins', () => {
  for (const origin of ['https://evil.example', 'https://app.hostelrr.in.evil.example', null]) {
    assert.throws(() => resolveAppOrigin(allowlist, origin), UnapprovedOriginError);
  }
});

test('rejects non-origin allowlist entries and non-local insecure origins', () => {
  for (const configured of [
    'https://app.hostelrr.in/path,http://localhost:3000',
    'https://app.hostelrr.in,http://example.com',
    'https://app.hostelrr.in/,http://localhost:3000',
    'https://app.hostelrr.in,,http://localhost:3000',
  ]) {
    assert.throws(() => resolveAppOrigin(configured, 'https://app.hostelrr.in'));
  }
});
