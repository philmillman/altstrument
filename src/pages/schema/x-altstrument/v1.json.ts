import type { APIRoute } from 'astro';
import schema from '../../../../plugin/x-altstrument.v1.json';

/**
 * Serves the x-altstrument v1 extension schema at its `$id`, so `info.yaml`
 * blocks that name it resolve. The source of truth is plugin/x-altstrument.v1.json,
 * which also ships offline in the altstrument plugin for `ifw`.
 */
export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(schema, null, 2)}\n`, {
    headers: { 'Content-Type': 'application/schema+json' },
  });
