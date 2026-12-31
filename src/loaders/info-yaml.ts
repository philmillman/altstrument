/**
 * Build-time claim loader (#80, #77): reads ifw `info.yaml` files from the source
 * repos listed in src/data/info-yaml-repos.json (`pnpm ifw:sync`) and puts each
 * author's core facts in place of the hand-written ones on the matching entry.
 *
 * On by default; IFW_INFO_YAML=0 leaves every entry hand-written. With
 * ALTSTRUMENT_SKIP_REMOTE set nothing is requested: each repo's last copy is used.
 *
 * - Reading the files is ifw-core's: `parseInfo` and `ingest` (resolution against
 *   the `.ifw.yaml` chain and the release list, then the consumer error rules). This
 *   loader only fetches and maps (src/lib/ifw-ingest.ts).
 * - GitHub only for now, through the documented API by repo id, so a renamed or
 *   transferred repo keeps working. GITHUB_TOKEN raises the rate limit.
 * - Each repo's fetched files and releases are kept in the loader meta store with
 *   their ETags. An unchanged repo answers 304; a failed fetch reuses the last copy,
 *   or leaves the entry hand-written. A file that can't be read or mapped is reported
 *   and its entries stay hand-written. An author's file never fails the build.
 * - An info.yaml no entry matches is reported, not listed (listing them is for later).
 * - `listing: none` (spec §4.6) takes down every entry its file matches, hand-written
 *   or not, for as long as the file says so. Nothing about the project is kept.
 * - The spec's schemas moved from the placeholder host to schema.ifw-wg.org
 *   (ifw-working-group/ifw-core#34), and files on either host are the same schema.
 *   Each file's top-level `schema:` is read as the host the installed ifw-core
 *   declares, so files on both hosts load whichever version is installed.
 */
import { readFileSync, readdirSync } from 'node:fs';
import type { Loader, LoaderContext } from 'astro/loaders';
import { computeId, globMatch, ingest, parseInfo } from 'instrument-firmware/core';
import { applyAuthorFacts, matchEntries, type Candidate, type FoundEntry, type Problem } from '../lib/ifw-ingest';
import { repoIdFor } from '../lib/forge-ids';
import { hardwareLists } from '../lib/registry';
import { addedRepoIds } from './firmware-hub';
import { politeFetch } from '../lib/polite-fetch';
import repoList from '../data/info-yaml-repos.json';

const API = 'https://api.github.com';
const ENTRY_FILES = ['info.yaml', 'info.yml'];
const DEFAULTS_FILES = ['.ifw.yaml', '.ifw.yml'];
const META_PREFIX = 'ifw:';
/** Hosts the spec's schemas have been published under, current first. */
const SPEC_HOSTS = ['schema.ifw-wg.org', 'instrument-firmware.example'];
/** The host the installed ifw-core's schemas name in their `$id`s. From the repo root: Astro bundles this module elsewhere. */
const CORE_HOST = new URL(
  JSON.parse(readFileSync(`${process.cwd()}/node_modules/instrument-firmware/schemas/info/v1.json`, 'utf8')).$id as string,
).host;
const SCHEMA_LINE = new RegExp(`^(schema:[ \t]*["']?https://)(${SPEC_HOSTS.map((h) => h.replace(/\./g, '\\.')).join('|')})/`, 'm');

/** A file's top-level `schema:` URL on the host the installed ifw-core expects. */
const onCoreHost = (text: string) => text.replace(SCHEMA_LINE, `$1${CORE_HOST}/`);

/** parseInfo, after moving the file's schema URL to the installed core's host. */
const parse = (file: string, text: string) => parseInfo(file, onCoreHost(text));
/** Bump when the cached shape or what is fetched changes. */
const CACHE_VERSION = 2;
const PER_PAGE = 100;

interface RepoInputs {
  version: number;
  htmlUrl: string;
  ref: string;
  treeEtag?: string;
  /** Repo paths of every file, for ingest's path checks. */
  paths: string[];
  /** Text of each info.yaml / .ifw.yaml, by repo path. */
  files: Record<string, string>;
  releasesEtag?: string;
  releases: { tag: string; date?: string; draft?: boolean; prerelease?: boolean; assets?: string[] }[];
}

