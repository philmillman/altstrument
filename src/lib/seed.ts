/**
 * Seed files for `ifw init --for altstrument` (#81, ifw-core#26): what altstrument already
 * knows about a repo's entry, offered to its author as a starting point for an info.yaml.
 *
 * The mapping is pure (no Astro, no I/O beyond the registry files `toRegistryIds` reads),
 * so scripts can test it without a build. src/pages/seed/[id].json.ts serves the result at
 * https://altstrument.org/seed/{id}.json, where {id} is the entry's computed fallback id.
 *
 * `fields` holds core facts only. Never put altstrument's judgments here (status, brick_risk,
 * quality, concerns, tags, distribution) or anything only the author can attest (hosts[].tested,
 * project_status, deprecated, version_status, draft), and never `id`, `schema` or an `x-` block.
 * altstrument's description goes in `references`, to be rewritten, never into `fields`.
 */
import { computeId } from 'instrument-firmware/core';
import type { FirmwareData } from '../content/schema';
import { repoIdFor } from './forge-ids';
import { parseSource } from './forge-url';
import { toRegistryIds } from './registry';

export const SEED_SITE = 'altstrument';

/** Keys that must never appear anywhere in a seed (scripts/check-seed.ts checks every depth). */
export const FORBIDDEN_SEED_KEYS = [
  'id',
  'schema',
  'status',
  'brick_risk',
  'quality',
  'concerns',
  'tags',
  'distribution',
  'tested',
  'project_status',
  'deprecated',
  'version_status',
  'draft',
  'claimed',
] as const;

export interface SeedFields {
  name: string;
  kind: 'firmware' | 'tool';
  summary: string;
  license: string;
  license_notes?: string;
  authors: { name: string; url?: string }[];
  homepage?: string;
  source_status: string;
  hosts?: string[];
  works_with?: { device: string }[];
  links?: Record<string, string>;
}

export interface Seed {
  site: typeof SEED_SITE;
  url: string;
  fields: SeedFields;
  references: { description: string };
}

/** The slice of a catalog entry a seed is built from. */
export interface SeedEntry {
  /** "<device-slug>/<fw-slug>" */
  id: string;
  /** Site-relative page path, e.g. /firmware/<device>/<slug> */
  url: string;
  data: Pick<
    FirmwareData,
    | 'name'
    | 'kind'
    | 'summary'
    | 'description'
    | 'authors'
    | 'source'
    | 'source_status'
    | 'license'
    | 'license_notes'
    | 'homepage'
    | 'community'
    | 'also_devices'
    | 'runs_on'
  > & { device: { id: string } };
}

/** The entry's fallback id (spec §4.4), or undefined when its source has no recorded forge repo id. */
export function seedIdFor(entry: SeedEntry): string | undefined {
  const src = entry.data.source;
  const repo = src ? repoIdFor(src) : undefined;
  const parsed = src ? parseSource(src) : undefined;
  if (!repo || !parsed) return undefined;
  return computeId(parsed.host, repo.repoId, repo.dir);
}

/** A URL as a core `uri`: characters outside printable ASCII (a homepage with a ● in its path) are percent-encoded. */
const uri = (u: string) => (/[^\x21-\x7e]/.test(u) ? new URL(u).href : u);

const unique = <T>(xs: T[]) => [...new Set(xs)];
const registryIds = (slugs: string[]) => unique(slugs.flatMap((s) => toRegistryIds(s)));

/** altstrument's community link label as a core `links` key (lowercase snake_case), or '' when it has none. */
function linkKey(label: string): string {
  return label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[0-9_]+/, '');
}

/**
 * The seed for one entry (without its id). A firmware's `hosts` are its `device` and `also_devices`.
 * A tool's `hosts` are its `runs_on` boards, and the devices it serves (`device`, `also_devices`)
 * go in `works_with`. Devices the registry has no record of are left out, and so is an
 * emptied `hosts` or `works_with`.
 */
