import { useEffect, useRef, useState } from 'react';
import { PushNotifications } from '@capacitor/push-notifications';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useApp } from '../context/AppContext';
import { isAndroidPushAvailable, saveAndroidPushToken } from '../lib/nativePush';
import { BellRing } from 'lucide-react';

export default function NativePushEvents() {
  const navigate = useNavigate();
  const { session, authLoading } = useApp();
  const [permissionPrompt, setPermissionPrompt] = useState(false);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const userId = session?.user?.id as string | undefined;
  const userIdRef = useRef(userId);
  const listenersReadyRef = useRef<Promise<unknown> | null>(null);
  userIdRef.current = userId;

  useEffect(() => {
    if (!isAndroidPushAvailable()) return;
    let mounted = true;
    const seenActivityIds = new Set<string>();
    const listeners = [
      PushNotifications.addListener('registration', async ({ value }) => {
        const activeUserId = userIdRef.current;
        if (!activeUserId) return;
        try {
          await saveAndroidPushToken(value, activeUserId);
          if (mounted) window.dispatchEvent(new CustomEvent('hostelrr-push-status', { detail: 'registered' }));
        } catch (error) {
          console.error('Could not save Android push registration:', error);
          if (mounted) {
            window.dispatchEvent(new CustomEvent('hostelrr-push-status', { detail: 'failed' }));
            toast.error('Push registration could not be saved. Check your connection and try again.');
          }
        }
      }),
      PushNotifications.addListener('registrationError', () => {
        if (mounted) toast.error('This device could not register for push notifications.');
      }),
      PushNotifications.addListener('pushNotificationReceived', (notification) => {
        const activityId = notification.data?.activity_id;
        if (typeof activityId === 'string') {
          if (seenActivityIds.has(activityId)) return;
          seenActivityIds.add(activityId);
        }
        toast(notification.title || 'Hostelrr update', { description: notification.body });
      }),
      PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
        const path = notification.data?.path;
        if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) navigate(path);
      }),
    ];
    const listenersReady = Promise.all(listeners);
    listenersReadyRef.current = listenersReady;
    return () => {
      mounted = false;
      void listenersReady.then((handles) => Promise.all(handles.map((listener) => listener.remove())));
      listenersReadyRef.current = null;
    };
  }, [navigate]);

  useEffect(() => {
    if (!userId || authLoading || !isAndroidPushAvailable()) {
      if (!userId && !authLoading) setPermissionPrompt(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const permission = await PushNotifications.checkPermissions();
        if (cancelled) return;
        if (permission.receive !== 'granted') {
          setPermissionDenied(permission.receive === 'denied');
          setPermissionPrompt(true);
          return;
        }
        setPermissionPrompt(false);
        await PushNotifications.createChannel({
          id: 'hostelrr_updates',
          name: 'Hostelrr updates',
          description: 'Important Hostelrr activity',
          importance: 4,
        });
        await listenersReadyRef.current;
        if (!cancelled) await PushNotifications.register();
      } catch (error) {
        console.warn('Could not refresh Android push registration:', error);
      }
    })();
    return () => { cancelled = true; };
  }, [authLoading, userId]);

  const enableNotifications = async () => {
    setPermissionBusy(true);
    try {
      const permission = await PushNotifications.requestPermissions();
      if (permission.receive !== 'granted') {
        setPermissionDenied(true);
        toast.error('Allow Hostelrr notifications in Android settings to receive alerts.');
        return;
      }
      await PushNotifications.createChannel({
        id: 'hostelrr_updates',
        name: 'Hostelrr updates',
        description: 'Important Hostelrr activity',
        importance: 4,
      });
      await listenersReadyRef.current;
      await PushNotifications.register();
      setPermissionPrompt(false);
    } catch (error) {
      console.warn('Could not enable Android push notifications:', error);
      toast.error('Notifications could not be enabled. Try again from Settings.');
    } finally {
      setPermissionBusy(false);
    }
  };

  return permissionPrompt ? (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/45 p-3 backdrop-blur-[2px] sm:items-center" role="presentation">
      <section className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="push-permission-title">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600"><BellRing size={22} /></div>
        <h2 id="push-permission-title" className="mt-4 text-lg font-bold text-slate-900">Stay up to date</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Get timely alerts for payments, resident updates, and new join requests.
          {permissionDenied && ' Notifications are currently blocked. Allow them in Android settings to receive updates.'}
        </p>
        <div className="mt-6 flex gap-3">
          <button type="button" onClick={() => setPermissionPrompt(false)} className="min-h-11 flex-1 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600">Not now</button>
          <button type="button" disabled={permissionBusy} onClick={() => void enableNotifications()} className="min-h-11 flex-1 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-50">
            {permissionBusy ? 'Enabling…' : permissionDenied ? 'Try again' : 'Enable alerts'}
          </button>
        </div>
      </section>
    </div>
  ) : null;
}
