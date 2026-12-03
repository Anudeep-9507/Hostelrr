import { registerPlugin } from '@capacitor/core';

export interface SecureAuthStoragePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

export interface LegacyAuthStorage {
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

const secureStorage = registerPlugin<SecureAuthStoragePlugin>('SecureAuthStorage');

/** Keep migration, refresh, and logout writes ordered per Supabase storage key. */
export function createAndroidAuthStorage(secure: SecureAuthStoragePlugin, legacy: LegacyAuthStorage) {
  const queues = new Map<string, Promise<void>>();
  const serialize = <T,>(key: string, operation: () => Promise<T>) => {
    const previous = queues.get(key) || Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    const settled = current.then(() => undefined, () => undefined);
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return current;
  };

  return {
    getItem(key: string): Promise<string | null> {
      return serialize(key, async () => {
        let value: string | null = null;
        try {
          ({ value } = await secure.get({ key }));
        } catch (secureReadError) {
          const legacyValue = legacy.getItem(key);
          if (legacyValue === null) throw secureReadError;
          console.error('Secure auth storage read failed; retaining the existing WebView session for recovery:', secureReadError);
          try {
            await secure.set({ key, value: legacyValue });
          } catch (migrationError) {
            console.error('Could not migrate the retained WebView session to secure storage:', migrationError);
            return legacyValue;
          }
          try { legacy.removeItem(key); }
          catch (error) { console.error('Session recovered, but legacy plaintext auth data could not be removed:', error); }
          return legacyValue;
        }
        if (value !== null) {
          try { legacy.removeItem(key); }
          catch (error) { console.error('Could not remove legacy plaintext auth data:', error); }
          return value;
        }

        // Leave legacy data intact unless the encrypted copy commits first.
        const legacyValue = legacy.getItem(key);
        if (legacyValue === null) return null;
        await secure.set({ key, value: legacyValue });
        try { legacy.removeItem(key); }
        catch (error) { console.error('Session migrated, but legacy plaintext auth data could not be removed:', error); }
        return legacyValue;
      });
    },
    setItem(key: string, value: string): Promise<void> {
      return serialize(key, async () => {
        await secure.set({ key, value });
        try { legacy.removeItem(key); }
        catch (error) { console.error('Secure session saved, but legacy plaintext auth data could not be removed:', error); }
      });
    },
    removeItem(key: string): Promise<void> {
      return serialize(key, async () => {
        // Remove the legacy copy first so a failed secure deletion cannot
        // resurrect an old session from WebView storage on the next launch.
        legacy.removeItem(key);
        await secure.remove({ key });
      });
    },
  };
}

/** Supabase storage adapter used only by the Android app. */
export const androidAuthStorage = createAndroidAuthStorage(secureStorage, {
  getItem: (key) => window.localStorage.getItem(key),
  removeItem: (key) => window.localStorage.removeItem(key),
});
