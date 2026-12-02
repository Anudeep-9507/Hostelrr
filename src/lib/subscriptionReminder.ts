export type SubscriptionExpiryReminder = {
  message: string;
  expiryContext: string;
  path: '/subscription';
};

const FALLBACK_MESSAGE = 'Your subscription expiry is approaching.';

export function mapSubscriptionExpiryReminder(metadata: unknown): SubscriptionExpiryReminder {
  const values = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : {};
  const rawDate = typeof values.expiry_at === 'string' ? values.expiry_at : '';
  const parsedDate = rawDate ? new Date(rawDate) : null;
  const expiryDate = parsedDate && Number.isFinite(parsedDate.getTime())
    ? new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
    }).format(parsedDate)
    : '';
  const expiryKind = values.expiry_kind === 'trial' ? 'Trial' : 'Subscription';
  const expiryContext = expiryDate ? `${expiryKind} expires on ${expiryDate}.` : '';
  const rawMessage = typeof values.message === 'string' ? values.message.trim() : '';

  return {
    message: rawMessage.slice(0, 300) || expiryContext || FALLBACK_MESSAGE,
    expiryContext,
    // Do not route to metadata-controlled destinations.
    path: '/subscription',
  };
}
