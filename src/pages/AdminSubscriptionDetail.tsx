import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { callAdmin } from '../lib/adminAPI';
import { getAgreementChargeValidity, istCalendarDateBoundary, istCalendarDateFromInstant, parseInrToPaise as toPaise, parsePercentageBasisPoints, percentageDiscountPaise, subscriptionPaymentCostQuote, getBillingMonths, getPeriodPricePerBedPaise } from '../lib/subscriptionPricing';
import { formatDate, getWhatsAppUrl } from '../lib/utils';
import { getAdminSubscriptionStatus } from '../lib/adminSubscriptionStatus';

const field = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-indigo-400';
const button = 'inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50';
const dateLabel = (value?: string | null) => value ? `${formatDate(value)} ${new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(value))} IST` : '—';
const inr = (value: unknown) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inrPaise = (value: unknown) => inr(Number(value || 0) / 100);
const auditLabel = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const auditActionLabel = (action: string) => ({
  trial_adjusted: 'Trial end updated', trial_ended: 'Trial ended', subscription_extended: 'Subscription extended',
  subscription_suspend: 'Subscription suspended', subscription_reactivate: 'Subscription reactivated', subscription_cancel: 'Subscription cancelled',
  manual_subscription_payment_recorded: 'Manual subscription payment recorded',
  hostel_subscription_agreement_revision_scheduled: 'Agreement revision scheduled',
}[action] || auditLabel(action));
const auditValue = (key: string, value: unknown): React.ReactNode => {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') {
    if (Array.isArray(value)) return value.length ? value.map((item, index) => <div key={index}>{typeof item === 'object' ? JSON.stringify(item) : String(item)}</div>) : 'None';
    return <dl className="mt-2 grid gap-2 border-l-2 border-slate-200 pl-3 sm:grid-cols-2">{Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) => <div key={childKey}><dt className="text-[10px] font-semibold text-slate-400">{auditLabel(childKey)}</dt><dd className="mt-0.5 break-words text-xs text-slate-700">{auditValue(childKey, childValue)}</dd></div>)}</dl>;
  }
  if (typeof value === 'number' && key.endsWith('_paise')) return inrPaise(value);
  if (typeof value === 'number' && key.endsWith('_inr')) return inr(value);
  if (typeof value === 'string' && /(^|_)(at|date|end|start|from|through)$/.test(key) && !Number.isNaN(Date.parse(value))) return dateLabel(value);
  if (typeof value === 'string' && /(status|period|operation)$/.test(key)) return auditLabel(value);
  return String(value);
};
type AgreementCharge = { name: string; amountInr: string; validAllTime: boolean; startsAt: string; endsAt: string };
const chargeIsActive = (charge: any, now = new Date()) => {
  if (charge.valid_all_time !== false) return true;
  const startsAt = Date.parse(charge.valid_starts_at || '');
  const endsAt = Date.parse(charge.valid_ends_at || '');
  return Number.isFinite(startsAt) && Number.isFinite(endsAt) && startsAt <= now.getTime() && now.getTime() < endsAt;
};
const agreementRevisionPricing = (revision: any) => {
  const basePaise = Number(revision.configured_beds) * Number(revision.price_per_bed_paise);
  const charges = Array.isArray(revision.additional_charges) ? revision.additional_charges : [];
  const activeCharges = charges.filter((charge: any) => chargeIsActive(charge));
  const subtotalPaise = basePaise + activeCharges.reduce((sum: number, charge: any) => sum + Number(charge.amount_paise || 0), 0);
  const percentageBasisPoints = parsePercentageBasisPoints(String(revision.discount_percentage ?? 0));
  const configuredDiscountPaise = revision.discount_type === 'percentage'
    ? percentageDiscountPaise(subtotalPaise, percentageBasisPoints ?? 0) || 0
    : Number(revision.discount_amount_paise || 0);
  const discountPaise = revision.discount_enabled
    ? Math.min(Math.max(0, configuredDiscountPaise), Math.max(0, subtotalPaise - 1)) : 0;
  return { basePaise, charges, activeCharges, subtotalPaise, discountPaise, payablePaise: subtotalPaise - discountPaise };
};
export default function AdminSubscriptionDetail() {
  const { hostelId = '' } = useParams();
  const [data, setData] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [trialEnd, setTrialEnd] = React.useState('');
  const [trialDaysToAssign, setTrialDaysToAssign] = React.useState('14');
  const [days, setDays] = React.useState('30');
  const [showLifetimePayment, setShowLifetimePayment] = React.useState(false);
  const [manualPaymentAmountInr, setManualPaymentAmountInr] = React.useState('');
  const [lifetimePaymentAmountInr, setLifetimePaymentAmountInr] = React.useState('');
  const [activeTab, setActiveTab] = React.useState('agreement');
  const [actionModal, setActionModal] = React.useState<null | 'save_trial' | 'end_trial' | 'extend' | 'suspend' | 'reactivate' | 'cancel'>(null);
  const [agreementForm, setAgreementForm] = React.useState({
    pricePerBedInr: '', billingPeriod: 'monthly', trialDays: '14', charges: [] as AgreementCharge[],
    discountEnabled: false, discountType: 'percentage', discountValue: '', discountAllTime: true,
    discountStartsAt: '', discountEndsAt: '', paymentMethod: 'cashfree',
  });

  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const result = await callAdmin<any>('subscription_detail', { hostelId });
      setData(result);
      const revisions = result.agreement_revisions || [];
      const revision = revisions.find((item: any) => item.status === 'scheduled')
        || revisions.find((item: any) => item.status === 'effective') || revisions[0];
      setAgreementForm({
        pricePerBedInr: (revision?.monthly_price_per_bed_paise ?? revision?.price_per_bed_paise) != null ? (Number(revision.monthly_price_per_bed_paise ?? revision.price_per_bed_paise) / 100).toFixed(2) : '',
        billingPeriod: revision?.billing_period || 'monthly',
        trialDays: String(revision?.trial_days ?? 14),
        charges: (revision?.additional_charges || []).map((charge: any) => ({ name: charge.name || '', amountInr: (Number(charge.amount_paise || 0) / 100).toFixed(2), validAllTime: charge.valid_all_time !== false, startsAt: charge.valid_starts_at ? istCalendarDateFromInstant(charge.valid_starts_at) : '', endsAt: charge.valid_ends_at ? istCalendarDateFromInstant(charge.valid_ends_at, -1) : '' })),
        discountEnabled: revision?.discount_enabled === true,
        discountType: revision?.discount_type || 'percentage',
        discountValue: revision?.discount_type === 'fixed_inr'
          ? revision?.discount_amount_paise != null ? (Number(revision.discount_amount_paise) / 100).toFixed(2) : ''
          : revision?.discount_percentage != null ? String(revision.discount_percentage) : '',
        discountAllTime: revision?.discount_all_time !== false,
        discountStartsAt: revision?.discount_starts_at ? istCalendarDateFromInstant(revision.discount_starts_at) : '',
        discountEndsAt: revision?.discount_ends_at ? istCalendarDateFromInstant(revision.discount_ends_at, -1) : '',
        paymentMethod: revision?.payment_method || 'cashfree',
      });
      setTrialEnd(result.subscription?.trial_ends_at ? new Date(result.subscription.trial_ends_at).toISOString().slice(0, 16) : '');
    } catch (error: any) { toast.error(error?.message || 'Subscription details could not be loaded'); }
    finally { setLoading(false); }
  }, [hostelId]);
  React.useEffect(() => { void refresh(); }, [refresh]);
  const run = async (action: string, params: Record<string, unknown>, success: string) => {
    setBusy(true);
    try { await callAdmin(action, params); toast.success(success); setReason(''); setActionModal(null); await refresh(); }
    catch (error: any) { toast.error(error?.message || 'The subscription change failed'); }
    finally { setBusy(false); }
  };
  const submitActionModal = () => {
    if (!hostel || !actionModal) return;
    if (actionModal === 'save_trial') {
      if (!trialEnd) return;
      void run('subscription_trial_update', { hostelId: hostel.id, trialEndsAt: new Date(trialEnd).toISOString() }, 'Trial duration updated');
    } else if (actionModal === 'end_trial') {
      void run('subscription_trial_update', { hostelId: hostel.id, endNow: true }, 'Trial ended');
    } else if (actionModal === 'extend') {
      const extensionDays = Number(days);
      if (!Number.isInteger(extensionDays) || extensionDays < 1 || extensionDays > 365 || reason.trim().length < 3) return;
      void run('extend_subscription', { hostelId: hostel.id, days: extensionDays, reason }, 'Subscription extended');
    } else if (['suspend', 'reactivate', 'cancel'].includes(actionModal)) {
      if (reason.trim().length < 3) return;
      void run('subscription_status_update', { hostelId: hostel.id, operation: actionModal, reason }, `Subscription ${actionModal === 'cancel' ? 'cancelled' : actionModal === 'suspend' ? 'suspended' : 'reactivated'}`);
    }
  };
  const assignInitialTrial = () => {
    const trialDays = Number(trialDaysToAssign);
    if (!hostel || !Number.isInteger(trialDays) || trialDays < 1 || trialDays > 90) return;
    const trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString();
    void run('subscription_trial_update', { hostelId: hostel.id, trialEndsAt }, `${trialDays}-day trial assigned`);
  };

  const recordManualSubscriptionPayment = async (due: any) => {
    const amountPaise = toPaise(manualPaymentAmountInr);
    const remaining = Number(due.amount_due_paise) - Number(due.amount_received_paise);
    if (!hostel || !amountPaise || amountPaise < 1 || amountPaise > remaining) {
      toast.error('Enter an amount up to the remaining balance.');
      return;
    }
    setBusy(true);
    try {
      await callAdmin('subscription_manual_payment_record', { dueId: due.id, amountPaise });
      toast.success('Manual UPI instalment recorded.');
      setManualPaymentAmountInr('');
      await refresh();
    } catch (error: any) { toast.error(error?.message || 'Manual payment could not be recorded'); }
    finally { setBusy(false); }
  };  const recordLifetimePayment = async () => {
    const amountPaise = toPaise(lifetimePaymentAmountInr);
    if (!hostel || amountPaise == null || amountPaise < 1 || amountPaise > 214748364700) return;
    setBusy(true);
    try {
      await callAdmin('subscription_lifetime_payment_record', { hostelId: hostel.id, amountPaise });
      toast.success('Lifetime payment recorded; access is active for 10 years.');
      setLifetimePaymentAmountInr('');
      await refresh();
    } catch (error: any) { toast.error(error?.message || 'Lifetime payment could not be recorded'); }
    finally { setBusy(false); }
  };
  const hostel = data?.hostel;
  const subscription = data?.subscription;
  const agreement = data?.agreement;
  const agreementRevisions = data?.agreement_revisions || [];
  const hasAgreementTerms = agreementRevisions.length > 0;
  const hasExistingTrial = Boolean(subscription?.trial_started_at || subscription?.trial_ends_at);
  const hasPaidPeriod = Boolean(subscription?.current_period_start || subscription?.current_period_end);
  const agreementBeds = Number(hostel?.total_beds || 0);
  const isPaid = ['active', 'suspended'].includes(subscription?.status) && subscription?.current_period_end && new Date(subscription.current_period_end) > new Date();
  const paidPeriodAlreadyStarted = Boolean(subscription?.current_period_start && subscription?.current_period_end
    && new Date(subscription.current_period_start) <= new Date() && new Date(subscription.current_period_end) > new Date());
  const trialControlsLocked = !subscription || Boolean(isPaid) || ['suspended', 'cancelled'].includes(subscription?.status);
  const hasActiveLifetimeSubscription = subscription?.status === 'active' && subscription?.billing_period === 'lifetime'
    && subscription?.current_period_end && new Date(subscription.current_period_end) > new Date();
  const hasPendingCashfreeOrder = (data?.payments || []).some((payment: any) => payment.status === 'pending');
  const audit = data?.audit || [];
  const manualDues = data?.manual_dues || [];
  const outstandingManualDue = manualDues.find((due: any) => due.status !== 'paid');
  const ownerPhone = data?.owner?.phone || hostel?.phone;
  const manualReminderUrl = outstandingManualDue && ownerPhone ? getWhatsAppUrl(ownerPhone, 'Hello ' + (data.owner.name || 'there') + ', this is a reminder that your Hostelrr subscription payment for ' + (hostel?.name || 'your hostel') + ' is pending. Total due: ' + inrPaise(outstandingManualDue.amount_due_paise) + '. Received: ' + inrPaise(outstandingManualDue.amount_received_paise) + '. Balance pending: ' + inrPaise(Number(outstandingManualDue.amount_due_paise)-Number(outstandingManualDue.amount_received_paise)) + '. Please complete the remaining UPI payment at your convenience.') : null;
  const perBedPaise = toPaise(agreementForm.pricePerBedInr);
  const billingMonths = getBillingMonths(agreementForm.billingPeriod) ?? 1;
  const periodPerBedPaise = getPeriodPricePerBedPaise(perBedPaise, agreementForm.billingPeriod);
  const previewCharges = agreementForm.charges.flatMap(charge => {
    const amount = toPaise(charge.amountInr);
    const validity = getAgreementChargeValidity(charge.validAllTime, charge.startsAt, charge.endsAt);
    return charge.name.trim() && amount != null && amount > 0 ? [{
      name: charge.name.trim(),
      amount_paise: amount,
      ...validity,
    }] : [];
  });
  const activePreviewCharges = previewCharges.filter(charge => chargeIsActive(charge));
  const previewSubtotalPaise = agreementBeds * (periodPerBedPaise || 0) + activePreviewCharges.reduce((sum, charge) => sum + charge.amount_paise, 0);
  const discountBasisPoints = parsePercentageBasisPoints(agreementForm.discountValue);
  const configuredDiscountPaise = agreementForm.discountType === 'percentage'
    ? percentageDiscountPaise(previewSubtotalPaise, discountBasisPoints ?? 0) || 0
    : toPaise(agreementForm.discountValue) || 0;
  const previewDiscountPaise = agreementForm.discountEnabled
    ? Math.min(configuredDiscountPaise, Math.max(0, previewSubtotalPaise - 1)) : 0;
  const previewAgreementPayablePaise = previewSubtotalPaise - previewDiscountPaise;

  const currentPaymentCostQuote = agreementForm.paymentMethod === 'cashfree' && previewAgreementPayablePaise > 0
    ? subscriptionPaymentCostQuote(previewAgreementPayablePaise) : null;

  const saveAgreement = async () => {
    const trialDays = Number(agreementForm.trialDays);
    const hasPartialCharge = agreementForm.charges.some(charge => Boolean(charge.name.trim()) !== Boolean(charge.amountInr.trim()));
    const chargesValid = agreementForm.charges.every(charge => !charge.name.trim() && !charge.amountInr.trim()
      || charge.name.trim().length <= 120 && (toPaise(charge.amountInr) || 0) > 0);
    const discountValue = Number(agreementForm.discountValue);
    if (agreementBeds < 1 || perBedPaise == null || perBedPaise < 1 || periodPerBedPaise == null || previewSubtotalPaise > 214748364700 || !Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90
      || hasPartialCharge || !chargesValid || agreementForm.charges.some(charge => !charge.validAllTime && Boolean(charge.name.trim() || charge.amountInr.trim()) && !getAgreementChargeValidity(false, charge.startsAt, charge.endsAt).valid_starts_at)
      || agreementForm.discountEnabled && (agreementForm.discountType === 'percentage'
        ? !Number.isFinite(discountValue) || discountBasisPoints == null || discountBasisPoints < 1
        : (toPaise(agreementForm.discountValue) || 0) < 1)
      || agreementForm.discountEnabled && !agreementForm.discountAllTime && (!agreementForm.discountStartsAt || !agreementForm.discountEndsAt || agreementForm.discountEndsAt < agreementForm.discountStartsAt)) {
      toast.error('Check the bed inventory, price, charges, trial days, and discount fields.');
      return;
    }
    const payload = {
      configured_beds: agreementBeds,
      price_per_bed_paise: perBedPaise,
      billing_period: agreementForm.billingPeriod,
      trial_days: trialDays,
      additional_charges: previewCharges,
      discount_enabled: agreementForm.discountEnabled,
      discount_type: agreementForm.discountEnabled ? agreementForm.discountType : null,
      discount_percentage: agreementForm.discountEnabled && agreementForm.discountType === 'percentage' ? discountValue : null,
      discount_amount_paise: agreementForm.discountEnabled && agreementForm.discountType === 'fixed_inr' ? toPaise(agreementForm.discountValue) : null,
      discount_all_time: agreementForm.discountEnabled && agreementForm.discountAllTime,
      discount_starts_at: agreementForm.discountEnabled && !agreementForm.discountAllTime ? istCalendarDateBoundary(agreementForm.discountStartsAt) : null,
      discount_ends_at: agreementForm.discountEnabled && !agreementForm.discountAllTime ? istCalendarDateBoundary(agreementForm.discountEndsAt, 1) : null,
      payment_method: agreementForm.paymentMethod,
    };
    setBusy(true);
    try {
      await callAdmin('subscription_agreement_save', { hostelId: hostel.id, payload });
      toast.success('Hostel subscription agreement saved');
      await refresh();
    } catch (error: any) { toast.error(error?.message || 'The agreement could not be saved'); }
    finally { setBusy(false); }
  };

  if (loading && !data) return <main className="p-8 text-sm text-slate-500">Loading subscription…</main>;
  if (!hostel) return <main className="p-8"><Link to="/admin/subscriptions" className="text-sm font-bold text-indigo-700">← Back to subscriptions</Link><p className="mt-4 text-sm text-slate-500">Hostel subscription could not be found.</p></main>;

  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-12 sm:p-8">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><Link to="/admin/subscriptions" className="mb-3 inline-flex items-center gap-2 text-xs font-bold text-slate-500"><ArrowLeft size={14}/>Subscriptions</Link><h1 className="text-2xl font-extrabold text-slate-900">{hostel.name}</h1><p className="mt-1 text-sm text-slate-500">{data.owner?.name || 'Owner'} · {data.owner?.email || ''} · {hostel.property_type} · {agreementBeds} configured beds</p></div><button className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2 text-xs font-bold" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14}/>Refresh</button></header>

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      ['Status', auditLabel(getAdminSubscriptionStatus(subscription))], ['Agreement', agreement?.enabled ? 'Enabled' : 'Awaiting configuration'],
      ['Trial period', `${dateLabel(subscription?.trial_started_at)} – ${dateLabel(subscription?.trial_ends_at)}`],
      ['Subscription period', `${dateLabel(subscription?.current_period_start)} – ${dateLabel(subscription?.current_period_end)}`],
    ].map(([label, value]) => <article key={label} className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</div><div className="mt-2 text-sm font-extrabold text-slate-800">{value}</div></article>)}</section>

    <nav aria-label="Subscription sections" className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5">
      {[
        ['agreement', 'Agreement'], ['access', 'Trial & subscription access'], ['payments', 'Payment history'], ['changes', 'Subscription changes'],
      ].map(([key, label]) => <button key={key} type="button" aria-current={activeTab === key ? 'page' : undefined} onClick={() => setActiveTab(key)} className={`shrink-0 rounded-xl px-4 py-2.5 text-xs font-bold transition ${activeTab === key ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'}`}>{label}</button>)}
    </nav>

    {activeTab === 'agreement' && <>
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <label className="flex items-center gap-2 text-sm font-bold text-slate-800"><input type="checkbox" checked={showLifetimePayment} onChange={event => setShowLifetimePayment(event.target.checked)}/>Record one-time lifetime payment</label>
      {showLifetimePayment && <div className="mt-3 space-y-3"><p className="text-xs text-slate-500">Manual record only. No Cashfree checkout or payment-cost recovery. Access ends 10 years after the payment is recorded.</p><label className="block text-xs font-semibold text-slate-600">Amount received (INR)<input className={`${field} mt-1`} type="number" min="0.01" step="0.01" inputMode="decimal" value={lifetimePaymentAmountInr} onChange={event => setLifetimePaymentAmountInr(event.target.value)} placeholder="0.00"/></label>{hasPendingCashfreeOrder && <p role="status" className="text-xs text-amber-800">Resolve the pending Cashfree order before recording a lifetime payment.</p>}{hasActiveLifetimeSubscription && <p role="status" className="text-xs text-amber-800">This hostel already has an active lifetime subscription through {dateLabel(subscription.current_period_end)}.</p>}<button className={button} disabled={busy || hasPendingCashfreeOrder || hasActiveLifetimeSubscription || toPaise(lifetimePaymentAmountInr) == null || (toPaise(lifetimePaymentAmountInr) || 0) < 1 || (toPaise(lifetimePaymentAmountInr) || 0) > 214748364700} onClick={() => void recordLifetimePayment()}>{busy ? 'Saving payment record…' : 'Record lifetime payment'}</button></div>}
    </section>
    <LifetimePaymentHistory rows={data.lifetime_payments || []}/>
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-bold">Manual UPI outstanding dues</h2><p className="mt-1 text-xs text-slate-500">Record each instalment actually received. The balance updates automatically.</p></div>{manualReminderUrl && <a href={manualReminderUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white">Remind on WhatsApp</a>}</div>
      {outstandingManualDue ? <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
        <div className="grid gap-3 sm:grid-cols-3"><div><div className="text-[10px] font-bold uppercase text-slate-500">Total due</div><strong>{inrPaise(outstandingManualDue.amount_due_paise)}</strong></div><div><div className="text-[10px] font-bold uppercase text-slate-500">Received</div><strong>{inrPaise(outstandingManualDue.amount_received_paise)}</strong></div><div><div className="text-[10px] font-bold uppercase text-slate-500">Balance</div><strong>{inrPaise(Number(outstandingManualDue.amount_due_paise)-Number(outstandingManualDue.amount_received_paise))}</strong></div></div>
        <div className="mt-3 flex flex-wrap items-end gap-2"><label className="min-w-48 flex-1 text-xs font-semibold text-slate-600">Amount received (INR)<input className={field + ' mt-1'} type="number" min="0.01" step="0.01" max={(Number(outstandingManualDue.amount_due_paise)-Number(outstandingManualDue.amount_received_paise))/100} value={manualPaymentAmountInr} onChange={event=>setManualPaymentAmountInr(event.target.value)} placeholder="e.g. 10000"/></label><button className={button} disabled={busy || !toPaise(manualPaymentAmountInr) || (toPaise(manualPaymentAmountInr)||0) > Number(outstandingManualDue.amount_due_paise)-Number(outstandingManualDue.amount_received_paise)} onClick={()=>void recordManualSubscriptionPayment(outstandingManualDue)}>{busy?'Recording�':'Record instalment'}</button></div>
        <div className="mt-3 text-xs font-semibold uppercase text-amber-900">{String(outstandingManualDue.status).replaceAll('_',' ')}</div>
      </div> : <p className="mt-4 rounded-xl bg-slate-50 p-4 text-xs text-slate-500">No outstanding manual UPI dues.</p>}
      {manualDues.some((due:any)=>due.payments?.length) && <div className="mt-4 divide-y">{manualDues.flatMap((due:any)=>due.payments||[]).map((payment:any)=><div key={payment.id} className="flex justify-between gap-3 py-2 text-xs"><span>{dateLabel(payment.created_at)} � Instalment</span><strong>{inrPaise(payment.amount_paise)}</strong></div>)}</div>}
    </section><section className="space-y-4 rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm">
      <div><h2 className="font-bold">Hostel-specific subscription agreement</h2><p className="mt-1 text-xs text-slate-500">Uses the {agreementBeds} configured beds. {hasAgreementTerms ? 'Changes apply at the next billing boundary; current paid periods and pending orders keep their original terms.' : hasExistingTrial ? 'Existing trial dates are preserved; an expired trial stays expired and is not restarted or extended.' : hasPaidPeriod ? 'The current paid period is preserved; the agreement takes effect at its next billing boundary.' : 'Saving initializes the configured trial once when eligible; 0 days means no free trial. Later changes apply at the next billing boundary.'}</p></div>
      {agreementBeds < 1 && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">Add at least one configured bed before saving an agreement.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs font-semibold text-slate-600">Negotiated price per bed (INR / month)<input className={`${field} mt-1`} type="number" min="0.01" step="0.01" value={agreementForm.pricePerBedInr} onChange={e => setAgreementForm({...agreementForm,pricePerBedInr:e.target.value})}/></label>
        <label className="text-xs font-semibold text-slate-600">Billing period<select className={`${field} mt-1`} value={agreementForm.billingPeriod} onChange={e => setAgreementForm({...agreementForm,billingPeriod:e.target.value})}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="half_yearly">Half-Yearly</option><option value="yearly">Yearly</option></select></label>
        <label className="text-xs font-semibold text-slate-600">Initial trial days<input className={`${field} mt-1`} type="number" min="0" max="90" step="1" value={agreementForm.trialDays} onChange={e => setAgreementForm({...agreementForm,trialDays:e.target.value})}/></label>
        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">Configured beds: <strong className="text-slate-900">{agreementBeds}</strong></div>
      </div>
      <div className="border-t pt-4"><h3 className="text-sm font-bold">Subscription payment method</h3><p className="mt-1 text-xs text-slate-500">This setting is saved with this agreement revision. New revisions can switch methods independently.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" aria-pressed={agreementForm.paymentMethod==='cashfree'} onClick={()=>setAgreementForm({...agreementForm,paymentMethod:'cashfree'})} className={agreementForm.paymentMethod==='cashfree'?'rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white':'rounded-xl border px-4 py-2.5 text-xs font-bold text-slate-600'}>Cashfree payments</button><button type="button" aria-pressed={agreementForm.paymentMethod==='manual_upi'} onClick={()=>setAgreementForm({...agreementForm,paymentMethod:'manual_upi'})} className={agreementForm.paymentMethod==='manual_upi'?'rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white':'rounded-xl border px-4 py-2.5 text-xs font-bold text-slate-600'}>Manual UPI payments</button></div></div>
      <div className="space-y-3 border-t pt-4"><div className="flex items-center justify-between"><div><h3 className="text-sm font-bold">Additional charges</h3><p className="text-[11px] text-slate-500">Set validity separately for each charge.</p></div><button className="rounded-lg border px-3 py-2 text-xs font-bold" onClick={() => setAgreementForm({...agreementForm,charges:[...agreementForm.charges,{name:'',amountInr:'',validAllTime:true,startsAt:'',endsAt:''}]})}>Add charge</button></div>
        {agreementForm.charges.map((charge,index) => <div className="space-y-2 rounded-xl border border-slate-200 p-3" key={index}><div className="grid gap-2 sm:grid-cols-[1fr_180px_auto]"><input className={field} placeholder="Charge name" value={charge.name} onChange={e => setAgreementForm({...agreementForm,charges:agreementForm.charges.map((item,i)=>i===index?{...item,name:e.target.value}:item)})}/><input className={field} type="number" min="0.01" step="0.01" placeholder="Amount INR" value={charge.amountInr} onChange={e => setAgreementForm({...agreementForm,charges:agreementForm.charges.map((item,i)=>i===index?{...item,amountInr:e.target.value}:item)})}/><button className="rounded-lg border border-rose-200 px-3 text-xs font-bold text-rose-700" onClick={() => setAgreementForm({...agreementForm,charges:agreementForm.charges.filter((_,i)=>i!==index)})}>Remove</button></div><label className="flex items-center gap-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={charge.validAllTime} onChange={e => setAgreementForm({...agreementForm,charges:agreementForm.charges.map((item,i)=>i===index?{...item,validAllTime:e.target.checked}:item)})}/>Valid all-time</label>{!charge.validAllTime && <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-600">Starts (IST date)<input className={`${field} mt-1`} type="date" value={charge.startsAt} onChange={e => setAgreementForm({...agreementForm,charges:agreementForm.charges.map((item,i)=>i===index?{...item,startsAt:e.target.value}:item)})}/></label><label className="text-xs font-semibold text-slate-600">Ends (inclusive IST date)<input className={`${field} mt-1`} type="date" value={charge.endsAt} onChange={e => setAgreementForm({...agreementForm,charges:agreementForm.charges.map((item,i)=>i===index?{...item,endsAt:e.target.value}:item)})}/></label></div>}</div>)}
      </div>
      <div className="space-y-3 border-t pt-4"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={agreementForm.discountEnabled} onChange={e => setAgreementForm({...agreementForm,discountEnabled:e.target.checked})}/>Enable one agreement discount</label>
        {agreementForm.discountEnabled && <><div className="grid gap-3 sm:grid-cols-3"><label className="text-xs font-semibold text-slate-600">Discount type<select className={`${field} mt-1`} value={agreementForm.discountType} onChange={e => setAgreementForm({...agreementForm,discountType:e.target.value})}><option value="percentage">Percentage</option><option value="fixed_inr">Fixed INR</option></select></label><label className="text-xs font-semibold text-slate-600">Discount value<input className={`${field} mt-1`} type="number" min="0.01" max={agreementForm.discountType==='percentage'?'100':undefined} step="0.01" value={agreementForm.discountValue} onChange={e => setAgreementForm({...agreementForm,discountValue:e.target.value})}/></label><label className="flex items-center gap-2 self-end pb-3 text-xs font-semibold"><input type="checkbox" checked={agreementForm.discountAllTime} onChange={e => setAgreementForm({...agreementForm,discountAllTime:e.target.checked})}/>Valid all-time</label></div>
          {!agreementForm.discountAllTime && <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-600">Starts (IST date)<input className={`${field} mt-1`} type="date" value={agreementForm.discountStartsAt} onChange={e => setAgreementForm({...agreementForm,discountStartsAt:e.target.value})}/></label><label className="text-xs font-semibold text-slate-600">Ends (inclusive IST date)<input className={`${field} mt-1`} type="date" value={agreementForm.discountEndsAt} onChange={e => setAgreementForm({...agreementForm,discountEndsAt:e.target.value})}/></label></div>}
        </>}
      </div>
      <div className="rounded-xl bg-indigo-50 p-4 text-sm text-indigo-950">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-700">
          Pricing preview · {agreementBeds} beds · {agreementForm.billingPeriod.replaceAll('_', ' ')}
        </h3>
        <div className="flex justify-between"><span>Base subscription ({agreementBeds} beds x {billingMonths} months)</span><strong>{periodPerBedPaise != null && agreementBeds ? inrPaise(agreementBeds * periodPerBedPaise) : '-'}</strong></div>
        {previewCharges.map((charge, index) => <div className="flex justify-between" key={`${charge.name}-${index}`}>
          <span>{charge.name}{!chargeIsActive(charge) ? ' · not active today' : ''}</span><strong>{inrPaise(charge.amount_paise)}</strong>
        </div>)}
        <div className="flex justify-between border-t border-indigo-200 pt-1"><span>Subtotal (active charges)</span><strong>{previewSubtotalPaise ? inrPaise(previewSubtotalPaise) : '—'}</strong></div>
        {agreementForm.discountEnabled && <div className="flex justify-between text-emerald-800">
          <span>Discount {agreementForm.discountType === 'percentage' ? `(${agreementForm.discountValue || 0}%)` : ''}</span><strong>−{inrPaise(previewDiscountPaise)}</strong>
        </div>}
        <div className="mt-2 flex justify-between border-t border-indigo-200 pt-2 font-bold">
          <span>Agreement payable when discount is valid</span><strong>{previewSubtotalPaise ? inrPaise(previewAgreementPayablePaise) : '—'}</strong>
        </div>
        <div className="mt-3 border-t border-indigo-200 pt-3">
          <div className="flex justify-between font-bold text-indigo-950">
            <span>{agreementForm.paymentMethod === 'manual_upi' ? 'Manual UPI amount' : 'All-inclusive checkout amount'}</span>
            <strong>{agreementForm.paymentMethod === 'manual_upi' ? inrPaise(previewAgreementPayablePaise) : currentPaymentCostQuote ? inrPaise(currentPaymentCostQuote.all_inclusive_subscription_amount_paise) : '—'}</strong>
          </div>
          <p className="mt-1 text-[11px] text-indigo-800">{agreementForm.paymentMethod === 'manual_upi' ? 'No Cashfree processing fee or gateway cost recovery is added for Manual UPI.' : 'Payment-cost recovery is calculated on the agreement payable after active charges and valid discounts. No separate surcharge is added.'}</p>
          {agreementForm.paymentMethod === 'cashfree' && currentPaymentCostQuote ? <div className="mt-2 space-y-1 border-t border-indigo-200 pt-2 text-xs text-indigo-900">
            <div className="flex justify-between"><span>Agreement payable ÷ 0.97699</span><strong>{inrPaise(previewAgreementPayablePaise)} ÷ 0.97699 = {inrPaise(currentPaymentCostQuote.all_inclusive_subscription_amount_paise)}</strong></div>
            <div className="flex justify-between"><span>Included payment-cost recovery</span><strong>{inrPaise(currentPaymentCostQuote.included_processing_cost_paise)}</strong></div>
            <div className="flex justify-between"><span>Estimated Cashfree fee</span><strong>{inrPaise(currentPaymentCostQuote.estimated_cashfree_fee_paise)}</strong></div>
            <div className="flex justify-between"><span>Estimated GST on Cashfree fee</span><strong>{inrPaise(currentPaymentCostQuote.estimated_cashfree_fee_gst_paise)}</strong></div>
            <div className="flex justify-between font-semibold"><span>Estimated net receipt</span><strong>{inrPaise(currentPaymentCostQuote.estimated_net_settlement_paise)}</strong></div>
          </div> : agreementForm.paymentMethod === 'cashfree' ? <p className="mt-2 text-xs text-amber-800">Enter valid agreement pricing to see the estimate.</p> : null}
        </div>
      </div>
      <button className={button} disabled={busy || agreementBeds < 1} onClick={() => void saveAgreement()}><Save size={14}/>{busy ? 'Saving agreement…' : 'Save agreement revision'}</button>
    </section>

    {agreementRevisions.length > 0 && <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Agreement revisions</h2><div className="divide-y">{agreementRevisions.map((revision: any) => {
      const preview = agreementRevisionPricing(revision);
      return <article key={revision.id} className="py-3 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><strong>Revision {revision.revision_number}</strong><span className="rounded-full bg-slate-100 px-2 py-1 font-bold uppercase text-slate-600">{revision.status}</span><span className="text-slate-500">Effective {dateLabel(revision.effective_from)}</span></div><div className="mt-2 text-slate-700">{revision.configured_beds} beds · {inrPaise(revision.monthly_price_per_bed_paise ?? revision.price_per_bed_paise)} per bed/month · {String(revision.billing_period).replaceAll('_', ' ')} · {revision.trial_days} trial days</div>{revision.discount_enabled && <div className="mt-1 text-slate-600">Discount: {revision.discount_type === 'percentage' ? `${revision.discount_percentage}%` : inrPaise(revision.discount_amount_paise)}{revision.discount_all_time ? ' · all-time' : ` · ${dateLabel(revision.discount_starts_at)} to ${dateLabel(revision.discount_ends_at)}`}</div>}<div className="mt-3 rounded-xl bg-indigo-50 p-3 text-indigo-950"><h3 className="mb-2 font-bold uppercase tracking-wide text-indigo-700">Pricing preview</h3><div className="flex justify-between"><span>Base subscription</span><strong>{inrPaise(preview.basePaise)}</strong></div>{preview.charges.map((charge: any, index: number) => <div className="flex justify-between" key={`${charge.name}-${index}`}><span>{charge.name} · {charge.valid_all_time === false ? `${dateLabel(charge.valid_starts_at)} to ${dateLabel(charge.valid_ends_at)}` : 'all-time'}{!chargeIsActive(charge) ? ' · not active today' : ''}</span><strong>{inrPaise(charge.amount_paise)}</strong></div>)}<div className="flex justify-between border-t border-indigo-200 pt-1"><span>Subtotal (active charges)</span><strong>{inrPaise(preview.subtotalPaise)}</strong></div>{revision.discount_enabled && <div className="flex justify-between text-emerald-800"><span>Discount {revision.discount_type === 'percentage' ? `(${revision.discount_percentage}%)` : ''}</span><strong>−{inrPaise(preview.discountPaise)}</strong></div>}<div className="mt-2 flex justify-between border-t border-indigo-200 pt-2 font-bold"><span>{revision.discount_enabled ? 'Payable when discount is valid' : 'Payable'}</span><strong>{inrPaise(preview.payablePaise)}</strong></div></div></article>;
    })}</div></section>}
    </>}

    {activeTab === 'access' && <section className="grid gap-5">
      {!subscription ? <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"><div><h2 className="font-bold">Assign an initial trial</h2><p className="mt-1 text-xs leading-5 text-slate-500">Start trial access now without setting up a subscription agreement. You can configure pricing separately later.</p></div><div className="flex flex-wrap items-end gap-3"><label className="text-xs font-semibold text-slate-600">Trial days (1–90)<input className={`${field} mt-1 w-40`} type="number" min="1" max="90" step="1" value={trialDaysToAssign} onChange={event => setTrialDaysToAssign(event.target.value)}/></label><button className={button} disabled={busy || !Number.isInteger(Number(trialDaysToAssign)) || Number(trialDaysToAssign) < 1 || Number(trialDaysToAssign) > 90} onClick={assignInitialTrial}>Assign trial</button></div></article> : <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"><div><h2 className="font-bold">Trial controls</h2><p className="mt-1 text-xs leading-5 text-slate-500">Save trial end and End trial change only the free-trial window. They are disabled while a paid period is active; the database also rejects trial edits during paid access.</p></div>
        <p className="mt-1 text-xs leading-5 text-slate-500">Save trial end updates the trial dates. If paid access is scheduled, it also moves the paid start and end dates to follow the new trial end. End trial can start a scheduled paid period immediately. These controls are unavailable for active paid, suspended, or cancelled subscriptions.</p>
        <div className="flex flex-wrap gap-2"><button className={button} disabled={busy || !trialEnd || trialControlsLocked || paidPeriodAlreadyStarted} onClick={() => setActionModal('save_trial')}>Save trial end</button><button className="rounded-xl border border-rose-200 px-4 py-2.5 text-xs font-bold text-rose-700 disabled:opacity-50" disabled={busy || trialControlsLocked} onClick={() => setActionModal('end_trial')}>End trial</button></div>
      </article>}
      <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"><div><h2 className="font-bold">Subscription access</h2><p className="mt-1 text-xs leading-5 text-slate-500">Suspend immediately blocks owner write access while the billing dates continue to run; Reactivate restores access only if the trial or paid period is still valid. Cancel sets the subscription to Cancelled and blocks writes immediately; it does not wait until the paid-through date. A cancelled subscription can be reactivated before its period ends. Each action requires a reason and is audited.</p></div>
        <div><h3 className="font-bold">Manual extension</h3><p className="my-2 text-xs text-slate-500">Adds days to the later of today or the current paid-through date and sets the subscription to Active. It can restore access for an expired, suspended, or cancelled subscription.</p><button className={button} disabled={busy || !subscription} onClick={() => setActionModal('extend')}>Extend subscription</button></div>
        <div className="border-t pt-4"><h3 className="font-bold">Access status</h3><div className="mt-2 flex flex-wrap gap-2">{['suspended','cancelled'].includes(subscription?.status) ? <button className="rounded-xl border px-3 py-2 text-xs font-bold" disabled={busy} onClick={() => setActionModal('reactivate')}>Reactivate</button> : <button className="rounded-xl border px-3 py-2 text-xs font-bold disabled:opacity-50" disabled={busy || !subscription} onClick={() => setActionModal('suspend')}>Suspend</button>}<button className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 disabled:opacity-50" disabled={busy || !subscription || subscription?.status === 'cancelled'} onClick={() => setActionModal('cancel')}>Cancel</button></div></div>
      </article>
    </section>}

    {activeTab === 'payments' && <>
    <section className="grid gap-5 xl:grid-cols-2"><article className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Cashfree payment history</h2><History rows={data.payments || []} source="cashfree"/></article><article className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Manual UPI instalments</h2>{manualDues.length ? manualDues.map((due:any)=><div key={due.id} className="border-b py-3 text-xs"><div className="font-bold">{inrPaise(due.amount_received_paise)} received of {inrPaise(due.amount_due_paise)} � {due.status.replaceAll('_',' ')}</div><div className="mt-1 text-slate-500">{dateLabel(due.period_start)} � {dateLabel(due.period_end)}</div>{(due.payments||[]).map((payment:any)=><div key={payment.id} className="mt-1 text-slate-600">{dateLabel(payment.created_at)} � {inrPaise(payment.amount_paise)}</div>)}</div>) : <p className="text-xs text-slate-500">No manual UPI instalments.</p>}</article><article className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Historical UPI submissions</h2><History rows={data.historical_upi_payments || []} source="upi"/></article></section>
    <LifetimePaymentHistory rows={data.lifetime_payments || []}/>
    </>}

    {activeTab === 'changes' && <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="mb-4"><h2 className="font-bold text-slate-900">Subscription changes</h2><p className="mt-1 text-xs text-slate-500">Admin actions and the details recorded for each change.</p></div>{audit.length ? <div className="space-y-3">{audit.map((entry: any) => {const metadata=entry.metadata&&typeof entry.metadata==='object'?entry.metadata:{};const details=Object.entries(metadata).filter(([key])=>!['revision_id'].includes(key));return <article key={entry.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-slate-800">{auditActionLabel(entry.action)}</h3><time className="text-[11px] text-slate-500">{dateLabel(entry.created_at)}</time></div>{details.length?<dl className="mt-3 grid gap-x-6 gap-y-3 border-t border-slate-200 pt-3 sm:grid-cols-2">{details.map(([key,value])=><div key={key} className={typeof value==='object'&&value!==null?'sm:col-span-2':''}><dt className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{auditLabel(key)}</dt><dd className="mt-1 break-words text-xs font-medium leading-5 text-slate-700">{auditValue(key,value)}</dd></div>)}</dl>:<p className="mt-3 border-t border-slate-200 pt-3 text-xs text-slate-500">No additional details were recorded.</p>}</article>;})}</div> : <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">No subscription changes recorded.</p>}</section>}

    {actionModal && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setActionModal(null); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="subscription-action-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
        <h2 id="subscription-action-title" className="text-lg font-extrabold text-slate-900">{{save_trial:'Update trial end',end_trial:'End trial',extend:'Extend subscription',suspend:'Suspend subscription',reactivate:'Reactivate subscription',cancel:'Cancel subscription'}[actionModal]}</h2>
        <p className="mt-1 text-sm text-slate-500">{actionModal==='end_trial'?'This ends the current trial immediately.':actionModal==='cancel'?'This cancels the hostel subscription.':actionModal==='suspend'?'This suspends subscription access.':actionModal==='reactivate'?'This restores subscription access.':'Confirm this change for '+hostel.name+'.'}</p>
        {actionModal==='save_trial' && <label className="mt-5 block text-xs font-bold text-slate-600">Trial end<input autoFocus className={`${field} mt-1`} type="datetime-local" value={trialEnd} onChange={e=>setTrialEnd(e.target.value)}/></label>}
        {actionModal==='extend' && <label className="mt-5 block text-xs font-bold text-slate-600">Extension days (1–365)<input autoFocus className={`${field} mt-1`} type="number" min="1" max="365" value={days} onChange={e=>setDays(e.target.value)}/></label>}
        {['extend','suspend','reactivate','cancel'].includes(actionModal) && <label className="mt-4 block text-xs font-bold text-slate-600">Reason<textarea autoFocus={actionModal!=='extend'} className={`${field} mt-1 min-h-24 py-2`} placeholder="Enter a reason (at least 3 characters)" value={reason} onChange={e=>setReason(e.target.value)}/></label>}
        <div className="mt-6 flex justify-end gap-2"><button className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-600" disabled={busy} onClick={()=>setActionModal(null)}>Back</button><button className={`${button} ${['end_trial','cancel','suspend'].includes(actionModal)?'bg-rose-600 hover:bg-rose-700':''}`} disabled={busy || actionModal==='save_trial'&&!trialEnd || actionModal==='extend'&&(!Number.isInteger(Number(days))||Number(days)<1||Number(days)>365||reason.trim().length<3) || ['suspend','reactivate','cancel'].includes(actionModal)&&reason.trim().length<3} onClick={submitActionModal}>{busy?'Saving…':actionModal==='save_trial'?'Save trial end':actionModal==='end_trial'?'End trial':actionModal==='extend'?'Extend subscription':actionModal==='cancel'?'Cancel subscription':actionModal==='suspend'?'Suspend subscription':'Reactivate subscription'}</button></div>
      </section>
    </div>}
  </main>;
}

function History({ rows, source }: { rows: any[]; source: 'cashfree' | 'manual_upi' | 'upi' }) {
  if (!rows.length) return <p className="text-xs text-slate-500">No records.</p>;
  return <div className="divide-y">{rows.map(row => {
    const pricing=row.pricing_snapshot||{};
    const charges=Array.isArray(pricing.additional_charges)?pricing.additional_charges:[];
    const hasBreakdown=pricing.base_amount_paise!=null||pricing.total_paise!=null;
    const hasEstimate=pricing.estimated_cashfree_fee_paise!=null;
    return <div key={row.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs">
      <div><b>Hostel subscription · {source === 'manual_upi' ? 'Manual UPI' : source === 'upi' ? 'Historical UPI' : 'Cashfree'}</b><div className="mt-1 text-slate-400">{dateLabel(row.paid_at || row.created_at)} · {row.billing_period || (source === 'upi' ? 'historical UPI' : '—')}</div>{row.cashfree_order_id && <div className="mt-1 font-mono text-[10px] text-slate-400">{row.cashfree_order_id}</div>}
        {hasBreakdown && <div className="mt-2 space-y-1 text-slate-600">
          {pricing.base_amount_paise!=null && <div>Base subscription {inrPaise(Number(pricing.base_amount_paise))}</div>}
          {charges.map((charge:any,index:number)=><div key={`${charge.name}-${index}`}>Additional charge · {charge.name}: {inrPaise(Number(charge.amount_paise))}</div>)}
          {pricing.discount_amount_paise!=null && Number(pricing.discount_amount_paise)>0 && <div>Discount −{inrPaise(Number(pricing.discount_amount_paise))}</div>}
          {pricing.total_paise!=null && <div>Agreement payable {inrPaise(Number(pricing.total_paise))}</div>}
          {pricing.included_processing_cost_paise!=null && <div>Payment processing charge {inrPaise(Number(pricing.included_processing_cost_paise))}</div>}
          <div>Total amount paid {inr(row.amount_inr ?? row.claimed_amount_inr)}</div>
        </div>}
        {hasEstimate && <div className="mt-2 text-slate-500">Estimated Cashfree fee {inrPaise(Number(pricing.estimated_cashfree_fee_paise))} · estimated GST on fee {inrPaise(Number(pricing.estimated_cashfree_fee_gst_paise||0))} · estimated net settlement {inrPaise(Number(pricing.estimated_net_settlement_paise||0))}</div>}
      </div><div className="text-right"><b>{inr(row.amount_inr ?? row.claimed_amount_inr)}</b><div className="mt-1 uppercase text-slate-500">{row.status}</div></div>
    </div>;
  })}</div>;
}

function LifetimePaymentHistory({ rows }: { rows: any[] }) {
  return <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="mb-3"><h2 className="font-bold">Lifetime payment records · {rows.length}</h2><p className="mt-1 text-xs text-slate-500">Each record shows the amount received and the 10-year access period it granted.</p></div>{rows.length ? <div className="divide-y">{rows.map((payment: any) => <div key={payment.id} className="flex flex-wrap justify-between gap-3 py-3 text-xs"><div><b>One-time lifetime subscription</b><div className="mt-1 text-slate-500">Recorded {dateLabel(payment.created_at || payment.started_at)} · access through {dateLabel(payment.ends_at)}</div><div className="mt-1 text-slate-400">Manual record · no Cashfree gateway or processing-cost recovery</div></div><strong>{inrPaise(payment.amount_paise)}</strong></div>)}</div> : <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">No lifetime payment records yet.</p>}</section>;
}
