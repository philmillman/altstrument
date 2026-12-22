import type { APIRoute, GetStaticPaths } from 'astro';
import { getApiCatalog, jsonHeaders } from '@/lib/api-catalog';
import { getDevicesWithFirmwares } from '@/lib/catalog';

export const getStaticPaths: GetStaticPaths = async () =>
  (await getDevicesWithFirmwares()).map((d) => ({ params: { id: d.id } }));

// One device with its entries, the same object /api/catalog.json lists.
export const GET: APIRoute = async ({ params, site }) => {
  const device = (await getApiCatalog(site)).devices.find((d) => d.id === params.id);
  return new Response(JSON.stringify(device), { headers: jsonHeaders });
};
