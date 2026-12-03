import { cashfreeRupeesToPaise, type CashfreeOrder } from './cashfree.ts';

type ReservedPayment = { orderId: string; amountPaise: number; currency: string };
type CashfreePaymentAttempt = {
  cf_payment_id?: string | number;
  order_id?: string;
  payment_status?: string;
  order_amount?: number;
  payment_amount?: number;
  payment_currency?: string;
};

export function cashfreePaymentAttemptMatches(input: {
  reserved: ReservedPayment;
  eventPaymentId: string | number;
  attempt: CashfreePaymentAttempt;
  order: CashfreeOrder;
}) {
  const { reserved, eventPaymentId, attempt, order } = input;
  const paymentId = String(eventPaymentId);
  return String(attempt.cf_payment_id) === paymentId
    && attempt.order_id === reserved.orderId
    && attempt.payment_status === 'SUCCESS'
    && attempt.payment_currency === reserved.currency
    && cashfreeRupeesToPaise(attempt.order_amount ?? '') === reserved.amountPaise
    && cashfreeRupeesToPaise(attempt.payment_amount ?? '') === reserved.amountPaise
    && order.order_id === reserved.orderId
    && order.order_status === 'PAID'
    && order.order_currency === reserved.currency
    && cashfreeRupeesToPaise(order.order_amount ?? '') === reserved.amountPaise;
}

export async function cashfreeWebhookEventKey(event: {
  type: string;
  orderId: string;
  cfPaymentId?: string | number;
  paymentStatus?: string;
  amount?: number;
  currency?: string;
}) {
  const identity = [
    event.type,
    event.orderId,
    event.cfPaymentId == null ? '' : String(event.cfPaymentId),
    event.paymentStatus || '',
    event.amount == null ? '' : String(event.amount),
    event.currency || '',
  ].join('\u0000');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
