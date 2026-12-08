import { createClient } from 'npm:@supabase/supabase-js@2';
import { createR2Client } from '../_shared/r2.ts';
import {
  EXPENSE_RECEIPT_EXTENSIONS,
  getReceiptContentType,
  isExpenseReceiptKey,
  isStagedExpenseReceiptKey,
  makeExpenseReceiptKey,
  MAX_EXPENSE_RECEIPT_SIZE,
  validateExpenseReceipt,
} from '../_shared/expenseReceiptValidation.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const env = (name: string) => Deno.env.get(name) || '';
const allowedOrigins = [...new Set([
  ...(env('APP_ALLOWED_ORIGINS') || '').split(',').map((value) => {
    const candidate = value.trim();
    if (!candidate) return '';
    try {
      const parsed = new URL(candidate);
      return ['http:', 'https:', 'capacitor:'].includes(parsed.protocol) ? parsed.origin : '';
    } catch { return ''; }
  }).filter(Boolean),
  'http://localhost', 'capacitor://localhost',
])];

function cors(origin: string | null): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin ? (allowedOrigins.includes(origin) ? origin : '') : '*',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

const message = (error: unknown) => error instanceof Error ? error.message : 'Unknown error';

async function drainCleanupQueue(admin: ReturnType<typeof createClient>, r2: ReturnType<typeof createR2Client>) {
  const { data: rows, error } = await admin.rpc('claim_expense_receipt_cleanup', { p_limit: 100 });
  if (error) throw error;
  for (const row of rows || []) {
    try {
      if (isExpenseReceiptKey(row.object_key, row.hostel_id, row.expense_id)
        || isStagedExpenseReceiptKey(row.object_key, row.hostel_id, row.expense_id)) {
        await r2.delete(row.object_key);
      } else {
        const legacyPrefix = `${row.hostel_id}/${row.expense_id}/`;
        const filename = row.object_key.startsWith(legacyPrefix) ? row.object_key.slice(legacyPrefix.length) : '';
        if (!filename || filename.includes('/') || filename.includes('..') || !/^[a-z0-9._-]{1,180}$/i.test(filename)) {
          throw new Error('Unsafe queued receipt key');
        }
        const { error: removeError } = await admin.storage.from('hostel-expense-receipts').remove([row.object_key]);
        if (removeError) throw removeError;
      }
      const { error: finishError } = await admin.rpc('finish_expense_receipt_cleanup', {
        p_id: row.id, p_claim_token: row.claim_token, p_deleted: true, p_error: null,
      });
      if (finishError) throw finishError;
    } catch (error) {
      const { error: finishError } = await admin.rpc('finish_expense_receipt_cleanup', {
        p_id: row.id, p_claim_token: row.claim_token, p_deleted: false, p_error: message(error),
      });
      if (finishError) console.error('Receipt cleanup retry state failed', finishError.message);
      console.error('Expense receipt cleanup failed', message(error));
    }
  }
}

