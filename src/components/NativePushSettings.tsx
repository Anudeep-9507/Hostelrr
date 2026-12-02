import { useEffect, useState } from 'react';
import { BellRing, CheckCircle2, Loader2 } from 'lucide-react';
import { PushNotifications } from '@capacitor/push-notifications';
import { toast } from 'sonner';
import { isAndroidPushAvailable, isAndroidPushRegistered } from '../lib/nativePush';

export default function NativePushSettings() {
  const [busy, setBusy] = useState(false);
  const android = isAndroidPushAvailable();
  const [registered, setRegistered] = useState(isAndroidPushRegistered);
  useEffect(() => {
    if (!android) return;
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail === 'registered') setRegistered(true);
      if (detail === 'failed') setRegistered(false);
    };
    window.addEventListener('hostelrr-push-status', listener);
    return () => window.removeEventListener('hostelrr-push-status', listener);
  }, [android]);

  const enable = async () => {
    setBusy(true);
    try {
      let permission = await PushNotifications.checkPermissions();
      if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
        permission = await PushNotifications.requestPermissions();
      }
      if (permission.receive !== 'granted') {
        toast.error('Allow notifications in your device settings to continue.');
        return;
      }
      await PushNotifications.createChannel({ id: 'hostelrr_updates', name: 'Hostelrr updates', description: 'Important Hostelrr activity', importance: 4 });
      await PushNotifications.register();
      toast.success('Permission enabled. Registering this device securely…');
    } catch {
      toast.error('Push setup is unavailable. Check the app notification configuration.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_60px_-32px_rgba(15,23,42,0.28)]">
      <div className="flex items-start gap-4 border-b border-slate-100 px-5 py-5 sm:px-7">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#155dfc]/10 text-[#155dfc]"><BellRing size={20} /></div>
        <div><p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#155dfc]">Mobile app</p><h2 className="mt-1 text-lg font-extrabold tracking-tight text-slate-900">Push notifications</h2><p className="mt-1 text-sm leading-6 text-slate-500">Receive important Hostelrr updates on this device.</p></div>
      </div>
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7">
        <div className="flex items-start gap-3 text-sm leading-6 text-slate-600">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <p>{android ? (registered ? 'This Android device is registered for push notifications.' : 'Enable permission to register this Android device for push.') : 'Push setup is available in the installed Android app.'} Push delivery also requires Firebase and Supabase server configuration.</p>
        </div>
        <button type="button" disabled={!android || busy} onClick={() => void enable()} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-5 py-3 text-sm font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-45">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />}
          {busy ? 'Enabling…' : registered ? 'Registered' : 'Enable on this device'}
        </button>
      </div>
    </section>
  );
}
