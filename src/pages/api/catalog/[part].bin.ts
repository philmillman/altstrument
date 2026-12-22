import type { APIRoute, GetStaticPaths } from 'astro';
import { getCatalogParts } from '@/lib/api-catalog';

export const getStaticPaths: GetStaticPaths = async () => {
  const site = import.meta.env.SITE ? new URL(import.meta.env.SITE) : undefined;
  return (await getCatalogParts(site)).parts.map((_, i) => ({ params: { part: String(i) } }));
};

// A byte slice of the full catalog, not valid JSON on its own. worker/index.ts joins them.
export const GET: APIRoute = async ({ params, site }) => {
  const { parts } = await getCatalogParts(site);
  return new Response(new Uint8Array(parts[Number(params.part)]), {
    headers: { 'Content-Type': 'application/octet-stream' },
  });
};
