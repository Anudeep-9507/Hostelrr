import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  createTemporaryOwnerPassword,
  revokeOwnerSessionsByPasswordRotation,
} from '../supabase/functions/admin-api/ownerAccountActions';

const adminApi = readFileSync('supabase/functions/admin-api/index.ts', 'utf8');
const adminConsole = readFileSync('src/pages/AdminConsole.tsx', 'utf8');
const adminLogin = readFileSync('src/pages/AdminLogin.tsx', 'utf8');
const sessionRlsMigration = readFileSync('supabase/migrations/20261211064603_enforce_live_session_revocation_in_owner_rls.sql', 'utf8');
const hostelInsertReturningMigration = readFileSync('supabase/migrations/20261211155634_fix_hostels_insert_returning_rls.sql', 'utf8');

test('temporary owner passwords are strong, random, and never returned by revocation', async () => {
  const first = createTemporaryOwnerPassword();
  const second = createTemporaryOwnerPassword();

  assert.match(first, /^[A-Za-z0-9_-]{64}Aa0!$/);
  assert.match(second, /^[A-Za-z0-9_-]{64}Aa0!$/);
  assert.notEqual(first, second);

  let updatedUserId = '';
  let updatedPassword = '';
  const result = await revokeOwnerSessionsByPasswordRotation(
    'owner-id',
    async (userId, attributes) => {
      updatedUserId = userId;
      updatedPassword = attributes.password;
      return { error: null };
    },
    () => 'Injected-Temporary-Password-123!',
  );

  assert.equal(result, undefined);
  assert.equal(updatedUserId, 'owner-id');
  assert.equal(updatedPassword, 'Injected-Temporary-Password-123!');
});

test('session revocation does not report success when password rotation fails', async () => {
  const expectedError = new Error('Auth update failed');
  let updateCalls = 0;

  await assert.rejects(
    revokeOwnerSessionsByPasswordRotation(
      'owner-id',
      async () => {
        updateCalls += 1;
        return { error: expectedError };
      },
      () => 'Injected-Temporary-Password-123!',
    ),
    expectedError,
  );
  assert.equal(updateCalls, 1);
});

test('admin API uses password rotation rather than passing a user ID to admin.signOut', () => {
  assert.match(adminApi, /revokeOwnerSessionsByPasswordRotation\(ownerId, updateOwnerPassword\)/);
  assert.doesNotMatch(adminApi, /auth\.admin\.signOut\(ownerId/);
  assert.match(adminApi, /ban_duration: '876000h'/);
  assert.match(adminApi, /ban_duration: 'none'/);
  assert.match(adminApi, /resetPasswordForEmail\(ownerEmail/);
  assert.match(adminApi, /action === 'update_owner_email'/);
  assert.match(adminApi, /updateUserById\(ownerId, \{ email, email_confirm: true \}\)/);
  assert.match(adminApi, /owner_email_updated/);
  assert.match(adminApi, /\$\{appOrigin\}\/admin\/login\?recovery=1/);
  assert.match(adminApi, /sessions_revoked: sessionsRevoked/);
  assert.match(adminApi, /auditLogged/);
});

test('admin API rejects revoked administrator sessions before creating a service-role client', () => {
  const sessionCheck = adminApi.indexOf("authClient.rpc('is_platform_admin')");
  const serviceRoleClient = adminApi.indexOf("createClient(url, serviceRoleKey");
  assert.ok(sessionCheck >= 0);
  assert.ok(serviceRoleClient > sessionCheck);
  assert.match(adminApi, /activeAdminSession !== true/);
});

test('admin UI uses accessible in-app confirmation modals for secure account actions', () => {
  assert.match(adminConsole, /role="dialog" aria-modal="true"/);
  assert.match(adminConsole, /setPendingAction/);
  assert.doesNotMatch(adminConsole, /window\.confirm/);
  assert.match(adminConsole, /Revoke all active sessions/);
  assert.match(adminConsole, /This rotates the account password/);
  assert.match(adminConsole, /must use password recovery before signing in again/);
  assert.match(adminConsole, /Send password recovery email/);
});

test('owner RLS checks the live Auth session so revoked access tokens cannot keep using tenant data', () => {
  assert.ok(sessionRlsMigration.includes('JOIN auth.sessions s ON s.user_id = u.id'));
  assert.ok(sessionRlsMigration.includes("s.id = NULLIF(auth.jwt() ->> 'session_id', '')::uuid"));
  assert.ok(sessionRlsMigration.includes('u.banned_until IS NULL OR u.banned_until <= now()'));
});

test('hostel INSERT RETURNING remains visible without weakening live-session RLS', () => {
  assert.match(hostelInsertReturningMigration, /CREATE POLICY hostels_select_own[\s\S]*?USING\s*\([\s\S]*?user_id = auth\.uid\(\)[\s\S]*?public\.user_has_active_session\(\)/);
  assert.doesNotMatch(hostelInsertReturningMigration, /user_owns_hostel\(id\)/);
});
test('owner recovery completes at owner login while administrator recovery returns to admin', () => {
  assert.match(adminLogin, /session\?\.user\.app_metadata\?\.platform_role === 'admin' \? '\/admin' : '\/login'/);
  assert.match(adminLogin, /Owner account recovery/);
});
