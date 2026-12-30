/**
 * Pure parts of claiming (#77, #80): which altstrument entry an author's info.yaml
 * is for, and how its resolved core facts replace the hand-written ones. No Astro
 * imports and no network, so it can be tested and used by scripts.
 *
 * The rules for reading a file (resolution, releases, what is dropped) are
 * ifw-core's (`ingest` from `instrument-firmware/core`); this module only maps what
 * ingest kept onto altstrument's entry schema. altstrument's own judgments stay
 * altstrument's: status, brick_risk, quality, distribution, tags, install notes,
 * requires_stock, a curated image and a curated video. Where the author says nothing, the
 * value already there stays. The author also wins over whatever The Firmware Hub filled in
 * (src/loaders/firmware-hub.ts), its picture and video included, and the entry's `hub`
 * credit then no longer names those fields.
 */
import { sameVersion } from 'instrument-firmware/core';
import { LICENSES, type License } from '../content/schema';
import { youtubeId } from './media';
import { fromRegistryId, toRegistryIds } from './registry';

type Data = Record<string, any>;

export interface Problem {
  pointer: string;
  reason: string;
}

/** One info.yaml found in a repo, after ingest. */
export interface FoundEntry {
  id: string;
  /** Directory holding info.yaml ('' for the repo root). */
  dir: string;
  /** What ingest kept; undefined when the file was rejected. */
  entry?: Data;
}

