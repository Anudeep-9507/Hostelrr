import { AwsClient } from 'npm:aws4fetch@1.0.20';

const env = (name: string) => Deno.env.get(name) || '';

export function createR2Client(bucketOverride?: string, credentialPrefix: 'R2' | 'UPI_R2' = 'R2') {
  const accountId = env('R2_ACCOUNT_ID');
  const accessKeyId = env(`${credentialPrefix}_ACCESS_KEY_ID`);
  const secretAccessKey = env(`${credentialPrefix}_SECRET_ACCESS_KEY`);
  const bucket = bucketOverride || env('R2_BUCKET_NAME') || 'hostelrr-resident-photos';
  const endpoint = env('R2_ENDPOINT') || `https://${accountId}.r2.cloudflarestorage.com`;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !endpoint) throw new Error('R2 is not configured');
  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' });
  const objectUrl = (key: string) => `${endpoint.replace(/\/$/, '')}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
  return {
    exists: async (key: string) => {
      const res = await aws.fetch(objectUrl(key), { method: 'HEAD' });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`R2 object check failed (${res.status})`);
      return true;
    },
    presign: async (key: string, method: 'PUT' | 'GET') => {
      const signedUrl = new URL(objectUrl(key));
      signedUrl.searchParams.set('X-Amz-Expires', method === 'PUT' ? '300' : '600');
      const signed = await aws.sign(signedUrl, { method, aws: { signQuery: true } });
      return signed.url;
    },
    put: async (key: string, bytes: Uint8Array, contentType: string, cacheControl?: string) => {
      const headers: Record<string, string> = { 'Content-Type': contentType };
      if (cacheControl) headers['Cache-Control'] = cacheControl;
      const res = await aws.fetch(objectUrl(key), { method: 'PUT', headers, body: bytes });
      if (!res.ok) throw new Error(`R2 upload failed (${res.status})`);
      const head = await aws.fetch(objectUrl(key), { method: 'HEAD' });
      if (!head.ok || Number(head.headers.get('content-length')) !== bytes.length || head.headers.get('content-type')?.split(';')[0].toLowerCase() !== contentType) {
        throw new Error('R2 upload verification failed');
      }
    },
    get: async (key: string, maxSize: number) => {
      const res = await aws.fetch(objectUrl(key), { method: 'GET', headers: { Range: `bytes=0-${maxSize}` } });
      if (res.status !== 206) throw new Error('R2 did not honor the bounded photo read');
      const range = res.headers.get('content-range') || '';
      const total = Number(range.match(/^bytes 0-\d+\/(\d+)$/i)?.[1]);
      if (!Number.isInteger(total) || total <= 0 || total > maxSize) throw new Error('Uploaded photo exceeds size limit');
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        size: total,
        contentType: (res.headers.get('content-type') || '').split(';')[0].toLowerCase(),
        etag: res.headers.get('etag') || '',
      };
    },
    copy: async (sourceKey: string, finalKey: string, contentType: string, sourceEtag: string) => {
      if (!sourceEtag) throw new Error('Staging object has no ETag');
      const source = `/${bucket}/${sourceKey.split('/').map(encodeURIComponent).join('/')}`;
      const res = await aws.fetch(objectUrl(finalKey), { method: 'PUT', headers: {
        'x-amz-copy-source': source,
        'x-amz-copy-source-if-match': sourceEtag,
        'x-amz-metadata-directive': 'REPLACE',
        'Content-Type': contentType,
      } });
      const xml = await res.text();
      if (!res.ok || /<Error[\s>]/i.test(xml) || !/<CopyObjectResult[\s>]/i.test(xml)) throw new Error(`R2 conditional copy failed (${res.status})`);
      const head = await aws.fetch(objectUrl(finalKey), { method: 'HEAD' });
      const size = Number(head.headers.get('content-length'));
      if (!head.ok || size <= 0 || head.headers.get('content-type')?.split(';')[0].toLowerCase() !== contentType) throw new Error('Promoted photo metadata verification failed');
      return { size, contentType };
    },
    delete: async (key: string) => {
      const res = await aws.fetch(objectUrl(key), { method: 'DELETE' });
      if (!res.ok && res.status !== 404) {
        const head = await aws.fetch(objectUrl(key), { method: 'HEAD' });
        if (head.status !== 404) {
          if (!head.ok) throw new Error(`R2 object check failed (${head.status})`);
          throw new Error(`R2 delete failed (${res.status})`);
        }
        return;
      }
      const head = await aws.fetch(objectUrl(key), { method: 'HEAD' });
      if (head.status === 404) return;
      if (!head.ok) throw new Error(`R2 post-delete check failed (${head.status})`);
      throw new Error('R2 object remains after delete');
    },
  };
}

export type R2Client = ReturnType<typeof createR2Client>;
