/**
 * Finds the source repos that hold ifw `info.yaml` files, so the build-time loader
 * (src/loaders/info-yaml.ts) fetches only those instead of every catalog repo.
 *
 *   pnpm ifw:sync                         report what would change
 *   pnpm ifw:sync --write                 update src/data/info-yaml-repos.json
 *   pnpm ifw:sync --add <repo-url> [--ref <branch>] --write
 *                                         add one repo by hand (a request-form URL,
 *                                         or a branch to test before it is merged)
 *   ... --report <file>                   also write what changed as markdown (the PR body of
 *                                         .github/workflows/ifw-sync.yml, which runs this daily)
 *
 * Where candidates come from (spec §4.5):
 *   - GitHub code search for info.yaml and .ifw.yaml files naming the spec's schema;
 *   - GitHub repos with the `instrument-firmware` topic;
 *   - `ifw publish altstrument` issues on this repo (their "Source repository" section).
 * GitHub only for now: other forges are added with --add.
 *
 * A candidate whose repo is an entry `source` here (its id is in
 * src/data/forge-ids.json) goes in `repos`. Any other is listed in `unmatched`, a
 * report for a curator: nothing is listed on the site from it (yet). It moves to
 * `repos` once an entry points at it. Repos in src/data/exclusions.yaml are dropped.
 *
 * A search that fails, or code search finding nothing while repos are already listed,
 * never removes anything: what the other sources found is still saved, the problem is
 * reported, and the exit code is 1.
 * Uses the `gh` CLI, which follows GH_TOKEN / GITHUB_TOKEN. Code search allows 10
 * requests a minute, so a refused request waits a minute and is tried once more.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { excludedBy } from '../../src/lib/exclusions';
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

/** Sources that could not be read, for the report and the exit code. */
const problems: string[] = [];

function attempt<T>(what: string, run: () => T[]): T[] {
  for (let left = 1; ; left--) {
    try {
      return run();
    } catch (error) {
      const e = error as Error & { stderr?: string };
      const why = (e.stderr?.trim() || e.message).split('\n')[0];
      if (left > 0 && /rate limit|HTTP (403|429|5\d\d)/i.test(why)) {
        console.warn(`${what}: ${why}; trying again in a minute`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 65_000);
        continue;
      }
      problems.push(`${what} failed: ${why}`);
      return [];
    }
  }
}

/**
 * Repo-root URLs of code search hits for a phrase in files of one name. Through the API:
 * `gh search code` escapes the quotes of a quoted phrase and then finds nothing.
 */
function codeSearch(phrase: string, filename: string): string[] {
  return attempt(`Code search for ${phrase} in ${filename}`, () => {
    const urls: string[] = [];
    // The API serves 1,000 results at most.
    for (let page = 1; page <= 10; page++) {
      const res = ghJson<{ incomplete_results: boolean; items: { repository: { html_url: string } }[] }>([
        'api', '-X', 'GET', 'search/code', '-f', `q="${phrase}" filename:${filename}`, '-F', 'per_page=100', '-F', `page=${page}`,
      ]);
      if (res.incomplete_results) problems.push(`Code search for ${phrase} in ${filename} timed out on GitHub's side; some repos may be missing`);
      urls.push(...res.items.map((i) => i.repository.html_url));
      if (res.items.length < 100) break;
    }
    return urls;
  });
}

function topicRepos(): string[] {
  return attempt('Topic search', () =>
    ghJson<{ url: string }[]>(['search', 'repos', '--topic', TOPIC, '--limit', '1000', '--json', 'url']).map((r) => r.url),
  );
}

/**
 * Repos named in `ifw publish altstrument` issues (ifw's github-issue publisher). Lists
 * the issues instead of searching them: the search index lags behind a new issue. Anyone
 * can open one, so its text is only ever read for a URL that parses as a repo.
 */
function publishIssues(): { url: string; number: number }[] {
  return attempt('Reading publish issues', () => {
    const issues = ghJson<{ number: number; title: string; body: string }[]>([
      'issue', 'list', '-R', SITE_REPO, '--state', 'all', '--limit', '2000', '--json', 'number,title,body',
    ]);
    return issues
      .filter((i) => i.title.startsWith('ifw publish:'))
      .flatMap(({ number, body }) => {
        const section = body.split('### Source repository or release page')[1]?.split('###')[0] ?? '';
        const url = section.match(/https?:\/\/\S+/)?.[0];
        return url ? [{ url, number }] : [];
      });
  });
}

const ids = JSON.parse(readFileSync(IDS_FILE, 'utf8')) as Record<string, { forge: string; repoId: string }>;
const current = JSON.parse(readFileSync(FILE, 'utf8')) as InfoYamlRepos;

const found = new Map<string, Set<string>>();
/** Publish issues per repo, to link from the report. */
const askedIn = new Map<string, number[]>();
/** Keys go into a file and a PR body, and some come from strangers' issues: plain path characters only. */
const PLAIN_REPO = /^https:\/\/[\w.-]+(\/[\w.-]+){2,}$/;
const keyOf = (url: string) => {
  const key = parseSource(url)?.key;
  return key && PLAIN_REPO.test(key) ? key : undefined;
};
const note = (url: string, via: string) => {
  const key = keyOf(url);
  if (!key || excludedBy(key)) return;
  found.set(key, (found.get(key) ?? new Set()).add(via));
};

