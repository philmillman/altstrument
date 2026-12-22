import type { APIRoute } from 'astro';
import { getCatalogParts, jsonHeaders } from '@/lib/api-catalog';

// What worker/index.ts needs to join /api/catalog.json: how many parts, their total size, and an ETag for the whole.
export const GET: APIRoute = async ({ site }) => {
  const { etag, parts } = await getCatalogParts(site);
  const bytes = parts.reduce((n, p) => n + p.length, 0);
  return new Response(JSON.stringify({ etag, count: parts.length, bytes }), { headers: jsonHeaders });
};
