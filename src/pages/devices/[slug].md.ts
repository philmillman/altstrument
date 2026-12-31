import type { APIContext } from 'astro';
import { getDevicesWithFirmwares, type DeviceItem } from '@/lib/catalog';
import { absFor, deviceMarkdown, markdownResponse } from '@/lib/markdown-pages';

export async function getStaticPaths() {
  const devices = await getDevicesWithFirmwares();
  return devices.map((device) => ({ params: { slug: device.id }, props: { device, devices } }));
}

export function GET(context: APIContext<{ device: DeviceItem; devices: DeviceItem[] }>) {
  return markdownResponse(deviceMarkdown(absFor(context), context.props.device, context.props.devices));
}
