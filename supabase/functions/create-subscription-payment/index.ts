import { cashfreeCredentials, cashfreeOrderPath, cashfreeRequest, CashfreeApiError, type CashfreeOrder } from '../_shared/cashfree.ts';
import { resolveAppOrigin, UnapprovedOriginError } from '../_shared/appOrigins.ts';
import {
  authenticatedUser, clientsForUser, confirmVerifiedOrder, corsHeaders, isUuid, jsonResponse,
  normalizedOrderStatus, updateProviderOrderStatus,
} from '../_shared/subscriptionPayments.ts';

type ReservedOrder = {
  id: string;
  request_key: string;
  cashfree_order_id: string;
  payment_session_id: string | null;
  amount_inr: number;
  amount_paise: number | null;
  currency: string;
  billing_days: number;
  billing_period: string | null;
  billing_months: number | null;
  discount_amount_inr: number;
  discount_amount_paise: number | null;
  agreement_revision_id: string | null;
  pricing_snapshot: Record<string, unknown>;
  status: 'pending' | 'paid' | 'expired' | 'cancelled';
};

async function createCashfreeOrder(order: ReservedOrder, customer: Record<string, string | undefined>, returnOrigin: string) {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  if (!supabaseUrl) throw new Error('Supabase URL is not configured.');
  const expiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  return await cashfreeRequest<CashfreeOrder>('/orders', 'POST', {
    order_id: order.cashfree_order_id,
    order_amount: order.amount_inr,
    order_currency: order.currency,
    customer_details: {
      customer_id: customer.customerId,
      customer_phone: customer.phone,
      ...(customer.email ? { customer_email: customer.email } : {}),
      ...(customer.name ? { customer_name: customer.name } : {}),
    },
    order_meta: {
      return_url: `${returnOrigin}/subscription?payment_return=1`,
      notify_url: `${supabaseUrl}/functions/v1/cashfree-subscription-webhook`,
      payment_methods: 'upi',
    },
    order_expiry_time: expiry,
  }, order.request_key);
}