function headers(etag?: string): Record<string, string> {
  const h: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  if (etag) h['If-None-Match'] = etag;
  return h;
}

async function api(path: string, etag?: string) {
  const res = await politeFetch(`${API}${path}`, { headers: headers(etag), timeoutMs: 30_000, robots: false });
  if (res.status === 304) return { status: 304 as const };
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return { status: 200 as const, json: (await res.json()) as any, etag: res.headers.get('etag') ?? undefined };
}

async function rawFile(repoId: string, path: string, ref: string): Promise<string> {
  const res = await politeFetch(`${API}/repositories/${repoId}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`, {
    headers: { ...headers(), Accept: 'application/vnd.github.raw' },
    timeoutMs: 30_000,
    robots: false,
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirName = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
/** The walk skips dot-directories (spec §4.1). */
const inDotDir = (p: string) => dirName(p).split('/').some((seg) => seg.startsWith('.'));

/** Fetches what ingest needs from one repo, reusing the cached copy for whatever answers 304. */
async function fetchRepo(repoId: string, wantedRef: string | undefined, cached?: RepoInputs): Promise<RepoInputs> {
  const repo = await api(`/repositories/${repoId}`);
  const htmlUrl = repo.json.html_url as string;
  const ref = wantedRef ?? (repo.json.default_branch as string);
  const reuse = cached?.version === CACHE_VERSION && cached.ref === ref ? cached : undefined;

  let paths = reuse?.paths ?? [];
  let files = reuse?.files ?? {};
  let treeEtag = reuse?.treeEtag;
  const tree = await api(`/repositories/${repoId}/git/trees/${encodeURIComponent(ref)}?recursive=1`, reuse?.treeEtag);
  if (tree.status === 200) {
    paths = (tree.json.tree as { path: string; type: string }[]).filter((t) => t.type === 'blob').map((t) => t.path);
    treeEtag = tree.etag;
    const wanted = paths.filter((p) => [...ENTRY_FILES, ...DEFAULTS_FILES].includes(baseName(p)) && !inDotDir(p));
    files = {};
    for (const p of wanted) files[p] = await rawFile(repoId, p, ref);
  }

  let releases = reuse?.releases ?? [];
  let releasesEtag = reuse?.releasesEtag;
  // The first page's ETag stands for the whole list: a new release always changes that page.
  const rel = await api(`/repositories/${repoId}/releases?per_page=${PER_PAGE}`, reuse?.releasesEtag);
  if (rel.status === 200) {
    releasesEtag = rel.etag;
    const all = [...(rel.json as any[])];
    for (let page = 2, last = all.length; last === PER_PAGE; page++) {
      const more = await api(`/repositories/${repoId}/releases?per_page=${PER_PAGE}&page=${page}`);
      const items = more.status === 200 ? (more.json as any[]) : [];
      all.push(...items);
      last = items.length;
    }
    releases = all.map((r) => ({
      tag: r.tag_name,
      date: typeof r.published_at === 'string' ? r.published_at.slice(0, 10) : undefined,
      draft: r.draft,
      prerelease: r.prerelease,
      assets: (r.assets ?? []).map((a: any) => a.name),
    }));
  }
  return { version: CACHE_VERSION, htmlUrl, ref, treeEtag, paths, files, releasesEtag, releases };
}

/** Every info.yaml entry in the repo, ingested by ifw-core's rules. */
function ingestRepo(repoId: string, inputs: RepoInputs) {
  const rootDefaults = DEFAULTS_FILES.map((f) => inputs.files[f]).find((t) => t !== undefined);
  const rootDoc = rootDefaults !== undefined ? parse(DEFAULTS_FILES[0], rootDefaults) : undefined;
  const globs = (rootDoc?.data as any)?.entries as string[] | undefined;

  const entryPaths = Object.keys(inputs.files).filter((p) => ENTRY_FILES.includes(baseName(p)));
  const dirs = [...new Set(entryPaths.map(dirName))].filter((d) => !globs?.length || globs.some((g) => globMatch(g, d)));
  const all = new Set(inputs.paths);

  return dirs.map((dir) => {
    const files = ENTRY_FILES.map((f) => (dir ? `${dir}/${f}` : f)).filter((p) => inputs.files[p] !== undefined);
    const prefix = dir ? `${dir}/` : '';
    // The .ifw.yaml chain, root first, down to the entry's own folder.
    const chain: string[] = [];
    const segs = dir ? dir.split('/') : [];
    for (let i = 0; i <= segs.length; i++) {
      const at = segs.slice(0, i).join('/');
      const p = DEFAULTS_FILES.map((f) => (at ? `${at}/${f}` : f)).find((q) => inputs.files[q] !== undefined);
      if (p) chain.push(p);
    }
    const result =
      files.length === 1
        ? ingest(
            {
              entry: parse(files[0], inputs.files[files[0]]),
              defaults: chain.map((p) => parse(p, inputs.files[p])),
              releases: inputs.releases,
              entries: dirs.length,
            },
            { hardware: hardwareLists(), files: (path: string) => all.has(`${prefix}${path}`.replace(/\/$/, '')) },
          )
        : undefined;
    const pinned = (result?.entry as any)?.id ?? result?.optedOut?.id;
    const id = typeof pinned === 'string' ? pinned : computeId('github.com', repoId, dir);
    // An opted-out result carries nothing about the project, so its name and slug are
    // read from the file itself, only to find which entries to take down.
    const raw = result?.optedOut ? (parse(files[0], inputs.files[files[0]]).data as any) : undefined;
    const matchOn = raw ? { name: raw.name, 'x-altstrument': { slug: raw['x-altstrument']?.slug } } : undefined;
    return {
      dir,
      file: files[0] ?? `${prefix}info.yaml`,
      id,
      result,
      matchOn,
      problem: files.length > 1 ? 'both info.yaml and info.yml: neither is used (spec §4.1)' : undefined,
    };
  });
}

const DEVICES = new Set(
  // From the repo root: Astro bundles this module elsewhere, so import.meta.url can't find it.
  readdirSync(`${process.cwd()}/src/content/devices`)
    .filter((f) => f.endsWith('.yaml'))
    .map((f) => f.slice(0, -'.yaml'.length)),
);

const deviceOf = (data: any): string => (typeof data.device === 'string' ? data.device : data.device?.id);

async function claim(ctx: LoaderContext) {
  const { store, logger, parseData, generateDigest, meta } = ctx;

  // altstrument entries per source repo id.
  const byRepo = new Map<string, { id: string; data: any; dir: string }[]>();
  for (const [id, entry] of store.entries()) {
    const source = (entry.data as any).source as string | undefined;
    const hubId = source && addedRepoIds.get(source.toLowerCase());
    const r = source ? (repoIdFor(source) ?? (hubId ? { forge: 'github', repoId: hubId, dir: '' } : undefined)) : undefined;
    if (!r || r.forge !== 'github') continue;
    byRepo.set(r.repoId, [...(byRepo.get(r.repoId) ?? []), { id, data: entry.data, dir: r.dir }]);
  }

  // ifw:sync calls a repo unmatched when no file here points at it, which includes the
  // firmware added from The Firmware Hub.
  type Repo = { url: string; forge: string; repoId: string; ref?: string };
  const hubRepos = (repoList.unmatched as { url: string }[]).flatMap(({ url }): Repo[] => {
    const repoId = addedRepoIds.get(url);
    return repoId ? [{ url, forge: 'github', repoId }] : [];
  });
  for (const repo of [...(repoList.repos as Repo[]), ...hubRepos]) {
    if (repo.forge !== 'github') {
      logger.warn(`${repo.url}: only GitHub repos are read for now`);
      continue;
    }
    const key = `${META_PREFIX}${repo.repoId}`;
    const cachedText = meta.get(key);
    const cached = cachedText ? (JSON.parse(cachedText) as RepoInputs) : undefined;
    let inputs: RepoInputs | undefined;
    const restore = (why: string) => {
      inputs = cached?.version === CACHE_VERSION ? cached : undefined;
      logger.warn(`${repo.url}: ${why}; ${inputs ? 'using the last copy' : 'entries stay hand-written'}`);
    };
    if (process.env.ALTSTRUMENT_SKIP_REMOTE) {
      restore('ALTSTRUMENT_SKIP_REMOTE set');
    } else {
      try {
        inputs = await fetchRepo(repo.repoId, repo.ref, cached);
        meta.set(key, JSON.stringify(inputs));
      } catch (error) {
        restore((error as Error).message);
      }
    }
    if (!inputs) continue;

    const entries = byRepo.get(repo.repoId) ?? [];
    const candidates: Candidate[] = entries.map((c) => ({ id: c.id, dir: c.dir, name: c.data.name }));
    const read = (text: RepoInputs) => {
      try {
        const found = ingestRepo(repo.repoId, text);
        const foundEntries: FoundEntry[] = found.map((f) => ({ id: f.id, dir: f.dir, entry: (f.result?.entry ?? f.matchOn) as any }));
        return { found, ...matchEntries(foundEntries, candidates) };
      } catch (error) {
        logger.warn(`${repo.url}: its info.yaml files could not be read, entries stay hand-written: ${(error as Error).message.split('\n')[0]}`);
        return undefined;
      }
    };
    const matched = read(inputs);
    if (!matched) continue;
    const { found, pairs, unmatchedFound, unmatchedCandidates } = matched;

    for (const f of unmatchedFound) {
      if (found.find((x) => x.dir === f.dir)?.result?.optedOut) continue;
      logger.info(`${repo.url}: ${f.dir || '.'}/info.yaml (${f.id}) matches no entry; reported, not listed`);
    }
    if (found.length) {
      for (const c of unmatchedCandidates) logger.info(`${repo.url}: no info.yaml matched ${c.id}; it stays hand-written`);
    }

    // Device lists as curated, before any claim below changes them.
    const listing = new Map(
      entries.map((e) => [e.id, { device: deviceOf(e.data), listed: [...(e.data.also_devices ?? []), ...(e.data.runs_on ?? [])] as string[] }]),
    );

    for (const { found: f, candidate } of pairs) {
      const full = found.find((x) => x.dir === f.dir)!;
      const together = pairs.filter((p) => p.found === f).map((p) => p.candidate.id);
      const result = full.result;
      if (result?.optedOut) {
        store.delete(candidate.id);
        logger.warn(`${candidate.id}: ${full.file} says listing: none; taken down for this build (remove the hand-written entry too)`);
        continue;
      }
      if (!result?.entry) {
        const why = full.problem ?? result?.rejected.map((p) => `${p.pointer || '/'} ${p.reason}`).join('; ');
        logger.warn(`${candidate.id}: ${full.file} was not used: ${why}`);
        continue;
      }
      const existing = store.get(candidate.id)!;
      const device = deviceOf(existing.data);
      try {
        const applied = applyAuthorFacts(existing.data as any, result.entry as any, {
          repoUrl: inputs.htmlUrl,
          rawBase: `${inputs.htmlUrl.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/${encodeURIComponent(inputs.ref)}/${full.dir ? `${full.dir}/` : ''}`,
          releases: result.releases,
          devices: DEVICES,
          device,
          siblings: together.filter((id) => id !== candidate.id).map((id) => listing.get(id)!),
          takesNew: together[0] === candidate.id,
        });
        const dropped: Problem[] = result.dropped.map((d) => ({ pointer: d.at ?? d.pointer, reason: d.reason }));
        const data = {
          ...applied.data,
          device,
          ifw: {
            id: full.id,
            file: `${inputs.htmlUrl}/blob/${encodeURIComponent(inputs.ref)}/${full.file}`,
            ...(result.version ? { version: result.version } : {}),
            ...((result.entry as any)['x-altstrument']?.maturity ? { maturity: (result.entry as any)['x-altstrument'].maturity } : {}),
            ...(applied.links ? { links: applied.links } : {}),
            fields: applied.fields,
            dropped,
            unused: applied.unused,
          },
        };
        const parsed = await parseData({ id: candidate.id, data });
        store.set({ ...existing, data: parsed, digest: generateDigest(data) });
        logger.info(`${candidate.id}: claimed by ${full.file} (${applied.fields.length} field(s) from the author, ${dropped.length} dropped, ${applied.unused.length} unused)`);
      } catch (error) {
        logger.warn(`${candidate.id}: author facts could not be used, kept hand-written: ${(error as Error).message.split('\n')[0]}`);
      }
    }
  }
}

export function withInfoYaml(inner: Loader): Loader {
  return {
    name: inner.name,
    async load(ctx) {
      await inner.load(ctx);
      if (process.env.IFW_INFO_YAML === '0') return;
      await claim(ctx);
    },
  };
}
