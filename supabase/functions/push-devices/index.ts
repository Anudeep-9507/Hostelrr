import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = request.headers.get('Authorization') || '';
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return json({ error: 'Authentication required' }, 401);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return json({ error: 'Push device service is not configured' }, 500);

  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await authClient.auth.getUser(accessToken);
  if (authError || !user) return json({ error: 'Invalid session' }, 401);

  let body: { action?: unknown; token?: unknown; deviceId?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request body' }, 400);
  }

  const action = body.action;
  const deviceId = body.deviceId;
  if (typeof deviceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId)) {
    return json({ error: 'Invalid device identifier' }, 400);
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  if (action === 'unregister') {
    const { error } = await admin.from('push_devices')
      .update({ is_active: false, deactivated_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .eq('device_id', deviceId)
      .eq('platform', 'android')
      .eq('is_active', true);
    if (error) return json({ error: 'Could not unregister this device' }, 500);
    return json({ ok: true });
  }

  if (action !== 'register' || typeof body.token !== 'string' || body.token.length < 20 || body.token.length > 4096) {
    return json({ error: 'Invalid push registration' }, 400);
  }

  const token = body.token;
  const { data: tokenOwner, error: lookupError } = await admin.from('push_devices')
    .select('id,user_id,is_active')
    .eq('token', token)
    .maybeSingle();
  if (lookupError) return json({ error: 'Could not verify device token' }, 500);
  const now = new Date().toISOString();
  if (tokenOwner?.user_id === user.id) {
    const { error } = await admin.from('push_devices').update({
      device_id: deviceId,
      platform: 'android',
      is_active: true,
      updated_at: now,
      last_seen_at: now,
      deactivated_at: null,
    }).eq('id', tokenOwner.id);
    if (error) {
      console.error('Push token refresh failed:', error.code || 'database_error');
      return json({ error: 'Could not refresh this device registration' }, error.code === '23505' ? 409 : 500);
    }
    return json({ ok: true });
  }
  if (tokenOwner && tokenOwner.user_id !== user.id && tokenOwner.is_active) {
    return json({ error: 'This device token is already linked to another active account' }, 409);
  }
  if (tokenOwner && tokenOwner.user_id !== user.id) {
    const { error } = await admin.from('push_devices').delete()
      .eq('id', tokenOwner.id)
      .eq('is_active', false);
    if (error) return json({ error: 'Could not safely claim this device token' }, 409);
  }

  const { error: saveError } = await admin.from('push_devices').upsert({
    user_id: user.id,
    device_id: deviceId,
    platform: 'android',
    token,
    is_active: true,
    updated_at: now,
    last_seen_at: now,
    deactivated_at: null,
  }, { onConflict: 'user_id,device_id' });
  if (saveError) {
    console.error('Push token registration failed:', saveError.code || 'database_error');
    return json({ error: 'Could not save this device registration' }, saveError.code === '23505' ? 409 : 500);
  }
  return json({ ok: true });
});
