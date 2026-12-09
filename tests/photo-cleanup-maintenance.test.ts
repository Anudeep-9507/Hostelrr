import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const migrationDir = join(process.cwd(), 'supabase', 'migrations');
const migrationName = '20261209180000_photo_cleanup_maintenance.sql';
const migration = readFileSync(join(migrationDir, migrationName), 'utf8');

test('photo maintenance cleanup removes expired Turnstile replay claims without new uploads', () => {
  assert.match(migration, /DELETE FROM public\.join_photo_turnstile_claims[\s\S]*claimed_at < NOW\(\) - INTERVAL '15 minutes'/i);
  assert.match(migration, /cleanup_abandoned_photo_uploads\(\)[\s\S]*GRANT EXECUTE[\s\S]*TO service_role/i);
});

test('photo maintenance counts abandoned and consumed upload intents accurately', () => {
  assert.match(migration, /v_deleted_count := v_deleted_count \+ 1/i);
  assert.match(migration, /GET DIAGNOSTICS v_rows = ROW_COUNT[\s\S]*v_deleted_count := v_deleted_count \+ v_rows/i);
  assert.match(migration, /consumed_at < NOW\(\) - INTERVAL '30 days'/i);
});

test('the existing resident-photo cleanup worker invokes the maintenance RPC', () => {
  const worker = readFileSync(join(process.cwd(), 'supabase', 'functions', 'resident-photo', 'index.ts'), 'utf8');
  assert.match(worker, /rpc\('cleanup_abandoned_photo_uploads'\)/);
  assert.ok(readdirSync(migrationDir).includes(migrationName));
});