const added = option('--add');
if (added) {
  note(added, 'manual');
  if (!found.size) problems.push(`${added} was not added: it is not a repo URL on a known forge, or it is on the exclusion list`);
} else {
  let hits = 0;
  for (const host of SPEC_HOSTS) {
    for (const [schema, filename] of [['info', 'info.yaml'], ['info', 'info.yml'], ['ifw', '.ifw.yaml']]) {
      for (const url of codeSearch(`${host}/${schema}/v1.json`, filename)) {
        hits++;
        note(url, 'code-search');
      }
    }
  }
  if (!hits && !problems.length && current.repos.length) {
    problems.push(`Code search found no info.yaml at all, though ${current.repos.length} listed repo(s) have one; the search or the token's access is broken`);
  }
  for (const url of topicRepos()) note(url, 'topic');
  for (const { url, number } of publishIssues()) {
    note(url, 'publish-issue');
    const key = keyOf(url);
    if (key) askedIn.set(key, [...(askedIn.get(key) ?? []), number]);
  }
}
// Look again at what had no entry last time: it may have one now.
for (const { url, via } of current.unmatched) for (const v of via) note(url, v);

const repos = new Map(current.repos.map((r) => [r.url, r]));
const unmatched = new Map(current.unmatched.map((u) => [u.url, u]));
const changes: string[] = [];
/** The same changes for --report, by what a maintainer has to do about them. */
const report = { read: [] as string[], unmatched: [] as string[], dropped: [] as string[] };
const describe = (url: string, via: string[]) => {
  const issues = askedIn.get(url)?.map((n) => `#${n}`).join(', ');
  return `- ${url} (${via.join(', ')}${issues ? `: ${issues}` : ''})`;
};
for (const list of [repos, unmatched]) {
  for (const url of [...list.keys()]) {
    if (!excludedBy(url)) continue;
    list.delete(url);
    changes.push(`excluded: ${url}`);
    report.dropped.push(`- ${url}`);
  }
}
for (const [url, via] of found) {
  const rec = ids[url];
  if (!rec) {
    const before = unmatched.get(url);
    const merged = [...new Set([...(before?.via ?? []), ...via])].sort();
    if (!before) {
      changes.push(`unmatched: ${url} (${merged.join(', ')})`);
      report.unmatched.push(describe(url, merged));
    }
    unmatched.set(url, { url, via: merged });
    continue;
  }
  unmatched.delete(url);
  const before = repos.get(url);
  const merged = [...new Set([...(before?.via ?? []), ...via])].sort();
  const ref = added && url === parseSource(added)?.key ? option('--ref') : before?.ref;
  if (!before) {
    changes.push(`new: ${url} (${merged.join(', ')})`);
    report.read.push(describe(url, merged));
  } else if (ref !== before.ref) changes.push(`ref: ${url} ${before.ref ?? '(default)'} -> ${ref ?? '(default)'}`);
  repos.set(url, { url, forge: rec.forge, repoId: rec.repoId, ...(ref ? { ref } : {}), via: merged });
}

const next: InfoYamlRepos = {
  repos: [...repos.values()].sort((a, b) => a.url.localeCompare(b.url)),
  unmatched: [...unmatched.values()].sort((a, b) => a.url.localeCompare(b.url)),
};
console.log(changes.length ? changes.join('\n') : 'no changes');
console.log(`${next.repos.length} repo(s) with info.yaml to read, ${next.unmatched.length} unmatched`);
// A repo found in one more way is not worth a commit on its own.
if (flag('--write') && changes.length) writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
else if (changes.length) console.log('(dry run: pass --write to save)');

const reportFile = option('--report');
if (reportFile) {
  const section = (title: string, text: string, lines: string[]) => (lines.length ? [`## ${title}`, '', text, '', ...lines, ''] : []);
  const md = [
    ...section(
      'Now read by the site',
      "These repos hold an ifw `info.yaml` and have an entry here. Once this is merged, the next build takes the author's facts from it. The build log says which entries were claimed.",
      report.read,
    ),
    ...section(
      'Need an entry first',
      'No entry file points at these repos. Firmware that The Firmware Hub loader already lists takes its facts from the file once this is merged; nothing is listed from the others. For each of those, review the project and add an entry, or leave it. See "Facts from authors\' info.yaml files" in CONTRIBUTING.md.',
      report.unmatched,
    ),
    ...section('Dropped', 'These are on the exclusion list.', report.dropped),
    ...(changes.length ? [] : ['No new repos.', '']),
    ...section('Problems', 'Nothing was removed because of these, but some repos may be missing.', problems.map((p) => `- ${p}`)),
  ];
  writeFileSync(reportFile, `${md.join('\n').trimEnd()}\n`);
}
for (const problem of problems) console.error(process.env.GITHUB_ACTIONS ? `::warning title=ifw:sync::${problem}` : `warning: ${problem}`);
if (problems.length) process.exitCode = 1;
