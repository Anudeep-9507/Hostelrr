import { createClient } from 'npm:@supabase/supabase-js@2';
import { createR2Client } from '../_shared/r2.ts';
import { isUpiQrKey, makeUpiQrKey, MAX_UPI_QR_SIZE, UPI_QR_TYPES, validateUpiQr } from '../_shared/upiQrValidation.ts';

const env = (name: string) => Deno.env.get(name) || '';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BUCKET = 'hostel-upi-qr';
const DEFAULT_PUBLIC_BASE = 'https://media.hostelrr.in';
const allowedOrigins = [...new Set([
  ...(env('APP_ALLOWED_ORIGINS') || '').split(',').map((value) => {
    const candidate = value.trim();
    if (!candidate) return '';
    try { const parsed = new URL(candidate); return ['http:', 'https:', 'capacitor:'].includes(parsed.protocol) ? parsed.origin : ''; }
    catch { return ''; }
  }).filter(Boolean),
  'https://hostelrr.in', 'https://www.hostelrr.in', 'https://app.hostelrr.in',
  'http://localhost:3000', 'capacitor://localhost',
])];

function cors(origin: string | null): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin ? (allowedOrigins.includes(origin) ? origin : '') : '*',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-action, x-hostel-id',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
const json = (body: unknown, status = 200, headers: HeadersInit = {}) => Response.json(body, { status, headers });
function publicUrl(key: string) {
  const base = (env('UPI_QR_PUBLIC_BASE_URL') || DEFAULT_PUBLIC_BASE).replace(/\/$/, '');
  return `${base}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  const headers = cors(origin);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, headers);
  try {
    if (origin && !allowedOrigins.includes(origin)) return json({ error: 'Origin not allowed' }, 403, headers);
    const url = env('SUPABASE_URL'), anonKey = env('SUPABASE_ANON_KEY'), serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
    const bearer = req.headers.get('Authorization') || '';
    const accessToken = bearer.startsWith('Bearer ') ? bearer.slice(7) : '';
    if (!url || !anonKey || !serviceKey || !accessToken) return json({ error: 'Unauthorized' }, 401, headers);

    const authenticated = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authenticated.auth.getUser(accessToken);
    if (authError || !authData.user) return json({ error: 'Unauthorized' }, 401, headers);

    const hostelId = req.headers.get('x-hostel-id') || '';
    if (!UUID.test(hostelId)) return json({ error: 'Invalid hostel' }, 400, headers);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: hostel, error: hostelError } = await admin.from('hostels').select('id,upi_qr_image_path,upi_qr_enabled')
      .eq('id', hostelId).eq('user_id', authData.user.id).maybeSingle();
    if (hostelError) throw hostelError;
    if (!hostel) return json({ error: 'Hostel not found or access denied' }, 403, headers);

    // UPI QR uses a dedicated bucket-scoped token. Keep resident-photo and
    // expense-receipt on the existing R2_* credentials.
    const r2 = createR2Client(BUCKET, 'UPI_R2');
    const action = req.headers.get('x-action') || 'upload';
    if (action === 'upload') {
      const contentType = (req.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      if (!Object.hasOwn(UPI_QR_TYPES, contentType)) return json({ error: 'Upload a PNG or JPEG image' }, 400, headers);
      const contentLength = Number(req.headers.get('Content-Length') || 0);
      if (contentLength > MAX_UPI_QR_SIZE) return json({ error: 'QR image must be 3 MiB or smaller' }, 413, headers);
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (bytes.length > MAX_UPI_QR_SIZE) return json({ error: 'QR image must be 3 MiB or smaller' }, 413, headers);
      if (!validateUpiQr(bytes, contentType)) return json({ error: 'The uploaded file is not a valid PNG or JPEG image' }, 400, headers);
      const newKey = makeUpiQrKey(hostel.id, UPI_QR_TYPES[contentType as keyof typeof UPI_QR_TYPES]);
      await r2.put(newKey, bytes, contentType, 'public, max-age=31536000, immutable');
      if (!await r2.exists(newKey)) {
        await r2.delete(newKey).catch(() => undefined);
        throw new Error('QR upload could not be verified in R2');
      }
      const { error: updateError } = await admin.from('hostels').update({ upi_qr_image_path: newKey })
        .eq('id', hostel.id).eq('user_id', authData.user.id);
      if (updateError) {
        await r2.delete(newKey).catch((cleanupError) => console.error('New QR cleanup failed', cleanupError));
        throw updateError;
      }
      // Keep previous versioned keys so already-sent WhatsApp reminders retain their original QR image.
      return json({ ok: true, path: newKey, url: publicUrl(newKey) }, 200, headers);
    }
    if (action === 'delete') {
      const oldKey = hostel.upi_qr_image_path;
      const { error: updateError } = await admin.from('hostels').update({ upi_qr_image_path: null, upi_qr_enabled: false })
        .eq('id', hostel.id).eq('user_id', authData.user.id);
      if (updateError) throw updateError;
      if (oldKey && isUpiQrKey(oldKey, hostel.id)) {
        try {
          await r2.delete(oldKey);
        } catch (deleteError) {
          const { error: rollbackError } = await admin.from('hostels')
            .update({ upi_qr_image_path: oldKey, upi_qr_enabled: hostel.upi_qr_enabled === true })
            .eq('id', hostel.id).eq('user_id', authData.user.id);
          if (rollbackError) console.error('QR delete rollback failed', rollbackError);
          throw deleteError;
        }
      }
      return json({ ok: true }, 200, headers);
    }
    return json({ error: 'Unknown action' }, 400, headers);
  } catch (error) {
    console.error('Hostel UPI QR request failed', error);
    return json({ error: error instanceof Error ? error.message : 'Request failed' }, 500, headers);
  }
});
