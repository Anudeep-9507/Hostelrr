import { createClient, type User } from 'https://esm.sh/@supabase/supabase-js@2';
import { cashfreeRupeesToPaise } from './cashfree.ts';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

export function clientsForUser(request: Request) {
  const authorization = request.headers.get('Authorization') || '';
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!accessToken || !url || !anonKey || !serviceKey) throw new Error('Authentication or server configuration is missing.');
  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const serviceClient = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { accessToken, authClient, userClient, serviceClient };
}

export function serviceClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) throw new Error('Supabase service configuration is missing.');
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function authenticatedUser(authClient: ReturnType<typeof createClient>, accessToken: string): Promise<User> {
  const { data, error } = await authClient.auth.getUser(accessToken);
  if (error || !data.user) throw new Error('A valid signed-in session is required.');
  return data.user;
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function normalizedOrderStatus(status: string | undefined): 'paid' | 'pending' | 'expired' | 'cancelled' {
  if (status === 'PAID') return 'paid';
  if (status === 'EXPIRED') return 'expired';
  if (status === 'TERMINATED' || status === 'TERMINATION_REQUESTED') return 'cancelled';
  return 'pending';
}

export type PaymentOrder = {
  id: string;
  hostel_id: string | null;
  subscription_id: string | null;
  owner_id: string;
  cashfree_order_id: string;
  cashfree_cf_order_id: string | null;
  payment_session_id: string | null;
  amount_inr: number;
  amount_paise?: number | null;
  currency: string;
  billing_days: number;
  status: 'pending' | 'paid' | 'expired' | 'cancelled';
  order_expiry_time: string | null;
};

export async function confirmVerifiedOrder(serviceClient: ReturnType<typeof createClient>, payment: Pick<PaymentOrder, 'id' | 'cashfree_order_id' | 'currency' | 'amount_inr' | 'amount_paise'>, order: {
  order_id?: string; order_status?: string; order_amount?: number; order_currency?: string;
}, cfPaymentId?: string | number | null) {
  if (order.order_id !== payment.cashfree_order_id) throw new Error('Cashfree order identifier does not match the reserved payment.');
  if (order.order_status !== 'PAID') return { status: normalizedOrderStatus(order.order_status), extended: false };
  if (typeof order.order_amount !== 'number' || order.order_currency !== payment.currency) {
    throw new Error('Cashfree order amount or currency is missing or invalid.');
  }
  const providerPaise = cashfreeRupeesToPaise(order.order_amount);
  const reservedPaise = 'amount_paise' in payment && payment.amount_paise != null
    ? payment.amount_paise
    : cashfreeRupeesToPaise(payment.amount_inr);
  if (providerPaise == null || reservedPaise == null || providerPaise !== reservedPaise) {
    throw new Error('Cashfree order amount does not match the reserved payment.');
  }
  const { data, error } = await serviceClient.rpc('confirm_subscription_cashfree_payment', {
    p_payment_id: payment.id,
    p_cashfree_order_id: payment.cashfree_order_id,
    p_cf_payment_id: cfPaymentId == null ? null : String(cfPaymentId),
    p_order_amount: order.order_amount,
    p_order_currency: order.order_currency,
  });
  if (error) throw new Error('The verified Cashfree payment could not be committed.');
  return { status: 'paid' as const, extended: data === true };
}

export async function updateProviderOrderStatus(serviceClient: ReturnType<typeof createClient>, orderId: string, status: string, paymentStatus?: string) {
  const normalized = normalizedOrderStatus(status);
  if (normalized === 'expired' || normalized === 'cancelled') {
    const { error } = await serviceClient.rpc('set_subscription_cashfree_order_terminal', {
      p_cashfree_order_id: orderId,
      p_status: normalized,
    });
    if (error) throw new Error('Could not update the Cashfree order state.');
  }
  if (paymentStatus && ['SUCCESS', 'FAILED', 'PENDING', 'USER_DROPPED', 'CANCELLED', 'VOID', 'NOT_ATTEMPTED'].includes(paymentStatus)) {
    const { error } = await serviceClient.rpc('note_subscription_cashfree_payment_attempt', {
      p_cashfree_order_id: orderId,
      p_payment_status: paymentStatus,
    });
    if (error) throw new Error('Could not record the Cashfree payment attempt state.');
  }
}
