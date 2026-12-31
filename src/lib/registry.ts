/**
 * Bridge between altstrument device slugs and the hardware registry that
 * `info.yaml` files name hardware by (ifw-core `registry/`, spec section 5).
 *
 * altstrument keeps its own slugs and URLs. Most are also registry device slugs;
 * the rest go through src/data/registry-map.yaml, which `pnpm validate` checks
 * against the registry. The registry itself is ifw's and no copy is kept in this repo:
 * see `hardwareLists`.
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
import {
  compareVersions,
  loadRegistry as loadHardwareLists,
  registry as packagedLists,
  type HardwareRecord,
  type Registry as HardwareLists,
} from 'instrument-firmware/core';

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
  /** The version of the lists. */
  version: string;
  /** Canonical slug -> kind. A device and a platform may share a slug; the device wins. */
  kinds: Map<string, RegistryKind>;
  /** Alias -> canonical slug. */
  aliases: Map<string, string>;
  /** `dev_` / `fam_` / `plt_` id -> canonical slug. */
  byUlid: Map<string, string>;
}

const KINDS: [HardwareRecord['type'], RegistryKind][] = [
  ['dev', 'device'],
  ['fam', 'family'],
  ['plt', 'platform'],
];

/** ifw's own folder for this checkout: `ifw hardware update` puts the lists in `registry/` there (scripts/ifw/hardware.ts). */
export const IFW_HOME = `${process.cwd()}/node_modules/.cache/ifw`;

let lists: HardwareLists | undefined;

/**
 * ifw's hardware lists, as ifw reads them: the downloaded ones when they are newer than
 * the `instrument-firmware` package's own copy and this version can read them, else that
 * copy. The ifw command chooses the same way (and checks the file's hash); its library reads only the package's
 * copy unless it is handed another. `IFW_REGISTRY` names other lists, as it does for ifw.
 */
export function hardwareLists(): HardwareLists {
  if (lists) return lists;
  const packaged = packagedLists();
  if (!packaged.records.length) throw new Error(`no hardware lists in ${packaged.dir}; run pnpm install (devDependency instrument-firmware)`);
  const dir = `${IFW_HOME}/registry`;
  if (process.env.IFW_REGISTRY === undefined && existsSync(`${dir}/registry.json`)) {
    const downloaded = loadHardwareLists(dir);
    // A problem with the file itself: damaged, or for a newer ifw.
    const usable = downloaded.records.length > 0 && !downloaded.problems.some((p) => p.file === 'registry.json');
    if (usable && (compareVersions(downloaded.version ?? '', packaged.version ?? '0.0.0') ?? 0) > 0) return (lists = downloaded);
  }
  return (lists = packaged);
}

export function loadRegistry(): Registry {
  const { version = 'unknown', records } = hardwareLists();
  const kinds = new Map<string, RegistryKind>();
  const aliases = new Map<string, string>();
  const byUlid = new Map<string, string>();
  for (const [type, kind] of KINDS) {
    for (const rec of records) {
      if (rec.type !== type) continue;
      if (!kinds.has(rec.slug)) kinds.set(rec.slug, kind);
      byUlid.set(rec.id, rec.slug);
      for (const a of rec.aliases) if (!aliases.has(a)) aliases.set(a, rec.slug);
    }
  }
  return { version, kinds, aliases, byUlid };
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
  // A record renamed since its row was written keeps the old slug as an alias.
  for (const [from, ids] of Object.entries(map.mapped)) map.mapped[from] = [...new Set(ids.map((id) => resolveRegistryRef(registry, id) ?? id))];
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