async function saveSession(serviceClient: ReturnType<typeof clientsForUser>['serviceClient'], order: ReservedOrder, remote: CashfreeOrder) {
  if (!remote.payment_session_id || remote.cf_order_id == null) {
    throw new Error('Cashfree did not return the required order session details.');
  }
  const { error } = await serviceClient.rpc('save_subscription_cashfree_order_session', {
    p_payment_id: order.id,
    p_payment_session_id: remote.payment_session_id,
    p_cashfree_cf_order_id: String(remote.cf_order_id),
    p_order_expiry_time: remote.order_expiry_time || null,
  });
  if (error) throw new Error('The Cashfree session could not be saved. Retry to recover the same order.');
  return remote.payment_session_id;
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: { ...corsHeaders } });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  try {
    const { accessToken, authClient, userClient, serviceClient } = clientsForUser(request);
    const user = await authenticatedUser(authClient, accessToken);
    const { environment: cashfreeEnvironment } = cashfreeCredentials();
    let body: { hostelId?: unknown; requestKey?: unknown };
    try { body = await request.json(); } catch { return jsonResponse({ error: 'Invalid request body.' }, 400); }
    if (typeof body.hostelId !== 'string' || !isUuid(body.requestKey)) {
      return jsonResponse({ error: 'A valid hostel and request key are required.' }, 400);
    }
    let returnOrigin: string;
    try {
      returnOrigin = resolveAppOrigin(Deno.env.get('HOSTELRR_APP_URL'), request.headers.get('Origin'));
    } catch (error) {
      const forbidden = error instanceof UnapprovedOriginError;
      return jsonResponse({ error: forbidden ? 'Request origin is not allowed.' : 'Hostelrr return URL configuration is invalid.' }, forbidden ? 403 : 500);
    }

    const { data: reservationId, error: reserveError } = await userClient.rpc('reserve_subscription_cashfree_order_priced', {
      p_hostel_id: body.hostelId,
      p_request_key: body.requestKey,
    });
    if (reserveError || typeof reservationId !== 'string') {
      if (reserveError?.code === 'P3R01') {
        return jsonResponse({
          code: 'subscription_renewal_not_yet_eligible',
          error: 'Subscription renewal is available during the final 3 Asia/Kolkata calendar days.',
        }, 409);
      }
      const message = reserveError?.code === 'P0001'
        ? 'Your hostel subscription agreement is not configured yet.'
        : reserveError?.code === '42501' ? 'You do not own this hostel.'
          : reserveError?.code === '55P03' ? reserveError.message
          : 'Could not reserve a subscription payment.';
      return jsonResponse({ error: message }, reserveError?.code === '42501' ? 403 : reserveError?.code === '55P03' ? 409 : 400);
    }
    const { data: reserved, error: readError } = await serviceClient.from('subscription_cashfree_orders')
      .select('id,request_key,cashfree_order_id,payment_session_id,amount_inr,amount_paise,currency,billing_days,billing_period,billing_months,discount_amount_inr,discount_amount_paise,agreement_revision_id,pricing_snapshot,status')
      .eq('id', reservationId)
      .eq('hostel_id', body.hostelId)
      .eq('owner_id', user.id)
      .maybeSingle();
    if (readError || !reserved) return jsonResponse({ error: 'Could not load the reserved subscription payment.' }, 500);
    const order = reserved as ReservedOrder;
    if (order.status === 'paid') return jsonResponse({ status: 'paid', paymentId: order.id, cashfreeOrderId: order.cashfree_order_id });
    if (order.status === 'expired' || order.status === 'cancelled') {
      return jsonResponse({ status: order.status, paymentId: order.id, cashfreeOrderId: order.cashfree_order_id });
    }

    // An existing order is checked before any retry. An unknown provider outcome
    // never creates a second order or tells the owner to pay again.
    let remote: CashfreeOrder | null = null;
    try {
      remote = await cashfreeRequest<CashfreeOrder>(cashfreeOrderPath(order.cashfree_order_id), 'GET');
    } catch (error) {
      if (!(error instanceof CashfreeApiError && error.status === 404)) {
        return jsonResponse({ status: 'pending', paymentId: order.id, message: 'Payment status is being confirmed. Do not start another payment.' }, 202);
      }
    }

    if (remote?.order_status === 'PAID') {
      const result = await confirmVerifiedOrder(serviceClient, order, remote);
      return jsonResponse({ status: result.status, paymentId: order.id, cashfreeOrderId: order.cashfree_order_id });
    }
    if (remote && ['EXPIRED', 'TERMINATED', 'TERMINATION_REQUESTED'].includes(remote.order_status || '')) {
      const status = normalizedOrderStatus(remote.order_status);
      await updateProviderOrderStatus(serviceClient, order.cashfree_order_id, remote.order_status || 'EXPIRED');
      return jsonResponse({ status, paymentId: order.id, cashfreeOrderId: order.cashfree_order_id });
    }

    let sessionId = remote?.payment_session_id || order.payment_session_id;
    if (remote && sessionId && !order.payment_session_id) {
      await saveSession(serviceClient, order, remote);
    }
    if (!sessionId) {
      const profileResult = await serviceClient.from('users').select('name,phone,email').eq('id', user.id).maybeSingle();
      if (profileResult.error) return jsonResponse({ error: 'Could not load owner contact details.' }, 500);
      const phone = String(user.phone || profileResult.data?.phone || '').trim();
      if (!phone) return jsonResponse({ error: 'Add a phone number to your Hostelrr profile before paying.' }, 400);

      let created: CashfreeOrder;
      try {
        created = await createCashfreeOrder(order, {
          customerId: user.id,
          phone,
          email: user.email || profileResult.data?.email || undefined,
          name: profileResult.data?.name || undefined,
        }, returnOrigin);
      } catch (error) {
        // The request may have reached Cashfree even when its response timed out.
        // Keep the reserved ID/key; the next call checks that same order first.
        return jsonResponse({ status: 'pending', paymentId: order.id, message: 'Order status is uncertain. Refresh status before retrying.' }, 202);
      }
      sessionId = await saveSession(serviceClient, order, created);
    }

    const { data: ownerPricing, error: pricingError } = await serviceClient.rpc('subscription_owner_pricing_breakdown', {
      p_pricing_snapshot: order.pricing_snapshot,
      p_order_amount_paise: order.amount_paise,
      p_order_amount_inr: order.amount_inr,
    });
    if (pricingError || !ownerPricing) {
      return jsonResponse({ error: 'Could not load the subscription price breakdown.' }, 500);
    }

    return jsonResponse({
      status: 'pending',
      paymentId: order.id,
      cashfreeOrderId: order.cashfree_order_id,
      paymentSessionId: sessionId,
      cashfreeEnvironment,
      amountInr: order.amount_inr,
      billingDays: order.billing_days,
      billingPeriod: order.billing_period,
      billingMonths: order.billing_months,
      discountAmountInr: order.discount_amount_inr,
      pricing: ownerPricing,
    });
  } catch (error) {
    console.error('Subscription payment order creation failed:', error instanceof Error ? error.message : 'unknown_error');
    return jsonResponse({ error: error instanceof Error ? error.message : 'Could not create a subscription payment.' }, 500);
  }
});
