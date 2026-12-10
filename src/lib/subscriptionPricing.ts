export const SUBSCRIPTION_BILLING_PERIODS = [
  { id: 'monthly', months: 1, label: 'Monthly' },
  { id: 'quarterly', months: 3, label: 'Quarterly' },
  { id: 'half_yearly', months: 6, label: 'Half-Yearly' },
  { id: 'yearly', months: 12, label: 'Yearly' },
] as const;

export type SubscriptionBillingPeriod = typeof SUBSCRIPTION_BILLING_PERIODS[number]['id'];

export function parseInrToPaise(value: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0');
  return paise <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(paise) : null;
}

export function parsePercentageBasisPoints(value: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const basisPoints = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0');
  return basisPoints <= 10000n ? Number(basisPoints) : null;
}

export function percentageDiscountPaise(subtotalPaise: number, basisPoints: number): number | null {
  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise < 0
    || !Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10000) return null;
  const discount = (BigInt(subtotalPaise) * BigInt(basisPoints) + 5000n) / 10000n;
  return discount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(discount) : null;
}

/** Mirrors subscription_payment_cost_quote SQL rounding for positive paise amounts. */
export function subscriptionPaymentCostQuote(basePaise: number) {
  if (!Number.isSafeInteger(basePaise) || basePaise < 1 || basePaise > 214748364700) return null;
  const base = BigInt(basePaise);
  const roundPositive = (numerator: bigint, denominator: bigint) => (numerator + denominator / 2n) / denominator;
  const checkout = roundPositive(base * 100000n, 97699n);
  const includedCost = checkout - base;
  const fee = roundPositive(checkout * 195n, 10000n);
  const feeGst = roundPositive(fee * 18n, 100n);
  const net = checkout - fee - feeGst;
  const values = [checkout, includedCost, fee, feeGst, net];
  if (values.some(value => value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER))) return null;
  return {
    base_subscription_amount_paise: basePaise,
    included_processing_cost_paise: Number(includedCost),
    all_inclusive_subscription_amount_paise: Number(checkout),
    estimated_cashfree_fee_paise: Number(fee),
    estimated_cashfree_fee_gst_paise: Number(feeGst),
    estimated_net_settlement_paise: Number(net),
  };
}

export function istCalendarDate(value = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
}

export function istCalendarDateFromInstant(value: string, dayOffset = 0): string {
  const date = new Date(`${istCalendarDate(new Date(value))}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + dayOffset);
  return date.toISOString().slice(0, 10);
}

export function subscriptionDaysUntilExpiryIst(periodEnd: string | null | undefined, now = new Date()): number | null {
  if (!periodEnd || !Number.isFinite(new Date(periodEnd).getTime())) return null;
  const expiryDate = istCalendarDateFromInstant(periodEnd);
  const todayDate = istCalendarDate(now);
  const daysUntilExpiry = (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${todayDate}T00:00:00Z`)) / 86400000;
  return Number.isInteger(daysUntilExpiry) ? daysUntilExpiry : null;
}

export function isSubscriptionRenewalWindowOpen(periodEnd: string | null | undefined, now = new Date()): boolean {
  const daysUntilExpiry = subscriptionDaysUntilExpiryIst(periodEnd, now);
  return daysUntilExpiry !== null && daysUntilExpiry <= 3;
}

export function istCalendarDateBoundary(dateValue: string, dayOffset = 0): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  if (!match || !Number.isInteger(dayOffset)) throw new RangeError('A valid calendar date is required.');
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date.toISOString().slice(0, 10) !== dateValue) throw new RangeError('A valid calendar date is required.');
  date.setUTCDate(date.getUTCDate() + dayOffset);
  return `${date.toISOString().slice(0, 10)}T00:00:00+05:30`;
}

export function getAgreementChargeValidity(validAllTime: boolean, startsAt: string, endsAt: string) {
  if (validAllTime) return { valid_all_time: true, valid_starts_at: null, valid_ends_at: null };
  if (!startsAt || !endsAt || endsAt < startsAt) {
    return { valid_all_time: false, valid_starts_at: null, valid_ends_at: null };
  }
  try {
    return {
      valid_all_time: false,
      valid_starts_at: istCalendarDateBoundary(startsAt),
      // Date input end is inclusive; SQL validity interval uses exclusive end.
      valid_ends_at: istCalendarDateBoundary(endsAt, 1),
    };
  } catch {
    return { valid_all_time: false, valid_starts_at: null, valid_ends_at: null };
  }
}

export function getBillingMonths(period: string): number | null {
  return SUBSCRIPTION_BILLING_PERIODS.find(item => item.id === period)?.months ?? null;
}

export function getPeriodPricePerBedPaise(monthlyPaise: number | null, billingPeriod: string): number | null {
  const months = getBillingMonths(billingPeriod);
  if (monthlyPaise == null || !Number.isSafeInteger(monthlyPaise) || monthlyPaise < 1 || months == null) return null;
  const periodPaise = monthlyPaise * months;
  return Number.isSafeInteger(periodPaise) ? periodPaise : null;
}

export function getConfirmedSubscriptionPeriod(input: {
  confirmedAt: Date;
  billingMonths: number;
  isTrialing: boolean;
  existingPaidPeriodEnd?: Date | null;
}) {
  const { confirmedAt, billingMonths, isTrialing, existingPaidPeriodEnd } = input;
  const startsAt = !isTrialing && existingPaidPeriodEnd && existingPaidPeriodEnd > confirmedAt
    ? new Date(existingPaidPeriodEnd)
    : new Date(confirmedAt);
  const endsAt = new Date(startsAt);
  const originalDay = endsAt.getUTCDate();
  endsAt.setUTCDate(1);
  endsAt.setUTCMonth(endsAt.getUTCMonth() + billingMonths);
  const monthLastDay = new Date(Date.UTC(endsAt.getUTCFullYear(), endsAt.getUTCMonth() + 1, 0)).getUTCDate();
  endsAt.setUTCDate(Math.min(originalDay, monthLastDay));
  return { startsAt, endsAt };
}
