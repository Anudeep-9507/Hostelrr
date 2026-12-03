type CashfreeCheckoutResult = {
  error?: { message?: string };
  redirect?: boolean;
  paymentDetails?: Record<string, unknown>;
};

type CashfreeInstance = {
  checkout(options: { paymentSessionId: string; redirectTarget: '_self' }): Promise<CashfreeCheckoutResult>;
};

export type CashfreeSdkMode = 'sandbox' | 'production';

export function resolveCashfreeSdkMode(configuredMode: unknown): CashfreeSdkMode {
  if (configuredMode !== 'sandbox' && configuredMode !== 'production') {
    throw new Error('Cashfree checkout environment is not configured.');
  }
  return configuredMode;
}

export function assertCashfreeEnvironmentMatch(frontendMode: unknown, backendMode: unknown) {
  if (resolveCashfreeSdkMode(frontendMode) !== resolveCashfreeSdkMode(backendMode)) {
    throw new Error('Cashfree checkout and payment server environments do not match.');
  }
}

declare global {
  interface Window {
    Cashfree?: (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance;
  }
}

let sdkLoad: Promise<void> | null = null;
let cashfreeInstance: CashfreeInstance | null = null;

async function loadCashfreeSdk() {
  if (window.Cashfree) return;
  if (!sdkLoad) {
    sdkLoad = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-cashfree-sdk="v3"]');
      const script = existing || document.createElement('script');
      const fail = () => reject(new Error('Cashfree checkout could not be loaded. Check your connection and retry.'));
      script.addEventListener('load', () => window.Cashfree ? resolve() : fail(), { once: true });
      script.addEventListener('error', fail, { once: true });
      if (!existing) {
        script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
        script.async = true;
        script.dataset.cashfreeSdk = 'v3';
        document.head.appendChild(script);
      }
    }).catch(error => {
      sdkLoad = null;
      throw error;
    });
  }
  await sdkLoad;
}

export async function openCashfreeHostedCheckout(paymentSessionId: string, backendEnvironment: unknown) {
  const mode = resolveCashfreeSdkMode(import.meta.env.VITE_CASHFREE_ENV);
  assertCashfreeEnvironmentMatch(mode, backendEnvironment);
  await loadCashfreeSdk();
  if (!window.Cashfree) throw new Error('Cashfree checkout is unavailable.');
  cashfreeInstance ??= window.Cashfree({ mode });
  const result = await cashfreeInstance.checkout({ paymentSessionId, redirectTarget: '_self' });
  return result;
}
