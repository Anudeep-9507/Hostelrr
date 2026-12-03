import {
  cashfreeCredentials, cashfreeOrderPath, cashfreeOrderPaymentPath, cashfreeRequest,
  cashfreeRupeesToPaise, verifyCashfreeWebhookSignature, type CashfreeOrder,
} from '../_shared/cashfree.ts';
import { cashfreePaymentAttemptMatches, cashfreeWebhookEventKey } from '../_shared/cashfreeWebhook.ts';
import {
  jsonResponse, serviceClient, updateProviderOrderStatus, type PaymentOrder,
} from '../_shared/subscriptionPayments.ts';

type PaymentWebhook = {
  type?: unknown;
  data?: {
    order?: { order_id?: unknown; order_amount?: unknown; order_currency?: unknown };
    payment?: { cf_payment_id?: unknown; payment_status?: unknown };
  };
};

const supportedTypes = ['PAYMENT_SUCCESS_WEBHOOK', 'PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK'] as const;
const supportedPaymentStatuses = ['SUCCESS', 'FAILED', 'PENDING', 'USER_DROPPED', 'CANCELLED', 'VOID', 'NOT_ATTEMPTED'];

async function finishWebhookEvent(db: ReturnType<typeof serviceClient>, eventKey: string, claimToken: string, processed: boolean) {
  const { error } = await db.rpc('finish_subscription_cashfree_webhook_event', {
    p_event_key: eventKey,
    p_claim_token: claimToken,
    p_processed: processed,
  });
  if (error) throw new Error('Cashfree webhook event state could not be saved.');
}

