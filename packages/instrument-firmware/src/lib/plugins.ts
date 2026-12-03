/**
 * Bundled plugins. A plugin is what one site adds on top of the neutral tool:
 * the public schema of its `x-<site>` block, how to ask it for a listing, and
 * (in src/plugins/) any checks a schema cannot express.
 *
 * There is no registry of namespaces. A block says for itself whether it is a
 * public extension, by carrying a `schema` URL; the plugins only give `ifw` an
 * offline copy of the schemas it knows.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PLUGINS_DIR, VERSION } from './paths.js';
import type { JsonSchema } from './schema.js';

export interface PublishConfig {
  type: string;
  [key: string]: unknown;
}

export interface PluginManifest {
  name: string;
  title?: string;
  homepage?: string;
  description?: string;
  /** True when the plugin was made up for this demo. */
  illustrative?: boolean;
  /** The `x-<site>` block the site reads. */
  namespace?: string;
  /** Public schema URL -> bundled file, relative to the plugin folder. */
  schemas?: Record<string, string>;
  publish?: PublishConfig;
}

export interface Plugin extends PluginManifest {
  dir: string;
}

const NAMESPACE = /^x-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function checkManifest(value: unknown, origin: string): PluginManifest {
  const manifest = value as Partial<PluginManifest> | null;
  const problems: string[] = [];
  if (!manifest || typeof manifest !== 'object') throw new Error(`${origin} is not a plugin manifest`);
  if (typeof manifest.name !== 'string' || !manifest.name) problems.push('`name` is required');
  if (manifest.namespace !== undefined && !NAMESPACE.test(String(manifest.namespace))) {
    problems.push('`namespace` must look like `x-name`');
  }
  if (manifest.schemas && !manifest.namespace) problems.push('`schemas` needs a `namespace`');
  if (manifest.publish !== undefined && typeof manifest.publish?.type !== 'string') {
    problems.push('`publish.type` is required when `publish` is set');
  }
  if (problems.length) throw new Error(`${origin} is not a valid plugin manifest: ${problems.join('; ')}`);
  return manifest as PluginManifest;
}

let loaded: Plugin[] | undefined;

export function plugins(): Plugin[] {
  if (!loaded) {
    loaded = readdirSync(PLUGINS_DIR)
      .sort()
      .map((name) => `${PLUGINS_DIR}${name}/`)
      .filter((dir) => existsSync(`${dir}plugin.json`))
      .map((dir) => ({
        ...checkManifest(JSON.parse(readFileSync(`${dir}plugin.json`, 'utf8')), `${dir}plugin.json`),
        dir,
      }));
  }
  return loaded;
}

export function findPlugin(name: string): Plugin | undefined {
  return plugins().find((plugin) => plugin.name === name || plugin.namespace === name);
}

export function pluginForNamespace(namespace: string): Plugin | undefined {
  return plugins().find((plugin) => plugin.namespace === namespace);
}

/** The newest public schema URL a plugin bundles for its block. */
export function currentSchemaUrl(plugin: Plugin): string | undefined {
  return Object.keys(plugin.schemas ?? {}).sort().at(-1);
}

function assertSchema(value: unknown, origin: string): JsonSchema {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${origin} is not a JSON Schema object`);
  return value as JsonSchema;
}

const bundled = new Map<string, JsonSchema>();

/** The bundled copy of a public extension schema, by its URL. */
export function bundledSchema(url: string): JsonSchema | undefined {
  if (!bundled.has(url)) {
    for (const plugin of plugins()) {
      const file = plugin.schemas?.[url];
      if (file) bundled.set(url, assertSchema(JSON.parse(readFileSync(resolve(plugin.dir, file), 'utf8')), file));
    }
  }
  return bundled.get(url);
}

/** A schema file on disk, for a site drafting an extension (`--schema`). Keyed by its `$id`. */
export async function loadSchemaFile(path: string): Promise<{ url: string; schema: JsonSchema }> {
  const schema = assertSchema(JSON.parse(await readFile(path, 'utf8')), path);
  if (typeof schema.$id !== 'string' || !schema.$id) {
    throw new Error(`${path} has no \`$id\`. An extension schema is matched to a block by the URL in the block's \`schema\`.`);
  }
  return { url: schema.$id, schema };
}

const fetched = new Map<string, Promise<JsonSchema>>();

/** Download a public extension schema. Only used with `--online`. */
export function fetchSchema(url: string): Promise<JsonSchema> {
  let pending = fetched.get(url);
  if (!pending) {
    pending = (async () => {
      const response = await fetch(url, {
        headers: { accept: 'application/schema+json, application/json', 'user-agent': `ifw/${VERSION}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return assertSchema(await response.json(), url);
    })();
    fetched.set(url, pending);
  }
  return pending;
}
