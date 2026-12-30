/**
 * Build-time content loader for The Firmware Hub's list of M-VAVE FM-1 firmware.
 *
 * Reads https://thefirmwarehub.com/catalog.json, which carries what each maker wrote in
 * their repo's `fmhub.json` plus what The Firmware Hub read from the newest release, and adds a
 * `firmwares` entry for every firmware the catalog does not list yet, and The Firmware Hub's
 * version to entries that lack it. Nothing is written to the repo. Format and terms: https://thefirmwarehub.com/kb/#data
 *
 * A hand-written entry always wins. A firmware is left out when:
 *   - a file entry on the same device has the same source repo, by URL or by GitHub
 *     repo id (so a rename or transfer upstream doesn't list a project twice), links
 *     to its page there, or has the same name;
 *   - its repo is on the /discover `ignore` list or the exclusion list, i.e. the
 *     maintainer turned it down or its author asked not to be listed;
 *   - its repo is gone, or GitHub could not say which repo it is.
 * So writing a file for a synced firmware replaces the synced entry. A repo filed only
 * under another device (an SMK-37 firmware with an FM-1 build) does get an FM-1 entry,
 * as on The Firmware Hub.
 *
 * On a hand-written entry The Firmware Hub's fields are the default: its text becomes the summary,
 * and its picture, YouTube video, homepage and play / editor / cheat sheet links are used
 * where it has them (see applyHub). Ours stay for what The Firmware Hub has no field for, and:
 *   - name and author, unless the maker set them in fmhub.json: otherwise they are the
 *     Hub's own shorthand from when the firmware was listed;
 *   - the licence, unless ours is `unspecified`: The Firmware Hub repeats GitHub's reading of the
 *     LICENSE file, which misses "or later" and parts under other terms.
 * The entry's `hub` field records which fields these are; its page and the API credit the
 * Hub with it. An info.yaml claim (./info-yaml.ts) is applied later and wins.
 *
 * It also gets The Firmware Hub's version when it has no row for it, by the rules of
 * `pnpm releases:sync` (scripts/lib/releases.ts): a tagged release, newer than the rows
 * there, not in `skip_releases`, spelled like the entry's own, and a pre-release only if
 * the entry lists one.
 *
 * Only `firmwares` is read. The Firmware Hub's SMK-37 section has versions and card texts but no
 * names, authors or repos, so there is not enough in it for an entry.
 *
 * Network behaviour:
 *   - The Firmware Hub asks for at most one read a day. The rows used are kept in
 *     node_modules/.astro (which CI and Cloudflare keep between builds) and reused for
 *     24 hours, then revalidated with the ETag.
 *   - One GitHub API call per firmware not matched by URL or a recorded repo id, once
 *     per refresh. GITHUB_TOKEN raises the rate limit.
 *   - ALTSTRUMENT_SKIP_REMOTE=1 uses the cached copy, or adds nothing without one.
 *   - It never fails the build: the hand-written FM-1 entries stand without it. If the
 *     Hub is unreachable the last copy is used, whatever its age.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Loader, LoaderContext } from 'astro/loaders';
import type { DataEntry } from 'astro:content';
import { parse } from 'yaml';
import { COMMIT_VERSION, isoDay, listed as hasTag, skippedOnPurpose, versionSpelling } from '../../scripts/lib/releases';
import { excludedBy } from '../lib/exclusions';
import { repoIdFor } from '../lib/forge-ids';
import { parseSource } from '../lib/forge-url';
import { youtubeId } from '../lib/media';
import { politeFetch } from '../lib/polite-fetch';
import { fromRegistryId } from '../lib/registry';
import { slugify } from '../lib/slug';
import { makeUrlMatcher, type UrlPattern } from '../lib/url-match';
import { checkDemo, type Demo, httpUrl, isoDate, mapLicense, toSummary } from './workshop-computer';

const CATALOG_URL = 'https://thefirmwarehub.com/catalog.json';
const DEVICE = 'm-vave-fm-1';
const LABEL = 'Firmware Hub';
// From the repo root: Astro bundles this module elsewhere, so import.meta.url can't find these.
const CACHE_FILE = `${process.cwd()}/node_modules/.astro/firmware-hub.json`;
const IGNORE_FILE = `${process.cwd()}/.claude/skills/discover/config.yaml`;
/** Bump when HubRow or the cache's shape changes. */
const CACHE_VERSION = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const hubPage = (id: string) => `https://thefirmwarehub.com/firmware/${encodeURIComponent(id)}/`;
const repoUrl = (repo: string) => `https://github.com/${repo}`;

