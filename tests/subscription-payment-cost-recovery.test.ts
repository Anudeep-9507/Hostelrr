import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migration = await readFile(new URL('../supabase/migrations/20261203092831_subscription_payment_cost_recovery.sql', import.meta.url), 'utf8');
const subscriptionPage = await readFile(new URL('../src/pages/Subscription.tsx', import.meta.url), 'utf8');
const adminApi = await readFile(new URL('../supabase/functions/admin-api/index.ts', import.meta.url), 'utf8');
const adminConsole = await readFile(new URL('../src/pages/AdminConsole.tsx', import.meta.url), 'utf8');
const adminDetail = await readFile(new URL('../src/pages/AdminSubscriptionDetail.tsx', import.meta.url), 'utf8');
const createPayment = await readFile(new URL('../supabase/functions/create-subscription-payment/index.ts', import.meta.url), 'utf8');

function quote(baseRupees: number) {
  const basePaise = baseRupees * 100;
  const inclusivePaise = Math.round(basePaise * 100000 / 97699);
  const feePaise = Math.round(inclusivePaise * 195 / 10000);
  const feeGstPaise = Math.round(feePaise * 18 / 100);
  return { basePaise, inclusivePaise, includedCostPaise: inclusivePaise - basePaise, feePaise, feeGstPaise, netPaise: inclusivePaise - feePaise - feeGstPaise };
}

test('gross-up deterministically covers standard Cashfree UPI cost for requested base prices', () => {
  for (const base of [500, 1000, 2000, 3000, 4200, 5000, 10000]) {
    const result = quote(base);
    assert.equal(result.inclusivePaise, Math.round(result.basePaise * 100000 / 97699));
    assert.equal(result.includedCostPaise, result.inclusivePaise - result.basePaise);
  }
  assert.deepEqual(quote(4200), {
    basePaise: 420000,
    inclusivePaise: 429892,
    includedCostPaise: 9892,
    feePaise: 8383,
    feeGstPaise: 1509,
    netPaise: 420000,
  });
});

test('SQL quote is the sole server-side pricing calculation and includes exact validation cases', () => {
  assert.match(migration, /subscription_payment_cost_quote\(\s*p_base_subscription_paise bigint\s*\)/i);
  assert.match(migration, /round\(p_base_subscription_paise::numeric \* 100000 \/ 97699\)::bigint/i);
  assert.match(migration, /ARRAY\[50000,100000,200000,300000,420000,500000,1000000\]/i);
  assert.match(migration, /<> 429892[\s\S]*?<> 9892[\s\S]*?<> 8383[\s\S]*?<> 1509[\s\S]*?<> 420000/i);
  assert.match(migration, /quote_hostel_subscription_price\(p_hostel_id uuid\)/i);
  assert.match(migration, /v_amount_paise := \(v_quote->>'checkout_total_paise'\)::bigint/i);
  assert.doesNotMatch(migration, /subscription_payment_cost_recovery_settings/i);
  assert.match(migration, /Promotion eligibility is intentionally not an input/i);
});

test('agreement-charge validator preserves all-time and date-limited charge validity', () => {
  const validatorStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.subscription_agreement_charges_valid');
  const validatorEnd = migration.indexOf('$function$;', validatorStart);
  const validator = migration.slice(validatorStart, validatorEnd);
  assert.ok(validatorStart >= 0 && validatorEnd > validatorStart);
  for (const field of ['valid_all_time', 'valid_starts_at', 'valid_ends_at']) assert.match(validator, new RegExp(field));
  assert.match(validator, /v_valid_all_time := coalesce\([\s\S]*?, true\)/);
  assert.match(validator, /v_valid_ends_at <= v_valid_starts_at/);
  assert.match(migration, /Legacy charge[\s\S]*?All-time charge[\s\S]*?Date-limited charge/);
  assert.match(migration, /not-a-date[\s\S]*?Reversed dates[\s\S]*?Malformed validity/);
});

test('owner RPCs expose a safe breakdown instead of raw pricing snapshots', () => {
  const safeStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.subscription_owner_pricing_breakdown');
  const safeEnd = migration.indexOf('$function$;', safeStart);
  const safeFn = migration.slice(safeStart, safeEnd);
  const ownerQuoteStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price(p_hostel_id uuid)');
  const ownerQuoteEnd = migration.indexOf('$function$;', ownerQuoteStart);
  const ownerQuote = migration.slice(ownerQuoteStart, ownerQuoteEnd);
  const getStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.get_hostel_subscription');
  const getEnd = migration.indexOf('$function$;', getStart);
  const ownerGet = migration.slice(getStart, getEnd);
  assert.match(safeFn, /'base_amount_paise'/);
  assert.match(safeFn, /'additional_charges'/);
  assert.match(safeFn, /'discount_amount_paise'/);
  assert.match(safeFn, /'agreement_payable_paise'/);
  assert.match(safeFn, /'payment_processing_charge_paise'/);
  assert.match(safeFn, /'checkout_total_paise'/);
  assert.doesNotMatch(safeFn, /estimated_cashfree_fee|estimated_net_settlement|effective_processing_fee_rate|calculation_version/);
  assert.match(ownerQuote, /quote_hostel_subscription_price_internal/);
  assert.match(ownerQuote, /subscription_owner_pricing_breakdown/);
  assert.match(ownerGet, /'pricing',public\.subscription_owner_pricing_breakdown/);
  assert.doesNotMatch(ownerGet, /'pricing_snapshot'\s*,\s*o\.pricing_snapshot|to_jsonb\(o\)/);
  assert.match(createPayment, /rpc\('subscription_owner_pricing_breakdown'/);
  assert.match(createPayment, /pricing: ownerPricing/);
  assert.doesNotMatch(createPayment, /pricing: order\.pricing_snapshot/);
});

test('owner checkout displays agreement components and exact server-reserved total', () => {
  for (const label of ['Base subscription', 'Subscription amount after discount', 'Payment processing fee', 'All-inclusive total payable']) {
    assert.match(subscriptionPage, new RegExp(label));
  }
  assert.match(subscriptionPage, /charge\.name/);
  assert.match(subscriptionPage, /preparedPayment\.amountInr/);
  assert.match(subscriptionPage, /latestPayment\.pricing/);
  assert.doesNotMatch(subscriptionPage, /pricing_snapshot|GST charged|UPI MDR/);
});

test('admin reporting keeps agreement components and estimated deductions distinct', () => {
  assert.match(adminApi, /estimated_cashfree_fee_gst/);
  assert.match(adminApi, /estimated_cashfree_fee:/);
  assert.match(adminConsole, /Est\. Cashfree fee/);
  assert.match(adminConsole, /Est\. GST on fee/);
  assert.match(adminConsole, /Collected subscription revenue/);
  for (const label of ['Base subscription', 'Additional charge', 'Discount', 'Agreement payable', 'Payment processing charge', 'Total amount paid', 'Estimated Cashfree fee', 'estimated GST on fee', 'estimated net settlement']) {
    assert.match(adminDetail, new RegExp(label, 'i'));
  }
});

test('Cashfree order uses reserved server amount and UPI method', () => {
  assert.match(createPayment, /order_amount:\s*order\.amount_inr/);
  assert.match(createPayment, /payment_methods:\s*'upi'/);
  assert.match(migration, /p_order_amount\*100<>v_amount_paise/);
});
