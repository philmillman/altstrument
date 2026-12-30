import type { APIContext } from 'astro';
import { getDevicesWithFirmwares } from '@/lib/catalog';
import { absFor, homeMarkdown, markdownResponse } from '@/lib/markdown-pages';

export async function GET(context: APIContext) {
  return markdownResponse(homeMarkdown(absFor(context), await getDevicesWithFirmwares()));
}
