import type { APIContext } from 'astro';
import { getDevicesWithFirmwares, type DeviceItem, type FirmwareItem } from '@/lib/catalog';
import { absFor, firmwareMarkdown, markdownResponse } from '@/lib/markdown-pages';

// One file per listed entry, under its primary device. Entries hidden as stale have none.
export async function getStaticPaths() {
  const devices = await getDevicesWithFirmwares();
  const byId = new Map(devices.map((d) => [d.id, d]));
  return devices.flatMap((device) =>
    device.firmwares
      .filter((f) => f.deviceId === device.id)
      .map((firmware) => ({
        params: { device: device.id, fw: firmware.slug },
        props: { firmware, targets: firmware.deviceIds.map((id) => byId.get(id)!) },
      })),
  );
}

export function GET(context: APIContext<{ firmware: FirmwareItem; targets: DeviceItem[] }>) {
  return markdownResponse(firmwareMarkdown(absFor(context), context.props.firmware, context.props.targets));
}
