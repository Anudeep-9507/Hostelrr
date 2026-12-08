import test from 'node:test';
import assert from 'node:assert/strict';
import { isUpiQrKey, MAX_UPI_QR_SIZE, validateUpiQr } from '../supabase/functions/_shared/upiQrValidation.ts';

test('accepts valid PNG and JPEG signatures', () => {
  assert.equal(validateUpiQr(new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), 'image/png'), true);
  assert.equal(validateUpiQr(new Uint8Array([0xff,0xd8,0xff,0x00]), 'image/jpeg'), true);
});

test('rejects mismatched, unsupported and oversized files', () => {
  assert.equal(validateUpiQr(new Uint8Array([0xff,0xd8,0xff]), 'image/png'), false);
  assert.equal(validateUpiQr(new Uint8Array([1,2,3]), 'image/webp'), false);
  assert.equal(validateUpiQr(new Uint8Array(MAX_UPI_QR_SIZE + 1), 'image/png'), false);
});

test('accepts only QR object keys scoped to the expected hostel', () => {
  const hostelId = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(isUpiQrKey(`${hostelId}/upi-qr/123e4567-e89b-42d3-a456-426614174000.png`, hostelId), true);
  assert.equal(isUpiQrKey(`another-hostel/upi-qr/123e4567-e89b-42d3-a456-426614174000.png`, hostelId), false);
  assert.equal(isUpiQrKey(`${hostelId}/upi-qr/../../receipt.png`, hostelId), false);
});
