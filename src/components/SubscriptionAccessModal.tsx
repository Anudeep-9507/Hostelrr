import { CreditCard, HelpCircle, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

interface SubscriptionAccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRenew: () => void;
  onHelp: () => void;
}

export default function SubscriptionAccessModal({
  isOpen,
  onClose,
  onRenew,
  onHelp,
}: SubscriptionAccessModalProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="presentation">
          <motion.button
            type="button"
            aria-label="Close subscription notice"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 cursor-default bg-slate-950/45 backdrop-blur-sm"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="subscription-access-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            className="relative w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Close subscription notice"
              className="absolute right-4 top-4 rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X size={18} />
            </button>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
              <CreditCard size={23} />
            </div>
            <h2 id="subscription-access-title" className="mt-4 text-lg font-extrabold text-slate-900">
              Subscription Expired
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Your account is limited because your subscription has expired. Renew to continue using hostel management features.
            </p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={onRenew}
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-700"
              >
                Renew subscription
              </button>
              <button
                type="button"
                onClick={onHelp}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
              >
                <HelpCircle size={16} />
                Get help
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
