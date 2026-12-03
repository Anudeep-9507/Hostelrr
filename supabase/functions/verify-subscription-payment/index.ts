import { cashfreeCredentials, cashfreeOrderPath, cashfreeRequest, type CashfreeOrder } from '../_shared/cashfree.ts';
import {
  authenticatedUser, clientsForUser, confirmVerifiedOrder, corsHeaders, jsonResponse,
  normalizedOrderStatus, updateProviderOrderStatus, type PaymentOrder,
} from '../_shared/subscriptionPayments.ts';

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: { ...corsHeaders } });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  try {
    const { accessToken, authClient, serviceClient } = clientsForUser(request);
    const user = await authenticatedUser(authClient, accessToken);
    cashfreeCredentials();
    let body: { cashfreeOrderId?: unknown };
    try { body = await request.json(); } catch { return jsonResponse({ error: 'Invalid request body.' }, 400); }
    if (typeof body.cashfreeOrderId !== 'string' || body.cashfreeOrderId.length < 1 || body.cashfreeOrderId.length > 128) {
      return jsonResponse({ error: 'A valid order ID is required.' }, 400);
    }

    const { data, error } = await serviceClient.from('subscription_cashfree_orders')
      .select('id,hostel_id,subscription_id,owner_id,cashfree_order_id,cashfree_cf_order_id,payment_session_id,amount_inr,amount_paise,currency,billing_days,status,order_expiry_time,last_payment_status')
      .eq('cashfree_order_id', body.cashfreeOrderId)
      .eq('owner_id', user.id)
      .maybeSingle();
    if (error) return jsonResponse({ error: 'Could not load the subscription payment.' }, 500);
    if (!data) return jsonResponse({ error: 'Subscription payment not found.' }, 404);
    const payment = data as PaymentOrder & { last_payment_status: string | null };
    if (payment.status === 'paid') return jsonResponse({ status: 'paid', lastPaymentStatus: payment.last_payment_status });

    const order = await cashfreeRequest<CashfreeOrder>(cashfreeOrderPath(payment.cashfree_order_id), 'GET');
    if (order.order_id !== payment.cashfree_order_id) return jsonResponse({ error: 'Cashfree order ID mismatch.' }, 409);
    if (order.order_status === 'PAID') {
      const result = await confirmVerifiedOrder(serviceClient, payment, order);
      return jsonResponse({ status: result.status, lastPaymentStatus: 'SUCCESS' });
    }

    const status = normalizedOrderStatus(order.order_status);
    if (status === 'expired' || status === 'cancelled') {
      await updateProviderOrderStatus(serviceClient, payment.cashfree_order_id, order.order_status || 'EXPIRED');
    }
    return jsonResponse({ status, lastPaymentStatus: payment.last_payment_status });
  } catch (error) {
    console.error('Subscription payment verification failed:', error instanceof Error ? error.message : 'unknown_error');
    return jsonResponse({ error: 'Payment status could not be confirmed. Please refresh and try again.' }, 502);
  }
});