/** An altstrument entry that points into the repo. */
export interface Candidate {
  /** Collection id, `<device>/<slug>`. */
  id: string;
  /** Folder its `source` points at ('' for the repo root). */
  dir: string;
  name: string;
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Pairs info.yaml entries with altstrument entries in one repo. One file claims every
 * entry that lists its project, such as a port filed once per device, so their pages
 * never state different facts.
 * 1. Entries whose source names a folder take the info.yaml in that folder.
 * 2. Entries whose source is the repo root take the repo's only info.yaml, unless
 *    another entry names its folder.
 * In both cases, when the entries sharing that source are different projects (different
 * names), and for any other root entry, the author's preferred slug
 * (x-altstrument.slug) and then the name decide. Anything left over is reported, never
 * guessed.
 */
export function matchEntries(found: FoundEntry[], candidates: Candidate[]) {
  const pairs: { found: FoundEntry; candidate: Candidate }[] = [];
  const unmatchedCandidates: Candidate[] = [];

  const byDir = new Map<string, Candidate[]>();
  for (const c of candidates) byDir.set(c.dir, [...(byDir.get(c.dir) ?? []), c]);

  const named = (c: Candidate, files: FoundEntry[]) => {
    const bySlug = files.filter((f) => f.entry?.['x-altstrument']?.slug === c.id.split('/')[1]);
    const byName = files.filter((f) => f.entry && slugify(String(f.entry.name ?? '')) === slugify(c.name));
    return bySlug.length === 1 ? bySlug[0] : byName.length === 1 ? byName[0] : undefined;
  };

  for (const [dir, group] of byDir) {
    const files = dir ? found.filter((f) => f.dir === dir) : found;
    const oneProject = new Set(group.map((c) => slugify(c.name))).size === 1;
    const only = files.length === 1 && oneProject && (dir || !files[0].dir || !byDir.has(files[0].dir)) ? files[0] : undefined;
    for (const c of group) {
      const pick = only ?? named(c, files);
      if (pick) pairs.push({ found: pick, candidate: c });
      else unmatchedCandidates.push(c);
    }
  }
  const claimed = new Set(pairs.map((p) => p.found));
  return { pairs, unmatchedFound: found.filter((f) => !claimed.has(f)), unmatchedCandidates };
}

/** A registry ref as written in `hosts` / `works_with`: a string, or `{ device }`. */
const refOf = (item: unknown): string | undefined =>
  typeof item === 'string' ? item : typeof (item as any)?.device === 'string' ? (item as any).device : undefined;

/** Notes the Firmware Hub loader writes, which don't outlive the value they are about. */
const HUB_VERSION_NOTE = /^Newest version on The Firmware Hub/;
const HUB_LICENSE_NOTE = /^The Firmware Hub says: /;

const YOUTUBE = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//;

export interface ApplyContext {
  /** Repo URL as the forge shows it, for release links. */
  repoUrl: string;
  /** The entry's releases, newest first (from ingest). Hand-written ones (spec §4.3) have no tag. */
  releases: { version: string; tag?: string; date?: string }[];
  /** Ids of altstrument device pages, to check mapped hosts against. */
  devices: Set<string>;
  /** Raw file URL of the info.yaml's folder, ending in a slash, for media kept in the repo. */
  rawBase?: string;
  /** The device page the entry is listed under (its `device`). */
  device: string;
  /**
   * The other entries the same file claims: the device each is filed under, and the
   * devices it lists in also_devices or runs_on. Keeps one project from being listed
   * twice on a device.
   */
  siblings?: { device: string; listed: string[] }[];
  /** Whether this entry, of those the file claims, lists devices none of them has yet. Default true. */
  takesNew?: boolean;
}

/**
 * The entry data with the author's core facts in place of altstrument's, the list
 * of altstrument fields replaced, and the author values that could not be used.
 */
export function applyAuthorFacts(data: Data, author: Data, ctx: ApplyContext) {
  const next: Data = { ...data };
  const fields: string[] = [];
  const unused: Problem[] = [];
  /** Fields the author set, changed or not. */
  const said = new Set<string>();
  const fromHub = (key: string): boolean => !!data.hub?.fields.includes(key);
  const set = (key: string, value: unknown) => {
    if (value === undefined) return;
    said.add(key);
    if (JSON.stringify(next[key]) !== JSON.stringify(value)) fields.push(key);
    next[key] = value;
  };

  set('name', author.name);
  set('summary', author.summary);
  set('description', author.description);
  if (Array.isArray(author.authors)) {
    set('authors', author.authors.map((a: Data) => ({ name: a.name, ...(a.url ? { url: a.url } : {}) })));
  }
  if (typeof author.license === 'string') {
    if ((LICENSES as readonly string[]).includes(author.license)) set('license', author.license as License);
    else unused.push({ pointer: '/license', reason: `altstrument doesn't list the licence "${author.license}" yet; kept its own` });
  }
  if ('license_notes' in author) set('license_notes', author.license_notes);
  else if (said.has('license') && HUB_LICENSE_NOTE.test(data.license_notes ?? '')) delete next.license_notes;
  set('homepage', author.homepage);
  // Silence isn't a claim that the source is open, though that is core's default.
  set('source_status', author.source_status);

  // Hardware: registry ids to device pages. The primary `device` keeps the page's URL.
  const pages = (list: unknown, pointer: string) => {
    const out: string[] = [];
    (Array.isArray(list) ? list : []).forEach((item, i) => {
      const ref = refOf(item);
      if (!ref) return;
      const page = fromRegistryId(ref);
      if (page && ctx.devices.has(page)) out.push(page);
      else unused.push({ pointer: `${pointer}/${i}`, reason: `no altstrument device page for "${ref}"` });
    });
    return [...new Set(out)];
  };
  /**
   * Replaces a device list with the pages the author named. It stays as it is when they
   * named none. Devices the registry has no record of are kept, because an author can't
   * name them, and devices a sibling entry already covers are left to it.
   */
  const setDevices = (key: 'also_devices' | 'runs_on', named: string[]) => {
    if (!named.length) return;
    const curated: string[] = data[key] ?? [];
    const siblings = ctx.siblings ?? [];
    const elsewhere = (d: string) =>
      d === ctx.device ||
      siblings.some((s) => s.device === d) ||
      (!curated.includes(d) && (ctx.takesNew === false || siblings.some((s) => s.listed.includes(d))));
    const wanted = new Set([...named.filter((d) => !elsewhere(d)), ...curated.filter((d) => !toRegistryIds(d).length)]);
    set(key, [...curated.filter((d) => wanted.has(d)), ...[...wanted].filter((d) => !curated.includes(d))]);
  };
  const hosts = pages(author.hosts, '/hosts');
  const worksWith = pages(author.works_with, '/works_with');
  if (author.kind === 'tool') {
    setDevices('runs_on', hosts);
    setDevices('also_devices', worksWith);
  } else {
    if (hosts.length && !hosts.includes(ctx.device)) {
      unused.push({ pointer: '/hosts', reason: `doesn't name ${ctx.device}, the device this page is listed under; the page stays there` });
    }
    setDevices('also_devices', hosts);
  }
  if (author.kind && author.kind !== data.kind) set('kind', author.kind);

  // The forge's releases win for the versions they cover. A hand-kept row for the same
  // release keeps its spelling and altstrument's notes (curated release summaries), and
  // rows the forge doesn't have stay as history. The site sorts the list by date. An
  // author's hand-written version (no tag) links nowhere unless the hand-kept row did.
  if (ctx.releases.length) {
    const repo = ctx.repoUrl.replace(/\/$/, '');
    const bare = (v: string) => v.replace(/^[vV]/, '');
    const rows: Data[] = data.versions ?? [];
    const tagOf = (v: Data) => String(v.url ?? '').split('/releases/tag/')[1];
    type Release = ApplyContext['releases'][number];
    const tests: ((v: Data, r: Release) => boolean)[] = [
      (v, r) => r.tag !== undefined && [r.tag, encodeURIComponent(r.tag)].includes(tagOf(v)),
      (v, r) => bare(String(v.version)) === bare(r.version),
      (v, r) => sameVersion(String(v.version), r.version),
    ];
    const rowFor = (r: Release) => {
      for (const test of tests) {
        const row = rows.find((v) => test(v, r));
        if (row) return row;
      }
      return undefined;
    };
    const used = new Set<Data>();
    const released = ctx.releases.map((r) => {
      const old = rowFor(r);
      if (old) used.add(old);
      return {
        version: old?.version ?? r.version,
        ...(r.date ? { date: new Date(r.date) } : old?.date ? { date: old.date } : {}),
        ...(r.tag !== undefined ? { url: `${repo}/releases/tag/${encodeURIComponent(r.tag)}` } : old?.url ? { url: old.url } : {}),
        ...(old?.notes && !HUB_VERSION_NOTE.test(old.notes) ? { notes: old.notes } : {}),
      };
    });
    set('versions', [...released, ...rows.filter((v) => !used.has(v))]);
  }

  // The author's main video and picture, unless a curator already chose one.
  const media: Data[] = Array.isArray(author.media) ? author.media : [];
  const featured = author['x-altstrument']?.featured_video;
  const video = typeof featured === 'number' ? media[featured] : media.find((m) => m?.type === 'video');
  if (video?.type === 'video' && typeof video.url === 'string') {
    if (!YOUTUBE.test(video.url)) unused.push({ pointer: '/media', reason: 'altstrument embeds YouTube videos only' });
    else if (!data.video || fromHub('video')) set('video', { url: video.url, first_party: true, ...(video.version ? { version: String(video.version) } : {}) });
  }

  if (said.has('video') && data.videos?.length) {
    const id = youtubeId(next.video.url);
    next.videos = data.videos.filter((v: Data) => youtubeId(v.url) !== id);
  }
  const image = media.find((m) => m?.type === 'image');
  if (image && (!data.image || fromHub('image'))) {
    const url = image.url ?? (ctx.rawBase && image.file ? ctx.rawBase + String(image.file).split('/').map(encodeURIComponent).join('/') : undefined);
    if (typeof url === 'string' && url.startsWith('https://')) {
      set('image', {
        url,
        alt: String(image.alt ?? `${next.name}, picture from the project's repository`).slice(0, 200),
        credit: next.authors[0].name,
        source_url: ctx.repoUrl,
        first_party: true,
      });
    }
  }

  // `play` and `cheat_sheet` are not among the spec's named links, but it allows others.
  // They replace the ones inherited from The Firmware Hub (`hub_play` and so on).
  const links: Record<string, string> = {};
  for (const key of ['play', 'editor', 'cheat_sheet']) {
    const link = author.links?.[key];
    if (typeof link !== 'string') continue;
    if (/^https?:/.test(link)) {
      links[key] = link;
      said.add(`hub_${key}`);
      if (next[`hub_${key}`]) fields.push(`hub_${key}`);
      delete next[`hub_${key}`];
    } else unused.push({ pointer: `/links/${key}`, reason: 'only a web address can be linked, not a path in the repo' });
  }

  if (typeof author.links?.discussion === 'string' && /^https?:/.test(author.links.discussion)) {
    const community = [...(data.community ?? [])];
    if (!community.some((l: Data) => l.url === author.links.discussion)) {
      set('community', [...community, { label: 'Discussion', url: author.links.discussion }]);
    }
  }

  if (data.hub) next.hub = { ...data.hub, fields: data.hub.fields.filter((k: string) => !said.has(k)) };
  return { data: next, fields, unused, links: Object.keys(links).length ? links : undefined };
}
