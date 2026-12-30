import type { APIContext } from 'astro';
import { getAgentSkills } from '@/lib/agent-skills';
import { DATA_PATH } from '@/lib/contact';

// AI Catalog (https://agenticresourcediscovery.org): what an agent can use here.
// Linked from the home page's Link header; public/_headers sets its media type and CORS.
export function GET(context: APIContext) {
  if (!import.meta.env.DEV && !context.site) {
    throw new Error('Set SITE_URL to the public base URL of the site to build the AI catalog.');
  }
  const site = new URL(import.meta.env.BASE_URL, context.url);
  const abs = (path: string) => new URL(path, site).href;
  const urn = (name: string) => `urn:air:${site.hostname}:${name}`;

  const catalog = {
    specVersion: '0.9',
    host: { displayName: 'altstrument', identifier: site.hostname, documentationUrl: abs(DATA_PATH) },
    entries: [
      ...getAgentSkills().map((s) => ({
        identifier: urn(`${s.name}:skill`),
        displayName: s.name,
        type: 'application/agent-skills+md',
        url: abs(s.path),
        description: s.description,
        representativeQueries: [
          'what custom firmware is there for the Elektron Octatrack',
          'is there an open-source editor for my pedal',
          'which alternative firmware for this synth is still maintained',
          'can installing this firmware brick my device',
        ],
      })),
      {
        identifier: urn('catalog:api'),
        displayName: 'altstrument JSON API',
        type: 'application/linkset+json',
        url: abs('/.well-known/api-catalog'),
        description: 'Read-only JSON files covering every device, firmware, tool and version in the catalog. No key needed.',
        representativeQueries: [
          'list every music device with custom firmware as JSON',
          'get the version history of firmware for the Ableton Move',
        ],
      },
    ],
  };
  return new Response(JSON.stringify(catalog, null, 2), { headers: { 'Content-Type': 'application/ai-catalog+json' } });
}
