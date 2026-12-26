/**
 * Looks up numeric repo ids for firmware sources, for src/data/forge-ids.json
 * (read by src/lib/forge-ids.ts). Only ids not recorded yet are fetched.
 *
 *   GitHub          GraphQL `databaseId`, through the `gh` CLI (GH_TOKEN / GITHUB_TOKEN)
 *   GitLab          GET /api/v4/projects/<url-encoded path>          -> id
 *   Forgejo/Gitea   GET /api/v1/repos/<owner>/<repo>                 -> id
 *
 * GitLab and Forgejo are requested through politeFetch, so the exclusion list and
 * per-host spacing apply; robots.txt is skipped because these are documented APIs
 * used as APIs. No token is ever sent to those hosts: public repos need none.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { politeFetch, SkippedError } from '../../src/lib/polite-fetch.ts';
import { parseSource, type Forge, type ParsedSource } from '../../src/lib/forge-url.ts';
import { asObj, githubRepoIds, progress, str } from './github.ts';

export const FORGE_IDS_FILE = 'src/data/forge-ids.json';

export interface IdRecord {
  forge: Forge;
  repoId: string;
}

export type IdMap = Record<string, IdRecord>;

export interface IdFailure {
  /** The repo as a source URL points at it. */
  url: string;
  reason: string;
}

export interface IdResult {
  /** Newly looked-up records, by normalised repo URL. */
  found: IdMap;
  /** Repos whose canonical name differs from the source URL (renamed or transferred). */
  renamed: { url: string; now: string }[];
  failed: IdFailure[];
}

export function readIds(file = FORGE_IDS_FILE): IdMap {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as IdMap;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
}

/** Writes the map with sorted keys and a final newline, so diffs stay small. */
export function writeIds(ids: IdMap, file = FORGE_IDS_FILE) {
  const sorted = Object.fromEntries(Object.keys(ids).sort().map((k) => [k, { forge: ids[k].forge, repoId: ids[k].repoId }]));
  writeFileSync(file, JSON.stringify(sorted, null, 2) + '\n');
}

/** The distinct, parseable forge repos among `sources`, keyed by normalised URL (first spelling wins). */
export function reposOf(sources: string[]): Map<string, ParsedSource> {
  const repos = new Map<string, ParsedSource>();
  for (const s of sources) {
    const p = parseSource(s);
    if (p && !repos.has(p.key)) repos.set(p.key, p);
  }
  return repos;
}

type Looked = { id: string; now?: string } | string;

async function getJson(url: string): Promise<string | { json: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await politeFetch(url, { robots: false, minIntervalMs: 1000, headers: { Accept: 'application/json' } });
  } catch (e) {
    return e instanceof SkippedError ? `skipped: ${e.reason}` : `request failed (${(e as Error).message})`;
  }
  if (res.status === 404) return 'not found (deleted, or private)';
  if (res.status === 401 || res.status === 403) return `not readable without a login (HTTP ${res.status})`;
  if (!res.ok) return `HTTP ${res.status}`;
  try {
    const json = asObj(await res.json());
    return json ? { json } : 'unexpected response';
  } catch {
    return 'unexpected response (not JSON)';
  }
}

async function lookupApi(p: ParsedSource): Promise<Looked> {
  const [url, nowField] =
    p.forge === 'gitlab'
      ? [`https://${p.host}/api/v4/projects/${encodeURIComponent(p.path)}`, 'path_with_namespace']
      : [`https://${p.host}/api/v1/repos/${p.path.split('/').map(encodeURIComponent).join('/')}`, 'full_name'];
  const r = await getJson(url);
  if (typeof r === 'string') return r;
  const id = str(r.json.id);
  return id ? { id, now: str(r.json[nowField]) || undefined } : 'no id in the response';
}

/** Looks up ids for the repos in `want` (keyed by normalised URL), logging progress to stderr. */
export async function lookupIds(want: Map<string, ParsedSource>): Promise<IdResult> {
  const result: IdResult = { found: {}, renamed: [], failed: [] };
  const record = (p: ParsedSource, r: Looked) => {
    if (typeof r === 'string') {
      result.failed.push({ url: `https://${p.host}/${p.path}`, reason: r });
      return;
    }
    result.found[p.key] = { forge: p.forge, repoId: r.id };
    if (r.now && r.now.toLowerCase() !== p.path.toLowerCase()) result.renamed.push({ url: `https://${p.host}/${p.path}`, now: r.now });
  };

  const github = [...want.values()].filter((p) => p.forge === 'github');
  if (github.length) {
    progress(`forge ids: GitHub, ${github.length} repos`);
    const byName = new Map(github.map((p) => [p.path, p]));
    const got = await githubRepoIds([...byName.keys()]);
    for (const [name, r] of got) record(byName.get(name)!, typeof r === 'string' ? r : { id: r.repoId, now: r.nameWithOwner });
  }
  const others = [...want.values()].filter((p) => p.forge !== 'github');
  if (others.length) progress(`forge ids: ${others.length} repos on GitLab and Forgejo hosts`);
  for (const p of others) record(p, await lookupApi(p));
  return result;
}
