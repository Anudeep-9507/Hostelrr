export function isDefinitiveAuthFailure(error: any) {
  return error?.status === 401
    || ['invalid_grant', 'session_not_found', 'refresh_token_not_found', 'user_not_found'].includes(error?.code)
    || error?.name === 'AuthSessionMissingError';
}

export function shouldSignOutAfterUserVerification(error: any, user: any, isAndroidApp: boolean) {
  if (error) return !isAndroidApp || isDefinitiveAuthFailure(error);
  return !user;
}

export async function signOutWithFallback(
  auth: { signOut: (options?: { scope?: 'global' | 'local' | 'others' }) => Promise<{ error: Error | null }> },
  isAndroidApp: boolean,
  clearNativeStorage?: () => Promise<void>,
) {
  const { error } = await auth.signOut();
  if (!error) return { remoteSignOutError: null };

  if (isAndroidApp) {
    let { error: localSignOutError } = await auth.signOut({ scope: 'local' });
    if (localSignOutError && clearNativeStorage) {
      await clearNativeStorage();
      ({ error: localSignOutError } = await auth.signOut({ scope: 'local' }));
    }
    if (!localSignOutError) return { remoteSignOutError: error };
    throw localSignOutError;
  }

  throw error;
}
