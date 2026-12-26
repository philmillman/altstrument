import type { APIRoute, GetStaticPaths } from 'astro';
import { getDevicesWithFirmwares, uniqueFirmwares } from '@/lib/catalog';
import { buildSeeds } from '@/lib/seed';

/**
 * https://altstrument.org/seed/{id}.json: what `ifw init --for altstrument` starts an author's
 * info.yaml from ({id} is the entry's computed fallback id, spec §4.4). One file per firmware
 * entry whose `source` is on a recognised forge with a recorded repo id; entries hidden as
 * stale get none. See src/lib/seed.ts for what a seed holds and never holds.
 */
const SITE = new URL(import.meta.env.SITE || 'https://altstrument.org').href;

// The seeds are built once per process, not once per page.
let built: ReturnType<typeof buildSeeds> | undefined;
async function seedsFor() {
  if (built) return built;
  const devices = await getDevicesWithFirmwares();
  // device.firmwares leaves out entries hidden as stale; uniqueFirmwares lists an also_devices entry once.
  return (built = buildSeeds(uniqueFirmwares(devices), SITE));
}

export const getStaticPaths = (async () => {
  const { seeds } = await seedsFor();
  return [...seeds.keys()].map((id) => ({ params: { id } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ params }) => {
  const seed = (await seedsFor()).seeds.get(params.id as string);
  if (!seed) return new Response('Not found', { status: 404 });
  return new Response(`${JSON.stringify(seed, null, 2)}\n`, {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
