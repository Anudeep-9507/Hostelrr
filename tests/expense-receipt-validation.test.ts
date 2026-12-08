import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  isExpenseReceiptKey,
  isStagedExpenseReceiptKey,
  makeExpenseReceiptKey,
  MAX_EXPENSE_RECEIPT_SIZE,
  validateExpenseReceipt,
} from '../supabase/functions/_shared/expenseReceiptValidation';

const hostelId = 'b5ebe889-dd3d-4bda-bad4-5c1142b522d2';
const expenseId = '7b75a840-80ab-4a8b-a7ed-1a4990969cdc';

test('receipt signature validation accepts supported formats only', () => {
  assert.equal(validateExpenseReceipt(new Uint8Array([0xff, 0xd8, 0xff, 0]), 'image/jpeg'), true);
  assert.equal(validateExpenseReceipt(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), 'image/png'), true);
  assert.equal(validateExpenseReceipt(new TextEncoder().encode('%PDF-1.7'), 'application/pdf'), true);
  assert.equal(validateExpenseReceipt(new TextEncoder().encode('not a pdf'), 'application/pdf'), false);
  assert.equal(validateExpenseReceipt(new TextEncoder().encode('fake'), 'image/jpeg'), false);
  const webp = new Uint8Array(12);
  webp.set(new TextEncoder().encode('RIFF'), 0);
  webp.set(new TextEncoder().encode('WEBP'), 8);
  assert.equal(validateExpenseReceipt(webp, 'image/webp'), true);
  const heic = new Uint8Array(16);
  heic.set(new TextEncoder().encode('ftypheic'), 4);
  assert.equal(validateExpenseReceipt(heic, 'image/heic'), true);
  assert.equal(validateExpenseReceipt(new TextEncoder().encode('%PDF-1.7'), 'application/octet-stream'), false);
});

test('receipt operations stay separate from resident-photo and cleanup migration is present', () => {
  const root = resolve(import.meta.dirname, '..');
  const residentFunction = readFileSync(resolve(root, 'supabase/functions/resident-photo/index.ts'), 'utf8');
  const receiptFunction = readFileSync(resolve(root, 'supabase/functions/expense-receipt/index.ts'), 'utf8');
  const validation = readFileSync(resolve(root, 'supabase/functions/_shared/expenseReceiptValidation.ts'), 'utf8');
  const migration = readFileSync(resolve(root, 'supabase/migrations/20261208100019_expense_receipt_cleanup_queue.sql'), 'utf8');
  assert.equal(residentFunction.includes("action === 'expense-finalize'"), false);
  assert.match(validation, /expense-receipts\//);
  assert.match(receiptFunction, /hostel-expense-receipts'\)\.download/);
  assert.match(receiptFunction, /finalize_expense_receipt/);
  assert.match(migration, /queue_expense_receipt_delete/);
  assert.match(migration, /claim_expense_receipt_cleanup/);
});

test('receipt size limit is enforced at 5 MB', () => {
  assert.equal(validateExpenseReceipt(new Uint8Array(MAX_EXPENSE_RECEIPT_SIZE), 'application/pdf'), false);
  const atLimit = new Uint8Array(MAX_EXPENSE_RECEIPT_SIZE);
  atLimit.set(new TextEncoder().encode('%PDF-'));
  assert.equal(validateExpenseReceipt(atLimit, 'application/pdf'), true);
});

test('receipt object keys bind hostel and expense IDs and use supported extensions', () => {
  const key = makeExpenseReceiptKey(hostelId, expenseId, 'application/pdf');
  assert.equal(isExpenseReceiptKey(key, hostelId, expenseId), true);
  assert.equal(isExpenseReceiptKey(key, expenseId, hostelId), false);
  assert.equal(isExpenseReceiptKey(key.replace('.pdf', '.exe'), hostelId, expenseId), false);
  assert.equal(isStagedExpenseReceiptKey(`staging/${key}`, hostelId, expenseId), true);
  assert.equal(isStagedExpenseReceiptKey(`staging/expense-receipts/${hostelId}/${expenseId}/${crypto.randomUUID()}.pdf`, hostelId, expenseId), true);
});
