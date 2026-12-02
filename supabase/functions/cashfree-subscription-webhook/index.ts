import {
  cashfreeCredentials, cashfreeOrderPath, cashfreeRequest, cashfreeRupeesToPaise,
  verifyCashfreeWebhookSignature, type CashfreeOrder,
} from '../_shared/cashfree.ts';
import {
  confirmVerifiedOrder, jsonResponse, normalizedOrderStatus, serviceClient,
  updateProviderOrderStatus, type PaymentOrder,
} from '../_shared/subscriptionPayments.ts';

type PaymentWebhook = {
  type?: unknown;
  data?: {
    order?: { order_id?: unknown; order_amount?: unknown; order_currency?: unknown };
    payment?: { cf_payment_id?: unknown; payment_status?: unknown };
  };
};

Deno.serve(async request => {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);
  try {
    const db = serviceClient();
    const { secret } = cashfreeCredentials();
    const signature = request.headers.get('x-webhook-signature') || '';
    const timestamp = request.headers.get('x-webhook-timestamp') || '';
    const rawBody = new Uint8Array(await request.arrayBuffer());
    if (!signature || !timestamp || !await verifyCashfreeWebhookSignature(rawBody, timestamp, signature, secret)) {
      return jsonResponse({ error: 'Invalid webhook signature.' }, 401);
    }

    let event: PaymentWebhook;
    try { event = JSON.parse(new TextDecoder().decode(rawBody)); } catch { return jsonResponse({ error: 'Invalid webhook body.' }, 400); }
    const supportedTypes = ['PAYMENT_SUCCESS_WEBHOOK', 'PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK'];
    if (typeof event.type !== 'string' || !supportedTypes.includes(event.type)) return jsonResponse({ received: true });

    const orderId = event.data?.order?.order_id;
    const orderAmount = event.data?.order?.order_amount;
    const orderCurrency = event.data?.order?.order_currency;
    const paymentStatus = event.data?.payment?.payment_status;
    const cfPaymentId = event.data?.payment?.cf_payment_id;
    if (typeof orderId !== 'string' || typeof orderAmount !== 'number' || typeof orderCurrency !== 'string') {
      return jsonResponse({ error: 'Webhook order details are missing.' }, 400);
    }

    const { data, error } = await db.from('subscription_cashfree_orders')
      .select('id,hostel_id,subscription_id,owner_id,cashfree_order_id,cashfree_cf_order_id,payment_session_id,amount_inr,amount_paise,currency,billing_days,status,order_expiry_time')
      .eq('cashfree_order_id', orderId)
      .maybeSingle();
    if (error) throw new Error('Could not load the local Cashfree order.');
    if (!data) {
      // The merchant account may send other PG events to this endpoint.
      return jsonResponse({ received: true });
    }
    const payment = data as PaymentOrder;
    const providerPaise = cashfreeRupeesToPaise(orderAmount);
    const reservedPaise = payment.amount_paise ?? cashfreeRupeesToPaise(payment.amount_inr);
    if (orderCurrency !== payment.currency || providerPaise == null || reservedPaise == null || providerPaise !== reservedPaise) {
      console.error('Cashfree webhook order mismatch:', payment.id);
      return jsonResponse({ error: 'Webhook order does not match the reserved payment.' }, 409);
    }

    // Fetch canonical order state even for failure/drop events. An earlier
    // failure event can arrive after a later successful attempt.
    const order = await cashfreeRequest<CashfreeOrder>(cashfreeOrderPath(orderId), 'GET');
    if (order.order_id !== payment.cashfree_order_id) return jsonResponse({ error: 'Cashfree order ID mismatch.' }, 409);
    if (order.order_status === 'PAID') {
      await confirmVerifiedOrder(db, payment, order, typeof cfPaymentId === 'string' || typeof cfPaymentId === 'number' ? cfPaymentId : null);
      return jsonResponse({ received: true });
    }
    if (event.type === 'PAYMENT_SUCCESS_WEBHOOK' && paymentStatus !== 'SUCCESS') {
      return jsonResponse({ error: 'Successful payment event has a non-success payment state.' }, 409);
    }
    if (event.type === 'PAYMENT_SUCCESS_WEBHOOK') {
      // Cashfree retries non-200 webhook responses. Keep the order unconfirmed
      // and ask for redelivery until Get Order reports the canonical PAID state.
      return jsonResponse({ error: 'Cashfree order is not yet confirmed as paid.' }, 503);
    }
    await updateProviderOrderStatus(db, orderId, order.order_status || 'ACTIVE',
      typeof paymentStatus === 'string' ? paymentStatus : undefined);
    const status = normalizedOrderStatus(order.order_status);
    return jsonResponse({ received: true, status });
  } catch (error) {
    console.error('Cashfree subscription webhook failed:', error instanceof Error ? error.message : 'unknown_error');
    return jsonResponse({ error: 'Webhook could not be processed.' }, 500);
  }
});
