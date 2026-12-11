import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.105.3';
import { normalizeMonthlyRecurringRevenue } from './subscriptionPricing.ts';
import { revokeOwnerSessionsByPasswordRotation } from './ownerAccountActions.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const response = (body: unknown, status = 200) => Response.json(body, { status, headers: corsHeaders });

function getRecoveryAppOrigin(request: Request): string {
  const configured = (Deno.env.get('HOSTELRR_APP_URL') || 'https://app.hostelrr.in')
    .split(',')
    .map(value => value.trim().replace(/^["'`]|["'`]$/g, ''))
    .filter(Boolean);
  const allowedOrigins = configured.flatMap(value => {
    try {
      const url = new URL(value);
      const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
      if (url.protocol !== 'https:' && !localHttp) return [];
      return [url.origin];
    } catch {
      return [];
    }
  });
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      const requestOrigin = new URL(origin).origin;
      if (allowedOrigins.includes(requestOrigin)) return requestOrigin;
    } catch {
      // Use configured production origin when Origin header is invalid.
    }
  }
  return allowedOrigins.find(value => value.startsWith('https://')) || allowedOrigins[0] || 'https://app.hostelrr.in';
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return response({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const bearer = request.headers.get('Authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7) : '';
  if (!url || !anonKey || !serviceRoleKey || !token) return response({ error: 'Unauthorized' }, 401);

  const authClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  const user = authData.user;
  if (authError || !user || user.app_metadata?.platform_role !== 'admin') {
    return response({ error: 'Administrator access required' }, 403);
  }

  // A signed JWT can remain cryptographically valid after its refresh session
  // is revoked. Require the database-backed active-session check before
  // creating a service-role client or performing any privileged operation.
  const { data: activeAdminSession, error: sessionCheckError } = await authClient.rpc('is_platform_admin');
  if (sessionCheckError || activeAdminSession !== true) {
    return response({ error: 'An active administrator session is required' }, 403);
  }

  const db = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const log = async (action: string, entityType: string, entityId: string | null = null, metadata: Record<string, unknown> = {}) => {
    const { error } = await db.from('subscription_admin_audit').insert({
      admin_id: user.id, action, entity_type: entityType, entity_id: entityId, metadata,
    });
    if (error) throw error;
  };
  const checked = async <T,>(query: PromiseLike<{ data: T; error: any }>): Promise<T> => {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  };
  const allAuthUsers = async () => {
    const users: any[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      users.push(...data.users);
      if (data.users.length < 1000) break;
    }
    return users;
  };
  const parseDate = (value: string) => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });

  try {
    const { action, params = {} } = await request.json();
    if (action === 'subscription_agreement_save') {
      const hostelId = String(params.hostelId || '');
      if (!hostelId || !params.payload || typeof params.payload !== 'object' || Array.isArray(params.payload)) {
        return response({ error: 'A hostel and agreement payload are required.' }, 400);
      }
      const { data, error } = await authClient.rpc('admin_save_hostel_subscription_agreement', {
        p_hostel_id: hostelId,
        p_payload: params.payload,
      });
      if (error) throw error;
      return response({ result: data });
    }

    if (action === 'subscription_manual_payment_record') {
      const dueId = String(params.dueId || '');
      const amountPaise = params.amountPaise;
      if (!dueId || !Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > 214748364700) {
        return response({ error: 'A valid due and payment amount are required.' }, 400);
      }
      const { data, error } = await authClient.rpc('admin_record_hostel_manual_subscription_payment', {
        p_due_id: dueId, p_amount_paise: amountPaise, p_note: String(params.note || '').slice(0, 500),
      });
      if (error) throw error;
      return response({ paymentId: data });
    }

    if (action === 'subscription_lifetime_payment_record') {
      const hostelId = String(params.hostelId || '');
      const amountPaise = params.amountPaise;
      if (!hostelId || !Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > 214748364700) {
        return response({ error: 'A valid one-time payment amount is required.' }, 400);
      }
      const { data, error } = await authClient.rpc('admin_record_hostel_lifetime_payment', {
        p_hostel_id: hostelId,
        p_amount_paise: amountPaise,
      });
      if (error) throw error;
      return response({ paymentId: data });
    }

    if (action === 'subscription_trial_update') {
      const { error } = await authClient.rpc('admin_update_hostel_trial', {
        p_hostel_id: params.hostelId,
        p_trial_ends_at: params.trialEndsAt || null,
        p_end_now: params.endNow === true,
      });
      if (error) throw error;
      return response({ success: true });
    }

    if (action === 'subscription_status_update') {
      const { error } = await authClient.rpc('admin_set_hostel_subscription_status', {
        p_hostel_id: params.hostelId,
        p_action: params.operation,
        p_reason: params.reason,
      });
      if (error) throw error;
      return response({ success: true });
    }

    if (action === 'subscription_detail') {
      const hostelId = String(params.hostelId || '');
      if (!hostelId) return response({ error: 'Hostel ID is required.' }, 400);
      const hostel = await checked(db.from('hostels').select('*').eq('id', hostelId).single());
      const subscription = await checked(db.from('hostel_subscriptions').select('*').eq('hostel_id', hostelId).maybeSingle());
      const agreement = await checked(db.from('hostel_subscription_agreements').select('*').eq('hostel_id', hostelId).maybeSingle());
      const inventoryResult = await db.from('beds').select('id', { count: 'exact', head: true }).eq('hostel_id', hostelId);
      if (inventoryResult.error) throw inventoryResult.error;
      const [owner, payments, manualDues, lifetimePayments, agreementRevisions, audit] = await Promise.all([
        checked(db.from('users').select('id,name,email,phone').eq('id', hostel.user_id).single()),
        checked(db.from('subscription_cashfree_orders').select('id,amount_inr,discount_amount_inr,billing_period,billing_months,status,last_payment_status,cashfree_order_id,cf_payment_id,paid_at,created_at,pricing_snapshot').eq('hostel_id', hostelId).order('created_at', { ascending: false }).limit(100)),
        checked(db.from('subscription_manual_dues').select('*').eq('hostel_id', hostelId).order('period_start', { ascending: false }).limit(20)),
        checked(db.from('subscription_lifetime_payments').select('id,hostel_name_snapshot,amount_paise,started_at,ends_at,created_at').eq('hostel_id', hostelId).order('created_at', { ascending: false }).limit(100)),
        agreement ? checked(db.from('hostel_subscription_agreement_revisions').select('*').eq('agreement_id', agreement.id).order('revision_number', { ascending: false })) : Promise.resolve([]),
        checked(db.from('subscription_admin_audit').select('*').eq('entity_type', 'hostel_subscription').order('created_at', { ascending: false }).limit(200)),
      ]);
      const manualDueIds = manualDues.map((due: any) => due.id);
      const manualTransactions = manualDueIds.length
        ? await checked(db.from('subscription_manual_payment_transactions').select('*').in('due_id', manualDueIds).order('created_at', { ascending: false }))
        : [];
      const paymentMethods = agreementRevisions.length
        ? await checked(db.from('hostel_subscription_agreement_payment_methods').select('revision_id,payment_method').in('revision_id', agreementRevisions.map((revision: any) => revision.id)))
        : [];
      const paymentMethodByRevision = new Map(paymentMethods.map((item: any) => [item.revision_id, item.payment_method]));
      return response({ hostel, owner, subscription, payments,
        manual_dues: manualDues.map((due: any) => ({ ...due, payments: manualTransactions.filter((payment: any) => payment.due_id === due.id) })),
        lifetime_payments: lifetimePayments, historical_upi_payments: [],
        agreement, agreement_revisions: agreementRevisions.map((revision: any) => ({ ...revision, payment_method: paymentMethodByRevision.get(revision.id) || 'cashfree' })),
        inventory_beds: inventoryResult.count || 0,
        audit: audit.filter((entry: any) => entry.entity_id === hostelId || entry.entity_id === subscription?.id) });
    }

    if (action === 'users' || action === 'dashboard' || action === 'admins') {
      const [authUsers, profiles, hostels, rooms, beds, residents, subscriptions, agreements, revisions, cashfreeOrders, manualDues, manualTransactions, lifetimePayments, logs, activityLogs] = await Promise.all([
        allAuthUsers(), checked(db.from('users').select('id,name,email,phone,created_at')),
        checked(db.from('hostels').select('id,user_id,name,city,state,total_beds,number_of_floors,property_type,created_at').order('created_at', { ascending: false })),
        checked(db.from('rooms').select('id,hostel_id')),
        checked(db.from('beds').select('id,hostel_id,status')),
        checked(db.from('residents').select('id,hostel_id,status')),
        checked(db.from('hostel_subscriptions').select('id,hostel_id,status,trial_started_at,trial_ends_at,current_period_start,current_period_end,billing_period,billing_period_months,effective_amount_inr,recurring_amount_inr,created_at').order('created_at', { ascending: false })),
        checked(db.from('hostel_subscription_agreements').select('id,hostel_id,enabled')),
        checked(db.from('hostel_subscription_agreement_revisions').select('id,agreement_id,revision_number,status,effective_from,configured_beds,price_per_bed_paise,billing_period,trial_days,additional_charges,discount_enabled,discount_type,discount_percentage,discount_amount_paise,discount_all_time,discount_starts_at,discount_ends_at').order('revision_number', { ascending: false })),
        checked(db.from('subscription_cashfree_orders').select('id,hostel_id,subscription_id,hostel_name_snapshot,amount_inr,currency,billing_days,billing_months,billing_period,status,last_payment_status,cashfree_order_id,cf_payment_id,paid_at,created_at,order_expiry_time,pricing_snapshot').order('created_at', { ascending: false }).limit(1000)),
        checked(db.from('subscription_manual_dues').select('id,hostel_id,subscription_id,billing_period,billing_months,amount_due_paise,amount_received_paise,period_start,period_end').order('period_start', { ascending: false }).limit(1000)),
        checked(db.from('subscription_manual_payment_transactions').select('id,due_id,amount_paise,created_at').order('created_at', { ascending: false }).limit(2000)),
        checked(db.from('subscription_lifetime_payments').select('id,hostel_id,hostel_name_snapshot,amount_paise,started_at,ends_at,created_at').order('created_at', { ascending: false }).limit(1000)),
        checked(db.from('subscription_admin_audit').select('id,admin_id,action,entity_type,entity_id,metadata,created_at').order('created_at', { ascending: false }).limit(12)),
        checked(db.from('activity_logs').select('hostel_id,created_at').order('created_at', { ascending: false }).limit(5000)),
      ]);
      const authMap = new Map(authUsers.map((u: any) => [u.id, u]));
      const profileMap = new Map(profiles.map((p: any) => [p.id, p]));
      const hostelMap = new Map(hostels.map((h: any) => [h.id, h]));
      const bedsByHostel = new Map<string, any[]>();
      for (const bed of beds) bedsByHostel.set(bed.hostel_id, [...(bedsByHostel.get(bed.hostel_id) || []), bed]);
      const residentsByHostel = new Map<string, any[]>();
      for (const resident of residents) residentsByHostel.set(resident.hostel_id, [...(residentsByHostel.get(resident.hostel_id) || []), resident]);
      const hostsByOwner = new Map<string, any[]>();
      for (const hostel of hostels) hostsByOwner.set(hostel.user_id, [...(hostsByOwner.get(hostel.user_id) || []), hostel]);
      const activityByOwner = new Map<string, string>();
      for (const event of activityLogs) {
        const hostel: any = hostelMap.get(event.hostel_id);
        if (hostel && !activityByOwner.has(hostel.user_id)) activityByOwner.set(hostel.user_id, event.created_at);
      }
      const subscriptionByHostel = new Map(subscriptions.map((s: any) => [s.hostel_id, s]));
      const agreementByHostel = new Map(agreements.map((agreement: any) => [agreement.hostel_id, agreement]));
      const revisionsByAgreement = new Map<string, any[]>();
      for (const revision of revisions) revisionsByAgreement.set(revision.agreement_id, [...(revisionsByAgreement.get(revision.agreement_id) || []), revision]);
      const now = Date.now();
      const withStatus = (s: any) => {
        if (s?.status === 'trialing'
          && new Date(s.current_period_start || '').getTime() <= now
          && new Date(s.current_period_end || '').getTime() > now) return 'active';
        if (s?.status === 'trialing' && new Date(s.trial_ends_at).getTime() <= now) return 'expired';
        if (s?.status === 'active' && (!s.current_period_end || new Date(s.current_period_end).getTime() <= now)) return 'expired';
        return s?.status || 'none';
      };
      const owners = authUsers.filter((u: any) => u.app_metadata?.platform_role !== 'admin').map((auth: any) => {
        const profile: any = profileMap.get(auth.id) || {};
        const owned: any[] = hostsByOwner.get(auth.id) || [];
        const ownerSubs = owned.map(h => subscriptionByHostel.get(h.id)).filter(Boolean);
        return {
          id: auth.id, name: profile.name || auth.user_metadata?.name || auth.email?.split('@')[0] || 'Owner',
          email: auth.email || profile.email || '', phone: profile.phone || auth.phone || '', created_at: auth.created_at,
          last_sign_in_at: auth.last_sign_in_at, last_activity_at: activityByOwner.get(auth.id) || null, status: auth.banned_until && new Date(auth.banned_until) > new Date() ? 'suspended' : 'active',
          hostel_count: owned.length, bed_count: owned.reduce((sum, h) => sum + (Number(h.total_beds) || 0), 0),
          subscription_status: ownerSubs.map(withStatus).join(', ') || 'none', hostels: owned,
        };
      });
      const hostelRows = hostels.map((h: any) => {
        const profile: any = profileMap.get(h.user_id) || {};
        const sub: any = subscriptionByHostel.get(h.id);
        const hostelBeds: any[] = bedsByHostel.get(h.id) || [];
        const hostelResidents: any[] = residentsByHostel.get(h.id) || [];
        const agreement: any = agreementByHostel.get(h.id);
        const agreementRevisions: any[] = agreement ? revisionsByAgreement.get(agreement.id) || [] : [];
        const currentRevision = agreementRevisions.find(item => item.status === 'effective') || agreementRevisions.find(item => item.status === 'scheduled');
        return {
          ...h, owner_name: profile.name || 'Owner', owner_email: profile.email || '', owner_phone: profile.phone || '',
        rooms_count: rooms.filter((r: any) => r.hostel_id === h.id).length, bed_count: hostelBeds.length, occupied_beds: hostelBeds.filter(b => b.status === 'occupied').length,
          resident_count: hostelResidents.filter(r => r.status === 'active').length, subscription_status: withStatus(sub),
          subscription: sub || null, agreement: agreement || null, agreement_revision: currentRevision || null,
        };
      });
      const pendingPaymentHostels = new Set(cashfreeOrders.filter((payment: any) => payment.status === 'pending').map((payment: any) => payment.hostel_id));
      const enrichedSubs = subscriptions.map((s: any) => ({ ...s, effective_status: withStatus(s),
        payment_pending: pendingPaymentHostels.has(s.hostel_id), hostel: hostelMap.get(s.hostel_id) }));
      const legacyPaymentRows: any[] = [];
      const paymentRows = cashfreeOrders.map((p: any) => ({ ...p, hostel: hostelMap.get(p.hostel_id) || { name: p.hostel_name_snapshot } }));
      const manualDueById = new Map(manualDues.map((due: any) => [due.id, due]));
      const manualSubscriptionPaymentRows = manualTransactions.flatMap((payment: any) => {
        const due: any = manualDueById.get(payment.due_id);
        return due ? [{ ...payment, hostel_id: due.hostel_id, subscription_id: due.subscription_id, billing_period: due.billing_period, billing_months: due.billing_months, amount_inr: Number(payment.amount_paise) / 100, currency: 'INR', status: 'paid', source: 'manual_upi', payment_method: 'manual_upi', paid_at: payment.created_at, period_start: due.period_start, period_end: due.period_end, hostel: hostelMap.get(due.hostel_id) || { name: 'Hostel' } }] : [];
      });
      const lifetimePaymentRows = lifetimePayments.map((payment: any) => ({
        ...payment,
        amount_inr: Number(payment.amount_paise) / 100,
        billing_period: 'lifetime',
        status: 'paid',
        paid_at: payment.started_at,
        source: 'lifetime',
        hostel: hostelMap.get(payment.hostel_id) || { name: payment.hostel_name_snapshot },
      }));
      const auditRows = logs.map((row: any) => ({ ...row, admin_email: authMap.get(row.admin_id)?.email || 'Administrator' }));
      if (action === 'users') return response({ owners });
      if (action === 'admins') return response({ admins: authUsers.filter((u: any) => u.app_metadata?.platform_role === 'admin').sort((a: any, b: any) => b.created_at.localeCompare(a.created_at)).map((u: any) => ({ id: u.id, email: u.email, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at, status: u.banned_until && new Date(u.banned_until) > new Date() ? 'suspended' : 'active' })) });
      const currentMonth = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
      const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const istMonth = (value: string) => { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(new Date(value)); return `${parts.find(p => p.type === 'year')?.value}-${parts.find(p => p.type === 'month')?.value}`; };
      const ownerGrowth = Array.from({ length: 6 }, (_, i) => { const d = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 5 + i, 1); const key = monthKey(d); return { month: key, owners: owners.filter(o => istMonth(o.created_at) === key).length, hostels: hostelRows.filter(h => istMonth(h.created_at) === key).length }; });
      const revenue = Array.from({ length: 6 }, (_, i) => { const d = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 5 + i, 1); const key = monthKey(d); const paidCashfree = paymentRows.filter(p => p.status === 'paid' && p.paid_at && istMonth(p.paid_at) === key); const cashfree = paidCashfree.reduce((sum, p) => sum + Number(p.amount_inr || 0), 0); const estimatedCashfreeFee = paidCashfree.reduce((sum, p) => sum + Number(p.pricing_snapshot?.estimated_cashfree_fee_paise || 0) / 100, 0); const estimatedCashfreeFeeGst = paidCashfree.reduce((sum, p) => sum + Number(p.pricing_snapshot?.estimated_cashfree_fee_gst_paise || 0) / 100, 0); const upi = legacyPaymentRows.filter(p => p.status === 'approved' && p.reviewed_at && istMonth(p.reviewed_at) === key).reduce((sum, p) => sum + Number(p.claimed_amount_inr || 0), 0); const lifetime = lifetimePaymentRows.filter(p => p.paid_at && istMonth(p.paid_at) === key).reduce((sum, p) => sum + Number(p.amount_inr || 0), 0); const manual = manualSubscriptionPaymentRows.filter(p => p.paid_at && istMonth(p.paid_at) === key).reduce((sum, p) => sum + Number(p.amount_inr || 0), 0); return { month: key, amount: cashfree + upi + lifetime + manual, cashfree, upi, lifetime, manual, estimated_cashfree_fee: estimatedCashfreeFee, estimated_cashfree_fee_gst: estimatedCashfreeFeeGst }; });
      const daysFromNow = (value: string | null | undefined) => value ? (new Date(value).getTime() - now) / 86400000 : Infinity;
      const activePaid = enrichedSubs.filter(s => withStatus(s) === 'active');
      const recurringMrr = activePaid.reduce((sum, s) => {
        if (s.recurring_amount_inr != null) return sum + normalizeMonthlyRecurringRevenue(Number(s.recurring_amount_inr), Number(s.billing_period_months || 1));
        return sum;
      }, 0);
      const successfulSubscriptions = new Set(paymentRows.filter(p => p.status === 'paid').map(p => p.hostel_id));
      const failingOrderStatuses = new Set(['failed', 'expired', 'cancelled']);
      const failedPaymentAttempts = new Set(['failed', 'user dropped', 'cancelled', 'expired']);
      const failedPayments = paymentRows.filter(p => failingOrderStatuses.has(p.status)
        || (p.status === 'pending' && failedPaymentAttempts.has(String(p.last_payment_status || '').toLowerCase().replaceAll('_', ' ')))).length;
      const pendingCashfreePayments = paymentRows.filter(p => p.status === 'pending').length;
      const pendingManualPayments = legacyPaymentRows.filter(p => p.status === 'pending').length;
      return response({
        stats: { owners: owners.length, hostels: hostelRows.length, beds: beds.length, residents: residents.filter((r: any) => r.status === 'active').length,
          active_subscriptions: enrichedSubs.filter(s => withStatus(s) === 'active').length, trials: enrichedSubs.filter(s => withStatus(s) === 'trialing').length,
          expired: enrichedSubs.filter(s => withStatus(s) === 'expired').length,
          suspended_subscriptions: enrichedSubs.filter(s => withStatus(s) === 'suspended').length,
          suspended: owners.filter(o => o.status === 'suspended').length,
          pending_payments: pendingCashfreePayments + pendingManualPayments,
          pending_cashfree_payments: pendingCashfreePayments, pending_manual_upi_payments: pendingManualPayments, failed_payments: failedPayments,
          trials_expiring_3_days: enrichedSubs.filter(s => withStatus(s) === 'trialing' && daysFromNow(s.trial_ends_at) >= 0 && daysFromNow(s.trial_ends_at) <= 3).length,
          subscriptions_expiring_3_days: activePaid.filter(s => daysFromNow(s.current_period_end) >= 0 && daysFromNow(s.current_period_end) <= 3).length,
          mrr: Math.round(recurringMrr),
          verified_revenue: paymentRows.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.amount_inr || 0), 0) + manualSubscriptionPaymentRows.reduce((sum, p) => sum + Number(p.amount_inr || 0), 0) + lifetimePaymentRows.reduce((sum, p) => sum + Number(p.amount_inr || 0), 0) + legacyPaymentRows.filter(p => p.status === 'approved').reduce((sum, p) => sum + Number(p.claimed_amount_inr || 0), 0),
          collected_cashfree_revenue: paymentRows.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.amount_inr || 0), 0),
          collected_lifetime_revenue: lifetimePaymentRows.reduce((sum, p) => sum + Number(p.amount_inr || 0), 0),
          collected_manual_subscription_revenue: manualSubscriptionPaymentRows.reduce((sum, p) => sum + Number(p.amount_inr || 0), 0),
          estimated_cashfree_fee: paymentRows.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.pricing_snapshot?.estimated_cashfree_fee_paise || 0) / 100, 0),
          estimated_cashfree_fee_gst: paymentRows.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.pricing_snapshot?.estimated_cashfree_fee_gst_paise || 0) / 100, 0),
          estimated_cashfree_net_settlement: paymentRows.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.pricing_snapshot?.estimated_net_settlement_paise || 0) / 100, 0),
          collected_manual_upi_revenue: legacyPaymentRows.filter(p => p.status === 'approved').reduce((sum, p) => sum + Number(p.claimed_amount_inr || 0), 0),
          pending_revenue: paymentRows.filter(p => p.status === 'pending').reduce((sum, p) => sum + Number(p.amount_inr || 0), 0) },
        ownerGrowth, revenue, subscriptions: enrichedSubs, payments: paymentRows, manual_subscription_payments: manualSubscriptionPaymentRows, lifetime_payments: lifetimePaymentRows, historical_upi_payments: legacyPaymentRows, hostels: hostelRows,
        recentOwners: owners.slice().sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0, 6), audit: auditRows,
        subscriptionDistribution: ['active','trialing','expired','suspended','cancelled'].map(status => ({ status, count: enrichedSubs.filter(s => withStatus(s) === status).length })),

        bedsByHostel: hostelRows.slice(0, 8).map(h => ({ name: h.name, beds: h.bed_count, residents: h.resident_count })),
      });
    }

    if (action === 'demo_requests') {
      const requests = await checked(db.from('demo_requests')
        .select('id,name,phone,beds,pincode,source,created_at')
        .order('created_at', { ascending: false }).limit(500));
      return response({ requests });
    }

    if (action === 'hostels') {
      const [{ data: rows, error }, { data: profiles, error: profileError }, { data: onboarding, error: onboardingError }, { data: floors, error: floorsError }, { data: rooms, error: roomsError }, { data: beds }, { data: residents }, { data: subscriptions }] = await Promise.all([
        db.from('hostels').select('*').order('created_at', { ascending: false }), db.from('users').select('id,name,email,phone'),
        db.from('onboarding').select('hostel_id,number_of_floors,number_of_rooms'),
        db.from('floors').select('id,hostel_id'), db.from('rooms').select('id,hostel_id'),
        db.from('beds').select('id,hostel_id,status'), db.from('residents').select('id,hostel_id,status'), db.from('hostel_subscriptions').select('*'),
      ]);
      if (error || profileError || onboardingError || floorsError || roomsError) throw error || profileError || onboardingError || floorsError || roomsError;
      const profileMap = new Map(profiles.map((p: any) => [p.id,p]));
      const onboardingMap = new Map((onboarding || []).map((entry: any) => [entry.hostel_id, entry]));
      const count = (list: any[], id: string) => list.filter(x => x.hostel_id === id);
      return response({ hostels: rows.map((h: any) => { const owner: any = profileMap.get(h.user_id) || {}; const saved: any = onboardingMap.get(h.id) || {}; const hostelFloors = count(floors || [], h.id); const hostelRooms = count(rooms || [], h.id); const bs = count(beds || [], h.id); const rs = count(residents || [], h.id); const sub: any = (subscriptions || []).find((s: any) => s.hostel_id === h.id); return { ...h, owner_name: owner.name || '', owner_email: owner.email || '', owner_phone: owner.phone || '', floor_count: Number(saved.number_of_floors) || hostelFloors.length, rooms_count: Number(saved.number_of_rooms) || hostelRooms.length, bed_count: Number(h.total_beds) || 0, occupied_beds: bs.filter(b => b.status === 'occupied').length, resident_count: rs.filter(r => r.status === 'active').length, subscription_status: sub?.status || 'none', subscription: sub || null }; }) });
    }

    if (action === 'rent_payments') {
      const [payments, cycles, residents, hostels, profiles] = await Promise.all([
        checked(db.from('payments').select('id,cycle_id,resident_id,hostel_id,amount,method,transaction_ref,paid_on,created_at').order('paid_on', { ascending: false }).limit(500)),
        checked(db.from('payment_cycles').select('id,status,total_amount,discount_amount,paid_amount,due_date,cycle_start,cycle_end')),
        checked(db.from('residents').select('id,hostel_id,name,phone,status')),
        checked(db.from('hostels').select('id,user_id,name,city,state')),
        checked(db.from('users').select('id,name,email')),
      ]);
      const cycleMap = new Map(cycles.map((x: any) => [x.id, x]));
      const residentMap = new Map(residents.map((x: any) => [x.id, x]));
      const hostelMap = new Map(hostels.map((x: any) => [x.id, x]));
      const profileMap = new Map(profiles.map((x: any) => [x.id, x]));
      return response({ payments: payments.map((p: any) => {
        const cycle: any = cycleMap.get(p.cycle_id) || {}; const resident: any = residentMap.get(p.resident_id) || {};
        const hostel: any = hostelMap.get(p.hostel_id) || {}; const owner: any = profileMap.get(hostel.user_id) || {};
        return { ...p, cycle, resident_name: resident.name || 'Resident', resident_phone: resident.phone || '', hostel_name: hostel.name || 'Hostel', owner_name: owner.name || 'Owner', owner_email: owner.email || '', outstanding: Math.max(0, Number(cycle.total_amount || 0) - Number(cycle.paid_amount || 0) - Number(cycle.discount_amount || 0)) };
      }) });
    }

    if (action === 'owner_detail') {
      const ownerId = String(params.id || '');
      const { data: authResult, error: authLookupError } = await db.auth.admin.getUserById(ownerId);
      if (authLookupError) throw authLookupError;
      if (!authResult.user || authResult.user.app_metadata?.platform_role === 'admin') return response({ error: 'Owner account not found' }, 404);
      const [profile, hostels, audits] = await Promise.all([
        checked(db.from('users').select('*').eq('id', ownerId).maybeSingle()),
        checked(db.from('hostels').select('*').eq('user_id', ownerId).order('created_at', { ascending: false })),
        checked(db.from('subscription_admin_audit').select('*').eq('entity_type', 'owner').eq('entity_id', ownerId).order('created_at', { ascending: false }).limit(30)),
      ]);
      const host = await Promise.all(hostels.map(async (h: any) => {
        const [floors, rooms, beds, residents, subscriptions, cycles, payments, activities] = await Promise.all([
          checked(db.from('floors').select('*').eq('hostel_id', h.id)), checked(db.from('rooms').select('*').eq('hostel_id', h.id)),
          checked(db.from('beds').select('*').eq('hostel_id', h.id)), checked(db.from('residents').select('*').eq('hostel_id', h.id).order('created_at', { ascending: false }).limit(50)),
          checked(db.from('hostel_subscriptions').select('*').eq('hostel_id', h.id).maybeSingle()),
          checked(db.from('payment_cycles').select('id,status,total_amount,discount_amount,paid_amount,due_date,cycle_start,cycle_end').eq('hostel_id', h.id).order('due_date', { ascending: false }).limit(25)),
          checked(db.from('payments').select('id,cycle_id,amount,method,paid_on,created_at').eq('hostel_id', h.id).order('created_at', { ascending: false }).limit(25)),
          checked(db.from('activity_logs').select('*').eq('hostel_id', h.id).order('created_at', { ascending: false }).limit(20)),
        ]);
        return { ...h, floors, rooms, beds, residents, subscription: subscriptions, payment_cycles: cycles, rent_payments: payments, activity: activities };
      }));
      await log('owner_inspected', 'owner', ownerId, { mode: 'read_only' });
      const auth = authResult.user;
      return response({ owner: { id: ownerId, ...profile, name: profile?.name || auth.user_metadata?.name || '', email: auth.email, phone: profile?.phone || auth.phone, created_at: auth.created_at, last_sign_in_at: auth.last_sign_in_at, status: auth.banned_until && new Date(auth.banned_until) > new Date() ? 'suspended' : 'active' }, hostels: host, audit: audits });
    }

    if (action === 'hostel_detail') {
      const hostelId = String(params.id || '');
      const hostel = await checked(db.from('hostels').select('*').eq('id', hostelId).single());
      const [owner, floors, rooms, beds, residents, subscription, cycles, payments, activities, errorReports] = await Promise.all([
        checked(db.from('users').select('*').eq('id', hostel.user_id).single()), checked(db.from('floors').select('*').eq('hostel_id', hostelId)),
        checked(db.from('rooms').select('*').eq('hostel_id', hostelId)), checked(db.from('beds').select('*').eq('hostel_id', hostelId)),
        checked(db.from('residents').select('*').eq('hostel_id', hostelId).order('created_at', { ascending: false }).limit(100)),
        checked(db.from('hostel_subscriptions').select('*').eq('hostel_id', hostelId).maybeSingle()),
        checked(db.from('payment_cycles').select('id,status,total_amount,discount_amount,paid_amount,due_date,cycle_start,cycle_end').eq('hostel_id', hostelId).order('due_date', { ascending: false }).limit(25)),
        checked(db.from('payments').select('id,cycle_id,amount,method,paid_on,created_at').eq('hostel_id', hostelId).order('created_at', { ascending: false }).limit(25)),
        checked(db.from('activity_logs').select('*').eq('hostel_id', hostelId).order('created_at', { ascending: false }).limit(30)),
        checked(db.from('hostel_error_reports').select('id,reporter_id,comment,error_name,error_message,error_stack,component_stack,route,browser,environment,status,created_at').eq('hostel_id', hostelId).order('created_at', { ascending: false }).limit(100)),
      ]);
      await log('hostel_inspected', 'hostel', hostelId, { mode: 'read_only' });
      return response({ hostel: { ...hostel, floors, rooms, beds, residents, subscription, payment_cycles: cycles, rent_payments: payments, activity: activities }, owner, error_reports: errorReports });
    }

    if (action === 'audit') {
      const rows = await checked(db.from('subscription_admin_audit').select('*').order('created_at', { ascending: false }).limit(200));
      const ids = [...new Set(rows.map((r: any) => r.admin_id))];
      const authUsers = await allAuthUsers(); const byId = new Map(authUsers.filter((u: any) => ids.includes(u.id)).map((u: any) => [u.id,u.email]));
      return response({ audit: rows.map((r: any) => ({ ...r, admin_email: byId.get(r.admin_id) || 'Administrator' })) });
    }

    if (action === 'admin_event') {
      const event = String(params.event || '');
      if (!['admin_login', 'admin_logout'].includes(event)) return response({ error: 'Unsupported administrator event' }, 400);
      await log(event, 'platform');
      return response({ success: true });
    }

    if (action === 'sidebar_counts') {
      const [hostels, subscriptions, pendingPayments, demoRequests] = await Promise.all([
        checked(db.from('hostels').select('id')),
        checked(db.from('hostel_subscriptions').select('hostel_id')),
        db.from('subscription_cashfree_orders').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        db.from('demo_requests').select('id', { count: 'exact', head: true }),
      ]);
      if (pendingPayments.error) throw pendingPayments.error;
      if (demoRequests.error) throw demoRequests.error;
      const subscribedHostelIds = new Set(subscriptions.map((subscription: any) => subscription.hostel_id));
      return response({
        awaiting_subscriptions: hostels.filter((hostel: any) => !subscribedHostelIds.has(hostel.id)).length,
        pending_payments: pendingPayments.count || 0,
        demo_requests: demoRequests.count || 0,
      });
    }

    if (action === 'global_search') {
      const query = String(params.query || '').replace(/[%_*,()\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (query.length < 2) return response({ results: [] });
      const pattern = `%${query}%`;
      const [hostelNames, hostelLocations, ownerNames, ownerEmails, ownerPhones] = await Promise.all([
        checked(db.from('hostels').select('id,user_id,name,city,state').ilike('name', pattern).limit(8)),
        checked(db.from('hostels').select('id,user_id,name,city,state').or(`city.ilike.${pattern},state.ilike.${pattern}`).limit(8)),
        checked(db.from('users').select('id,name,email,phone').ilike('name', pattern).limit(8)),
        checked(db.from('users').select('id,name,email,phone').ilike('email', pattern).limit(8)),
        checked(db.from('users').select('id,name,email,phone').ilike('phone', pattern).limit(8)),
      ]);
      const uniqueById = (rows: any[]) => [...new Map(rows.map(row => [row.id, row])).values()];
      const owners = uniqueById([...ownerNames, ...ownerEmails, ...ownerPhones]);
      const directHostels = uniqueById([...hostelNames, ...hostelLocations]);
      const ownerIds = [...new Set([...owners.map(owner => owner.id), ...directHostels.map(hostel => hostel.user_id)])];
      const [hostelsByOwner, ownerProfiles] = await Promise.all([
        ownerIds.length ? checked(db.from('hostels').select('id,user_id,name,city,state').in('user_id', ownerIds).limit(40)) : Promise.resolve([]),
        ownerIds.length ? checked(db.from('users').select('id,name,email,phone').in('id', ownerIds)) : Promise.resolve([]),
      ]);
      const allHostels = uniqueById([...directHostels, ...hostelsByOwner]);
      const profilesById = new Map(ownerProfiles.map((owner: any) => [owner.id, owner]));
      const results = [
        ...allHostels.slice(0, 10).map((hostel: any) => {
          const owner: any = profilesById.get(hostel.user_id) || {};
          return { kind: 'hostel', id: hostel.id, title: hostel.name || 'Hostel', subtitle: [hostel.city, hostel.state, owner.name && `Owner: ${owner.name}`].filter(Boolean).join(' · ') };
        }),
        ...owners.slice(0, 8).map((owner: any) => {
          const ownerHostels = allHostels.filter((hostel: any) => hostel.user_id === owner.id).map((hostel: any) => hostel.name).filter(Boolean);
          return { kind: 'owner', id: owner.id, title: owner.name || owner.email || 'Owner', subtitle: [owner.email, owner.phone, ownerHostels.length ? `Hostels: ${ownerHostels.join(', ')}` : 'No hostel'].filter(Boolean).join(' · ') };
        }),
      ];
      return response({ results });
    }

    if (action === 'settings') {
      
      const [reminderDefaults, hostels] = await Promise.all([
        checked(db.from('subscription_platform_settings').select('whatsapp_reminder_template').eq('singleton', true).single()),
        checked(db.from('hostels').select('id,name,city,state,reminder_template,reminder_template_is_custom').order('name')),
      ]);
      return response({ timezone: 'Asia/Kolkata', reminderTemplate: reminderDefaults.whatsapp_reminder_template, hostels, supported: ['whatsapp_reminders'] });
    }

    if (action === 'set_reminder_template') {
      const template = String(params.template || '').trim();
      const hostelId = String(params.hostelId || '');
      if (!template || template.length > 5000) return response({ error: 'Template must contain 1–5000 characters.' }, 400);
      if (hostelId) {
        const hostel = await checked(db.from('hostels').select('id,name').eq('id', hostelId).single());
        await checked(db.from('hostels').update({ reminder_template: template }).eq('id', hostelId));
        await log('hostel_reminder_template_updated', 'hostel', hostelId, { hostel_name: hostel.name });
        return response({ success: true, affected: 1 });
      }
      await checked(db.from('subscription_platform_settings').update({ whatsapp_reminder_template: template, updated_by: user.id, updated_at: new Date().toISOString() }).eq('singleton', true));
      const { data: affected, error: updateError } = await db.from('hostels').update({ reminder_template: template }).eq('reminder_template_is_custom', false).select('id');
      if (updateError) throw updateError;
      await log('global_reminder_template_updated', 'platform', null, { affected_hostels: affected?.length || 0 });
      return response({ success: true, affected: affected?.length || 0 });
    }

    if (action === 'update_owner_email') {
      const ownerId = String(params.id || '');
      const email = String(params.email || '').trim().toLowerCase();
      if (!ownerId || ownerId === user.id) return response({ error: 'Invalid owner account' }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response({ error: 'Enter a valid email address.' }, 400);
      const { data: targetResult, error: targetError } = await db.auth.admin.getUserById(ownerId);
      if (targetError || !targetResult.user || targetResult.user.app_metadata?.platform_role === 'admin') return response({ error: 'Owner account not found' }, 404);
      const previousEmail = targetResult.user.email || '';
      const { error: authUpdateError } = await db.auth.admin.updateUserById(ownerId, { email, email_confirm: true });
      if (authUpdateError) throw authUpdateError;
      const { error: profileUpdateError } = await db.from('users').update({ email }).eq('id', ownerId);
      if (profileUpdateError) throw profileUpdateError;
      await log('owner_email_updated', 'owner', ownerId, { previous_email: previousEmail, new_email: email, email_confirmed: true });
      return response({ success: true, email });
    }

    if (action === 'suspend_owner' || action === 'restore_owner' || action === 'revoke_sessions' || action === 'send_recovery') {
      const ownerId = String(params.id || '');
      if (!ownerId || ownerId === user.id) return response({ error: 'Invalid owner account' }, 400);
      const { data: targetResult, error: targetError } = await db.auth.admin.getUserById(ownerId);
      if (targetError || !targetResult.user || targetResult.user.app_metadata?.platform_role === 'admin') return response({ error: 'Owner account not found' }, 404);

      const ownerEmail = targetResult.user.email || '';
      const wasSuspended = Boolean(targetResult.user.banned_until && new Date(targetResult.user.banned_until).getTime() > Date.now());
      if (action === 'restore_owner' && !wasSuspended) return response({ error: 'This owner account is not suspended.' }, 409);
      const updateOwnerPassword = (id: string, attributes: { password: string }) => db.auth.admin.updateUserById(id, attributes);
      const sendOwnerRecoveryEmail = async () => {
        if (!ownerEmail) return false;
        const appOrigin = getRecoveryAppOrigin(request);
        const { error } = await authClient.auth.resetPasswordForEmail(ownerEmail, {
          redirectTo: `${appOrigin}/admin/login?recovery=1`,
        });
        if (error) {
          console.error('Owner recovery email could not be sent', error.message);
          return false;
        }
        return true;
      };
      const writeOwnerAudit = async (auditAction: string, metadata: Record<string, unknown> = {}) => {
        try {
          await log(auditAction, 'owner', ownerId, metadata);
          return true;
        } catch (auditError) {
          const message = auditError instanceof Error ? auditError.message : 'Unknown audit error';
          console.error('Owner security action completed but audit logging failed', message);
          return false;
        }
      };

      if (action === 'suspend_owner') {
        const { error } = await db.auth.admin.updateUserById(ownerId, { ban_duration: '876000h' });
        if (error) throw error;

        let sessionsRevoked = false;
        try {
          await revokeOwnerSessionsByPasswordRotation(ownerId, updateOwnerPassword);
          sessionsRevoked = true;
        } catch (revokeError) {
          const message = revokeError instanceof Error ? revokeError.message : 'Unknown session revocation error';
          console.error('Owner access is suspended, but session revocation failed', message);
        }
        const auditLogged = await writeOwnerAudit('owner_suspended', {
          previous_status: wasSuspended ? 'suspended' : 'active',
          new_status: 'suspended',
          sessions_revoked: sessionsRevoked,
        });
        return response({ success: true, sessionsRevoked, auditLogged });
      }

      if (action === 'restore_owner') {
        // Revoke any sessions that may have survived an earlier partial suspension
        // before lifting the ban. The owner then receives a recovery link.
        await revokeOwnerSessionsByPasswordRotation(ownerId, updateOwnerPassword);
        const { error } = await db.auth.admin.updateUserById(ownerId, { ban_duration: 'none' });
        if (error) throw error;
        const recoveryEmailSent = await sendOwnerRecoveryEmail();
        const auditLogged = await writeOwnerAudit('owner_restored', {
          previous_status: wasSuspended ? 'suspended' : 'active',
          new_status: 'active',
          sessions_revoked: true,
          recovery_email_sent: recoveryEmailSent,
        });
        return response({ success: true, sessionsRevoked: true, recoveryEmailSent, auditLogged });
      }

      if (action === 'revoke_sessions') {
        await revokeOwnerSessionsByPasswordRotation(ownerId, updateOwnerPassword);
        const auditLogged = await writeOwnerAudit('owner_sessions_revoked', {
          password_reset_required: true,
        });
        return response({ success: true, sessionsRevoked: true, passwordResetRequired: true, auditLogged });
      }

      if (!ownerEmail) return response({ error: 'This owner account does not have an email address for password recovery.' }, 400);
      const recoveryEmailSent = await sendOwnerRecoveryEmail();
      if (!recoveryEmailSent) throw new Error('Password recovery email could not be sent. Check the Auth email configuration and logs.');
      const auditLogged = await writeOwnerAudit('owner_recovery_started');
      return response({ success: true, recoveryEmailSent: true, auditLogged });
    }

    if (action === 'extend_subscription') {
      const hostelId = String(params.hostelId || '');
      const days = Number(params.days); const reason = String(params.reason || '').trim();
      const { error } = await authClient.rpc('admin_extend_hostel_subscription', { p_hostel_id: hostelId, p_days: days, p_reason: reason });
      if (error) throw error;
      return response({ success: true });
    }

    return response({ error: 'Unsupported admin operation' }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : 'Admin operation failed';
    console.error('admin-api failed', message);
    return response({ error: message }, 500);
  }
});