// ---- The Firmware Hub's data ----------------------------------------------------------

/** The catalog.json fields used here. */
interface HubRow {
  id: string;
  name: string;
  author: string;
  /** GitHub `owner/repo`, sometimes an old name. */
  repo: string;
  /** The card text: the maker's (fmhub.json `what`) or The Firmware Hub's. Up to 300 characters, cut with "…". */
  what: string;
  kinds: string[];
  devices: string[];
  license?: string;
  site?: string;
  version?: string;
  date?: string;
  release?: string;
  /** The release's tag; not set for a package that is not on a release. */
  tag?: string;
  beta: boolean;
  video?: string;
  play?: string;
  editor?: string;
  cheat?: string;
  /** The maker's fmhub.json is in use, and sets these itself. */
  own?: { what: boolean; name: boolean; author: boolean };
  /** The maker's own installer, when The Firmware Hub does not install it itself. */
  install?: string;
  /** Path of the maker's card picture in their repo. */
  image?: string;
  /** Works only on FM-1s with the first flash chip. */
  oldChip: boolean;
  generative: boolean;
  ambient: boolean;
}

/** What GitHub says a repo is now; `gone` when it is deleted or private. */
type RepoNow = { id: string; name: string } | { gone: true };

interface Cache {
  version: number;
  fetchedAt: number;
  etag?: string;
  rows: HubRow[];
  repos: Record<string, RepoNow>;
  /** oEmbed answers by video URL. */
  demos: Record<string, Demo>;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map(str).filter((s): s is string => !!s);

/** One catalog.json item, or undefined when it lacks what an entry needs. */
function toRow(raw: any): HubRow | undefined {
  const [id, name, author, repo, what] = [raw?.id, raw?.name, raw?.author, raw?.repo, raw?.what].map(str);
  if (!id || !name || !author || !what || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return undefined;
  // `blocked`: The Firmware Hub does not use this fmhub.json for this firmware.
  const own = raw.fmhub?.blocked ? undefined : raw.fmhub?.data;
  return {
    id,
    name,
    author,
    repo,
    what,
    kinds: strings(raw.kind),
    devices: strings(raw.devices),
    license: str(raw.lic),
    site: httpUrl(raw.site),
    version: str(raw.version),
    date: isoDate(raw.date),
    release: httpUrl(raw.release),
    tag: str(raw.tag),
    beta: raw.beta === true,
    video: httpUrl(raw.video),
    play: httpUrl(raw.play),
    editor: httpUrl(raw.editor),
    cheat: httpUrl(raw.cheat),
    own: own ? { what: own.what === raw.what, name: !!str(own.name), author: !!str(own.author) } : undefined,
    install: httpUrl(raw.install),
    image: raw.fmhub?.image_error ? undefined : str(own?.image),
    oldChip: raw.chip === 'old',
    generative: raw.generative === true,
    ambient: raw.ambient === true,
  };
}

function readCache(): Cache | undefined {
  try {
    const cache = JSON.parse(readFileSync(CACHE_FILE, 'utf8')) as Cache;
    return cache.version === CACHE_VERSION ? cache : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(cache: Cache) {
  mkdirSync(dirname(CACHE_FILE), { recursive: true });
  writeFileSync(CACHE_FILE, JSON.stringify(cache));
}

/** The Firmware Hub's rows, read at most once a day. `fresh` is true when they were just read or revalidated. */
async function readHub(logger: LoaderContext['logger']): Promise<{ cache: Cache; fresh: boolean } | undefined> {
  const old = readCache();
  if (process.env.ALTSTRUMENT_SKIP_REMOTE) return old && { cache: old, fresh: false };
  if (old && Date.now() - old.fetchedAt < DAY_MS) return { cache: old, fresh: false };
  try {
    const res = await politeFetch(CATALOG_URL, {
      headers: { Accept: 'application/json', ...(old?.etag ? { 'If-None-Match': old.etag } : {}) },
      timeoutMs: 60_000,
    });
    if (res.status === 304 && old) return { cache: { ...old, fetchedAt: Date.now() }, fresh: true };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = ((await res.json()) as { firmwares?: unknown }).firmwares;
    if (!Array.isArray(items) || !items.length) throw new Error('no firmwares in the response');
    const rows = items.map(toRow).filter((r): r is HubRow => !!r);
    if (!rows.length) throw new Error('no usable firmwares in the response; has the format changed?');
    if (rows.length < items.length) logger.warn(`${LABEL}: ${items.length - rows.length} item(s) without an id, name, author, repo or text`);
    const cache = { version: CACHE_VERSION, fetchedAt: Date.now(), etag: res.headers.get('etag') ?? undefined, rows, repos: old?.repos ?? {}, demos: old?.demos ?? {} };
    return { cache, fresh: true };
  } catch (e) {
    logger.warn(`${LABEL}: ${CATALOG_URL}: ${(e as Error).message}; ${old ? 'using the last copy' : 'no firmware added'}`);
    return old && { cache: old, fresh: false };
  }
}

/**
 * GitHub repo ids of the entries this loader added, by normalised repo URL. They have no
 * file, so src/data/forge-ids.json doesn't know them; the info.yaml loader needs the id to
 * let their makers claim them.
 */
export const addedRepoIds = new Map<string, string>();

/** Which repo `owner/repo` is today. GitHub follows renames and transfers. Throws when it can't say. */
async function lookupRepo(repo: string): Promise<RepoNow> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await politeFetch(`https://api.github.com/repos/${repo}`, { headers, timeoutMs: 30_000, robots: false });
  if (res.status === 404 || res.status === 451) return { gone: true };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as { id: number; full_name: string };
  return { id: String(json.id), name: json.full_name };
}

// ---- entry construction ------------------------------------------------------

const KIND_TAGS: Record<string, string> = {
  synth: 'synth-engine',
  groove: 'groovebox',
  drums: 'drums',
  chords: 'chords',
  tracker: 'tracker',
};

/** The card text as a summary: whole sentences when it is over the schema's 280 characters or was cut by The Firmware Hub. */
function summarize(what: string): string {
  const flat = what.replace(/\s+/g, ' ').trim();
  if (flat.length <= 280 && !flat.endsWith('…')) return toSummary(flat);
  const sentences = /^.*[.!?](?=\s)/.exec(flat.slice(0, 281));
  return toSummary(sentences ? sentences[0] : flat.replace(/…$/, ''));
}

const versionNote = (row: HubRow) => `Newest version on The Firmware Hub${row.beta ? ', marked beta' : ''}.`;

const PRERELEASE = /(?:^|[^a-z])(?:alpha|beta|rc|pre(?:-?release)?)(?![a-z])/i;

/** Compares the numbers in two version strings, left to right. */
function newerNumbers(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => (v.match(/\d+/g) ?? []).map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/** The versions[] row a hand-written entry lacks, or undefined when it needs none. */
function missingVersion(row: HubRow, data: any) {
  if (!row.tag || !row.date || !row.release) return undefined;
  const rows = (data.versions as { version: string; date?: Date; url?: string; notes?: string }[])
    .map((v) => ({ ...v, date: v.date && isoDay(v.date) }))
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  const top = rows[0];
  // A commit row at the top is replaced by hand, as in releases:sync.
  if (!top?.date || COMMIT_VERSION.test(top.version)) return undefined;
  if (hasTag(rows, row.tag) || skippedOnPurpose(data.skip_releases, row.tag)) return undefined;
  if (row.beta && !rows.some((v) => PRERELEASE.test(`${v.version} ${v.notes ?? ''}`))) return undefined;
  const version = versionSpelling(rows)(row.tag);
  if (row.date < top.date || (row.date === top.date && !newerNumbers(version, top.version))) return undefined;
  return { version, date: new Date(row.date), url: row.release, notes: versionNote(row) };
}

const hubTags = (row: HubRow): string[] => [
  ...new Set(
    [
      ...row.kinds.map((k) => KIND_TAGS[k]),
      row.generative && 'generative',
      row.ambient && 'ambient',
      row.play && 'emulator',
      row.editor && 'editor',
    ].filter((t): t is string => !!t),
  ),
];

/** The Firmware Hub's `site`, unless that is just the repo. */
const siteOf = (row: HubRow) => (row.site && parseSource(row.site)?.key !== parseSource(repoUrl(row.repo))?.key ? row.site : undefined);

const videoOf = (row: HubRow, demo?: Demo) =>
  demo?.ok ? { url: demo.url, title: demo.title, credit: demo.credit, first_party: true, found_via: hubPage(row.id) } : undefined;

const imageOf = (row: HubRow, repo: string) =>
  row.image
    ? {
        url: `https://raw.githubusercontent.com/${repo}/HEAD/${row.image.split('/').map(encodeURIComponent).join('/')}`,
        alt: `${row.name}, picture from the project's repository`,
        credit: row.author,
        source_url: repoUrl(repo),
        first_party: true,
      }
    : undefined;

const licenseNote = (row: HubRow) => `The Firmware Hub says: ${row.license}`;

/** Where an entry's Hub fields came from, for its page and the API. */
const provenance = (row: HubRow, repo: string, fields: string[]) => ({
  page: hubPage(row.id),
  ...(row.own?.what ? { file: `${repoUrl(repo)}/blob/HEAD/fmhub.json` } : {}),
  fields,
});

/** A hand-written entry's data with The Firmware Hub's fields in place of ours, see the top of this file. */
function applyHub(data: any, row: HubRow, repo: string, demo?: Demo): Record<string, any> {
  const next = { ...data };
  const fields: string[] = [];
  const set = (key: string, value: unknown) => {
    if (value === undefined) return;
    next[key] = value;
    fields.push(key);
  };
  set('summary', summarize(row.what));
  if (row.own?.name) set('name', row.name);
  // The Firmware Hub has one name and no link: keep our link and any co-authors.
  if (row.own?.author) set('authors', [{ ...data.authors[0], name: row.author }, ...data.authors.slice(1)]);
  set('homepage', siteOf(row));
  set('hub_play', row.play);
  set('hub_editor', row.editor);
  set('hub_cheat_sheet', row.cheat);
  const license = data.license === 'unspecified' ? mapLicense(row.license ?? '') : undefined;
  if (license) {
    set('license', license);
    next.license_notes = licenseNote(row); // ours explained why there was none
  }
  const video = videoOf(row, demo);
  if (video) {
    const ours = [data.video, ...data.videos].filter((v) => v && youtubeId(v.url) !== youtubeId(video.url));
    set('video', video);
    next.videos = ours;
  }
  if (!next.video) set('image', imageOf(row, repo));
  next.tags = [...new Set([...data.tags, ...hubTags(row)])];
  const version = missingVersion(row, data);
  if (version) {
    next.versions = [version, ...data.versions];
    fields.push('versions');
  }
  next.hub = provenance(row, repo, fields);
  return next;
}

async function buildEntry(row: HubRow, repo: string, demo?: Demo): Promise<Record<string, unknown>> {
  const source = repoUrl(repo);
  const summary = summarize(row.what);
  const license = mapLicense(row.license ?? '') ?? 'unspecified';
  const page = hubPage(row.id);
  const also = [...new Set(row.devices.map((d) => fromRegistryId(d)))].filter((d) => d && d !== DEVICE);

  const install = row.install
    ? `Install it from the maker's own installer: ${row.install}`
    : `Install it over USB from its page on The Firmware Hub (${page})${row.tag ? ", or use the .fwsc package from the project's release" : ''}.`;
  const chip = 'The Firmware Hub marks this version as made for the first FM-1 flash chip only. Do not install it on a newer FM-1 (flash chip 0xB36014).';

  const entry: Record<string, unknown> = {
    device: DEVICE,
    also_devices: also.length ? also : undefined,
    name: row.name,
    kind: 'firmware',
    summary,
    description: row.what.length > 280 ? row.what : undefined,
    status: row.date && Date.now() - Date.parse(row.date) <= 365 * DAY_MS ? 'active' : 'unknown',
    authors: [{ name: row.author, url: repoUrl(repo.split('/')[0]) }],
    source,
    source_status: 'open', // a condition for being listed on The Firmware Hub
    license,
    // The Firmware Hub passes on GitHub's reading, which can't tell "only" from "or later".
    license_notes:
      row.license && (license === 'unspecified' || (license.endsWith('-only') && !row.license.endsWith('-only')))
        ? licenseNote(row)
        : undefined,
    homepage: siteOf(row),
    hub_play: row.play,
    hub_editor: row.editor,
    hub_cheat_sheet: row.cheat,
    distribution: 'browser-installer',
    install_notes: row.oldChip ? `${install} ${chip}` : install,
    tags: hubTags(row),
    versions: row.version
      ? [{ version: row.version, date: row.date, url: row.release, notes: versionNote(row) }]
      : undefined,
    video: videoOf(row, demo),
    image: demo?.ok ? undefined : imageOf(row, repo),
    generated_from: page,
  };
  for (const k of Object.keys(entry)) if (entry[k] === undefined) delete entry[k];
  // The fields that carry The Firmware Hub's data; the rest is fixed or worked out here.
  const theirs = ['summary', 'description', 'name', 'authors', 'license', 'homepage', 'hub_play', 'hub_editor', 'hub_cheat_sheet', 'video', 'image', 'versions'];
  entry.hub = provenance(row, repo, theirs.filter((k) => k in entry && !(k === 'license' && license === 'unspecified')));
  return entry;
}

// ---- loader ------------------------------------------------------------------

/** The repos the maintainer turned down in /discover. */
function ignoredRepos(): (url: string) => UrlPattern | undefined {
  const config = parse(readFileSync(IGNORE_FILE, 'utf8')) as { ignore?: UrlPattern[] };
  return makeUrlMatcher(config.ignore ?? []);
}

/** What the store already lists on the FM-1, as the keys a Hub row is compared by. */
function listedKeys(store: LoaderContext['store']) {
  /** Entries per repo, by repo URL and by GitHub repo id. */
  const repos = new Map<string, DataEntry[]>();
  const names = new Set<string>();
  /** Entries by The Firmware Hub page their homepage links to. */
  const links = new Map<string, DataEntry>();
  const add = (key: string, entry: DataEntry) => repos.set(key, [...(repos.get(key) ?? []), entry]);
  for (const [, entry] of store.entries()) {
    const d = entry.data as any;
    if ((d.device?.id ?? d.device) !== DEVICE && !d.also_devices?.includes(DEVICE)) continue;
    names.add(slugify(d.name));
    if (d.homepage) links.set(d.homepage.replace(/\/*$/, '/'), entry);
    const src = d.source && parseSource(d.source);
    if (!src) continue;
    add(src.key, entry);
    const known = repoIdFor(d.source);
    if (known?.forge === 'github') add(known.repoId, entry);
  }
  return { repos, names, links };
}

async function loadHub({ store, logger, parseData, generateDigest }: LoaderContext): Promise<void> {
  const hub = await readHub(logger);
  if (!hub) return;
  const { cache, fresh } = hub;
  const listed = listedKeys(store);
  const isIgnored = ignoredRepos();
  const repos: Cache['repos'] = {};
  const skipped: string[] = [];
  let already = 0;
  let turnedDown = 0;
  let added = 0;
  const demos: Cache['demos'] = {};
  /** oEmbed's answer for a row's YouTube video, asked again at each refresh. */
  const demoFor = async (row: HubRow): Promise<Demo | undefined> => {
    if (!row.video || !youtubeId(row.video)) return undefined;
    const kept = cache.demos[row.video];
    const demo = (kept && !fresh) || process.env.ALTSTRUMENT_SKIP_REMOTE ? kept : await checkDemo(row.video);
    if (demo) demos[row.video] = demo;
    return demo;
  };
  /** Hub rows whose repo has entries here. */
  const matched: { row: HubRow; entries: DataEntry[] }[] = [];

  for (const row of cache.rows) {
    const url = repoUrl(row.repo);
    const recorded = repoIdFor(url)?.repoId;
    if (!row.devices.includes(DEVICE)) continue;
    const linked = listed.links.get(hubPage(row.id));
    const entries = linked ? [linked] : (listed.repos.get(url.toLowerCase()) ?? (recorded ? listed.repos.get(recorded) : undefined));
    if (entries) matched.push({ row, entries });
    if (entries || listed.names.has(slugify(row.name))) {
      already++;
      continue;
    }
    if (isIgnored(url) || excludedBy(url)) {
      turnedDown++;
      continue;
    }

    let now: RepoNow | undefined = cache.repos[row.repo];
    if ((fresh || !now) && !process.env.ALTSTRUMENT_SKIP_REMOTE) {
      try {
        now = await lookupRepo(row.repo);
      } catch (e) {
        logger.warn(`${LABEL}: ${row.repo}: ${(e as Error).message}${now ? '; using the last answer' : ''}`);
      }
    }
    if (!now) {
      skipped.push(`${row.id}: could not look up ${row.repo}, so it may be listed under another name`);
      continue;
    }
    repos[row.repo] = now;
    if ('gone' in now) {
      skipped.push(`${row.id}: ${row.repo} is gone or private`);
      continue;
    }
    const nowUrl = repoUrl(now.name);
    const renamed = listed.repos.get(now.id) ?? listed.repos.get(nowUrl.toLowerCase());
    if (renamed) {
      matched.push({ row, entries: renamed });
      already++;
      continue;
    }
    if (isIgnored(nowUrl) || excludedBy(nowUrl)) {
      turnedDown++;
      continue;
    }

    // Named like the hand-written files, so the URL stays when someone writes one.
    const id = [slugify(row.name), slugify(row.id)].filter(Boolean).map((s) => `${DEVICE}/${s}`).find((i) => !store.has(i));
    if (!id) {
      skipped.push(`${row.id}: its page address is taken`);
      continue;
    }
    try {
      const entry = await buildEntry(row, now.name, await demoFor(row));
      if ([entry.homepage, entry.generated_from].some((u) => typeof u === 'string' && excludedBy(u))) {
        turnedDown++;
        continue;
      }
      const data = await parseData({ id, data: entry });
      store.set({ id, data, digest: generateDigest(entry) });
      addedRepoIds.set(nowUrl.toLowerCase(), now.id);
      added++;
      logger.info(`${LABEL}: added ${id} (${now.name})`);
    } catch (e) {
      skipped.push(`${row.id}: ${(e as Error).message.split('\n')[0]}`);
    }
  }

  let filled = 0;
  let newer = 0;
  for (const { row, entries } of matched) {
    // One firmware and one entry in the repo belong together; with more of either, The Firmware Hub's id or the name decides.
    const alone = entries.length === 1 && matched.filter((m) => m.entries.some((e) => e.id === entries[0].id)).length === 1;
    const entry = alone
      ? entries[0]
      : (entries.find((e) => e.id === `${DEVICE}/${slugify(row.id)}`) ?? entries.find((e) => slugify((e.data as any).name) === slugify(row.name)));
    // An entry filed under another device keeps its own text: The Firmware Hub's is about the FM-1.
    const d = entry?.data as any;
    if (!entry || (d.device?.id ?? d.device) !== DEVICE) continue;
    const repo = parseSource(d.source ?? '')?.forge === 'github' ? parseSource(d.source)!.path : row.repo;
    const applied = applyHub(d, row, repo, await demoFor(row));
    // Two projects with one name would be hard to tell apart in the FM-1 list.
    if (applied.name !== d.name && slugify(applied.name) !== slugify(d.name) && listed.names.has(slugify(applied.name))) {
      applied.name = d.name;
      applied.hub.fields = applied.hub.fields.filter((k: string) => k !== 'name');
    }
    if ([applied.homepage, applied.hub_play, applied.hub_editor, applied.hub_cheat_sheet].some((u) => u && excludedBy(u))) {
      logger.warn(`${LABEL}: ${entry.id}: The Firmware Hub's links are on the exclusion list; kept our fields`);
      continue;
    }
    try {
      const data = await parseData({ id: entry.id, data: { ...applied, device: DEVICE } });
      // The new digest makes the file loader read the file again next time, so this never piles up.
      store.set({ ...entry, data, digest: generateDigest(applied) });
      filled++;
      if (applied.hub.fields.includes('versions')) {
        newer++;
        logger.info(`${LABEL}: ${entry.id}: added version ${applied.versions[0].version} (${row.date})`);
      }
    } catch (e) {
      logger.warn(`${LABEL}: ${entry.id}: The Firmware Hub's fields don't fit, kept ours: ${(e as Error).message.split('\n')[0]}`);
    }
  }

  // Answers from earlier runs stay until the next refresh, which looks each repo up again.
  writeCache({ ...cache, repos: fresh ? repos : { ...cache.repos, ...repos }, demos: fresh ? demos : { ...cache.demos, ...demos } });
  logger.info(`${LABEL}: ${added} added of ${cache.rows.length}, ${filled} filled from it (${newer} with a newer version); ${already} already listed, ${turnedDown} ignored or excluded`);
  for (const s of skipped) logger.warn(`${LABEL}: skipped ${s}`);
}

/** Adds The Firmware Hub's firmware to what `inner` loads. Goes outside the file loader, whose entries win. */
export function withFirmwareHub(inner: Loader): Loader {
  return {
    name: inner.name,
    async load(ctx) {
      await inner.load(ctx);
      await loadHub(ctx);
    },
  };
}
