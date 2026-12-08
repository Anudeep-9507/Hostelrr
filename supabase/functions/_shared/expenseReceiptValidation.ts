export const MAX_EXPENSE_RECEIPT_SIZE = 5 * 1024 * 1024;
export const EXPENSE_RECEIPT_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

export function getReceiptContentType(key: string): string | undefined {
  const extension = key.split('.').pop()?.toLowerCase();
  return Object.entries(EXPENSE_RECEIPT_EXTENSIONS).find(([, value]) => value === extension)?.[0];
}

export function makeExpenseReceiptKey(hostelId: string, expenseId: string, contentType: string): string {
  const extension = EXPENSE_RECEIPT_EXTENSIONS[contentType];
  if (!extension) throw new Error('Unsupported receipt type');
  return `expense-receipts/${hostelId}/${expenseId}/${crypto.randomUUID()}.${extension}`;
}

export function isExpenseReceiptKey(key: string, hostelId: string, expenseId: string): boolean {
  return new RegExp(`^expense-receipts/${hostelId}/${expenseId}/${UUID}\\.(jpg|png|webp|heic|pdf)$`, 'i').test(key);
}

export function isStagedExpenseReceiptKey(key: string, hostelId: string, expenseId: string): boolean {
  return new RegExp(`^staging/expense-receipts/${hostelId}/${expenseId}/${UUID}\\.(jpg|png|webp|heic|pdf)$`, 'i').test(key);
}

export function validateExpenseReceipt(bytes: Uint8Array, contentType: string): boolean {
  if (!Object.hasOwn(EXPENSE_RECEIPT_EXTENSIONS, contentType) || bytes.length === 0 || bytes.length > MAX_EXPENSE_RECEIPT_SIZE) return false;
  if (contentType === 'application/pdf') return new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
  if (contentType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  if (contentType === 'image/webp') return new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP';
  if (contentType === 'image/heic') {
    const header = new TextDecoder().decode(bytes.slice(4, 16));
    return header.startsWith('ftyp') && /hei[csxv]|mif1|msf1/.test(header.slice(4));
  }
  return false;
}
