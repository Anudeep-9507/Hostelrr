declare const Deno: { env: { get(name: string): string | undefined } };

export const CASHFREE_API_VERSION = '2026-01-01';
export const CASHFREE_BASE_URL = 'https://sandbox.cashfree.com/pg';

export type CashfreeOrder = {
  order_id?: string;
  cf_order_id?: string | number;
  order_status?: string;
  order_amount?: number;
  order_currency?: string;
  payment_session_id?: string;
  order_expiry_time?: string;
};

export class CashfreeApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'CashfreeApiError';
  }
}

export function cashfreeCredentials() {
  const mode = Deno.env.get('CASHFREE_ENV');
  const appId = Deno.env.get('CASHFREE_APP_ID');
  const secret = Deno.env.get('CASHFREE_SECRET_KEY');
  if (mode !== 'sandbox') throw new Error('Cashfree environment must be explicitly set to sandbox.');
  if (!appId || !secret) throw new Error('Cashfree sandbox credentials are not configured.');
  return { appId, secret };
}

export async function cashfreeRequest<T>(path: string, method: 'GET' | 'POST', body?: unknown, idempotencyKey?: string): Promise<T> {
  const { appId, secret } = cashfreeCredentials();
  const headers = new Headers({
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'x-api-version': CASHFREE_API_VERSION,
    'x-client-id': appId,
    'x-client-secret': secret,
    'x-request-id': crypto.randomUUID(),
  });
  if (idempotencyKey) headers.set('x-idempotency-key', idempotencyKey);
  let response: Response;
  try {
    response = await fetch(`${CASHFREE_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new CashfreeApiError(0, 'Cashfree sandbox could not be reached. The order status is uncertain.');
  }
  const text = await response.text();
  let result: unknown = {};
  try { result = text ? JSON.parse(text) : {}; } catch { /* handled as a generic provider response */ }
  if (!response.ok) {
    throw new CashfreeApiError(response.status, 'Cashfree sandbox rejected the request.');
  }
  return result as T;
}

export function cashfreeOrderPath(orderId: string) {
  return `/orders/${encodeURIComponent(orderId)}`;
}

export function cashfreeRupeesToPaise(value: number | string): number | null {
  const match = String(value).match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0');
  return paise <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(paise) : null;
}

export async function verifyCashfreeWebhookSignature(rawBody: Uint8Array, timestamp: string, signature: string, secret: string) {
  let signatureBytes: Uint8Array;
  try {
    signatureBytes = Uint8Array.from(atob(signature), char => char.charCodeAt(0));
  } catch {
    return false;
  }
  const timestampBytes = new TextEncoder().encode(timestamp);
  const signedBody = new Uint8Array(timestampBytes.length + rawBody.length);
  signedBody.set(timestampBytes, 0);
  signedBody.set(rawBody, timestampBytes.length);
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );
  return crypto.subtle.verify('HMAC', key, signatureBytes, signedBody);
}
