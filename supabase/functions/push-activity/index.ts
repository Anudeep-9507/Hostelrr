import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-push-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});
const encoder = new TextEncoder();

function matchesSecret(received: string, expected: string) {
  const left = encoder.encode(received);
  const right = encoder.encode(expected);
  let mismatch = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index++) mismatch |= (left[index] || 0) ^ (right[index] || 0);
  return mismatch === 0;
}

function base64Url(value: string | Uint8Array) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function createFcmAccessToken(account: { client_email: string; private_key: string; token_uri?: string }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(JSON.stringify({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: account.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claims}`;
  const privateKeyDer = atob(account.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s/g, ''));
  const privateKey = Uint8Array.from(privateKeyDer, (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'pkcs8', privateKey.buffer as ArrayBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned)));
  const assertion = `${unsigned}.${base64Url(signature)}`;
  const tokenResponse = await fetch(account.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const tokenBody = await tokenResponse.json();
  if (!tokenResponse.ok || typeof tokenBody.access_token !== 'string') {
    throw new Error('Google OAuth token request failed');
  }
  return tokenBody.access_token as string;
}

function activityPath(entityType: unknown) {
  switch (entityType) {
    case 'resident': return '/residents';
    case 'payment': return '/payments';
    case 'room': return '/rooms';
    case 'note': return '/notes';
    case 'join_request': return '/dashboard';
    default: return '/dashboard';
  }
}

function cleanDetail(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
}

function formatAmount(value: unknown) {
  if (value == null || value === '') return '';
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(amount)}`
    : '';
}

function formatActivity(action: unknown, metadataValue: unknown) {
  const metadata = metadataValue && typeof metadataValue === 'object'
    ? metadataValue as Record<string, unknown>
    : {};
  const name = cleanDetail(metadata.resident_name || metadata.name);
  const amount = formatAmount(metadata.amount);
  const method = cleanDetail(metadata.method).toUpperCase();
  let title = 'Hostel activity';
  let details: string[] = [];

  switch (action) {
    case 'payment_recorded':
      title = 'Payment recorded';
      details = [amount, name && `From ${name}`, method].filter(Boolean);
      break;
    case 'deposit_paid':
      title = 'Security deposit received';
      details = [amount, name && `From ${name}`].filter(Boolean);
      break;
    case 'resident_added':
      title = 'New resident added';
      details = [name];
      break;
    case 'bed_reserved':
      title = 'Bed reserved';
      details = [name && `For ${name}`];
      break;
    case 'join_request_submitted':
      title = 'New join request';
      details = [name && `From ${name}`, cleanDetail(metadata.preferred_room), cleanDetail(metadata.preferred_sharing)].filter(Boolean);
      break;
    case 'join_request_approved':
      title = 'Join request approved';
      details = [name];
      break;
    case 'join_request_rejected':
      title = 'Join request declined';
      break;
    case 'resident_vacated':
      title = 'Resident vacated';
      details = [name];
      break;
    case 'resident_moved_bed':
      title = 'Resident moved beds';
      details = [name];
      break;
    case 'resident_confirmed_move_in':
      title = 'Move-in confirmed';
      details = [name];
      break;
    case 'resident_archived':
      title = 'Resident record archived';
      details = [name];
      break;
    case 'resident_restored':
      title = 'Resident record restored';
      details = [name];
      break;
    default: {
      const words = cleanDetail(action).replace(/[_-]+/g, ' ');
      title = words ? words.replace(/\b\w/g, (letter) => letter.toUpperCase()) : title;
      details = [amount, name, method].filter(Boolean);
    }
  }

  const body = details.filter(Boolean).join(' · ') || 'Tap to view activity details';
  return { title: title.slice(0, 60), body: body.slice(0, 160) };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const webhookSecret = Deno.env.get('PUSH_WEBHOOK_SECRET');
  const receivedSecret = request.headers.get('x-push-webhook-secret') || '';
  if (!webhookSecret || !matchesSecret(receivedSecret, webhookSecret)) return json({ error: 'Unauthorized' }, 401);

  const serviceUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceUrl || !serviceKey) return json({ error: 'Push sender is not configured' }, 500);

  let payload: { record?: { id?: unknown } };
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Invalid webhook payload' }, 400);
  }
  const activityId = payload.record?.id;
  if (typeof activityId !== 'string' || !/^[0-9a-f-]{36}$/i.test(activityId)) {
    return json({ error: 'Activity record is missing' }, 400);
  }

  const admin = createClient(serviceUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: activity, error: activityError } = await admin.from('activity_logs')
    .select('id,hostel_id,action,entity_type,metadata')
    .eq('id', activityId)
    .maybeSingle();
  if (activityError) return json({ error: 'Could not load activity' }, 500);
  if (!activity) return json({ error: 'Activity record not found' }, 404);

  // Claim one delivery record per existing in-app activity. Duplicate webhooks
  // return without sending another notification.
  const { error: claimError } = await admin.from('push_deliveries').insert({ activity_id: activity.id, status: 'processing' });
  if (claimError?.code === '23505') {
    // Allow webhook retries after a failed send, while atomically ensuring only
    // one retry owns the activity at a time.
    const { data: retryClaim, error: retryError } = await admin.from('push_deliveries')
      .update({
        status: 'processing',
        attempted_at: new Date().toISOString(),
        completed_at: null,
        sent_count: 0,
        failure_count: 0,
      })
      .eq('activity_id', activity.id)
      .eq('status', 'failed')
      .select('activity_id')
      .maybeSingle();
    if (retryError) return json({ error: 'Could not retry activity delivery' }, 500);
    if (!retryClaim) return json({ ok: true, duplicate: true });
  } else if (claimError) {
    return json({ error: 'Could not claim activity delivery' }, 500);
  }

  const finish = async (status: string, sentCount = 0, failureCount = 0) => {
    await admin.from('push_deliveries').update({
      status,
      sent_count: sentCount,
      failure_count: failureCount,
      completed_at: new Date().toISOString(),
    }).eq('activity_id', activity.id);
  };

  const { data: hostel, error: hostelError } = await admin.from('hostels')
    .select('user_id')
    .eq('id', activity.hostel_id)
    .maybeSingle();
  if (hostelError || !hostel?.user_id) {
    await finish('skipped');
    return json({ ok: true, skipped: 'No owner account' });
  }

  const { data: devices, error: devicesError } = await admin.from('push_devices')
    .select('id,token')
    .eq('user_id', hostel.user_id)
    .eq('platform', 'android')
    .eq('is_active', true);
  if (devicesError) {
    await finish('failed');
    return json({ error: 'Could not load Android devices' }, 500);
  }
  if (!devices?.length) {
    await finish('skipped');
    return json({ ok: true, skipped: 'No active Android devices' });
  }

  let account: { client_email: string; private_key: string; token_uri?: string; project_id: string };
  try {
    account = JSON.parse(Deno.env.get('FIREBASE_SERVICE_ACCOUNT') || 'null');
  } catch {
    await finish('failed');
    return json({ error: 'Firebase credentials are invalid' }, 500);
  }
  if (!account?.client_email || !account.private_key || account.project_id !== 'hostelrr-app') {
    await finish('failed');
    return json({ error: 'Firebase credentials are missing or for the wrong project' }, 500);
  }

  try {
    const accessToken = await createFcmAccessToken(account);
    const notification = formatActivity(activity.action, activity.metadata);
    let sentCount = 0;
    let failureCount = 0;
    await Promise.all(devices.map(async (device) => {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: device.token,
            notification,
            data: { activity_id: activity.id, path: activityPath(activity.entity_type) },
            android: {
              priority: 'HIGH',
              notification: { channel_id: 'hostelrr_updates', sound: 'default' },
            },
          },
        }),
      });
      if (response.ok) {
        sentCount++;
        return;
      }
      failureCount++;
      const errorBody = await response.json().catch(() => null);
      const errorCode = errorBody?.error?.details?.find((detail: { errorCode?: string }) => detail.errorCode)?.errorCode;
      if (errorCode === 'UNREGISTERED') {
        await admin.from('push_devices').update({
          is_active: false,
          deactivated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }).eq('id', device.id);
      }
    }));
    const status = sentCount === 0 ? 'failed' : failureCount === 0 ? 'sent' : 'partial';
    await finish(status, sentCount, failureCount);
    return json({ ok: sentCount > 0, sent: sentCount, failed: failureCount }, sentCount > 0 ? 200 : 502);
  } catch (error) {
    console.error('FCM delivery failed:', error instanceof Error ? error.message : 'unknown_error');
    await finish('failed');
    return json({ error: 'Firebase delivery failed' }, 502);
  }
});
