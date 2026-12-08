import { supabase, SUPABASE_PUBLIC_KEY, SUPABASE_BASE_URL } from '../supabaseClient';

const DEFAULT_PUBLIC_BASE = 'https://media.hostelrr.in';
const MAX_SIZE = 3 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg']);

export function getUpiQrPublicUrl(path: string | null | undefined) {
  if (!path) return '';
  const base = (import.meta.env.VITE_HOSTEL_UPI_QR_PUBLIC_BASE_URL || DEFAULT_PUBLIC_BASE).replace(/\/$/, '');
  return `${base}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

async function callUpiQrFunction(hostelId: string, action: 'upload' | 'delete', file?: File) {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error('Please sign in again and retry.');
  const headers: Record<string, string> = {
    apikey: SUPABASE_PUBLIC_KEY,
    Authorization: `Bearer ${session.access_token}`,
    'x-action': action,
    'x-hostel-id': hostelId,
  };
  if (file) headers['Content-Type'] = file.type;
  const response = await fetch(`${SUPABASE_BASE_URL}/functions/v1/hostel-upi-qr`, {
    method: 'POST', headers, body: file || undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not update the hostel UPI QR code.');
  return result as { ok: boolean; path?: string; url?: string };
}

export async function uploadHostelUpiQr(hostelId: string, file: File) {
  if (!ALLOWED_TYPES.has(file.type)) throw new Error('Choose a PNG or JPG image.');
  if (!file.size || file.size > MAX_SIZE) throw new Error('QR image must be 3 MB or smaller.');
  const result = await callUpiQrFunction(hostelId, 'upload', file);
  if (!result.path || !result.url) throw new Error('The QR image was uploaded but its URL was not returned.');
  return { path: result.path, url: result.url };
}

export async function deleteHostelUpiQr(hostelId: string) {
  await callUpiQrFunction(hostelId, 'delete');
}

export async function shareRentReminderWithUpiQr(message: string, path: string) {
  const url = getUpiQrPublicUrl(path);
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error('QR image could not be downloaded.');
    const blob = await response.blob();
    const extension = blob.type === 'image/png' ? 'png' : 'jpg';
    const file = new File([blob], `hostel-upi-qr.${extension}`, { type: blob.type || 'image/jpeg' });
    if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: message, title: 'Rent payment reminder' });
        return { shared: true, cancelled: false, message };
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return { shared: false, cancelled: true, message };
        }
      }
    }
  } catch (error) {
    console.warn('Could not prepare UPI QR image for sharing:', error);
  }
  const lines = message.trimEnd().split('\n');
  const thankYouIndex = lines.findIndex(line => /^\s*Thank you,?\s*$/i.test(line));
  const insertAt = thankYouIndex >= 0 ? thankYouIndex : lines.length;
  const hasUpiPaymentLink = lines.some(line => /^\s*\*?Tap below to pay via UPI/i.test(line));
  const qrLines = hasUpiPaymentLink
    ? ['', 'or', `Scan this UPI QR code to pay: ${url}`, '']
    : ['', `Scan this UPI QR code to pay: ${url}`, ''];
  lines.splice(insertAt, 0, ...qrLines);
  return { shared: false, cancelled: false, message: lines.join('\n').replace(/\n{3,}/g, '\n\n') };
}
