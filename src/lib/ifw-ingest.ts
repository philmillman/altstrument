/**
 * Pure parts of claiming (#77, #80): which altstrument entry an author's info.yaml
 * is for, and how its resolved core facts replace the hand-written ones. No Astro
 * imports and no network, so it can be tested and used by scripts.
 *
 * The rules for reading a file (resolution, releases, what is dropped) are
 * ifw-core's (`ingest` from `ifw-core-preview/core`); this module only maps what
 * ingest kept onto altstrument's entry schema. altstrument's own judgments stay
 * altstrument's: status, brick_risk, quality, distribution, install notes,
 * requires_stock, the image and a curated video.
 */
import { LICENSES, type License } from '../content/schema';
import { fromRegistryId } from './registry';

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
 * Pairs info.yaml entries with altstrument entries in one repo.
 * 1. An altstrument entry whose source names a folder matches the info.yaml in that folder.
 * 2. Entries whose source is the repo root: with one info.yaml in the repo, it matches;
 *    otherwise by the author's preferred slug (x-altstrument.slug) against the entry's
 *    slug, then by name. Anything left over is reported, never guessed.
 */
export function matchEntries(found: FoundEntry[], candidates: Candidate[]) {
  const pairs: { found: FoundEntry; candidate: Candidate }[] = [];
  const free = new Set(found);
  const unmatchedCandidates: Candidate[] = [];

  for (const c of candidates.filter((c) => c.dir)) {
    const f = found.find((f) => f.dir === c.dir && free.has(f));
    if (f) {
      pairs.push({ found: f, candidate: c });
      free.delete(f);
    } else unmatchedCandidates.push(c);
  }

  const atRoot = candidates.filter((c) => !c.dir);
  if (atRoot.length && found.length === 1 && free.size === 1 && atRoot.length === 1) {
    pairs.push({ found: found[0], candidate: atRoot[0] });
    free.clear();
  } else {
    for (const c of atRoot) {
      const slug = c.id.split('/')[1];
      const bySlug = [...free].filter((f) => f.entry?.['x-altstrument']?.slug === slug);
      const byName = [...free].filter((f) => f.entry && slugify(String(f.entry.name ?? '')) === slugify(c.name));
      const pick = bySlug.length === 1 ? bySlug[0] : byName.length === 1 ? byName[0] : undefined;
      if (pick) {
        pairs.push({ found: pick, candidate: c });
        free.delete(pick);
      } else unmatchedCandidates.push(c);
    }
  }
  return { pairs, unmatchedFound: [...free], unmatchedCandidates };
}

/** A registry ref as written in `hosts` / `works_with`: a string, or `{ device }`. */
const refOf = (item: unknown): string | undefined =>
  typeof item === 'string' ? item : typeof (item as any)?.device === 'string' ? (item as any).device : undefined;

const YOUTUBE = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//;

export interface ApplyContext {
  /** Repo URL as the forge shows it, for release links. */
  repoUrl: string;
  /** The entry's releases, newest first (from ingest). */
  releases: { version: string; tag: string; date?: string }[];
  /** Ids of altstrument device pages, to check mapped hosts against. */
  devices: Set<string>;
  /** The device page the entry is listed under (its `device`). */
  device: string;
}

/**
 * The entry data with the author's core facts in place of altstrument's, the list
 * of altstrument fields replaced, and the author values that could not be used.
 */
export function applyAuthorFacts(data: Data, author: Data, ctx: ApplyContext) {
  const next: Data = { ...data };
  const fields: string[] = [];
  const unused: Problem[] = [];
  const set = (key: string, value: unknown) => {
    if (value === undefined) return;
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
  set('homepage', author.homepage);
  set('source_status', author.source_status ?? 'open');

  const tags = [...new Set([...(author.features ?? []), ...(author.tags ?? [])])].filter((t) => /^[a-z0-9-]+$/.test(t));
  if (tags.length) set('tags', tags);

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
  const hosts = pages(author.hosts, '/hosts');
  const worksWith = pages(author.works_with, '/works_with');
  if (author.kind === 'tool') {
    if (hosts.length) set('runs_on', hosts);
    set('also_devices', worksWith.filter((d) => d !== ctx.device));
  } else {
    if (hosts.length && !hosts.includes(ctx.device)) {
      unused.push({ pointer: '/hosts', reason: `doesn't name ${ctx.device}, the device this page is listed under; the page stays there` });
    }
    set('also_devices', hosts.filter((d) => d !== ctx.device));
  }
  if (author.kind && author.kind !== data.kind) set('kind', author.kind);

  // The release list comes from the forge. A hand-kept version for the same release
  // keeps its spelling and altstrument's notes (curated release summaries).
  if (ctx.releases.length) {
    const repo = ctx.repoUrl.replace(/\/$/, '');
    const bare = (v: string) => v.replace(/^[vV]/, '');
    const kept = new Map<string, Data>((data.versions ?? []).map((v: Data) => [bare(String(v.version)), v]));
    set(
      'versions',
      ctx.releases.map((r) => {
        const old = kept.get(bare(r.version));
        return {
          version: old?.version ?? r.version,
          ...(r.date ? { date: new Date(r.date) } : old?.date ? { date: old.date } : {}),
          url: `${repo}/releases/tag/${encodeURIComponent(r.tag)}`,
          ...(old?.notes ? { notes: old.notes } : {}),
        };
      }),
    );
  }

  // The author's main video, unless a curator already chose one.
  const media: Data[] = Array.isArray(author.media) ? author.media : [];
  const featured = author['x-altstrument']?.featured_video;
  const video = typeof featured === 'number' ? media[featured] : media.find((m) => m?.type === 'video');
  if (video?.type === 'video' && typeof video.url === 'string') {
    if (!YOUTUBE.test(video.url)) unused.push({ pointer: '/media', reason: 'altstrument embeds YouTube videos only' });
    else if (!data.video) set('video', { url: video.url, first_party: true, ...(video.version ? { version: String(video.version) } : {}) });
  }

  if (typeof author.links?.discussion === 'string' && /^https?:/.test(author.links.discussion)) {
    const community = [...(data.community ?? [])];
    if (!community.some((l: Data) => l.url === author.links.discussion)) {
      set('community', [...community, { label: 'Discussion', url: author.links.discussion }]);
    }
  }

  return { data: next, fields, unused };
}
