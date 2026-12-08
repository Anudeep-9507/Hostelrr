export const MAX_UPI_QR_SIZE = 3 * 1024 * 1024;
export const UPI_QR_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
} as const;

export type UpiQrContentType = keyof typeof UPI_QR_TYPES;

export function validateUpiQr(bytes: Uint8Array, contentType: string): contentType is UpiQrContentType {
  if (bytes.length === 0 || bytes.length > MAX_UPI_QR_SIZE) return false;
  if (contentType === 'image/png') {
    return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 &&
      bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d &&
      bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (contentType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return false;
}

export function makeUpiQrKey(hostelId: string, extension: string) {
  return `${hostelId}/upi-qr/${crypto.randomUUID()}.${extension}`;
}

export function isUpiQrKey(key: string, hostelId: string) {
  const prefix = `${hostelId}/upi-qr/`;
  if (!key.startsWith(prefix)) return false;
  const filename = key.slice(prefix.length);
  const extensionIndex = filename.lastIndexOf('.');
  return extensionIndex > 0
    && /^[0-9a-f-]{36}$/i.test(filename.slice(0, extensionIndex))
    && ['png', 'jpg'].includes(filename.slice(extensionIndex + 1).toLowerCase());
}
