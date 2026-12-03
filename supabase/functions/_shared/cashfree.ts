declare const Deno: { env: { get(name: string): string | undefined } };

export const CASHFREE_API_VERSION = '2026-01-01';
export const CASHFREE_BASE_URLS = {
  sandbox: 'https://sandbox.cashfree.com/pg',
  production: 'https://api.cashfree.com/pg',
} as const;
export const PRODUCTION_SUPABASE_PROJECT_REF = 'lfgouwvdwxlkirqqlwmt';

export type CashfreeEnvironment = keyof typeof CASHFREE_BASE_URLS;

export type CashfreeRuntimeConfigurationInput = {
  cashfreeEnvironment?: unknown;
  applicationEnvironment?: unknown;
  supabaseUrl?: unknown;
  expectedProjectRef?: unknown;
  cashfreeAppId?: unknown;
  cashfreeSecretKey?: unknown;
};

export function resolveCashfreeRuntimeConfiguration(input: CashfreeRuntimeConfigurationInput) {
  const environment = input.cashfreeEnvironment;
  const applicationEnvironment = input.applicationEnvironment;
  if (environment !== 'sandbox' && environment !== 'production') {
    throw new Error('Cashfree environment must be explicitly set to sandbox or production.');
  }
  if (applicationEnvironment !== environment) {
    throw new Error('Cashfree and Hostelrr application environments must match.');
  }
  if (typeof input.supabaseUrl !== 'string' || typeof input.expectedProjectRef !== 'string' || !input.expectedProjectRef) {
    throw new Error('Supabase project identity is not configured.');
  }

  let projectRef: string;
  try {
    const url = new URL(input.supabaseUrl);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co')) throw new Error();
    projectRef = url.hostname.slice(0, -'.supabase.co'.length);
    if (!/^[a-z0-9-]{3,63}$/.test(projectRef)) throw new Error();
  } catch {
    throw new Error('Supabase project URL is invalid.');
  }
  if (projectRef !== input.expectedProjectRef) throw new Error('Supabase project does not match its configured identity.');
  if (environment === 'sandbox' && projectRef === PRODUCTION_SUPABASE_PROJECT_REF) {
    throw new Error('Cashfree sandbox cannot run against the Hostelrr production project.');
  }
  if (environment === 'production' && projectRef !== PRODUCTION_SUPABASE_PROJECT_REF) {
    throw new Error('Cashfree production is restricted to the Hostelrr production project.');
  }
  if (typeof input.cashfreeAppId !== 'string' || !input.cashfreeAppId.trim()
    || typeof input.cashfreeSecretKey !== 'string' || !input.cashfreeSecretKey.trim()) {
    throw new Error('Cashfree credentials are not configured.');
  }
  if (environment === 'sandbox' && !input.cashfreeAppId.startsWith('TEST')) {
    throw new Error('Cashfree sandbox credentials do not match the selected environment.');
  }
  if (environment === 'production' && input.cashfreeAppId.startsWith('TEST')) {
    throw new Error('Cashfree test credentials cannot be used in production.');
  }
  return { environment, baseUrl: CASHFREE_BASE_URLS[environment], projectRef };
}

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
  const appId = Deno.env.get('CASHFREE_APP_ID');
  const secret = Deno.env.get('CASHFREE_SECRET_KEY');
  const configuration = resolveCashfreeRuntimeConfiguration({
    cashfreeEnvironment: Deno.env.get('CASHFREE_ENV'),
    applicationEnvironment: Deno.env.get('HOSTELRR_APP_ENV'),
    supabaseUrl: Deno.env.get('SUPABASE_URL'),
    expectedProjectRef: Deno.env.get('HOSTELRR_SUPABASE_PROJECT_REF'),
    cashfreeAppId: appId,
    cashfreeSecretKey: secret,
  });
  return { appId: appId!, secret: secret!, ...configuration };
}

export async function cashfreeRequest<T>(path: string, method: 'GET' | 'POST', body?: unknown, idempotencyKey?: string): Promise<T> {
  const { appId, secret, baseUrl } = cashfreeCredentials();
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
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new CashfreeApiError(0, 'Cashfree could not be reached. The order status is uncertain.');
  }
  const text = await response.text();
  let result: unknown = {};
  try { result = text ? JSON.parse(text) : {}; } catch { /* handled as a generic provider response */ }
  if (!response.ok) {
    throw new CashfreeApiError(response.status, 'Cashfree rejected the request.');
  }
  return result as T;
}

export function cashfreeOrderPath(orderId: string) {
  return `/orders/${encodeURIComponent(orderId)}`;
}

export function cashfreeOrderPaymentsPath(orderId: string) {
  return `${cashfreeOrderPath(orderId)}/payments`;
}

export function cashfreeOrderPaymentPath(orderId: string, paymentId: string | number) {
  return `/orders/${encodeURIComponent(orderId)}/payments/${encodeURIComponent(String(paymentId))}`;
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
