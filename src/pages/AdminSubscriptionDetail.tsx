import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { callAdmin } from '../lib/adminAPI';
import { istCalendarDateBoundary, istCalendarDateFromInstant, parseInrToPaise as toPaise, parsePercentageBasisPoints, percentageDiscountPaise } from '../lib/subscriptionPricing';

const field = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-indigo-400';
const button = 'inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50';
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '—';
const inr = (value: unknown) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inrPaise = (value: unknown) => inr(Number(value || 0) / 100);
const agreementRevisionPricing = (revision: any) => {
  const basePaise = Number(revision.configured_beds) * Number(revision.price_per_bed_paise);
  const charges = Array.isArray(revision.additional_charges) ? revision.additional_charges : [];
  const subtotalPaise = basePaise + charges.reduce((sum: number, charge: any) => sum + Number(charge.amount_paise || 0), 0);
  const percentageBasisPoints = parsePercentageBasisPoints(String(revision.discount_percentage ?? 0));
  const configuredDiscountPaise = revision.discount_type === 'percentage'
    ? percentageDiscountPaise(subtotalPaise, percentageBasisPoints ?? 0) || 0
    : Number(revision.discount_amount_paise || 0);
  const discountPaise = revision.discount_enabled
    ? Math.min(Math.max(0, configuredDiscountPaise), Math.max(0, subtotalPaise - 1)) : 0;
  return { basePaise, charges, subtotalPaise, discountPaise, payablePaise: subtotalPaise - discountPaise };
};
export default function AdminSubscriptionDetail() {
  const { hostelId = '' } = useParams();
  const [data, setData] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [trialEnd, setTrialEnd] = React.useState('');
  const [days, setDays] = React.useState('30');
  const [agreementForm, setAgreementForm] = React.useState({
    pricePerBedInr: '', billingPeriod: 'monthly', trialDays: '14', charges: [] as { name: string; amountInr: string }[],
    discountEnabled: false, discountType: 'percentage', discountValue: '', discountAllTime: true,
    discountStartsAt: '', discountEndsAt: '',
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
        pricePerBedInr: revision?.price_per_bed_paise != null ? (Number(revision.price_per_bed_paise) / 100).toFixed(2) : '',
        billingPeriod: revision?.billing_period || 'monthly',
        trialDays: String(revision?.trial_days ?? 14),
        charges: (revision?.additional_charges || []).map((charge: any) => ({ name: charge.name || '', amountInr: (Number(charge.amount_paise || 0) / 100).toFixed(2) })),
        discountEnabled: revision?.discount_enabled === true,
        discountType: revision?.discount_type || 'percentage',
        discountValue: revision?.discount_type === 'fixed_inr'
          ? revision?.discount_amount_paise != null ? (Number(revision.discount_amount_paise) / 100).toFixed(2) : ''
          : revision?.discount_percentage != null ? String(revision.discount_percentage) : '',
        discountAllTime: revision?.discount_all_time !== false,
        discountStartsAt: revision?.discount_starts_at ? istCalendarDateFromInstant(revision.discount_starts_at) : '',
        discountEndsAt: revision?.discount_ends_at ? istCalendarDateFromInstant(revision.discount_ends_at, -1) : '',
      });
      setTrialEnd(result.subscription?.trial_ends_at ? new Date(result.subscription.trial_ends_at).toISOString().slice(0, 16) : '');
    } catch (error: any) { toast.error(error?.message || 'Subscription details could not be loaded'); }
    finally { setLoading(false); }
  }, [hostelId]);
  React.useEffect(() => { void refresh(); }, [refresh]);
  const run = async (action: string, params: Record<string, unknown>, success: string) => {
    setBusy(true);
    try { await callAdmin(action, params); toast.success(success); setReason(''); await refresh(); }
    catch (error: any) { toast.error(error?.message || 'The subscription change failed'); }
    finally { setBusy(false); }
  };
  const hostel = data?.hostel;
  const subscription = data?.subscription;
  const agreement = data?.agreement;
  const agreementRevisions = data?.agreement_revisions || [];
  const hasAgreementTerms = agreementRevisions.length > 0;
  const hasExistingTrial = Boolean(subscription?.trial_started_at || subscription?.trial_ends_at);
  const hasPaidPeriod = Boolean(subscription?.current_period_start || subscription?.current_period_end);
  const agreementBeds = Number(data?.inventory_beds || 0);
  const isPaid = ['active', 'suspended'].includes(subscription?.status) && subscription?.current_period_end && new Date(subscription.current_period_end) > new Date();
  const audit = data?.audit || [];
  const perBedPaise = toPaise(agreementForm.pricePerBedInr);
  const previewCharges = agreementForm.charges.flatMap(charge => {
    const amount = toPaise(charge.amountInr);
    return charge.name.trim() && amount != null && amount > 0 ? [{ name: charge.name.trim(), amount_paise: amount }] : [];
  });
  const previewSubtotalPaise = agreementBeds * (perBedPaise || 0) + previewCharges.reduce((sum, charge) => sum + charge.amount_paise, 0);
  const discountBasisPoints = parsePercentageBasisPoints(agreementForm.discountValue);
  const configuredDiscountPaise = agreementForm.discountType === 'percentage'
    ? percentageDiscountPaise(previewSubtotalPaise, discountBasisPoints ?? 0) || 0
    : toPaise(agreementForm.discountValue) || 0;
  const previewDiscountPaise = agreementForm.discountEnabled
    ? Math.min(configuredDiscountPaise, Math.max(0, previewSubtotalPaise - 1)) : 0;

  const saveAgreement = async () => {
    const trialDays = Number(agreementForm.trialDays);
    const hasPartialCharge = agreementForm.charges.some(charge => Boolean(charge.name.trim()) !== Boolean(charge.amountInr.trim()));
    const chargesValid = agreementForm.charges.every(charge => !charge.name.trim() && !charge.amountInr.trim()
      || charge.name.trim().length <= 120 && (toPaise(charge.amountInr) || 0) > 0);
    const discountValue = Number(agreementForm.discountValue);
    if (agreementBeds < 1 || perBedPaise == null || perBedPaise < 1 || previewSubtotalPaise > 214748364700 || !Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90
      || hasPartialCharge || !chargesValid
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
    <header className="flex flex-wrap items-start justify-between gap-4"><div><Link to="/admin/subscriptions" className="mb-3 inline-flex items-center gap-2 text-xs font-bold text-slate-500"><ArrowLeft size={14}/>Subscriptions</Link><h1 className="text-2xl font-extrabold text-slate-900">{hostel.name}</h1><p className="mt-1 text-sm text-slate-500">{data.owner?.name || 'Owner'} · {data.owner?.email || ''} · {hostel.property_type} · {agreementBeds} configured bed rows</p></div><button className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2 text-xs font-bold" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14}/>Refresh</button></header>

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      ['Status', subscription?.status || 'Not initialized'], ['Agreement', agreement?.enabled ? 'Enabled' : 'Awaiting configuration'],
      ['Trial period', `${dateLabel(subscription?.trial_started_at)} – ${dateLabel(subscription?.trial_ends_at)}`],
      ['Paid through', dateLabel(subscription?.current_period_end)],
    ].map(([label, value]) => <article key={label} className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</div><div className="mt-2 text-sm font-extrabold text-slate-800">{value}</div></article>)}</section>

    <section className="space-y-4 rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm">
      <div><h2 className="font-bold">Hostel-specific subscription agreement</h2><p className="mt-1 text-xs text-slate-500">Uses the {agreementBeds} configured bed rows. {hasAgreementTerms ? 'Changes apply at the next billing boundary; current paid periods and pending orders keep their original terms.' : hasExistingTrial ? 'Existing trial dates are preserved; an expired trial stays expired and is not restarted or extended.' : hasPaidPeriod ? 'The current paid period is preserved; the agreement takes effect at its next billing boundary.' : 'Saving initializes the configured trial once when eligible; 0 days means no free trial. Later changes apply at the next billing boundary.'}</p></div>
      {agreementBeds < 1 && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">Add at least one configured bed before saving an agreement.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs font-semibold text-slate-600">Negotiated price per bed (INR)<input className={`${field} mt-1`} type="number" min="0.01" step="0.01" value={agreementForm.pricePerBedInr} onChange={e => setAgreementForm({...agreementForm,pricePerBedInr:e.target.value})}/></label>
        <label className="text-xs font-semibold text-slate-600">Billing period<select className={`${field} mt-1`} value={agreementForm.billingPeriod} onChange={e => setAgreementForm({...agreementForm,billingPeriod:e.target.value})}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="half_yearly">Half-Yearly</option><option value="yearly">Yearly</option></select></label>
        <label className="text-xs font-semibold text-slate-600">Initial trial days<input className={`${field} mt-1`} type="number" min="0" max="90" step="1" value={agreementForm.trialDays} onChange={e => setAgreementForm({...agreementForm,trialDays:e.target.value})}/></label>
        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">Configured beds: <strong className="text-slate-900">{agreementBeds}</strong></div>
      </div>
      <div className="space-y-2 border-t pt-4"><div className="flex items-center justify-between"><div><h3 className="text-sm font-bold">Additional charges</h3><p className="text-[11px] text-slate-500">Every charge follows the selected billing period.</p></div><button className="rounded-lg border px-3 py-2 text-xs font-bold" onClick={() => setAgreementForm({...agreementForm,charges:[...agreementForm.charges,{name:'',amountInr:''}]})}>Add charge</button></div>
        {agreementForm.charges.map((charge,index) => <div className="grid gap-2 sm:grid-cols-[1fr_180px_auto]" key={index}><input className={field} placeholder="Charge name" value={charge.name} onChange={e => setAgreementForm({...agreementForm,charges:agreementForm.charges.map((item,i)=>i===index?{...item,name:e.target.value}:item)})}/><input className={field} type="number" min="0.01" step="0.01" placeholder="Amount INR" value={charge.amountInr} onChange={e => setAgreementForm({...agreementForm,charges:agreementForm.charges.map((item,i)=>i===index?{...item,amountInr:e.target.value}:item)})}/><button className="rounded-lg border border-rose-200 px-3 text-xs font-bold text-rose-700" onClick={() => setAgreementForm({...agreementForm,charges:agreementForm.charges.filter((_,i)=>i!==index)})}>Remove</button></div>)}
      </div>
      <div className="space-y-3 border-t pt-4"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={agreementForm.discountEnabled} onChange={e => setAgreementForm({...agreementForm,discountEnabled:e.target.checked})}/>Enable one agreement discount</label>
        {agreementForm.discountEnabled && <><div className="grid gap-3 sm:grid-cols-3"><label className="text-xs font-semibold text-slate-600">Discount type<select className={`${field} mt-1`} value={agreementForm.discountType} onChange={e => setAgreementForm({...agreementForm,discountType:e.target.value})}><option value="percentage">Percentage</option><option value="fixed_inr">Fixed INR</option></select></label><label className="text-xs font-semibold text-slate-600">Discount value<input className={`${field} mt-1`} type="number" min="0.01" max={agreementForm.discountType==='percentage'?'100':undefined} step="0.01" value={agreementForm.discountValue} onChange={e => setAgreementForm({...agreementForm,discountValue:e.target.value})}/></label><label className="flex items-center gap-2 self-end pb-3 text-xs font-semibold"><input type="checkbox" checked={agreementForm.discountAllTime} onChange={e => setAgreementForm({...agreementForm,discountAllTime:e.target.checked})}/>Valid all-time</label></div>
          {!agreementForm.discountAllTime && <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-600">Starts (IST date)<input className={`${field} mt-1`} type="date" value={agreementForm.discountStartsAt} onChange={e => setAgreementForm({...agreementForm,discountStartsAt:e.target.value})}/></label><label className="text-xs font-semibold text-slate-600">Ends (inclusive IST date)<input className={`${field} mt-1`} type="date" value={agreementForm.discountEndsAt} onChange={e => setAgreementForm({...agreementForm,discountEndsAt:e.target.value})}/></label></div>}
        </>}
      </div>
      <div className="rounded-xl bg-indigo-50 p-4 text-sm text-indigo-950"><h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-700">Pricing preview · {agreementBeds} beds · {agreementForm.billingPeriod.replaceAll('_',' ')}</h3><div className="flex justify-between"><span>Base subscription</span><strong>{perBedPaise != null && agreementBeds ? inrPaise(agreementBeds * perBedPaise) : '—'}</strong></div>{previewCharges.map(charge => <div className="flex justify-between" key={charge.name}><span>{charge.name}</span><strong>{inrPaise(charge.amount_paise)}</strong></div>)}<div className="flex justify-between border-t border-indigo-200 pt-1"><span>Subtotal</span><strong>{previewSubtotalPaise ? inrPaise(previewSubtotalPaise) : '—'}</strong></div>{agreementForm.discountEnabled && <div className="flex justify-between text-emerald-800"><span>Discount {agreementForm.discountType === 'percentage' ? `(${agreementForm.discountValue || 0}%)` : ''}</span><strong>−{inrPaise(previewDiscountPaise)}</strong></div>}<div className="mt-2 flex justify-between border-t border-indigo-200 pt-2 font-bold"><span>Payable when discount is valid</span><strong>{previewSubtotalPaise ? inrPaise(previewSubtotalPaise - previewDiscountPaise) : '—'}</strong></div></div>
      <button className={button} disabled={busy || agreementBeds < 1} onClick={() => void saveAgreement()}><Save size={14}/>{busy ? 'Saving agreement…' : 'Save agreement revision'}</button>
    </section>

    {agreementRevisions.length > 0 && <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Agreement revisions</h2><div className="divide-y">{agreementRevisions.map((revision: any) => {
      const preview = agreementRevisionPricing(revision);
      return <article key={revision.id} className="py-3 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><strong>Revision {revision.revision_number}</strong><span className="rounded-full bg-slate-100 px-2 py-1 font-bold uppercase text-slate-600">{revision.status}</span><span className="text-slate-500">Effective {dateLabel(revision.effective_from)}</span></div><div className="mt-2 text-slate-700">{revision.configured_beds} beds · {inrPaise(revision.price_per_bed_paise)} per bed · {String(revision.billing_period).replaceAll('_', ' ')} · {revision.trial_days} trial days</div>{revision.discount_enabled && <div className="mt-1 text-slate-600">Discount: {revision.discount_type === 'percentage' ? `${revision.discount_percentage}%` : inrPaise(revision.discount_amount_paise)}{revision.discount_all_time ? ' · all-time' : ` · ${dateLabel(revision.discount_starts_at)} to ${dateLabel(revision.discount_ends_at)}`}</div>}<div className="mt-3 rounded-xl bg-indigo-50 p-3 text-indigo-950"><h3 className="mb-2 font-bold uppercase tracking-wide text-indigo-700">Pricing preview</h3><div className="flex justify-between"><span>Base subscription</span><strong>{inrPaise(preview.basePaise)}</strong></div>{preview.charges.map((charge: any, index: number) => <div className="flex justify-between" key={`${charge.name}-${index}`}><span>{charge.name}</span><strong>{inrPaise(charge.amount_paise)}</strong></div>)}<div className="flex justify-between border-t border-indigo-200 pt-1"><span>Subtotal</span><strong>{inrPaise(preview.subtotalPaise)}</strong></div>{revision.discount_enabled && <div className="flex justify-between text-emerald-800"><span>Discount {revision.discount_type === 'percentage' ? `(${revision.discount_percentage}%)` : ''}</span><strong>−{inrPaise(preview.discountPaise)}</strong></div>}<div className="mt-2 flex justify-between border-t border-indigo-200 pt-2 font-bold"><span>{revision.discount_enabled ? 'Payable when discount is valid' : 'Payable'}</span><strong>{inrPaise(preview.payablePaise)}</strong></div></div></article>;
    })}</div></section>}

    <section className="grid gap-5">
      <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"><div><h2 className="font-bold">Trial and access controls</h2><p className="mt-1 text-xs text-slate-500">Trial edits preserve the original start and do not reset prior trial records.</p></div>
        <label className="block text-xs font-bold text-slate-600">Trial end<input className={`${field} mt-1`} type="datetime-local" value={trialEnd} onChange={e => setTrialEnd(e.target.value)}/></label>
        <button className={button} disabled={busy || !trialEnd || isPaid} onClick={() => void run('subscription_trial_update', { hostelId: hostel.id, trialEndsAt: new Date(trialEnd).toISOString() }, 'Trial duration updated')}>Save trial end</button>
        <button className="ml-2 rounded-xl border border-rose-200 px-4 py-2.5 text-xs font-bold text-rose-700 disabled:opacity-50" disabled={busy || isPaid} onClick={() => window.confirm('End this trial now?') && void run('subscription_trial_update', { hostelId: hostel.id, endNow: true }, 'Trial ended')}>End trial</button>
        <div className="border-t pt-4"><h3 className="font-bold">Manual extension</h3><p className="my-2 text-xs text-slate-500">Existing admin extension remains available and is audited.</p><div className="flex gap-2"><input className={field} type="number" min="1" max="365" value={days} onChange={e => setDays(e.target.value)}/><button className={button} disabled={busy || reason.trim().length < 3} onClick={() => void run('extend_subscription', { hostelId: hostel.id, days: Number(days), reason }, 'Subscription extended')}>Extend</button></div></div>
        <div className="border-t pt-4"><h3 className="font-bold">Subscription status</h3><div className="mt-2 flex flex-wrap gap-2">{subscription?.status !== 'suspended' ? <button className="rounded-xl border px-3 py-2 text-xs font-bold" disabled={busy || reason.trim().length < 3} onClick={() => void run('subscription_status_update', { hostelId: hostel.id, operation: 'suspend', reason }, 'Subscription suspended')}>Suspend</button> : <button className="rounded-xl border px-3 py-2 text-xs font-bold" disabled={busy || reason.trim().length < 3} onClick={() => void run('subscription_status_update', { hostelId: hostel.id, operation: 'reactivate', reason }, 'Subscription reactivated')}>Reactivate</button>}<button className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700" disabled={busy || reason.trim().length < 3 || subscription?.status === 'cancelled'} onClick={() => window.confirm('Cancel this subscription?') && void run('subscription_status_update', { hostelId: hostel.id, operation: 'cancel', reason }, 'Subscription cancelled')}>Cancel</button></div><input className={`${field} mt-2`} placeholder="Reason required for subscription actions" value={reason} onChange={e => setReason(e.target.value)}/></div>
      </article>
    </section>

    <section className="grid gap-5 xl:grid-cols-2"><article className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Cashfree payment history</h2><History rows={data.payments || []} source="cashfree"/></article><article className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Historical UPI submissions</h2><History rows={data.historical_upi_payments || []} source="upi"/></article></section>

    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="mb-3 font-bold">Subscription changes</h2>{audit.length ? <div className="divide-y">{audit.map((entry: any) => <div key={entry.id} className="py-3 text-xs"><div className="flex justify-between gap-3"><b>{entry.action.replaceAll('_', ' ')}</b><span className="text-slate-400">{dateLabel(entry.created_at)}</span></div><pre className="mt-1 overflow-auto whitespace-pre-wrap text-[10px] text-slate-500">{JSON.stringify(entry.metadata || {}, null, 2)}</pre></div>)}</div> : <p className="text-xs text-slate-500">No subscription changes recorded.</p>}</section>
  </main>;
}

function History({ rows, source }: { rows: any[]; source: 'cashfree' | 'upi' }) {
  if (!rows.length) return <p className="text-xs text-slate-500">No records.</p>;
  return <div className="divide-y">{rows.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"><div><b>Hostel subscription</b><div className="mt-1 text-slate-400">{dateLabel(row.paid_at || row.created_at)} · {row.billing_period || (source === 'upi' ? 'historical UPI' : '—')}</div>{row.cashfree_order_id && <div className="mt-1 font-mono text-[10px] text-slate-400">{row.cashfree_order_id}</div>}</div><div className="text-right"><b>{inr(row.amount_inr ?? row.claimed_amount_inr)}</b><div className="mt-1 uppercase text-slate-500">{row.status}</div></div></div>)}</div>;
}
