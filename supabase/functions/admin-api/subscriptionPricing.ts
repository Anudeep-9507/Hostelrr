export type RecurringDiscount = {
  amount: number;
  firstPaymentOnly?: boolean;
  scope?: 'all_time' | 'period';
};

export function recurringSubscriptionAmount(subtotal: number, discount?: RecurringDiscount | null): number {
  if (!Number.isFinite(subtotal) || subtotal < 1) throw new RangeError('Subscription subtotal must be at least ₹1.');
  if (!discount || discount.firstPaymentOnly || discount.scope !== 'all_time') return Math.trunc(subtotal);
  return Math.max(1, Math.trunc(subtotal) - Math.min(Math.max(0, Math.trunc(discount.amount)), Math.trunc(subtotal) - 1));
}

export function normalizeMonthlyRecurringRevenue(amount: number, billingMonths: number): number {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(billingMonths) || ![1, 3, 6, 12].includes(billingMonths)) {
    throw new RangeError('Subscription amount or billing period is invalid.');
  }
  return amount / billingMonths;
}
