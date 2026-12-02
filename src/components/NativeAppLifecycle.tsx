import { useEffect } from 'react';
import { App } from '@capacitor/app';
import { useLocation, useNavigate } from 'react-router-dom';
import { isNativeApplication, OWNER_APP_URL, PUBLIC_WEBSITE_URL } from '../lib/appUrls';
import { openExternalUrl } from '../lib/openExternalUrl';

function closeTopmostOverlay() {
  const hasDismissAction = (element: HTMLElement) => [...element.querySelectorAll('button')].some((button) =>
    /close|cancel|dismiss|back/i.test(`${button.getAttribute('aria-label') || ''} ${button.title} ${button.textContent || ''}`)
    || Boolean(button.querySelector('svg.lucide-x, svg.lucide-arrow-left')),
  );
  const overlays = [...document.querySelectorAll<HTMLElement>('.fixed.inset-0, [aria-modal="true"], [role="dialog"]')]
    .filter((element) => {
      const style = window.getComputedStyle(element);
      const isDialog = element.getAttribute('aria-modal') === 'true' || element.getAttribute('role') === 'dialog';
      return style.display !== 'none' && style.visibility !== 'hidden' && element.getBoundingClientRect().width > 0 && (isDialog || hasDismissAction(element));
    })
    .sort((left, right) => {
      const zDifference = Number(window.getComputedStyle(right).zIndex || 0) - Number(window.getComputedStyle(left).zIndex || 0);
      if (zDifference) return zDifference;
      return right.querySelectorAll('*').length - left.querySelectorAll('*').length;
    });

  const overlay = overlays[0];
  if (!overlay) return false;

  const closeButton = [...overlay.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    /close|cancel|dismiss|back/i.test(`${button.getAttribute('aria-label') || ''} ${button.title}`)
    || Boolean(button.querySelector('svg.lucide-x, svg.lucide-arrow-left')),
  );
  if (closeButton) {
    closeButton.click();
    return true;
  }

  const textButton = [...overlay.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => /^(close|cancel|back|dismiss|done)$/i.test(button.textContent?.trim() || ''));
  if (textButton) {
    textButton.click();
    return true;
  }

  overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  (overlay.querySelector<HTMLElement>('.absolute.inset-0') || overlay).click();
  return true;
}

export default function NativeAppLifecycle() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!isNativeApplication()) return;

    const routeIncomingUrl = (url: string) => {
      let incoming: URL;
      try { incoming = new URL(url); } catch { return; }
      if (![OWNER_APP_URL, PUBLIC_WEBSITE_URL, 'https://www.hostelrr.in'].includes(incoming.origin)) return;
      if (incoming.pathname === '/join' || incoming.pathname.startsWith('/join/')) {
        void openExternalUrl(`${OWNER_APP_URL}${incoming.pathname}${incoming.search}${incoming.hash}`);
        return;
      }
      navigate(`${incoming.pathname}${incoming.search}${incoming.hash}`, { replace: true });
    };

    let active = true;
    void App.getLaunchUrl().then((launch) => {
      if (active && launch?.url) routeIncomingUrl(launch.url);
    });
    const urlListener = App.addListener('appUrlOpen', ({ url }) => routeIncomingUrl(url));
    const stateListener = App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) window.dispatchEvent(new Event('focus'));
    });
    const backListener = App.addListener('backButton', ({ canGoBack }) => {
      if (closeTopmostOverlay()) return;

      const historyIndex = window.history.state?.idx;
      if (typeof historyIndex === 'number' && historyIndex > 0) {
        navigate(-1);
      } else if (location.pathname !== '/dashboard' && location.pathname !== '/login' && location.pathname !== '/signin') {
        navigate('/dashboard', { replace: true });
      } else if (canGoBack) {
        window.history.back();
      } else {
        void App.exitApp();
      }
    });

    return () => {
      active = false;
      void urlListener.then((listener) => listener.remove());
      void stateListener.then((listener) => listener.remove());
      void backListener.then((listener) => listener.remove());
    };
  }, [location.pathname, navigate]);

  return null;
}
