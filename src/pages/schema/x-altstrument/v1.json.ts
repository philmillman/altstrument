import type { APIRoute } from 'astro';
import schema from '../../../../plugin/x-altstrument.v1.json';

/**
 * Serves the x-altstrument v1 extension schema at its `$id`, so `info.yaml`
 * blocks that name it resolve. The plugin for `ifw` ships the same schema offline; its
 * source is plugins/altstrument/ in ifw-core, and plugin/x-altstrument.v1.json must match it.
 */
export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(schema, null, 2)}\n`, {
    headers: { 'Content-Type': 'application/schema+json' },
  });
