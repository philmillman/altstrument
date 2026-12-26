/**
 * GET /api/catalog.json. Cloudflare rejects static files over 25 MiB, so the
 * build writes the full catalog as byte slices under /api/catalog/ and this
 * streams them back as one JSON document. See src/lib/api-catalog.ts.
 */
export const CATALOG_ROUTE = '/api/catalog.json';

interface Assets {
  fetch(input: string): Promise<Response>;
}

export async function serveCatalog(request: Request, assets: Assets): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const asset = async (path: string) => {
    const res = await assets.fetch(new URL(path, request.url).href);
    if (!res.ok || !res.body) throw new Error(`${path}: HTTP ${res.status}`);
    return res;
  };

  const { etag: hash, count, bytes } = (await (await asset('/api/catalog/parts.json')).json()) as {
    etag: string;
    count: number;
    bytes: number;
  };
  // Weak: Cloudflare may compress the response on its way out.
  const etag = `W/"${hash}"`;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=0, must-revalidate',
    ETag: etag,
  };
  const known = (request.headers.get('If-None-Match') ?? '').split(',').map((t) => t.trim().replace(/^W\//, ''));
  if (known.includes(`"${hash}"`) || known.includes('*')) return new Response(null, { status: 304, headers });
  if (request.method === 'HEAD') return new Response(null, { headers: { ...headers, 'Content-Length': String(bytes) } });

  // The first part is fetched before answering, so a missing build is a 500 and not a cut-off 200.
  const first = await asset('/api/catalog/0.bin');
  // Sends Content-Length, so a reader sees an error and not a short file if a later part fails.
  const { readable, writable } = new FixedLengthStream(bytes);
  const pump = async () => {
    try {
      await first.body!.pipeTo(writable, { preventClose: true });
      for (let i = 1; i < count; i++) {
        await (await asset(`/api/catalog/${i}.bin`)).body!.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    } catch (e) {
      console.error(e);
      await writable.abort(e).catch(() => {});
    }
  };
  void pump();
  return new Response(readable, { headers });
}
