import { createHash } from 'node:crypto';
import { getDevicesWithFirmwares, getManufacturerEntries, isoDate } from '@/lib/catalog';

/**
 * Data behind the public JSON API. Cloudflare rejects a deploy when any static
 * file is over 25 MiB, so the full catalog is never written as one file:
 *   /api/devices.json         index: manufacturers, and devices without entries
 *   /api/devices/<id>.json    one device with its entries
 *   /api/catalog.json         everything, joined by worker/index.ts from the
 *                             text parts under /api/catalog/
 */

/** Part size in bytes, well under the 25 MiB limit. */
const PART_BYTES = 8 * 1024 * 1024;

export const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8' };

async function build(site: URL | undefined) {
  const [devices, manufacturerEntries] = await Promise.all([getDevicesWithFirmwares(), getManufacturerEntries()]);
  const abs = (path: string) => (site ? new URL(path, site).href : path);

  const manufacturers = [...manufacturerEntries.values()]
    .map((m) => ({
      id: m.id,
      name: m.data.name,
      website: m.data.website,
      // Present only when a logo is on file; `url` is the absolute file URL.
      logo: m.data.logo ? { ...m.data.logo, url: abs(m.data.logo.src) } : undefined,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const deviceList = devices.map((d) => ({
    id: d.id,
    url: abs(d.url),
    ...d.data,
    // Present only when the device has an image (`style`: photo | line-art); `url` is the absolute file URL.
    ...(d.data.image ? { image: { ...d.data.image, url: abs(d.data.image.src) } } : {}),
    manufacturer_slug: d.manufacturerSlug,
    // An entry that targets several devices (also_devices) appears under each of
    // them with the same `id` and `url`; dedupe by `id` to count entries.
    firmwares: d.firmwares.map((f) => {
      // skip_releases is a note for the release sweep, not catalog data.
      const { device: _device, versions: _versions, skip_releases: _skip, ...rest } = f.data;
      return {
        id: f.id,
        slug: f.slug,
        url: abs(f.url),
        ...rest,
        versions: f.versions.map((v) => ({ ...v, date: isoDate(v.date) })),
        // Methodology: /about/quality. Only the public rating; the numeric score is internal.
        // Replaces the entry's own `quality` settings from `rest`. null: not enough data.
        quality: f.quality.hidden ? undefined : { rating: f.quality.rating ?? null },
      };
    }),
  }));

  const index = {
    manufacturers,
    devices: deviceList.map(({ firmwares, ...device }) => ({
      ...device,
      firmware_count: firmwares.length,
      data_url: abs(`/api/devices/${device.id}.json`),
    })),
  };
  return { manufacturers, devices: deviceList, index };
}

let cached: ReturnType<typeof build> | undefined;

/** Built once per build; rebuilt on every request in dev, so edits show up. */
export function getApiCatalog(site: URL | undefined) {
  if (import.meta.env.DEV) return build(site);
  return (cached ??= build(site));
}

async function split(site: URL | undefined) {
  const { manufacturers, devices } = await getApiCatalog(site);
  const bytes = Buffer.from(JSON.stringify({ manufacturers, devices }), 'utf8');
  const parts: Buffer[] = [];
  // Byte slices may cut a character in half; the Worker joins bytes, not text.
  for (let i = 0; i < bytes.length; i += PART_BYTES) parts.push(bytes.subarray(i, i + PART_BYTES));
  const etag = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
  return { etag, parts };
}

let cachedParts: ReturnType<typeof split> | undefined;

/** /api/catalog.json as byte slices, plus a hash of the whole. */
export function getCatalogParts(site: URL | undefined) {
  if (import.meta.env.DEV) return split(site);
  return (cachedParts ??= split(site));
}
