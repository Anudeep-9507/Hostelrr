import test from 'node:test';
import assert from 'node:assert/strict';
import { getExpenseMonthRange, summarizeExpenses } from '../src/lib/expenseCalculations';

test('expense month range uses inclusive first day and exclusive next month', () => {
  assert.deepEqual(getExpenseMonthRange('2026-11'), { start: '2026-11-01', endExclusive: '2026-12-01' });
  assert.deepEqual(getExpenseMonthRange('2026-12'), { start: '2026-12-01', endExclusive: '2027-01-01' });
});

test('expense summary calculates total, count, and highest amount', () => {
  assert.deepEqual(summarizeExpenses([{ amount: '2000.00' }, { amount: 5000 }, { amount: 1500 }]), { total: 8500, count: 3, highest: 5000 });
  assert.deepEqual(summarizeExpenses([]), { total: 0, count: 0, highest: 0 });
});
