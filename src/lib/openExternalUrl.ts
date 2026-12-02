import { AppLauncher } from '@capacitor/app-launcher';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';

export function reserveExternalWindow(): Window | null {
  if (Capacitor.isNativePlatform()) return null;
  const opened = window.open('about:blank', '_blank');
  if (opened) opened.opener = null;
  return opened;
}

export async function openExternalUrl(url: string, preferInstalledApp = false, reservedWindow: Window | null = null) {
  if (Capacitor.isNativePlatform()) {
    try {
      if (preferInstalledApp) {
        const { completed } = await AppLauncher.openUrl({ url });
        if (completed) return;
      } else {
        await Browser.open({ url });
        return;
      }
    } catch {
      // Browser fallback below handles missing URL handlers.
    }

    try {
      await Browser.open({ url });
    } catch {
      window.location.assign(url);
    }
    return;
  }

  if (reservedWindow && !reservedWindow.closed) {
    reservedWindow.location.replace(url);
    return;
  }
  const opened = window.open(url, '_blank');
  if (opened) opened.opener = null;
  else window.location.assign(url);
}