async function bestEffortDrain(admin: ReturnType<typeof createClient>, r2: ReturnType<typeof createR2Client>) {
  try { await drainCleanupQueue(admin, r2); }
  catch (error) { console.error('Expense receipt cleanup queue unavailable', message(error)); }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  const headers = cors(origin);
  const respond = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);

  try {
    if (origin && !allowedOrigins.includes(origin)) return respond({ error: 'Origin not allowed' }, 403);
    const body = await req.json();
    const action = String(body.action || '');

    const url = env('SUPABASE_URL');
    const anonKey = env('SUPABASE_ANON_KEY');
    const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !anonKey || !serviceKey) throw new Error('Expense receipt function is not configured');
    const bearer = req.headers.get('Authorization') || '';
    const accessToken = bearer.startsWith('Bearer ') ? bearer.slice(7) : '';
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    if (action === 'cleanup') {
      let authorized = bearer === `Bearer ${serviceKey}`;
      if (!authorized) {
        const { data, error } = await admin.rpc('authorize_r2_photo_cleanup', { p_token: accessToken });
        if (error) throw error;
        authorized = data === true;
      }
      if (!authorized) return respond({ error: 'Unauthorized' }, 401);
      await drainCleanupQueue(admin, createR2Client());
      return respond({ ok: true });
    }

    if (!accessToken) return respond({ error: 'Unauthorized' }, 401);
    const authenticated = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authenticated.auth.getUser(accessToken);
    if (authError || !authData.user) return respond({ error: 'Unauthorized' }, 401);
    const userId = authData.user.id;
    const expenseId = String(body.expenseId || '');
    if (!UUID.test(expenseId)) return respond({ error: 'Invalid expense' }, 400);
    const { data: expense, error: expenseError } = await admin.from('hostel_expenses')
      .select('id,hostel_id,receipt_path').eq('id', expenseId).maybeSingle();
    if (expenseError) throw expenseError;
    if (!expense) return respond({ error: 'Expense not found' }, 404);
    const { data: hostel, error: hostelError } = await admin.from('hostels').select('id')
      .eq('id', expense.hostel_id).eq('user_id', userId).maybeSingle();
    if (hostelError) throw hostelError;
    if (!hostel) return respond({ error: 'Access denied' }, 403);

    const r2 = createR2Client();
    await bestEffortDrain(admin, r2);

    if (action === 'expense-intent') {
      const contentType = String(body.contentType || '').toLowerCase();
      const size = Number(body.size);
      if (!Object.hasOwn(EXPENSE_RECEIPT_EXTENSIONS, contentType) || !Number.isInteger(size) || size <= 0 || size > MAX_EXPENSE_RECEIPT_SIZE) {
        return respond({ error: 'Invalid file type or size (5 MB maximum)' }, 400);
      }
      const stagingKey = `staging/${makeExpenseReceiptKey(expense.hostel_id, expense.id, contentType)}`;
      const { error } = await admin.rpc('enqueue_expense_receipt_cleanup', {
        p_hostel_id: expense.hostel_id,
        p_expense_id: expense.id,
        p_object_key: stagingKey,
        p_not_before: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });
      if (error) throw error;
      return respond({ objectKey: stagingKey, url: await r2.presign(stagingKey, 'PUT'), expiresIn: 300 });
    }

    if (action === 'expense-finalize') {
      const stagingKey = String(body.objectKey || '');
      if (!isStagedExpenseReceiptKey(stagingKey, expense.hostel_id, expense.id)) return respond({ error: 'Invalid upload' }, 400);
      const contentType = getReceiptContentType(stagingKey);
      if (!contentType) return respond({ error: 'Unsupported receipt type' }, 400);
      const uploaded = await r2.get(stagingKey, MAX_EXPENSE_RECEIPT_SIZE);
      if (uploaded.size !== uploaded.bytes.length || uploaded.contentType !== contentType || !validateExpenseReceipt(uploaded.bytes, contentType)) {
        await r2.delete(stagingKey);
        return respond({ error: 'Uploaded file failed validation' }, 400);
      }
      const finalKey = makeExpenseReceiptKey(expense.hostel_id, expense.id, contentType);
      const { error: queueError } = await admin.rpc('enqueue_expense_receipt_cleanup', {
        p_hostel_id: expense.hostel_id,
        p_expense_id: expense.id,
        p_object_key: finalKey,
        p_not_before: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      if (queueError) throw queueError;
      const copied = await r2.copy(stagingKey, finalKey, contentType, uploaded.etag);
      if (copied.size !== uploaded.size || copied.contentType !== contentType) throw new Error('R2 receipt verification failed');
      const { data: finalized, error: finalizeError } = await admin.rpc('finalize_expense_receipt', {
        p_hostel_id: expense.hostel_id, p_expense_id: expense.id, p_user_id: userId, p_object_key: finalKey,
      });
      if (finalizeError) throw finalizeError;
      if (!finalized) return respond({ error: 'Expense access changed during upload' }, 409);
      try {
        await r2.delete(stagingKey);
        await admin.from('expense_receipt_cleanup_queue').delete().eq('object_key', stagingKey);
      } catch (error) { console.error('Staged receipt cleanup failed', message(error)); }
      await bestEffortDrain(admin, r2);
      return respond({ ok: true });
    }

    if (action === 'expense-abort') {
      const stagingKey = String(body.objectKey || '');
      if (!isStagedExpenseReceiptKey(stagingKey, expense.hostel_id, expense.id)) return respond({ error: 'Invalid upload' }, 400);
      await r2.delete(stagingKey);
      const { error } = await admin.from('expense_receipt_cleanup_queue').delete().eq('object_key', stagingKey);
      if (error) throw error;
      return respond({ ok: true });
    }

    if (action === 'expense-read') {
      if (!expense.receipt_path) return respond({ error: 'Receipt not found' }, 404);
      if (isExpenseReceiptKey(expense.receipt_path, expense.hostel_id, expense.id) && await r2.exists(expense.receipt_path)) {
        return respond({ url: await r2.presign(expense.receipt_path, 'GET'), expiresIn: 600 });
      }
      const legacyPrefix = `${expense.hostel_id}/${expense.id}/`;
      const filename = expense.receipt_path.startsWith(legacyPrefix) ? expense.receipt_path.slice(legacyPrefix.length) : '';
      if (!filename || filename.includes('/') || filename.includes('..')) return respond({ error: 'Receipt not found' }, 404);
      const { data: legacy, error: downloadError } = await admin.storage.from('hostel-expense-receipts').download(expense.receipt_path);
      if (downloadError || !legacy) return respond({ error: 'Receipt not found' }, 404);
      const contentType = legacy.type.split(';')[0].toLowerCase();
      const bytes = new Uint8Array(await legacy.arrayBuffer());
      if (legacy.size !== bytes.length || !validateExpenseReceipt(bytes, contentType)) return respond({ error: 'Legacy receipt failed validation' }, 400);
      const newKey = makeExpenseReceiptKey(expense.hostel_id, expense.id, contentType);
      const { error: queueError } = await admin.rpc('enqueue_expense_receipt_cleanup', {
        p_hostel_id: expense.hostel_id,
        p_expense_id: expense.id,
        p_object_key: newKey,
        p_not_before: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      if (queueError) throw queueError;
      await r2.put(newKey, bytes, contentType);
      const { data: migrated, error: migrationError } = await admin.rpc('finalize_expense_receipt', {
        p_hostel_id: expense.hostel_id, p_expense_id: expense.id, p_user_id: userId, p_object_key: newKey,
      });
      if (migrationError) throw migrationError;
      if (!migrated) return respond({ error: 'Expense access changed during receipt migration' }, 409);
      await bestEffortDrain(admin, r2);
      return respond({ url: await r2.presign(newKey, 'GET'), expiresIn: 600 });
    }

    if (action === 'receipt-remove') {
      const { data: removed, error } = await admin.rpc('remove_expense_receipt', {
        p_hostel_id: expense.hostel_id, p_expense_id: expense.id, p_user_id: userId,
      });
      if (error) throw error;
      if (!removed) return respond({ error: 'Expense access changed' }, 409);
      await bestEffortDrain(admin, r2);
      return respond({ ok: true });
    }

    if (action === 'expense-delete') {
      const { data: deleted, error } = await admin.rpc('delete_expense_for_owner', {
        p_hostel_id: expense.hostel_id, p_expense_id: expense.id, p_user_id: userId,
      });
      if (error) throw error;
      if (!deleted) return respond({ error: 'Expense access changed' }, 409);
      await bestEffortDrain(admin, r2);
      return respond({ ok: true });
    }

    return respond({ error: 'Unknown action' }, 400);
  } catch (error) {
    console.error('Expense receipt request failed', message(error));
    return respond({ error: message(error) }, 500);
  }
});