export function toSeed(entry: SeedEntry, siteUrl: string): Seed {
  const d = entry.data;
  const served = registryIds([d.device.id, ...(d.also_devices ?? [])]);
  const runsOn = registryIds(d.runs_on ?? []);
  const hosts = d.kind === 'tool' ? runsOn : served;
  const worksWith = d.kind === 'tool' ? served.filter((id) => !runsOn.includes(id)) : [];

  const links: Record<string, string> = {};
  for (const l of d.community ?? []) {
    const key = linkKey(l.label);
    if (key && !(key in links)) links[key] = uri(l.url);
  }

  const fields: SeedFields = {
    name: d.name,
    kind: d.kind,
    summary: d.summary,
    license: d.license,
    ...(d.license_notes ? { license_notes: d.license_notes } : {}),
    authors: d.authors.map((a) => ({ name: a.name, ...(a.url ? { url: uri(a.url) } : {}) })),
    ...(d.homepage ? { homepage: uri(d.homepage) } : {}),
    source_status: d.source_status,
    ...(hosts.length ? { hosts } : {}),
    ...(worksWith.length ? { works_with: worksWith.map((device) => ({ device })) } : {}),
    ...(Object.keys(links).length ? { links } : {}),
  };

  return {
    site: SEED_SITE,
    url: new URL(entry.url, siteUrl).href,
    fields,
    references: { description: d.description?.trim() || d.summary },
  };
}

export interface Collision {
  id: string;
  /** Entry ids sharing the id; the first is the canonical one whose page the seed names. */
  entries: string[];
}

export interface SeedSet {
  /** Seed per computed entry id. */
  seeds: Map<string, Seed>;
  collisions: Collision[];
  /**
   * Ids shared by different projects (a monorepo listed by its root, say), so
   * altstrument can't tell which entry a folder is. No seed is served for them:
   * one project's facts must never seed another's file.
   */
  ambiguous: Collision[];
  /** Ids whose seed has neither `hosts` nor `works_with`. */
  noHosts: string[];
  /** Entries whose source has no recorded repo id (no seed). */
  noForge: number;
}

/**
 * One seed per computed id. Entries sharing an id (one repo listed per device) collapse to the
 * canonical one, the entry without `also_devices`, else the first by id, with the colliding
 * entries' hosts and works_with unioned in.
 */
export function buildSeeds(entries: SeedEntry[], siteUrl: string): SeedSet {
  const groups = new Map<string, SeedEntry[]>();
  let noForge = 0;
  for (const e of [...entries].sort((a, b) => a.id.localeCompare(b.id))) {
    const id = seedIdFor(e);
    if (!id) {
      noForge++;
      continue;
    }
    groups.set(id, [...(groups.get(id) ?? []), e]);
  }

  const seeds = new Map<string, Seed>();
  const collisions: Collision[] = [];
  const ambiguous: Collision[] = [];
  const noHosts: string[] = [];
  for (const [id, group] of groups) {
    const ordered = [...group].sort(
      (a, b) => Number((a.data.also_devices ?? []).length > 0) - Number((b.data.also_devices ?? []).length > 0) || a.id.localeCompare(b.id),
    );
    const names = new Set(ordered.map((e) => e.data.name.trim().toLowerCase()));
    if (names.size > 1) {
      ambiguous.push({ id, entries: ordered.map((e) => e.id) });
      continue;
    }
    const seed = toSeed(ordered[0], siteUrl);
    if (ordered.length > 1) {
      collisions.push({ id, entries: ordered.map((e) => e.id) });
      const parts = ordered.map((e) => toSeed(e, siteUrl).fields);
      const hosts = unique(parts.flatMap((f) => f.hosts ?? []));
      const ww = unique(parts.flatMap((f) => (f.works_with ?? []).map((w) => w.device))).filter((x) => !hosts.includes(x));
      if (hosts.length) seed.fields.hosts = hosts;
      if (ww.length) seed.fields.works_with = ww.map((device) => ({ device }));
    }
    if (!seed.fields.hosts && !seed.fields.works_with) noHosts.push(id);
    seeds.set(id, seed);
  }
  return { seeds, collisions, ambiguous, noHosts, noForge };
}
