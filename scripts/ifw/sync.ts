/**
 * Finds the source repos that hold ifw `info.yaml` files, so the build-time loader
 * (src/loaders/info-yaml.ts) fetches only those instead of every catalog repo.
 *
 *   pnpm ifw:sync                         report what would change
 *   pnpm ifw:sync --write                 update src/data/info-yaml-repos.json
 *   pnpm ifw:sync --add <repo-url> [--ref <branch>] --write
 *                                         add one repo by hand (a request-form URL,
 *                                         or a branch to test before it is merged)
 *
 * Where candidates come from (spec §4.5):
 *   - GitHub code search for info.yaml and .ifw.yaml files naming the spec's schema;
 *   - GitHub repos with the `instrument-firmware` topic;
 *   - `ifw publish altstrument` issues on this repo (their "Source repository" section).
 * GitHub only for now: other forges are added with --add.
 *
 * A candidate whose repo is an entry `source` here (its id is in
 * src/data/forge-ids.json) goes in `repos`. Any other is listed in `unmatched`, a
 * report for a curator: nothing is listed on the site from it (yet).
 * Uses the `gh` CLI, which follows GH_TOKEN / GITHUB_TOKEN.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseSource } from '../../src/lib/forge-url';

const FILE = 'src/data/info-yaml-repos.json';
const IDS_FILE = 'src/data/forge-ids.json';
const SITE_REPO = 'philmillman/altstrument';
/**
 * The spec's schema hosts: the real one (ifw-working-group/ifw-core#34) and the
 * placeholder files written before it, which consumers still read as the same schema.
 */
const SPEC_HOSTS = ['schema.ifw-wg.org', 'instrument-firmware.example'];
const TOPIC = 'instrument-firmware';

export interface InfoYamlRepo {
  /** Normalised repo-root URL, the key of forge-ids.json. */
  url: string;
  forge: string;
  repoId: string;
  /** Branch or tag to read instead of the default branch. Only for testing a branch before it is merged. */
  ref?: string;
  /** How it was found. */
  via: string[];
}

export interface InfoYamlRepos {
  repos: InfoYamlRepo[];
  /** Repos with info.yaml files that no entry here points at. */
  unmatched: { url: string; via: string[] }[];
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

function gh(argv: string[]): string {
  return execFileSync('gh', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

function ghJson<T>(argv: string[]): T {
  return JSON.parse(gh(argv)) as T;
}

/** Repo-root URLs of code search hits for a phrase in files of one name. */
function codeSearch(phrase: string, filename: string): string[] {
  try {
    const hits = ghJson<{ repository: { url: string } }[]>([
      'search', 'code', `"${phrase}"`, '--filename', filename, '--limit', '1000', '--json', 'repository',
    ]);
    return hits.map((h) => h.repository.url);
  } catch (error) {
    console.warn(`code search for ${filename} failed: ${(error as Error).message.split('\n')[0]}`);
    return [];
  }
}

function topicRepos(): string[] {
  try {
    return ghJson<{ url: string }[]>(['search', 'repos', '--topic', TOPIC, '--limit', '1000', '--json', 'url']).map((r) => r.url);
  } catch (error) {
    console.warn(`topic search failed: ${(error as Error).message.split('\n')[0]}`);
    return [];
  }
}

/** Repos named in `ifw publish altstrument` issues (ifw's github-issue publisher). */
function publishIssues(): string[] {
  try {
    const issues = ghJson<{ body: string }[]>([
      'issue', 'list', '-R', SITE_REPO, '--state', 'all', '--search', 'in:title "ifw publish:"', '--limit', '500', '--json', 'body',
    ]);
    const urls: string[] = [];
    for (const { body } of issues) {
      const section = body.split('### Source repository or release page')[1]?.split('###')[0] ?? '';
      const url = section.match(/https?:\/\/\S+/)?.[0];
      if (url) urls.push(url);
    }
    return urls;
  } catch (error) {
    console.warn(`reading publish issues failed: ${(error as Error).message.split('\n')[0]}`);
    return [];
  }
}

const ids = JSON.parse(readFileSync(IDS_FILE, 'utf8')) as Record<string, { forge: string; repoId: string }>;
const current = JSON.parse(readFileSync(FILE, 'utf8')) as InfoYamlRepos;

const found = new Map<string, Set<string>>();
const note = (url: string, via: string) => {
  const key = parseSource(url)?.key;
  if (!key) return;
  found.set(key, (found.get(key) ?? new Set()).add(via));
};

const added = option('--add');
if (added) {
  note(added, 'manual');
} else {
  for (const host of SPEC_HOSTS) {
    for (const url of codeSearch(`${host}/info/v1.json`, 'info.yaml')) note(url, 'code-search');
    for (const url of codeSearch(`${host}/info/v1.json`, 'info.yml')) note(url, 'code-search');
    for (const url of codeSearch(`${host}/ifw/v1.json`, '.ifw.yaml')) note(url, 'code-search');
  }
  for (const url of topicRepos()) note(url, 'topic');
  for (const url of publishIssues()) note(url, 'publish-issue');
}

const repos = new Map(current.repos.map((r) => [r.url, r]));
const unmatched = new Map(current.unmatched.map((u) => [u.url, u]));
const changes: string[] = [];
for (const [url, via] of found) {
  const rec = ids[url];
  if (!rec) {
    const before = unmatched.get(url);
    const merged = [...new Set([...(before?.via ?? []), ...via])].sort();
    if (!before) changes.push(`unmatched: ${url} (${merged.join(', ')})`);
    unmatched.set(url, { url, via: merged });
    continue;
  }
  const before = repos.get(url);
  const merged = [...new Set([...(before?.via ?? []), ...via])].sort();
  const ref = added && url === parseSource(added)?.key ? option('--ref') : before?.ref;
  if (!before) changes.push(`new: ${url} (${merged.join(', ')})`);
  else if (ref !== before.ref) changes.push(`ref: ${url} ${before.ref ?? '(default)'} -> ${ref ?? '(default)'}`);
  repos.set(url, { url, forge: rec.forge, repoId: rec.repoId, ...(ref ? { ref } : {}), via: merged });
}

const next: InfoYamlRepos = {
  repos: [...repos.values()].sort((a, b) => a.url.localeCompare(b.url)),
  unmatched: [...unmatched.values()].sort((a, b) => a.url.localeCompare(b.url)),
};
console.log(changes.length ? changes.join('\n') : 'no changes');
console.log(`${next.repos.length} repo(s) with info.yaml to read, ${next.unmatched.length} unmatched`);
if (flag('--write')) writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
else if (changes.length) console.log('(dry run: pass --write to save)');
