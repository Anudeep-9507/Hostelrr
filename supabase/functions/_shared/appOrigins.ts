export class UnapprovedOriginError extends Error {}

export function resolveAppOrigin(configured: string | undefined, requestOrigin: string | null): string {
  if (!configured) throw new Error('Hostelrr return URL is not configured.');

  const entries = configured.split(',').map(value => value.trim());
  if (entries.some(value => !value)) throw new Error('Hostelrr app origin allowlist is invalid.');
  const allowedOrigins = new Set<string>();
  for (const entry of entries) {
    let parsed: URL;
    try { parsed = new URL(entry); } catch { throw new Error('Hostelrr app origin allowlist is invalid.'); }
    const localDevelopmentOrigin = parsed.protocol === 'http:' && parsed.hostname === 'localhost' && parsed.port === '3000';
    if (parsed.origin !== entry || (parsed.protocol !== 'https:' && !localDevelopmentOrigin)) {
      throw new Error('Hostelrr app origin allowlist is invalid.');
    }
    allowedOrigins.add(parsed.origin);
  }

  if (!requestOrigin || !allowedOrigins.has(requestOrigin)) throw new UnapprovedOriginError();
  return requestOrigin;
}
