import type { APIContext } from 'astro';
import { getDevicesWithFirmwares } from '@/lib/catalog';
import { absFor, markdownResponse, recentMarkdown } from '@/lib/markdown-pages';

export async function GET(context: APIContext) {
  return markdownResponse(recentMarkdown(absFor(context), await getDevicesWithFirmwares()));
}
