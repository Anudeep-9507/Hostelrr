import { supabase } from '../supabaseClient';
import { appendRentPaymentLink } from './upiPaymentLinkRules';
import type { RentPaymentLink } from './upiPaymentLinkRules';
export { appendRentPaymentLink, validateUpiAccounts } from './upiPaymentLinkRules';
export type { RentPaymentLink, UpiAccount } from './upiPaymentLinkRules';

export async function getRentPaymentLink(hostelId: string, residentId: string): Promise<RentPaymentLink> {
  const { data, error } = await supabase.functions.invoke('rent-reminder-payment-link', {
    body: { hostelId, residentId },
  });
  if (error) throw error;
  if (!data || typeof data.url !== 'string' || typeof data.amount !== 'number' || typeof data.label !== 'string') {
    throw new Error('Could not prepare the UPI payment link.');
  }
  return { label: data.label, url: data.url, amount: data.amount };
}

export async function appendOptionalRentPaymentLink(
  message: string,
  settings: { enabled: boolean; hostelId?: string; residentId: string },
): Promise<string> {
  if (!settings.enabled) return message;
  if (!settings.hostelId) throw new Error('Hostel settings are not available.');
  return appendRentPaymentLink(message, await getRentPaymentLink(settings.hostelId, settings.residentId));
}
