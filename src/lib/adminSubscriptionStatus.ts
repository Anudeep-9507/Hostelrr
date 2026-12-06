type SubscriptionStatusInput = {
  status?: string | null;
  trial_ends_at?: string | null;
  current_period_end?: string | null;
} | null | undefined;

export function getAdminSubscriptionStatus(subscription: SubscriptionStatusInput, now = Date.now()): string {
  if (!subscription) return 'none';

  if (subscription.status === 'trialing' && subscription.trial_ends_at
    && new Date(subscription.trial_ends_at).getTime() <= now) return 'expired';
  if (subscription.status === 'active'
    && (!subscription.current_period_end || new Date(subscription.current_period_end).getTime() <= now)) return 'expired';

  return subscription.status || 'none';
}
