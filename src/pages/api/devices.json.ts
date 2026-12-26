import type { APIRoute } from 'astro';
import { getApiCatalog, jsonHeaders } from '@/lib/api-catalog';

// Index of the per-device files: manufacturers, and every device without its entries.
export const GET: APIRoute = async ({ site }) =>
  new Response(JSON.stringify((await getApiCatalog(site)).index), { headers: jsonHeaders });
