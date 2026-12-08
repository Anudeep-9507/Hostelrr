import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { androidAuthStorage } from './lib/androidAuthStorage';

// Use the project URL as the base. Supabase JS adds its own /rest/v1 path.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "https://lfgouwvdwxlkirqqlwmt.supabase.co";
export const SUPABASE_PUBLIC_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_4XK3ENhifAMlr8et2XhXDg_8PHaErrq";

// Normalize old deployments that configured the REST endpoint instead of the project URL.
const baseUrl = SUPABASE_URL.replace(/\/rest\/v1\/?$/i, '').replace(/\/$/, '');
export const SUPABASE_BASE_URL = baseUrl;
export const SUPABASE_AUTH_STORAGE_KEY = `sb-${new URL(baseUrl).hostname.split('.')[0]}-auth-token`;

const isAndroidApp = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export const supabase = createClient(baseUrl, SUPABASE_PUBLIC_KEY, {
  auth: {
    storageKey: SUPABASE_AUTH_STORAGE_KEY,
    ...(isAndroidApp ? { storage: androidAuthStorage } : {}),
    persistSession: true,
    autoRefreshToken: true,
  },
});
