import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createRentCycleReference, getOutstandingDueCycles } from '../../../src/lib/upiPaymentLinkRules.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/;

function todayInIndia() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const authorization = request.headers.get('Authorization') || '';
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!accessToken || !url || !anonKey || !serviceKey) return json({ error: 'Authentication or server configuration is missing.' }, 401);

  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await authClient.auth.getUser(accessToken);
  if (authError || !user) return json({ error: 'A valid signed-in session is required.' }, 401);

  let body: { hostelId?: unknown; residentId?: unknown };
  try { body = await request.json(); } catch { return json({ error: 'Invalid request body.' }, 400); }
  if (typeof body.hostelId !== 'string' || !UUID_PATTERN.test(body.hostelId) || typeof body.residentId !== 'string' || !UUID_PATTERN.test(body.residentId)) {
    return json({ error: 'A valid hostel and resident are required.' }, 400);
  }

  const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: hostel, error: hostelError } = await service.from('hostels')
    .select('id,user_id,name,upi_payment_links_enabled,upi_accounts')
    .eq('id', body.hostelId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (hostelError) return json({ error: 'Could not load the owner payment settings.' }, 500);
  if (!hostel) return json({ error: 'Hostel not found or access denied.' }, 403);
  if (hostel.upi_payment_links_enabled !== true) return json({ error: 'UPI payment links are disabled.' }, 409);

  const accounts = Array.isArray(hostel.upi_accounts) ? hostel.upi_accounts : [];
  const validAccounts = accounts.filter((account: any) => account && typeof account.upiId === 'string' && UPI_ID_PATTERN.test(account.upiId.trim()) &&
    (account.displayName == null || typeof account.displayName === 'string') &&
    String(account.displayName || '').length <= 60 && !/[\u0000-\u001f\u007f]/.test(String(account.displayName || '')));
  const accountIds = validAccounts.map((account: any) => account.upiId.trim().toLowerCase());
  if (validAccounts.length !== accounts.length || new Set(accountIds).size !== accountIds.length || validAccounts.length === 0) {
    return json({ error: 'Owner UPI account settings are invalid.' }, 409);
  }
  const primary = validAccounts.find((account: any) => account.isPrimary === true) || validAccounts[0];

  const [{ data: resident, error: residentError }, { data: owner, error: ownerError }] = await Promise.all([
    service.from('residents').select('id,name,hostel_id,status,deleted_at')
      .eq('id', body.residentId).eq('hostel_id', hostel.id).eq('status', 'active').is('deleted_at', null).maybeSingle(),
    service.from('users').select('name').eq('id', user.id).maybeSingle(),
  ]);
  if (residentError || ownerError) return json({ error: 'Could not verify resident and owner details.' }, 500);
  if (!resident) return json({ error: 'Active resident not found.' }, 404);

  const today = todayInIndia();
  const { data: cycles, error: cyclesError } = await service.from('payment_cycles')
    .select('id,cycle_start,due_date,total_amount,paid_amount,discount_amount,status')
    .eq('hostel_id', hostel.id)
    .eq('resident_id', resident.id)
    .lte('due_date', today);
  if (cyclesError) return json({ error: 'Could not calculate outstanding rent.' }, 500);
  const outstandingCycles = getOutstandingDueCycles((cycles || []).map((cycle: any) => ({
    id: cycle.id,
    cycleStart: String(cycle.cycle_start).slice(0, 10),
    dueDate: String(cycle.due_date).slice(0, 10),
    totalAmount: Number(cycle.total_amount),
    paidAmount: Number(cycle.paid_amount),
    discountAmount: Number(cycle.discount_amount || 0),
    status: String(cycle.status),
  })), today);
  const amount = outstandingCycles.reduce((total: number, cycle: any) => total + cycle.outstanding, 0);
  if (!Number.isSafeInteger(amount) || amount <= 0 || outstandingCycles.length === 0) {
    return json({ error: 'No outstanding rent is due for this resident.' }, 409);
  }

  const payeeName = String(owner?.name || hostel.name || 'Hostel Owner').trim().slice(0, 70);
  const cycleReferences = outstandingCycles.map((cycle: any) => cycle.cycleStart).sort().join(', ');
  const params = new URLSearchParams({
    pa: primary.upiId.trim(),
    pn: payeeName,
    am: amount.toFixed(2),
    cu: 'INR',
    tn: `Rent ${resident.name} cycles ${cycleReferences}`.slice(0, 80),
    tr: await createRentCycleReference(hostel.id, resident.id, amount, outstandingCycles),
  });
  const paymentUrl = `upi://pay?${params.toString()}`;
  return json({
    label: String(primary.displayName || primary.upiId).trim(),
    amount,
    url: paymentUrl,
    cycleCount: outstandingCycles.length,
  });
});
