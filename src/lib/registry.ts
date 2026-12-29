/**
 * Bridge between altstrument device slugs and the hardware registry that
 * `info.yaml` files name hardware by (ifw-core `registry/`, spec section 5).
 *
 * altstrument keeps its own slugs and URLs. Most are also registry device slugs;
 * the rest go through src/data/registry-map.yaml, which `pnpm validate` checks
 * against the registry in the pinned `instrument-firmware` package.
 *
 * The stable surface is `toRegistryIds` and `fromRegistryId`. A "registry id" here
 * is what an author writes in `hosts`: the record's slug. Aliases and the
 * `dev_` / `fam_` / `plt_` ULIDs are accepted on the way in, and the way out is
 * always the canonical slug. Records can be devices, families or platforms.
 *
 * No Astro imports, so scripts can use it. Files are read on first use.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { z } from 'astro/zod';

export const REGISTRY_MAP_FILE = 'src/data/registry-map.yaml';

/**
 * The repo root, from the working directory (scripts and `astro build` both run there).
 * Not from import.meta.url: Astro bundles this module into dist/.prerender/, where
 * relative paths no longer reach the repo.
 */
const ROOT = pathToFileURL(`${process.cwd()}/`);

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const slug = z.string().regex(SLUG);

const mapSchema = z
  .object({
    mapped: z.record(slug, z.array(slug).min(1)).default({}),
    unmapped: z.array(slug).default([]),
  })
  .strict();
export type RegistryMap = z.infer<typeof mapSchema>;

/** Parses the mapping table. Throws with a readable message when the file is malformed. */
export function loadRegistryMap(path = new URL(REGISTRY_MAP_FILE, ROOT)): RegistryMap {
  const res = mapSchema.safeParse(parse(readFileSync(path, 'utf8')) ?? {});
  if (!res.success) {
    const msg = res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new Error(`${REGISTRY_MAP_FILE}: ${msg}`);
  }
  return res.data;
}

export type RegistryKind = 'device' | 'family' | 'platform';

/** The registry's records, indexed for lookups. */
export interface Registry {
  /** Canonical slug -> kind. A device and a platform may share a slug; the device wins. */
  kinds: Map<string, RegistryKind>;
  /** Alias -> canonical slug. */
  aliases: Map<string, string>;
  /** `dev_` / `fam_` / `plt_` id -> canonical slug. */
  byUlid: Map<string, string>;
}

const KIND_DIRS: [string, RegistryKind][] = [
  ['devices', 'device'],
  ['families', 'family'],
  ['platforms', 'platform'],
];

/** The registry shipped in the pinned `instrument-firmware` devDependency. */
export const REGISTRY_DIR = new URL('node_modules/instrument-firmware/registry/', ROOT);

export function loadRegistry(dir: URL = REGISTRY_DIR): Registry {
  if (!existsSync(dir)) {
    throw new Error(`hardware registry not found at ${dir.pathname}; run pnpm install (devDependency instrument-firmware)`);
  }
  const kinds = new Map<string, RegistryKind>();
  const aliases = new Map<string, string>();
  const byUlid = new Map<string, string>();
  for (const [sub, kind] of KIND_DIRS) {
    const subdir = new URL(`${sub}/`, dir);
    if (!existsSync(subdir)) continue;
    for (const name of readdirSync(subdir).sort()) {
      if (!name.endsWith('.yaml')) continue;
      const rec = parse(readFileSync(new URL(name, subdir), 'utf8')) as { id?: string; slug?: string; aliases?: string[] } | null;
      if (!rec?.slug) continue;
      if (!kinds.has(rec.slug)) kinds.set(rec.slug, kind);
      if (rec.id) byUlid.set(rec.id, rec.slug);
      for (const a of rec.aliases ?? []) if (!aliases.has(a)) aliases.set(a, rec.slug);
    }
  }
  return { kinds, aliases, byUlid };
}

/** The canonical slug a reference (slug, alias or ULID) resolves to, if the registry has it. */
export function resolveRegistryRef(registry: Registry, ref: string): string | undefined {
  if (registry.kinds.has(ref)) return ref;
  return registry.aliases.get(ref) ?? registry.byUlid.get(ref);
}

interface State {
  registry: Registry;
  map: RegistryMap;
  /** Registry slug -> the altstrument slug whose row lists it. */
  reverse: Map<string, string>;
  /** altstrument device slugs. */
  devices: Set<string>;
}

let state: State | undefined;

function getState(): State {
  if (state) return state;
  const registry = loadRegistry();
  const map = loadRegistryMap();
  const reverse = new Map<string, string>();
  for (const [from, ids] of Object.entries(map.mapped)) for (const id of ids) if (!reverse.has(id)) reverse.set(id, from);
  const devicesDir = new URL('src/content/devices/', ROOT);
  const devices = new Set(
    readdirSync(devicesDir)
      .filter((n) => n.endsWith('.yaml'))
      .map((n) => n.slice(0, -'.yaml'.length)),
  );
  // A page filed under a registry alias (electrosmith-daisy-seed) answers to the record's slug.
  for (const d of devices) {
    const canonical = registry.aliases.get(d);
    if (canonical && !registry.kinds.has(d) && !reverse.has(canonical)) reverse.set(canonical, d);
  }
  return (state = { registry, map, reverse, devices });
}

/**
 * The registry slugs an altstrument device slug stands for: its row in the
 * mapping table, else itself when the registry has that device, else the record
 * an alias points to. Empty for pages the registry has no record of (`unmapped`)
 * and for unknown slugs.
 */
export function toRegistryIds(deviceSlug: string): string[] {
  const { registry, map } = getState();
  const row = map.mapped[deviceSlug];
  if (row) return [...row];
  if (registry.kinds.get(deviceSlug) === 'device') return [deviceSlug];
  const aliased = registry.aliases.get(deviceSlug);
  return aliased ? [aliased] : [];
}

/**
 * The altstrument device slug for a registry reference (slug, alias or ULID): the
 * page whose row lists it, else the page of the same slug, else undefined. A
 * split product's several ids all land on its one page.
 */
export function fromRegistryId(id: string): string | undefined {
  const { registry, reverse, devices } = getState();
  const canonical = resolveRegistryRef(registry, id);
  if (!canonical) return undefined;
  if (devices.has(canonical)) return canonical;
  return reverse.get(canonical);
}
