import type { APIContext } from 'astro';
import { getDevicesWithFirmwares, getManufacturerEntries, groupByManufacturer, type Manufacturer } from '@/lib/catalog';
import { absFor, manufacturerMarkdown, markdownResponse } from '@/lib/markdown-pages';

export async function getStaticPaths() {
  const [devices, entries] = await Promise.all([getDevicesWithFirmwares(), getManufacturerEntries()]);
  return groupByManufacturer(devices, entries).map((manufacturer) => ({ params: { slug: manufacturer.slug }, props: { manufacturer } }));
}

export function GET(context: APIContext<{ manufacturer: Manufacturer }>) {
  return markdownResponse(manufacturerMarkdown(absFor(context), context.props.manufacturer));
}
