import React from 'react';
import { Capacitor } from '@capacitor/core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CalendarClock, CheckCircle2, Clock3, CreditCard, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { CFPaymentGateway } from 'capacitor-plugin-cashfree-pg';
import { CFEnvironment, CFSession, CFUPIIntentCheckoutPayment, CFIntentThemeBuilder } from 'cashfree-pg-api-contract';
import { useApp } from '../context/AppContext';
import { formatDate } from '../lib/utils';
import {
  getHostelSubscription, quoteHostelSubscriptionPrice, getHostelManualSubscriptionDue,
  createHostelSubscriptionPayment, verifyHostelSubscriptionPayment,
} from '../lib/supabaseAPI';
import { openCashfreeHostedCheckout } from '../lib/cashfreeCheckout';
import { isSubscriptionRenewalWindowOpen, SUBSCRIPTION_BILLING_PERIODS, subscriptionDaysUntilExpiryIst } from '../lib/subscriptionPricing';
import { assertCashfreeEnvironmentMatch, resolveCashfreeSdkMode } from '../lib/cashfreeCheckout';

const formatIst = (value?: string | null) => value
  ? `${formatDate(value)} ${new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(value))} IST`
  : '—';
const formatSubscriptionDate = (value?: string | null) => value
  ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(value))
  : '—';
const formatInr = (value?: number | null) => value == null ? 'Not configured' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const formatPaise = (value?: number | null) => value == null ? 'Not configured' : formatInr(value / 100);
const periodLabel = (value?: string | null) => SUBSCRIPTION_BILLING_PERIODS.find(item => item.id === value)?.label || 'Period not configured';