Deno.serve(async request => {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);
  let db: ReturnType<typeof serviceClient> | null = null;
  let eventKey: string | null = null;
  let claimToken: string | null = null;
  let claimed = false;
  let completed = false;
  try {
    db = serviceClient();
    const { secret } = cashfreeCredentials();
    const signature = request.headers.get('x-webhook-signature') || '';
    const timestamp = request.headers.get('x-webhook-timestamp') || '';
    const rawBody = new Uint8Array(await request.arrayBuffer());
    if (!signature || !timestamp || !await verifyCashfreeWebhookSignature(rawBody, timestamp, signature, secret)) {
      return jsonResponse({ error: 'Invalid webhook signature.' }, 401);
    }

    let event: PaymentWebhook;
    try { event = JSON.parse(new TextDecoder().decode(rawBody)); } catch { return jsonResponse({ error: 'Invalid webhook body.' }, 400); }
    if (typeof event.type !== 'string' || !supportedTypes.includes(event.type as typeof supportedTypes[number])) {
      return jsonResponse({ received: true });
    }

    const orderId = event.data?.order?.order_id;
    const orderAmount = event.data?.order?.order_amount;
    const orderCurrency = event.data?.order?.order_currency;
    const paymentStatus = event.data?.payment?.payment_status;
    const rawPaymentId = event.data?.payment?.cf_payment_id;
    const cfPaymentId = typeof rawPaymentId === 'string' || typeof rawPaymentId === 'number'
      ? String(rawPaymentId) : null;
    if (typeof orderId !== 'string' || typeof orderAmount !== 'number' || typeof orderCurrency !== 'string'
      || typeof paymentStatus !== 'string' || !supportedPaymentStatuses.includes(paymentStatus)) {
      return jsonResponse({ error: 'Webhook order or payment details are missing.' }, 400);
    }

    const { data, error } = await db.from('subscription_cashfree_orders')
      .select('id,hostel_id,subscription_id,owner_id,cashfree_order_id,cashfree_cf_order_id,payment_session_id,amount_inr,amount_paise,currency,billing_days,status,order_expiry_time')
      .eq('cashfree_order_id', orderId)
      .maybeSingle();
    if (error) throw new Error('Could not load the local Cashfree order.');
    if (!data) return jsonResponse({ received: true });

    const payment = data as PaymentOrder;
    const payloadPaise = cashfreeRupeesToPaise(orderAmount);
    const reservedPaise = payment.amount_paise ?? cashfreeRupeesToPaise(payment.amount_inr);
    if (orderCurrency !== payment.currency || payloadPaise == null || reservedPaise == null || payloadPaise !== reservedPaise) {
      console.error('Cashfree webhook order mismatch:', payment.id);
      return jsonResponse({ error: 'Webhook order does not match the reserved payment.' }, 409);
    }

    eventKey = await cashfreeWebhookEventKey({
      type: event.type,
      orderId,
      cfPaymentId: cfPaymentId || undefined,
      paymentStatus,
      amount: orderAmount,
      currency: orderCurrency,
    });
    claimToken = crypto.randomUUID();
    const { data: claim, error: claimError } = await db.rpc('claim_subscription_cashfree_webhook_event', {
      p_event_key: eventKey,
      p_cashfree_order_id: orderId,
      p_cf_payment_id: cfPaymentId,
      p_event_type: event.type,
      p_payment_status: paymentStatus,
      p_claim_token: claimToken,
    });
    if (claimError) throw new Error('Could not claim the Cashfree webhook event.');
    if (claim === 'processed') return jsonResponse({ received: true, duplicate: true });
    if (claim === 'busy') return jsonResponse({ error: 'Webhook event is already being processed. Retry shortly.' }, 503);
    if (claim !== 'claimed') throw new Error('Cashfree webhook event claim returned an invalid state.');
    claimed = true;

    if (event.type !== 'PAYMENT_SUCCESS_WEBHOOK') {
      if (paymentStatus === 'SUCCESS') {
        await finishWebhookEvent(db, eventKey, claimToken, true);
        completed = true;
        return jsonResponse({ error: 'Non-success event has a successful payment state.' }, 409);
      }
      await updateProviderOrderStatus(db, orderId, 'ACTIVE', paymentStatus);
      await finishWebhookEvent(db, eventKey, claimToken, true);
      completed = true;
      return jsonResponse({ received: true });
    }

    if (paymentStatus !== 'SUCCESS' || !cfPaymentId) {
      await finishWebhookEvent(db, eventKey, claimToken, true);
      completed = true;
      return jsonResponse({ error: 'Successful payment event is missing its successful payment attempt.' }, 409);
    }

    // Each Cashfree attempt has its own ID. Verify that exact attempt before
    // accepting order-level PAID; a stale failed attempt cannot stand in for it.
    const attempt = await cashfreeRequest<{
      cf_payment_id?: string | number;
      order_id?: string;
      payment_status?: string;
      order_amount?: number;
      payment_amount?: number;
      payment_currency?: string;
    }>(cashfreeOrderPaymentPath(orderId, cfPaymentId), 'GET');
    if (attempt.payment_status === 'PENDING') {
      await finishWebhookEvent(db, eventKey, claimToken, false);
      completed = true;
      return jsonResponse({ error: 'Payment attempt is still pending at Cashfree.' }, 503);
    }
    if (attempt.payment_status !== 'SUCCESS' || String(attempt.cf_payment_id) !== cfPaymentId || attempt.order_id !== orderId) {
      await finishWebhookEvent(db, eventKey, claimToken, true);
      completed = true;
      return jsonResponse({ error: 'Cashfree payment attempt does not match the successful webhook.' }, 409);
    }

    const order = await cashfreeRequest<CashfreeOrder>(cashfreeOrderPath(orderId), 'GET');
    if (order.order_status !== 'PAID') {
      await finishWebhookEvent(db, eventKey, claimToken, false);
      completed = true;
      return jsonResponse({ error: 'Cashfree order is not yet confirmed as paid.' }, 503);
    }
    if (!cashfreePaymentAttemptMatches({
      reserved: { orderId: payment.cashfree_order_id, amountPaise: reservedPaise, currency: payment.currency },
      eventPaymentId: cfPaymentId,
      attempt,
      order,
    })) {
      await finishWebhookEvent(db, eventKey, claimToken, true);
      completed = true;
      return jsonResponse({ error: 'Cashfree payment does not match the reserved subscription order.' }, 409);
    }

    const { error: confirmError } = await db.rpc('confirm_subscription_cashfree_payment_from_webhook', {
      p_event_key: eventKey,
      p_claim_token: claimToken,
      p_payment_id: payment.id,
      p_cashfree_order_id: payment.cashfree_order_id,
      p_cf_payment_id: cfPaymentId,
      p_order_amount: order.order_amount,
      p_order_currency: order.order_currency,
    });
    if (confirmError) throw new Error('Verified Cashfree payment could not be committed.');
    completed = true;
    return jsonResponse({ received: true });
  } catch (error) {
    if (db && eventKey && claimToken && claimed && !completed) {
      try { await finishWebhookEvent(db, eventKey, claimToken, false); } catch { /* Another worker may own the retry lease. */ }
    }
    console.error('Cashfree subscription webhook failed:', error instanceof Error ? error.message : 'unknown_error');
    return jsonResponse({ error: 'Webhook could not be processed.' }, 500);
  }
});
