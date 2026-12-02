import { Capacitor } from '@capacitor/core';
import { supabase } from '../supabaseClient';

const DEVICE_ID_KEY = 'hostelrr_android_push_device_id';
const REGISTERED_KEY = 'hostelrr_android_push_registered';

export function isAndroidPushAvailable() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function getAndroidPushDeviceId() {
  if (!isAndroidPushAvailable()) return null;
  let deviceId = localStorage.getItem(DEVICE_ID_KEY);
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}

export function isAndroidPushRegistered() {
  return isAndroidPushAvailable() && localStorage.getItem(REGISTERED_KEY) === 'true';
}

export async function saveAndroidPushToken(token: string, expectedUserId: string) {
  if (!isAndroidPushAvailable()) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user.id !== expectedUserId) return;
  const deviceId = getAndroidPushDeviceId();
  if (!deviceId) return;

  const { error } = await supabase.functions.invoke('push-devices', {
    body: { action: 'register', token, deviceId },
  });
  if (error) throw error;
  localStorage.setItem(REGISTERED_KEY, 'true');
}

export async function unregisterAndroidPushDevice() {
  if (!isAndroidPushAvailable()) return;
  const deviceId = getAndroidPushDeviceId();
  if (!deviceId) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const { error } = await supabase.functions.invoke('push-devices', {
    body: { action: 'unregister', deviceId },
  });
  if (error) throw error;
  localStorage.removeItem(REGISTERED_KEY);
}
