type SubscriptionStatusInput = {
  status?: string | null;
  trial_ends_at?: string | null;
  current_period_start?: string | null;
  current_period_end?: string | null;
} | null | undefined;

export function getAdminSubscriptionStatus(subscription: SubscriptionStatusInput, now = Date.now()): string {
  if (!subscription) return 'none';

  const paidPeriodStart = subscription.current_period_start
    ? new Date(subscription.current_period_start).getTime() : Number.NaN;
  const paidPeriodEnd = subscription.current_period_end
    ? new Date(subscription.current_period_end).getTime() : Number.NaN;
  if (subscription.status === 'trialing' && paidPeriodStart <= now && paidPeriodEnd > now) return 'active';

  if (subscription.status === 'trialing' && subscription.trial_ends_at
    && new Date(subscription.trial_ends_at).getTime() <= now) return 'expired';
  if (subscription.status === 'active'
    && (!subscription.current_period_end || new Date(subscription.current_period_end).getTime() <= now)) return 'expired';

  return subscription.status || 'none';
}
