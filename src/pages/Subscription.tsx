import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CalendarClock, CheckCircle2, Clock3, CreditCard, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '../context/AppContext';
import { formatDate } from '../lib/utils';
import {
  getHostelSubscription, quoteHostelSubscriptionPrice,
  createHostelSubscriptionPayment, verifyHostelSubscriptionPayment,
} from '../lib/supabaseAPI';
import { openCashfreeHostedCheckout } from '../lib/cashfreeCheckout';
import { isNativeApplication } from '../lib/appUrls';
import { isSubscriptionRenewalWindowOpen, SUBSCRIPTION_BILLING_PERIODS, subscriptionDaysUntilExpiryIst } from '../lib/subscriptionPricing';

const formatIst = (value?: string | null) => value
  ? `${formatDate(value)} ${new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(value))} IST`
  : '—';
const formatInr = (value?: number | null) => value == null ? 'Not configured' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const formatPaise = (value?: number | null) => value == null ? 'Not configured' : formatInr(value / 100);
const periodLabel = (value?: string | null) => SUBSCRIPTION_BILLING_PERIODS.find(item => item.id === value)?.label || 'Period not configured';

export default function Subscription() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const { hostelProfile, syncStateWithDb } = useApp();
  const [overview, setOverview] = React.useState<any>(null);
  const [quote, setQuote] = React.useState<any>(null);
  const [quoteError, setQuoteError] = React.useState('');
  const [loadError, setLoadError] = React.useState('');
  const [quoting, setQuoting] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [paymentNotice, setPaymentNotice] = React.useState('');
  const latestPayment = overview?.latest_payment;
  const pendingSnapshot = latestPayment?.status === 'pending' ? latestPayment.pricing_snapshot : null;

  const refresh = React.useCallback(async () => {
    if (!hostelProfile?.id) return;
    setLoading(true);
    try {
      const subscriptionData = await getHostelSubscription(hostelProfile.id);
      setOverview(subscriptionData);
      setLoadError('');
    }
    catch (error: any) { setLoadError(error?.message || 'Could not load subscription details'); }
    finally { setLoading(false); }
  }, [hostelProfile?.id]);

  React.useEffect(() => {
    if (!hostelProfile?.id) { setQuote(null); return; }
    let current = true;
    setQuoting(true);
    setQuoteError('');
    void (async () => {
      if (pendingSnapshot) {
        if (current) setQuote(pendingSnapshot);
        return;
      }
      const agreementQuote = await quoteHostelSubscriptionPrice(hostelProfile.id);
      if (current) setQuote(agreementQuote);
    })().catch((error: any) => {
      if (current) { setQuote(null); setQuoteError(error?.message || 'Could not calculate this price.'); }
    })
      .finally(() => { if (current) setQuoting(false); });
    return () => { current = false; };
  }, [hostelProfile?.id, pendingSnapshot, latestPayment?.id]);

  React.useEffect(() => { void refresh(); }, [refresh]);
  React.useEffect(() => {
    const orderId = search.get('order_id');
    if (!orderId || !hostelProfile?.id || verifying) return;
    setVerifying(true);
    void verifyHostelSubscriptionPayment(orderId).then(async result => {
      if (result.status === 'paid') {
        setPaymentNotice('Payment verified. Your subscription access has been updated.');
        await syncStateWithDb();
      } else if (result.status === 'pending') {
        setPaymentNotice('Payment is still being confirmed. Refresh status in a moment.');
      } else {
        setPaymentNotice(`Payment status: ${result.status}. Your subscription was not activated.`);
      }
      await refresh();
    }).catch((error: any) => {
      setPaymentNotice(error?.message || 'Payment status is uncertain. Refresh status to check again.');
    }).finally(() => {
      setVerifying(false);
      const next = new URLSearchParams(search);
      next.delete('order_id'); next.delete('payment_return');
      setSearch(next, { replace: true });
    });
  }, [hostelProfile?.id, search, setSearch, refresh, syncStateWithDb, verifying]);

  const subscription = overview?.subscription;
  const quoteDetails = quote?.snapshot || quote;
  const agreementPriced = Boolean(quoteDetails?.agreement_revision_id);
  const expired = Boolean(overview && !overview.writable);
  const trialActive = subscription?.status === 'trialing' && !expired;
  const paidActive = subscription?.status === 'active' && !expired;
  const renewalWindowOpen = isSubscriptionRenewalWindowOpen(subscription?.current_period_end);
  const renewalDaysRemaining = subscriptionDaysUntilExpiryIst(subscription?.current_period_end);
  const canStartCheckout = latestPayment?.status === 'pending' || !paidActive || renewalWindowOpen;
  const paidScheduled = trialActive && subscription?.current_period_start && new Date(subscription.current_period_start).getTime() > Date.now();
  const statusLabel = expired ? 'Expired' : paidScheduled ? 'Trial active · paid plan scheduled' : trialActive ? 'Trial active' : paidActive ? 'Active paid' : 'Unavailable';
  const lastAttempt = latestPayment?.last_payment_status?.toLowerCase().replaceAll('_', ' ');
  const checkoutLabel = paidActive && !renewalWindowOpen
    ? renewalDaysRemaining == null ? 'Renewal date unavailable' : `Renewal opens in ${renewalDaysRemaining} day${renewalDaysRemaining === 1 ? '' : 's'}`
    : latestPayment?.status === 'pending'
    ? lastAttempt === 'failed' || lastAttempt === 'user dropped' ? 'Retry pending checkout' : 'Resume pending checkout'
    : trialActive ? 'Subscribe during trial' : expired ? 'Subscribe now' : paidActive ? 'Renew subscription' : 'Pay / renew';

  const startPayment = async () => {
    if (!hostelProfile?.id || submitting) return;
    setSubmitting(true);
    setPaymentNotice('');
    try {
      const payment = await createHostelSubscriptionPayment(hostelProfile.id, crypto.randomUUID());
      if (payment.status === 'paid') {
        setPaymentNotice('This order was already paid and verified.');
        await refresh(); await syncStateWithDb();
      } else if (!payment.paymentSessionId) {
        setPaymentNotice('Payment status is pending confirmation. Refresh status before trying again.');
      } else {
        const checkout = await openCashfreeHostedCheckout(payment.paymentSessionId);
        if (checkout?.error) {
          setPaymentNotice('Checkout was closed or could not continue. No subscription change is assumed; check payment status before retrying.');
        } else if (checkout?.redirect) {
          // Hosted checkout is taking over navigation; activation happens after server verification.
        } else if (checkout?.paymentDetails) {
          const verified = await verifyHostelSubscriptionPayment(payment.cashfreeOrderId);
          setPaymentNotice(verified.status === 'paid'
            ? 'Payment verified and subscription updated.'
            : `Payment status: ${verified.status}. Your subscription was not activated.`);
          await refresh();
          if (verified.status === 'paid') await syncStateWithDb();
        } else {
          setPaymentNotice('Checkout returned without a payment result. Check payment status before retrying.');
        }
      }
    } catch (error: any) {
      toast.error(error?.message || 'Could not start Cashfree checkout');
    } finally { setSubmitting(false); }
  };

  const verifyLatest = async () => {
    const orderId = overview?.latest_payment?.cashfree_order_id;
    if (!orderId) { await refresh(); return; }
    setVerifying(true);
    try {
      const result = await verifyHostelSubscriptionPayment(orderId);
      setPaymentNotice(result.status === 'paid' ? 'Payment verified and subscription updated.' : `Payment status: ${result.status}.`);
      await refresh();
      if (result.status === 'paid') await syncStateWithDb();
    } catch (error: any) { toast.error(error?.message || 'Could not verify payment status'); }
    finally { setVerifying(false); }
  };

  return <div className="mx-auto w-full max-w-4xl p-4 pb-10 sm:p-8">
    <button onClick={() => navigate(-1)} className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-gray-500 hover:text-gray-900"><ArrowLeft className="h-4 w-4"/> Back</button>
    <div className="mb-7 flex items-start gap-4"><div className="rounded-2xl bg-indigo-50 p-3 text-indigo-700"><CreditCard className="h-6 w-6"/></div><div><h1 className="text-xl font-bold text-gray-900 sm:text-2xl">Subscription</h1><p className="mt-1 text-sm text-gray-500">Manage the subscription agreement for {hostelProfile?.hostelName || 'your hostel'}.</p></div></div>
    {loading ? <div className="rounded-2xl border bg-white p-8 text-sm text-gray-500">Loading subscription…</div> : loadError ? <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">Subscription details could not be loaded: {loadError}<button className="ml-2 font-bold underline" onClick={() => void refresh()}>Retry</button></div> : !subscription ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">Your subscription agreement is being configured by Hostelrr. Please contact support. Pricing and checkout will be available when an administrator approves it.</div> : <>
      {paymentNotice && <div role="status" className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">{paymentNotice}</div>}
      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-bold text-gray-900">Current access</h2>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${expired ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{statusLabel}</span>
          </div>
          <div className="mt-6 space-y-4 text-sm">
            {subscription.trial_started_at && <div className="flex items-start gap-3"><CalendarClock className="mt-0.5 h-4 w-4 text-gray-400"/><div><div className="text-xs text-gray-500">Trial started</div><div className="font-semibold text-gray-800">{formatIst(subscription.trial_started_at)}</div></div></div>}
            {subscription.trial_ends_at && <div className="flex items-start gap-3"><Clock3 className="mt-0.5 h-4 w-4 text-gray-400"/><div><div className="text-xs text-gray-500">Trial ends</div><div className="font-semibold text-gray-800">{formatIst(subscription.trial_ends_at)}</div></div></div>}
            {(subscription.current_period_start || subscription.current_period_end) && <div className="flex items-start gap-3"><CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600"/><div><div className="text-xs text-gray-500">Current subscription period</div><div className="font-semibold text-gray-800">{formatIst(subscription.current_period_start)} – {formatIst(subscription.current_period_end)}</div></div></div>}
            <div className="border-t pt-4 text-gray-600">Configured beds: <strong className="text-gray-900">{quoteDetails?.configured_beds ?? overview.bed_count ?? '—'}</strong></div>
            <div className="text-gray-600">Pricing: <strong className="text-gray-900">{agreementPriced ? 'Hostel-specific agreement' : 'Not configured'}</strong></div>
            {agreementPriced && <><div className="text-gray-600">Renewal amount: <strong className="text-gray-900">{formatInr(quoteDetails?.total_inr)}</strong></div><div className="text-gray-600">Billing period: <strong className="text-gray-900">{periodLabel(quoteDetails?.billing_period)}</strong></div></>}
          </div>
          {expired && <div className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Your workspace is read-only until a subscription payment is verified.</div>}
          {trialActive && <div className="mt-5 rounded-xl bg-violet-50 p-4 text-sm text-violet-900">Your trial remains active while you review your agreement. Once Cashfree confirms payment, the trial ends and your paid subscription starts immediately.</div>}
          {!!subscription.effective_amount_inr && <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">Current paid subscription value: <strong>{formatInr(subscription.effective_amount_inr)}</strong>{subscription.billing_period ? ` · ${subscription.billing_period.replaceAll('_', ' ')}` : ''}</div>}
          {paidActive && !renewalWindowOpen && <div className="mt-4 rounded-xl bg-blue-50 p-4 text-sm text-blue-900">Renewal opens during the final 3 days of your subscription, alongside your renewal reminder.</div>}
          <button onClick={() => void refresh()} className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-indigo-700"><RefreshCw className="h-4 w-4"/> Refresh status</button>
        </section>
        <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="font-bold text-gray-900">Subscription payment</h2>
          {isNativeApplication()
            ? <p className="mt-4 rounded-xl bg-gray-50 p-4 text-sm text-gray-600">Subscription checkout is available on the Hostelrr website. Open this account in your browser to pay securely.</p>
            : <>
              {agreementPriced && <div className="mt-4 rounded-xl bg-indigo-50 p-4 text-sm text-indigo-950"><div className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-700">Agreement pricing · {quoteDetails?.configured_beds ?? overview.bed_count} beds · {periodLabel(quoteDetails?.billing_period)}</div><div className="space-y-1">{quoteDetails?.price_per_bed_paise != null && <div className="flex justify-between"><span>Per-bed rate × configured beds</span><strong>{formatPaise(Number(quoteDetails.price_per_bed_paise))} × {quoteDetails.configured_beds}</strong></div>}<div className="flex justify-between"><span>Base subscription</span><strong>{formatPaise(Number(quoteDetails?.base_amount_paise))}</strong></div>{(quoteDetails?.additional_charges || []).map((charge: any, index: number) => <div className="flex justify-between" key={`${charge.name}-${index}`}><span>{charge.name}</span><strong>{formatPaise(Number(charge.amount_paise))}</strong></div>)}<div className="flex justify-between border-t border-indigo-200 pt-1"><span>Subtotal</span><strong>{formatPaise(Number(quoteDetails.subtotal_paise))}</strong></div>{Number(quoteDetails?.discount_amount_paise) > 0 && <div className="flex justify-between text-emerald-800"><span>Discount</span><strong>−{formatPaise(Number(quoteDetails.discount_amount_paise))}</strong></div>}<div className="mt-2 flex justify-between border-t border-indigo-200 pt-2 text-base"><strong>Payable now</strong><strong>{formatPaise(Number(quoteDetails?.total_paise))}</strong></div></div></div>}
              {!quoting && !quote && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{quoteError || 'Subscription pricing is not configured.'}</div>}
            </>}

          {latestPayment && <div className={`mt-4 rounded-xl border p-4 text-sm ${latestPayment.status === 'pending' ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
            <div>Latest order: <strong className="uppercase">{latestPayment.status}</strong>{latestPayment.created_at && <span> · {formatIst(latestPayment.created_at)}</span>}</div>
            {lastAttempt && <div className="mt-1">Last payment attempt: <strong className="capitalize">{lastAttempt}</strong></div>}
            {latestPayment.status === 'pending' && <p className="mt-2">This order can be resumed. A failed attempt does not activate your subscription; checkout retries reuse the pending order and saved price.</p>}
            {latestPayment.status === 'cancelled' && <p className="mt-2">This order was cancelled. You can start a new checkout when an agreement is approved.</p>}
            {latestPayment.status === 'expired' && <p className="mt-2">This order expired. You can start a new checkout when an agreement is approved.</p>}
          </div>}

          {!isNativeApplication() && <div className="mt-5 flex flex-col gap-3">
            {(agreementPriced || latestPayment?.status === 'pending') && <button disabled={!canStartCheckout || submitting || verifying || quoting || (latestPayment?.status !== 'pending' && !agreementPriced)} onClick={() => void startPayment()} className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{submitting ? 'Opening checkout…' : checkoutLabel}</button>}
            {latestPayment?.cashfree_order_id && <button disabled={verifying} onClick={() => void verifyLatest()} className="w-full rounded-xl border px-4 py-3 font-semibold text-gray-700 disabled:opacity-50">{verifying ? 'Checking…' : 'Check payment status'}</button>}
          </div>}
        </section>
      </div>
      {!!overview.payment_history?.length && <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"><h2 className="font-bold text-gray-900">Payment history</h2><div className="mt-4 divide-y">{overview.payment_history.map((item: any) => <div key={`${item.source}-${item.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><div className="font-semibold text-gray-800">Hostel subscription · {item.billing_period?.replaceAll('_', ' ') || item.source.toUpperCase()}</div><div className="text-xs text-gray-500">{formatIst(item.paid_at || item.created_at)}</div></div><div className="text-right"><div className="font-bold text-gray-900">{formatInr(item.amount_inr)}</div><div className="text-xs uppercase text-gray-500">{item.status}</div></div></div>)}</div></section>}
    </>}
  </div>;
}
