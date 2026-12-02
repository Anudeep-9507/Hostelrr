import { Link } from 'react-router-dom';
import type { SubscriptionExpiryReminder as Reminder } from '../lib/subscriptionReminder';

export function SubscriptionExpiryReminder({ reminder }: { reminder: Reminder }) {
  return <div className="mt-1">
    <p className="text-sm font-medium text-gray-900">{reminder.message}</p>
    {reminder.expiryContext && <p className="mt-1 text-xs leading-4 text-gray-500">{reminder.expiryContext}</p>}
    <Link to="/subscription" className="mt-2 inline-flex min-h-8 items-center text-sm font-semibold text-indigo-700 hover:text-indigo-900">
      View subscription
    </Link>
  </div>;
}