export default function Subscription() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const { hostelProfile, syncStateWithDb } = useApp();
  const [overview, setOverview] = React.useState<any>(null);
  const [manualDue, setManualDue] = React.useState<any>(null);
  const [quote, setQuote] = React.useState<any>(null);
  const [quoteError, setQuoteError] = React.useState('');
  const [loadError, setLoadError] = React.useState('');
  const [quoting, setQuoting] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [preparedPayment, setPreparedPayment] = React.useState<any>(null);
  const [verifying, setVerifying] = React.useState(false);
  const [paymentNotice, setPaymentNotice] = React.useState('');
  const latestPayment = overview?.latest_payment;
  const pendingSnapshot = latestPayment?.status === 'pending' ? latestPayment.pricing : null;

  const refresh = React.useCallback(async (showLoading = true) => {
    if (!hostelProfile?.id) return null;
    if (showLoading) setLoading(true);
    try {
      const subscriptionData = await getHostelSubscription(hostelProfile.id);
      setOverview(subscriptionData);
      const manualDueData = await getHostelManualSubscriptionDue(hostelProfile.id).catch(() => null);
      setManualDue(manualDueData);
      setLoadError('');
      return subscriptionData;
    }
    catch (error: any) { setLoadError(error?.message || 'Could not load subscription details'); return null; }
    finally { if (showLoading) setLoading(false); }
  }, [hostelProfile?.id]);

  React.useEffect(() => {
    if (!hostelProfile?.id) { setQuote(null); return; }
    let current = true;
    setQuoting(true);
    setQuoteError('');
    void (async () => {
      if (overview?.subscription?.billing_period === 'lifetime' || latestPayment?.source === 'lifetime') {
        if (current) setQuote(null);
        return;
      }
      if (pendingSnapshot) {
        if (current) setQuote(pendingSnapshot);
        const due = await getHostelManualSubscriptionDue(hostelProfile.id);
        if (current) setManualDue(due);
        return;
      }
      const agreementQuote = await quoteHostelSubscriptionPrice(hostelProfile.id);
      if (current) setQuote(agreementQuote);
      const due = await getHostelManualSubscriptionDue(hostelProfile.id);
      if (current) {
        setManualDue(due);
        if (agreementQuote?.payment_method === 'manual_upi') await refresh(false);
      }
    })().catch((error: any) => {
      if (current) { setQuote(null); setQuoteError(error?.message || 'Could not calculate this price.'); }
    })
      .finally(() => { if (current) setQuoting(false); });
    return () => { current = false; };
  }, [hostelProfile?.id, pendingSnapshot, latestPayment?.id, latestPayment?.source, overview?.subscription?.billing_period, refresh]);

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
  const quoteDetails = preparedPayment?.pricing || quote?.snapshot || quote;
  const agreementPriced = Boolean(quoteDetails?.agreement_revision_id);
  const expired = Boolean(overview && !overview.writable);
  const hasCurrentPaidPeriod = Boolean(subscription?.current_period_start && subscription?.current_period_end
    && new Date(subscription.current_period_start).getTime() <= Date.now()
    && new Date(subscription.current_period_end).getTime() > Date.now());
  const paidActive = !['suspended', 'cancelled'].includes(subscription?.status)
    && (subscription?.status === 'active' || (subscription?.status === 'trialing' && hasCurrentPaidPeriod)) && !expired;
  const trialActive = subscription?.status === 'trialing' && !paidActive && !expired;
  const lifetimePlan = subscription?.billing_period === 'lifetime' || latestPayment?.source === 'lifetime';
  const lifetimeActive = paidActive && lifetimePlan;
  const paidPeriodStartsInFuture = subscription?.status === 'active'
    && subscription.current_period_start
    && new Date(subscription.current_period_start).getTime() > Date.now()
    && subscription.current_period_end
    && new Date(subscription.current_period_end).getTime() > Date.now();
  const renewalWindowOpen = isSubscriptionRenewalWindowOpen(subscription?.current_period_end);
  const renewalDaysRemaining = subscriptionDaysUntilExpiryIst(subscription?.current_period_end);
  const canStartCheckout = latestPayment?.status === 'pending' || !paidActive || renewalWindowOpen;
  const paidScheduled = trialActive && subscription?.current_period_start && new Date(subscription.current_period_start).getTime() > Date.now();
  const statusLabel = paidPeriodStartsInFuture ? `Scheduled · ${formatSubscriptionDate(subscription.current_period_start)}`
    : subscription?.status === 'suspended' ? 'Suspended'
    : subscription?.status === 'cancelled' ? 'Cancelled'
    : expired ? 'Expired'
    : lifetimeActive ? 'Lifetime access'
    : paidScheduled ? 'Trial active · paid plan scheduled'
    : trialActive ? 'Trial active'
    : paidActive ? 'Active paid'
    : 'Unavailable';
  const lastAttempt = latestPayment?.last_payment_status?.toLowerCase().replaceAll('_', ' ');
  const checkoutLabel = paidActive && !renewalWindowOpen
    ? renewalDaysRemaining == null ? 'Renewal date unavailable' : `Renewal opens in ${renewalDaysRemaining} day${renewalDaysRemaining === 1 ? '' : 's'}`
    : latestPayment?.status === 'pending'
    ? lastAttempt === 'failed' || lastAttempt === 'user dropped' ? 'Retry pending checkout' : 'Resume pending checkout'
    : trialActive ? 'Subscribe during trial' : expired ? 'Subscribe now' : paidActive ? 'Renew subscription' : 'Pay / renew';

  const startPayment = async () => {
    if (!hostelProfile?.id || submitting) return;
    setSubmitting(true);
    setPaymentNotice('Checking current subscription status…');
    try {
      const currentOverview = await refresh(false);
      if (!currentOverview) return;
      const currentSubscription = currentOverview.subscription;
      const hasPendingOrder = currentOverview.latest_payment?.status === 'pending';
      if (currentOverview.writable === true && currentSubscription?.status === 'active'
        && !isSubscriptionRenewalWindowOpen(currentSubscription.current_period_end) && !hasPendingOrder) {
        setPaymentNotice('Your subscription is current. Renewal opens during its final 3 days.');
        return;
      }
      setPaymentNotice('');
      const payment = await createHostelSubscriptionPayment(hostelProfile.id, crypto.randomUUID());
      if (payment.status === 'paid') {
        setPreparedPayment(null);
        setPaymentNotice('This order was already paid and verified.');
        await refresh(); await syncStateWithDb();
      } else if (!payment.paymentSessionId) {
        setPaymentNotice('Payment status is pending confirmation. Refresh status before trying again.');
      } else {
        setPreparedPayment(payment);
        setPaymentNotice('Review the final order amount below. Continue to Cashfree when it matches your expectations.');
      }
    } catch (error: any) {
      toast.error(error?.message || 'Could not start Cashfree checkout');
    } finally { setSubmitting(false); }
  };

  const continueToCheckout = async () => {
    if (!preparedPayment?.paymentSessionId || submitting) return;
    setSubmitting(true);
    try {
      if (Capacitor.getPlatform() === 'android') {
        const mode = resolveCashfreeSdkMode(import.meta.env.VITE_CASHFREE_ENV);
        assertCashfreeEnvironmentMatch(mode, preparedPayment.cashfreeEnvironment);
        const session = new CFSession(
          preparedPayment.paymentSessionId,
          preparedPayment.cashfreeOrderId,
          mode === 'sandbox' ? CFEnvironment.SANDBOX : CFEnvironment.PRODUCTION,
        );
        const payment = new CFUPIIntentCheckoutPayment(session, new CFIntentThemeBuilder()
          .setBackgroundColor('#ffffff')
          .setPrimaryTextColor('#111827')
          .build());
        payment.version = '2026-01-01';
        let checkout: Awaited<ReturnType<typeof CFPaymentGateway.doUPIPayment>> | null = null;
        let checkoutError: unknown;
        try {
          checkout = await CFPaymentGateway.doUPIPayment(payment);
        } catch (error) {
          // A native SDK/bridge error can happen after the payment app returns. Check the order anyway.
          checkoutError = error;
        }

        // SDK callbacks only indicate that checkout returned. The server remains authoritative.
        let verified: Awaited<ReturnType<typeof verifyHostelSubscriptionPayment>>;
        try {
          verified = await verifyHostelSubscriptionPayment(preparedPayment.cashfreeOrderId);
        } catch {
          setPaymentNotice(checkoutError
            ? 'Checkout could not confirm the payment. Check payment status before retrying.'
            : 'Payment status is still being confirmed. Check payment status before retrying.');
          await refresh();
          return;
        }
        setPaymentNotice(verified.status === 'paid'
          ? 'Payment verified and subscription updated.'
          : checkout?.error || checkoutError
            ? 'Payment was not confirmed. You can retry this order or check its status.'
            : `Payment status: ${verified.status}. Your subscription was not activated.`);
        if (verified.status === 'paid') {
          setPreparedPayment(null);
          await syncStateWithDb();
        }
        await refresh();
        return;
      }

      const checkout = await openCashfreeHostedCheckout(preparedPayment.paymentSessionId, preparedPayment.cashfreeEnvironment);
      if (checkout?.error) {
        setPaymentNotice('Checkout was closed or could not continue. No subscription change is assumed; check payment status before retrying.');
        setPreparedPayment(null);
      } else if (checkout?.redirect) {
        // Hosted checkout is taking over navigation; activation happens after server verification.
      } else if (checkout?.paymentDetails) {
        const verified = await verifyHostelSubscriptionPayment(preparedPayment.cashfreeOrderId);
        setPaymentNotice(verified.status === 'paid'
          ? 'Payment verified and subscription updated.'
          : `Payment status: ${verified.status}. Your subscription was not activated.`);
        setPreparedPayment(null);
        await refresh();
        if (verified.status === 'paid') await syncStateWithDb();
      } else {
        setPaymentNotice('Checkout returned without a payment result. Check payment status before retrying.');
      }
    } catch (error: any) {
      toast.error(error?.message || 'Could not open Cashfree checkout');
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
    {loading ? <div className="rounded-2xl border bg-white p-8 text-sm text-gray-500">Loading subscription…</div> : loadError ? <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">Subscription details could not be loaded: {loadError}<button className="ml-2 font-bold underline" onClick={() => void refresh()}>Retry</button></div> : !subscription ? latestPayment?.source === 'lifetime' ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-sm text-emerald-900">Lifetime subscription payment recorded.</div> : <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">Your subscription agreement is being configured by Hostelrr. Please contact support. Pricing and checkout will be available when an administrator approves it.</div> : <>
      {paymentNotice && <div role="status" className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">{paymentNotice}</div>}
      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-bold text-gray-900">Current access</h2>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${expired ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{statusLabel}</span>
          </div>
          <div className="mt-6 space-y-4 text-sm">
            {trialActive && subscription.trial_started_at && <div className="flex items-start gap-3"><CalendarClock className="mt-0.5 h-4 w-4 text-gray-400"/><div><div className="text-xs text-gray-500">Trial started</div><div className="font-semibold text-gray-800">{formatIst(subscription.trial_started_at)}</div></div></div>}
            {trialActive && subscription.trial_ends_at && <div className="flex items-start gap-3"><Clock3 className="mt-0.5 h-4 w-4 text-gray-400"/><div><div className="text-xs text-gray-500">Trial ends</div><div className="font-semibold text-gray-800">{formatIst(subscription.trial_ends_at)}</div></div></div>}
            {(lifetimeActive || subscription.current_period_start || subscription.current_period_end) && <div className="flex items-start gap-3"><CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600"/><div><div className="text-xs text-gray-500">Access period</div><div className="font-semibold text-gray-800">{lifetimeActive ? 'Lifetime access' : `${formatSubscriptionDate(subscription.current_period_start)} – ${formatSubscriptionDate(subscription.current_period_end)}`}</div></div></div>}
            <div className="border-t pt-4 text-gray-600">Configured beds: <strong className="text-gray-900">{quoteDetails?.configured_beds ?? overview.bed_count ?? '—'}</strong></div>
            {!lifetimePlan && <div className="text-gray-600">Pricing: <strong className="text-gray-900">{agreementPriced ? 'Hostel-specific agreement' : 'Not configured'}</strong></div>}
            {lifetimePlan ? <div className="text-gray-600">Subscription type: <strong className="text-gray-900">One-time lifetime payment</strong></div>
              : agreementPriced && <><div className="text-gray-600">All-inclusive renewal price: <strong className="text-gray-900">{formatPaise(Number(quoteDetails?.all_inclusive_subscription_amount_paise ?? quoteDetails?.checkout_total_paise ?? quoteDetails?.total_paise))}</strong></div><div className="text-gray-600">Billing period: <strong className="text-gray-900">{periodLabel(quoteDetails?.billing_period)}</strong></div></>}
          </div>
          {expired && <div className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{paidPeriodStartsInFuture
            ? `Your paid subscription is scheduled to start on ${formatSubscriptionDate(subscription.current_period_start)}. Your workspace stays read-only until then.`
            : 'Your workspace is read-only until a subscription payment is verified.'}</div>}
          {trialActive && <div className="mt-5 rounded-xl bg-violet-50 p-4 text-sm text-violet-900">Your trial remains active until {formatIst(subscription.trial_ends_at)}. No payment is taken automatically. To continue after the trial, choose a subscription and complete checkout; your workspace becomes read-only at trial end unless paid access has started.</div>}
          {!!subscription.effective_amount_inr && <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">{lifetimeActive ? 'One-time lifetime payment recorded:' : 'Current paid subscription value:'} <strong>{formatInr(subscription.effective_amount_inr)}</strong>{subscription.billing_period && !lifetimeActive ? ` · ${subscription.billing_period.replaceAll('_', ' ')}` : ''}</div>}
          {paidActive && !lifetimeActive && !renewalWindowOpen && <div className="mt-4 rounded-xl bg-blue-50 p-4 text-sm text-blue-900">Renewal opens during the final 3 days of your subscription, alongside your renewal reminder.</div>}
          <button onClick={() => void refresh()} className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-indigo-700"><RefreshCw className="h-4 w-4"/> Refresh status</button>
        </section>
        <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="font-bold text-gray-900">Subscription payment</h2>
          {Capacitor.getPlatform() === 'ios'
            ? <p className="mt-4 rounded-xl bg-gray-50 p-4 text-sm text-gray-600">Subscription checkout is available on the Hostelrr website.</p>
            : <>
              {agreementPriced && !lifetimeActive && <div className="mt-4 rounded-xl bg-indigo-50 p-4 text-sm text-indigo-950"><div className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-700">Subscription price · {quoteDetails?.configured_beds ?? overview.bed_count} beds · {periodLabel(quoteDetails?.billing_period)}</div><OwnerPricingBreakdown pricing={quoteDetails} totalAmountInr={preparedPayment?.amountInr}/></div>}
              {!lifetimePlan && !quoting && !quote && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{quoteError || 'Subscription pricing is not configured.'}</div>}
            </>}

          {latestPayment && <div className={`mt-4 rounded-xl border p-4 text-sm ${latestPayment.status === 'pending' ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
            <div>{latestPayment.source === 'lifetime' || latestPayment.source === 'manual_upi' ? 'Latest payment:' : 'Latest order:'} <strong className="uppercase">{latestPayment.source === 'lifetime' ? 'MANUAL LIFETIME' : latestPayment.source === 'manual_upi' ? 'MANUAL UPI' : latestPayment.status}</strong>{latestPayment.created_at && <span> · {formatIst(latestPayment.created_at)}</span>}</div>
            {latestPayment.source !== 'lifetime' && lastAttempt && <div className="mt-1">Last payment attempt: <strong className="capitalize">{lastAttempt}</strong></div>}
            {latestPayment.status === 'pending' && <p className="mt-2">This order can be resumed. A failed attempt does not activate your subscription; checkout retries reuse the pending order and saved price.</p>}
            {latestPayment.status === 'cancelled' && <p className="mt-2">This order was cancelled. You can start a new checkout when an agreement is approved.</p>}
            {latestPayment.status === 'expired' && <p className="mt-2">This order expired. You can start a new checkout when an agreement is approved.</p>}
          </div>}

          {quoteDetails?.payment_method !== 'manual_upi' && manualDue && manualDue.status !== 'paid' && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">A previous Manual UPI balance of <strong>{formatPaise(Number(manualDue.amount_due_paise)-Number(manualDue.amount_received_paise))}</strong> is still pending. New Cashfree renewals are disabled until it is settled. Any already-pending Cashfree order can still be resumed.</div>}
          {(quoteDetails?.payment_method === 'manual_upi' || manualDue) && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950"><strong>Manual UPI balance</strong><p className="mt-1">This is a Manual UPI subscription balance. You can pay in instalments; Hostelrr tracks the amount received and the remaining balance.</p>{manualDue ? <div className="mt-3 space-y-1"><div>Total due: <strong>{formatPaise(Number(manualDue.amount_due_paise))}</strong></div><div>Received: <strong>{formatPaise(Number(manualDue.amount_received_paise))}</strong></div><div>Remaining: <strong>{formatPaise(Number(manualDue.amount_due_paise)-Number(manualDue.amount_received_paise))}</strong></div><div className="text-xs uppercase">Status: {String(manualDue.status).replaceAll('_',' ')}</div>{(manualDue.payments||[]).map((payment:any)=><div key={payment.id} className="flex justify-between text-xs text-emerald-900"><span>{formatIst(payment.created_at)}</span><strong>{formatPaise(Number(payment.amount_paise))}</strong></div>)}</div> : <p className="mt-2 text-xs">Your next manual payment amount will appear here when the payment window opens. Please contact Hostelrr to arrange the UPI transfer.</p>}</div>}
          {(quoteDetails?.payment_method !== 'manual_upi' || latestPayment?.status === 'pending') && ((!manualDue || manualDue.status === 'paid') || latestPayment?.status === 'pending') && Capacitor.getPlatform() !== 'ios' && <div className="mt-5 flex flex-col gap-3">
            {lifetimeActive ? null
              : !preparedPayment && (agreementPriced || latestPayment?.status === 'pending') && <button disabled={!canStartCheckout || submitting || verifying || quoting || (latestPayment?.status !== 'pending' && !agreementPriced)} onClick={() => void startPayment()} className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{submitting ? 'Preparing checkout…' : checkoutLabel}</button>}
            {preparedPayment && <><div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-950">Cashfree order amount reserved by the server: <strong>{formatInr(preparedPayment.amountInr)}</strong>.</div><button disabled={submitting || verifying} onClick={() => void continueToCheckout()} className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{submitting ? 'Opening Cashfree…' : `${Capacitor.getPlatform() === 'android' ? 'Pay with UPI' : 'Continue to Cashfree'} · ${formatInr(preparedPayment.amountInr)}`}</button><button disabled={submitting} onClick={() => { setPreparedPayment(null); setPaymentNotice('Checkout order remains pending and can be resumed later.'); }} className="w-full rounded-xl border px-4 py-3 font-semibold text-gray-700 disabled:opacity-50">Review later</button></>}
            {!lifetimeActive && latestPayment?.cashfree_order_id && <button disabled={verifying} onClick={() => void verifyLatest()} className="w-full rounded-xl border px-4 py-3 font-semibold text-gray-700 disabled:opacity-50">{verifying ? 'Checking…' : 'Check payment status'}</button>}
          </div>}
        </section>
      </div>
      {!!overview.payment_history?.length && <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"><h2 className="font-bold text-gray-900">Payment history</h2><div className="mt-4 divide-y">{overview.payment_history.map((item: any) => <div key={`${item.source}-${item.id}`} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"><div><div className="font-semibold text-gray-800">{item.source === 'lifetime' ? 'One-time lifetime subscription' : `Hostel subscription · ${item.billing_period?.replaceAll('_', ' ') || item.source.toUpperCase()}${item.source === 'manual_upi' ? ' · Manual UPI' : ''}`}</div><div className="text-xs text-gray-500">{formatIst(item.paid_at || item.created_at)}</div>{item.pricing && <details className="mt-2 text-xs text-gray-600"><summary className="cursor-pointer font-semibold text-indigo-700">View price details</summary><div className="mt-2"><OwnerPricingBreakdown pricing={item.pricing} totalAmountInr={item.amount_inr} compact/></div></details>}</div><div className="text-right"><div className="font-bold text-gray-900">{formatInr(item.amount_inr)}</div><div className="text-xs uppercase text-gray-500">{item.status}</div></div></div>)}</div></section>}
    </>}
  </div>;
}

function OwnerPricingBreakdown({ pricing, totalAmountInr, compact = false }: { pricing: any; totalAmountInr?: number; compact?: boolean }) {
  if (!pricing) return null;
  const charges = Array.isArray(pricing.additional_charges) ? pricing.additional_charges : [];
  const processingCost = pricing.payment_processing_charge_paise ?? pricing.included_processing_cost_paise;
  const checkoutTotal = pricing.checkout_total_paise ?? pricing.all_inclusive_subscription_amount_paise;
  return <div className={`space-y-1 ${compact ? 'text-xs text-gray-600' : 'text-sm'}`}>
    {pricing.base_amount_paise != null && <div className="flex justify-between gap-4"><span>Base subscription</span><span>{formatPaise(Number(pricing.base_amount_paise))}</span></div>}
    {charges.map((charge: any, index: number) => <div key={`${charge.name}-${index}`} className="flex justify-between gap-4"><span>{charge.name || 'Additional agreement charge'}</span><span>{formatPaise(Number(charge.amount_paise))}</span></div>)}
    {pricing.discount_amount_paise != null && Number(pricing.discount_amount_paise) > 0 && <div className="flex justify-between gap-4 text-emerald-800"><span>Discount{pricing.discount_type === 'percentage' && pricing.discount_percentage != null ? ` (${Number(pricing.discount_percentage)}%)` : ''}</span><span>−{formatPaise(Number(pricing.discount_amount_paise))}</span></div>}
    {pricing.total_paise != null && <div className="flex justify-between gap-4 font-semibold"><span>Subscription amount after discount</span><span>{formatPaise(Number(pricing.total_paise))}</span></div>}
    {pricing.payment_method !== 'manual_upi' && processingCost != null && <div className="flex justify-between gap-4 border-t border-indigo-200 pt-1"><span className="inline-flex items-center gap-1">Payment processing fee <InfoTooltip text="Payment processing fee is included in this total" /></span><span>{formatPaise(Number(processingCost))}</span></div>}
    <div className="flex justify-between gap-4 border-t border-indigo-200 pt-1 font-bold"><span>{pricing.payment_method === 'manual_upi' ? 'Manual UPI amount' : 'All-inclusive total payable'}</span><span>{totalAmountInr != null ? formatInr(totalAmountInr) : formatPaise(Number(checkoutTotal))}</span></div>
  </div>;
}

function InfoTooltip({ text }: { text: string }) {
  const [isOpen, setIsOpen] = React.useState(false);
  const tooltipId = React.useId();

  return <span className="group relative inline-flex">
    <button
      type="button"
      aria-label="More information about payment processing costs"
      aria-describedby={tooltipId}
      aria-expanded={isOpen}
      onClick={() => setIsOpen(open => !open)}
      onBlur={() => setIsOpen(false)}
      onKeyDown={event => {
        if (event.key === 'Escape') setIsOpen(false);
      }}
      className="rounded-full text-gray-500 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
    >
      ⓘ
    </button>
    <span
      id={tooltipId}
      role="tooltip"
      className={`absolute bottom-full left-1/2 z-20 mb-2 w-64 -translate-x-1/2 rounded-lg bg-gray-900 px-3 py-2 text-left text-xs font-medium leading-5 text-white shadow-lg transition-opacity ${isOpen ? 'visible opacity-100' : 'invisible opacity-0 group-hover:visible group-hover:opacity-100'}`}
    >
      {text}
    </span>
  </span>;
}
