import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { CircleHelp, X, Phone, Mail, Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { openExternalUrl } from '../lib/openExternalUrl';

interface ContactSupportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ContactSupportModal: React.FC<ContactSupportModalProps> = ({ isOpen, onClose }) => {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-slate-200/80 bg-white p-6 sm:p-7 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-5">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#155dfc]/10 text-[#155dfc]">
                  <CircleHelp size={24} />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900">Contact Support</h3>
                  <p className="text-xs text-slate-500">We are here to help you</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3.5 py-5">
              {/* Email */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 p-4 transition hover:border-[#155dfc]/30 hover:bg-[#155dfc]/5">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                    <Mail size={18} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-slate-800">Email Support</p>
                    <a href="mailto:hostelrr.support@gmail.com?subject=Hostelrr%20Support%20Request" className="text-xs font-semibold text-[#155dfc] hover:underline block truncate">
                      hostelrr.support@gmail.com
                    </a>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText('hostelrr.support@gmail.com');
                    toast.success('Support email copied to clipboard');
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition shadow-2xs"
                >
                  <Copy size={13} /> Copy
                </button>
              </div>

              {/* WhatsApp */}
              <a
                href="https://wa.me/917330744800?text=Hello%20Hostelrr%20Support%2C%20I%20need%20help%20with%20my%20hostel%20account."
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  event.preventDefault();
                  void openExternalUrl(event.currentTarget.href, true).catch(() => toast.error('Could not open WhatsApp.'));
                }}
                className="group flex items-center justify-between gap-4 rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-4 transition hover:bg-emerald-50 hover:border-emerald-300"
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
                    <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.878-.788-1.487-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z"/>
                    </svg>
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-emerald-950">Chat on WhatsApp</p>
                    <p className="text-xs text-emerald-700 font-medium">Message our support team · Instant replies</p>
                  </div>
                </div>
                <ExternalLink size={16} className="text-emerald-600 transition group-hover:translate-x-0.5" />
              </a>

              {/* Phone */}
              <a
                href="tel:+917330744800"
                aria-label="Call Hostelrr support"
                className="group flex items-center justify-between gap-4 rounded-2xl border border-slate-200 p-4 transition hover:border-[#155dfc]/30 hover:bg-[#155dfc]/5"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#155dfc]/10 text-[#155dfc]">
                    <Phone size={18} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-slate-800">Phone Call</p>
                    <p className="text-xs font-semibold text-[#155dfc]">Call our support team</p>
                  </div>
                </div>
                <Phone size={16} className="text-[#155dfc] transition group-hover:translate-x-0.5" />
              </a>
            </div>

            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-center">
              <p className="text-xs font-semibold text-slate-600">
                Support hours: <span className="font-bold text-slate-800">9:00 AM – 5:00 PM IST (Mon – Sat)</span>
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Average response time under 15 minutes</p>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default ContactSupportModal;
