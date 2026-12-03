import { Capacitor } from '@capacitor/core';
import { toast } from 'sonner';
import { supabase, SUPABASE_AUTH_STORAGE_KEY } from '../supabaseClient';
import { androidAuthStorage } from './androidAuthStorage';
import { unregisterAndroidPushDevice } from './nativePush';
import { signOutWithFallback } from './authSession';

/** Keep Android logout local even when the remote/global revocation request fails. */
export function signOutAndClearSession() {
  const isAndroidApp = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  return signOutWithFallback(
    supabase.auth,
    isAndroidApp,
    isAndroidApp ? () => androidAuthStorage.removeItem(SUPABASE_AUTH_STORAGE_KEY) : undefined,
  );
}

/** Never let an offline push cleanup request prevent local logout. */
export async function logoutCurrentSession() {
  let pushCleanupError: unknown = null;
  const isAndroidApp = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  try {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      unregisterAndroidPushDevice(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Push-device cleanup timed out')), 2500);
      }),
    ]).finally(() => { if (timeout) clearTimeout(timeout); });
  } catch (error) {
    pushCleanupError = error;
    if (isAndroidApp) {
      try { window.localStorage.removeItem('hostelrr_android_push_registered'); }
      catch (storageError) { console.warn('Could not clear local push registration status:', storageError); }
    }
  }

  const { remoteSignOutError } = await signOutAndClearSession();
  if (pushCleanupError) {
    console.warn('Logged out, but server push-device cleanup failed:', pushCleanupError);
    toast.warning('Logged out, but this device could not be removed from notifications.');
  }
  if (remoteSignOutError) {
    console.warn('Logged out locally, but remote Supabase session revocation failed:', remoteSignOutError);
    toast.warning('Logged out on this device. Supabase could not revoke sessions on other devices.');
  }
  return { pushCleanupError, remoteSignOutError };
}
