type PasswordUpdater = (
  userId: string,
  attributes: { password: string },
) => Promise<{ error: unknown | null }>;

export function createTemporaryOwnerPassword(): string {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  const binary = Array.from(bytes, byte => String.fromCharCode(byte)).join('');
  const base64Url = btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `${base64Url}Aa0!`;
}

/**
 * Supabase Auth's JS admin signOut API requires the target user's JWT, not
 * their user ID. An administrator does not have that JWT. Rotating the
 * password through the trusted Admin API invalidates the user's sessions.
 * The generated password is intentionally never returned or logged; the
 * owner must use the password-recovery flow before signing in again.
 */
export async function revokeOwnerSessionsByPasswordRotation(
  userId: string,
  updateUserById: PasswordUpdater,
  generatePassword: () => string = createTemporaryOwnerPassword,
): Promise<void> {
  const { error } = await updateUserById(userId, { password: generatePassword() });
  if (error) throw error;
}
