import assert from 'node:assert/strict';
import test from 'node:test';
import { createAndroidAuthStorage, type SecureAuthStoragePlugin } from '../src/lib/androidAuthStorage';
import { shouldSignOutAfterUserVerification, signOutWithFallback } from '../src/lib/authSession';

function createStores(initialLegacy: Record<string, string> = {}) {
  const secureValues = new Map<string, string>();
  const legacyValues = new Map(Object.entries(initialLegacy));
  const secure: SecureAuthStoragePlugin = {
    async get({ key }) { return { value: secureValues.get(key) ?? null }; },
    async set({ key, value }) { secureValues.set(key, value); },
    async remove({ key }) { secureValues.delete(key); },
  };
  const legacy = {
    getItem: (key: string) => legacyValues.get(key) ?? null,
    removeItem: (key: string) => { legacyValues.delete(key); },
  };
  return { secure, legacy, secureValues, legacyValues };
}

test('migrates a WebView session only after encrypted storage commits', async () => {
  const { secure, legacy, secureValues, legacyValues } = createStores({ session: 'refresh-session' });
  const storage = createAndroidAuthStorage(secure, legacy);

  assert.equal(await storage.getItem('session'), 'refresh-session');
  assert.equal(secureValues.get('session'), 'refresh-session');
  assert.equal(legacyValues.has('session'), false);
});

test('preserves the legacy session if encrypted migration fails', async () => {
  const stores = createStores({ session: 'refresh-session' });
  stores.secure.set = async () => { throw new Error('Keystore unavailable'); };
  const storage = createAndroidAuthStorage(stores.secure, stores.legacy);

  await assert.rejects(storage.getItem('session'), /Keystore unavailable/);
  assert.equal(stores.legacyValues.get('session'), 'refresh-session');
});

test('keeps the migrated session usable if old plaintext removal fails', async () => {
  const stores = createStores({ session: 'refresh-session' });
  stores.legacy.removeItem = () => { throw new Error('WebView storage unavailable'); };
  const storage = createAndroidAuthStorage(stores.secure, stores.legacy);
  const originalError = console.error;
  console.error = () => undefined;
  try {
    assert.equal(await storage.getItem('session'), 'refresh-session');
    assert.equal(stores.secureValues.get('session'), 'refresh-session');
    assert.equal(stores.legacyValues.get('session'), 'refresh-session');
  } finally {
    console.error = originalError;
  }
});

test('recovers legacy session if secure storage read fails without deleting it', async () => {
  const stores = createStores({ session: 'refresh-session' });
  stores.secure.get = async () => { throw new Error('Keystore unavailable'); };
  stores.secure.set = async () => { throw new Error('Keystore unavailable'); };
  const storage = createAndroidAuthStorage(stores.secure, stores.legacy);
  const originalError = console.error;
  console.error = () => undefined;
  try {
    assert.equal(await storage.getItem('session'), 'refresh-session');
    assert.equal(stores.legacyValues.get('session'), 'refresh-session');
  } finally {
    console.error = originalError;
  }
});

test('does not remove the encrypted session if legacy logout cleanup fails', async () => {
  const stores = createStores({ session: 'legacy-token' });
  stores.secureValues.set('session', 'encrypted-token');
  stores.legacy.removeItem = () => { throw new Error('WebView storage unavailable'); };
  const storage = createAndroidAuthStorage(stores.secure, stores.legacy);

  await assert.rejects(storage.removeItem('session'), /WebView storage unavailable/);
  assert.equal(stores.secureValues.get('session'), 'encrypted-token');
});

test('serializes concurrent session writes so the later token wins', async () => {
  const stores = createStores();
  const writes: string[] = [];
  stores.secure.set = async ({ key, value }) => {
    writes.push(`start:${value}`);
    if (value === 'old-token') await new Promise((resolve) => setTimeout(resolve, 10));
    stores.secureValues.set(key, value);
    writes.push(`end:${value}`);
  };
  const storage = createAndroidAuthStorage(stores.secure, stores.legacy);

  await Promise.all([
    storage.setItem('session', 'old-token'),
    storage.setItem('session', 'new-token'),
  ]);

  assert.deepEqual(writes, ['start:old-token', 'end:old-token', 'start:new-token', 'end:new-token']);
  assert.equal(stores.secureValues.get('session'), 'new-token');
});

test('logout removal clears encrypted and legacy session values', async () => {
  const stores = createStores({ session: 'legacy-token' });
  stores.secureValues.set('session', 'encrypted-token');
  const storage = createAndroidAuthStorage(stores.secure, stores.legacy);

  await storage.removeItem('session');
  assert.equal(stores.secureValues.has('session'), false);
  assert.equal(stores.legacyValues.has('session'), false);
});

test('Android logout clears local auth after remote revocation fails', async () => {
  const calls: Array<string | undefined> = [];
  const auth = {
    async signOut(options?: { scope?: 'global' | 'local' | 'others' }) {
      calls.push(options?.scope);
      return { error: options?.scope === 'local' ? null : new Error('offline') };
    },
  };

  const result = await signOutWithFallback(auth, true);
  assert.deepEqual(calls, [undefined, 'local']);
  assert.match(result.remoteSignOutError?.message || '', /offline/);
});

test('Android logout clears persisted storage before retrying a failed local sign-out', async () => {
  const calls: Array<string | undefined> = [];
  let storageCleared = false;
  const auth = {
    async signOut(options?: { scope?: 'global' | 'local' | 'others' }) {
      calls.push(options?.scope);
      if (!options) return { error: new Error('offline') };
      return { error: storageCleared ? null : new Error('refresh required') };
    },
  };

  await signOutWithFallback(auth, true, async () => { storageCleared = true; });
  assert.deepEqual(calls, [undefined, 'local', 'local']);
  assert.equal(storageCleared, true);
});

test('browser logout keeps its existing global-signout behavior', async () => {
  const calls: Array<string | undefined> = [];
  const auth = {
    async signOut(options?: { scope?: 'global' | 'local' | 'others' }) {
      calls.push(options?.scope);
      return { error: new Error('offline') };
    },
  };

  await assert.rejects(signOutWithFallback(auth, false), /offline/);
  assert.deepEqual(calls, [undefined]);
});

test('Android retains sessions on transient verification errors and clears revoked sessions', () => {
  assert.equal(shouldSignOutAfterUserVerification({ name: 'AuthRetryableFetchError', status: 0 }, null, true), false);
  assert.equal(shouldSignOutAfterUserVerification({ name: 'AuthRetryableFetchError', status: 503 }, null, true), false);
  assert.equal(shouldSignOutAfterUserVerification({ status: 401 }, null, true), true);
  assert.equal(shouldSignOutAfterUserVerification({ code: 'invalid_grant' }, null, true), true);
});

test('web verification keeps its existing sign-out-on-error behavior', () => {
  assert.equal(shouldSignOutAfterUserVerification({ name: 'AuthRetryableFetchError', status: 0 }, null, false), true);
});
