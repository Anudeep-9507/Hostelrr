import { Capacitor } from '@capacitor/core';

export const PUBLIC_WEBSITE_URL = 'https://hostelrr.in';
export const OWNER_APP_URL = 'https://app.hostelrr.in';
export const PUBLIC_JOIN_URL = `${OWNER_APP_URL}/join`;

export function isNativeApplication() {
  return Capacitor.isNativePlatform();
}

export function getPublicJoinUrl(hostelId: string) {
  return `${PUBLIC_JOIN_URL}/${encodeURIComponent(hostelId)}`;
}

export function getPasswordResetRedirectUrl() {
  return `${OWNER_APP_URL}/`;
}
