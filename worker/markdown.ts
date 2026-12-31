/**
 * Content negotiation for pages: a request that prefers text/markdown gets the
 * page's Markdown version, a static file the build writes next to it (page path
 * plus ".md"; see src/lib/markdown-pages.ts). Everyone else gets the HTML.
 * `run_worker_first` in wrangler.jsonc sends these paths here.
 */
interface Assets {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}

const PAGE = /^\/(?:recent|(?:devices|manufacturers)\/[^/.]+|firmware\/[^/]+\/[^/.]+)?$/;

/** The page has a Markdown version, or would if the build wrote one. */
export const isNegotiable = (pathname: string) => PAGE.test(pathname);

/**
 * True when the Accept header names text/markdown and ranks it at least as high as
 * HTML. Wildcards never select Markdown: browsers and curl send them.
 */
export function prefersMarkdown(accept: string | null): boolean {
  if (!accept) return false;
  const q = new Map<string, number>();
  for (const range of accept.toLowerCase().split(',')) {
    const [type, ...params] = range.split(';').map((s) => s.trim());
    const weight = Number(params.find((p) => p.startsWith('q='))?.slice(2) ?? 1);
    q.set(type, Number.isFinite(weight) ? weight : 1);
  }
  const markdown = q.get('text/markdown') ?? 0;
  return markdown > 0 && markdown >= (q.get('text/html') ?? q.get('text/*') ?? q.get('*/*') ?? 0);
}

export async function servePage(request: Request, assets: Assets): Promise<Response> {
  let res: Response | undefined;
  if ((request.method === 'GET' || request.method === 'HEAD') && prefersMarkdown(request.headers.get('Accept'))) {
    const url = new URL(request.url);
    url.pathname = url.pathname === '/' ? '/index.md' : `${url.pathname}.md`;
    const markdown = await assets.fetch(new Request(url, request));
    // No Markdown version (moved, unknown or hidden as stale): answer as for HTML, redirects included.
    if (markdown.ok || markdown.status === 304) res = markdown;
  }
  res ??= await assets.fetch(request);
  // Caches must keep the two versions apart. Asset responses are immutable, hence the copy.
  const out = new Response(res.body, res);
  out.headers.append('Vary', 'Accept');
  return out;
}
