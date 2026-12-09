import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  appendRentPaymentLink,
  createRentCycleReference,
  getOutstandingDueCycles,
  validateUpiAccounts,
  type UpiAccount,
} from '../src/lib/upiPaymentLinkRules';

const reminder = 'Hello Travis, rent of ₹7000 is pending.\n\nReply PAID with screenshot.\n\nPowered by Hostelrr';
const account = (upiId: string, isPrimary = true): UpiAccount => ({ upiId, displayName: '', isPrimary });

test('disabled UPI links preserve reminder text byte for byte', () => {
  assert.equal(appendRentPaymentLink(reminder, null), reminder);
});

test('one payment link appears after the payment instruction and before the signature', () => {
  const source = 'Hello Travis, your hostel rent of ₹7000 for Room 201B is pending.\n\nDue Date: 01-12-2026\n\nPlease pay soon and reply PAID with screenshot.\n\nThank you,\nS V R\nPowered by Hostelrr';
  const result = appendRentPaymentLink(source, { label: 'Anudeep', url: 'upi://pay?am=7000', amount: 7000 });
  assert.match(result, /₹7,000/);
  assert.match(result, /\*Due Date:\* 01-12-2026/);
  assert.match(result, /Please pay soon and reply \*PAID\* with a screenshot\.\n\n\*Tap below to pay via UPI \(mobile\):\*\nAnudeep: upi:\/\/pay\?am=7000\n\nThank you,/);
  assert.ok(result.indexOf('upi://pay') < result.indexOf('Thank you,'));
  assert.match(result, /Thank you,\nS V R\nPowered by Hostelrr$/);
  assert.equal((result.match(/upi:\/\/pay/g) || []).length, 1);
  assert.doesNotMatch(result, /Please use this payment option once/);
});

test('UPI IDs must be valid, unique, and have one primary account', () => {
  assert.equal(validateUpiAccounts([account('owner@okaxis')]), null);
  assert.match(validateUpiAccounts([account('not-an-id')]) || '', /valid UPI ID/);
  assert.match(validateUpiAccounts([account('owner@okaxis'), account('OWNER@OKAXIS', false)]) || '', /unique/);
  assert.match(validateUpiAccounts([account('first@okaxis', false), account('second@oksbi', false)]) || '', /primary/);
  assert.match(validateUpiAccounts([{ ...account('owner@okaxis'), displayName: 'x'.repeat(61) }]) || '', /60 characters/);
});

test('combined cycle reference is stable and changes when cycle set or balance changes', async () => {
  const cycles = [{ id: 'cycle-a', outstanding: 3000 }, { id: 'cycle-b', outstanding: 4000 }];
  const ref = await createRentCycleReference('hostel', 'resident', 7000, cycles);
  assert.equal(ref, await createRentCycleReference('hostel', 'resident', 7000, [...cycles].reverse()));
  assert.notEqual(ref, await createRentCycleReference('hostel', 'resident', 7000, [cycles[0]]));
  assert.notEqual(ref, await createRentCycleReference('hostel', 'resident', 6000, cycles));
  assert.match(ref, /^HR[A-F0-9]{32}$/);
});

test('outstanding amount excludes future and settled cycles and applies partial discounts', () => {
  const due = getOutstandingDueCycles([
    { id: 'partial', cycleStart: '2026-11-01', dueDate: '2026-11-01', totalAmount: 7000, paidAmount: 2000, discountAmount: 1000, status: 'partial' },
    { id: 'paid', cycleStart: '2026-10-01', dueDate: '2026-10-01', totalAmount: 7000, paidAmount: 6500, discountAmount: 500, status: 'paid' },
    { id: 'stale-paid', cycleStart: '2026-09-01', dueDate: '2026-09-01', totalAmount: 7000, paidAmount: 2000, discountAmount: 0, status: 'paid' },
    { id: 'future', cycleStart: '2026-12-02', dueDate: '2026-12-02', totalAmount: 7000, paidAmount: 0, status: 'pending' },
  ], '2026-12-01');
  assert.deepEqual(due.map(cycle => [cycle.id, cycle.outstanding]), [['partial', 4000], ['stale-paid', 5000]]);
});

test('server link endpoint derives payee and balance from owner and cycle records', () => {
  const source = readFileSync(new URL('../supabase/functions/rent-reminder-payment-link/index.ts', import.meta.url), 'utf8');
  assert.match(source, /\.eq\('user_id', user\.id\)/);
  assert.match(source, /\.eq\('resident_id', resident\.id\)/);
  assert.match(source, /\.lte\('due_date', today\)/);
  assert.match(source, /discount_amount/);
  assert.doesNotMatch(source, /\.in\('status', \['pending', 'partial', 'late', 'overdue'\]\)/);
  assert.doesNotMatch(source, /amount\?: unknown|upiId\?: unknown/);
  assert.match(source, /tr: await createRentCycleReference/);
});

test('database validates UPI account format, uniqueness, and primary selection', () => {
  const migration = readFileSync(new URL('../supabase/migrations/20261201112750_fix_upi_vpa_validation_bounds.sql', import.meta.url), 'utf8');
  assert.match(migration, /btrim\(value->>'upiId'\) ~/);
  assert.match(migration, /count\(\*\) = count\(DISTINCT lower\(btrim\(value->>'upiId'\)\)\)/);
  assert.match(migration, /count\(\*\) FILTER \(WHERE value->'isPrimary' = 'true'::jsonb\) = 1/);
});
