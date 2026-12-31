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
 * One repo can hold several projects, so each repo's info.yaml paths are recorded too, and
 * a new one is a change to report. The loader doesn't use them: it reads every info.yaml in
 * a listed repo. They come from the repo's file list, which also shows that a repo named by
 * a topic or an issue has a file at all; one without is not added.
 *
 * A search that fails, or code search finding nothing while repos are already listed,
 * never removes anything: what the other sources found is still saved, the problem is
 * reported, and the exit code is 1.
 * Uses the `gh` CLI, which follows GH_TOKEN / GITHUB_TOKEN. GitHub limits code search
 * tightly, more so for the token in a workflow, so a refused request waits as long as
 * GitHub asks and is tried again (see `attempt`).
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
  /** Its info.yaml files when last looked at. GitHub only. */
  paths?: string[];
  /** How it was found. */
  via: string[];
}

export interface InfoYamlRepos {
  repos: InfoYamlRepo[];
  /** Repos with info.yaml files that no entry here points at. */
  unmatched: { url: string; paths?: string[]; via: string[] }[];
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

const MAX_RETRIES = 4;
/** GitHub sometimes asks for many minutes and is ready much sooner, so ask again after this long. */
const MAX_WAIT_MS = 150_000;
/** For all requests together. Leaves room in the workflow's 20-minute limit. */
let waitLeftMs = 12 * 60_000;

/** How long to wait after a refusal: what GitHub asks ("try again in 1m20.5s") and a little more, or a minute when it doesn't say. */
function retryDelayMs(message: string): number {
  const [, h, m, s] = /try again in (?=\d)(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i.exec(message) ?? [];
  const asked = (Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0)) * 1000;
  return Math.min(asked ? Math.ceil(asked) + 2_000 : 65_000, MAX_WAIT_MS);
}

function attempt<T>(what: string, run: () => T[]): T[] {
  for (let left = MAX_RETRIES; ; left--) {
    try {
      return run();
    } catch (error) {
      const e = error as Error & { stderr?: string };
      const why = (e.stderr?.trim() || e.message).split('\n')[0];
      const wait = retryDelayMs(why);
      if (left > 0 && wait <= waitLeftMs && /rate limit|HTTP (403|429|5\d\d)/i.test(why)) {
        console.warn(`${what}: ${why}; trying again in ${Math.round(wait / 1000)} seconds`);
        waitLeftMs -= wait;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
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

/** An info.yaml outside dot-directories, which the spec's walk skips (§4.1). No backticks or control characters: paths go into a PR body. */
const isInfoFile = (path: string) => /(^|\/)info\.ya?ml$/.test(path) && !/(^|\/)\.[^/]*\//.test(path) && !/[`\p{Cc}]/u.test(path);

/**
 * The info.yaml paths in a GitHub repo, none when it is gone or empty, or undefined when
 * they could not be read (reported) or the repo is on another forge.
 */
function infoPaths(url: string, repoId?: string, ref?: string, before: string[] = []): string[] | undefined {
  const source = parseSource(url);
  if (source?.forge !== 'github') return undefined;
  const repo = repoId ? `repositories/${repoId}` : `repos/${source.path}`;
  const [listed] = attempt<string[]>(`Listing the files of ${url}`, () => {
    try {
      const tree = ghJson<{ truncated: boolean; tree: { path: string; type: string }[] }>([
        'api', `${repo}/git/trees/${encodeURIComponent(ref ?? 'HEAD')}?recursive=1`,
      ]);
      const paths = tree.tree.filter((t) => t.type === 'blob' && isInfoFile(t.path)).map((t) => t.path);
      // GitHub cuts the list off in a very large repo, so keep what was seen before.
      return [[...new Set([...paths, ...(tree.truncated ? before : [])])].sort()];
    } catch (error) {
      // 404: deleted, private or never there. 409: no commits yet. 451: taken down.
      if (/HTTP (404|409|451)/.test((error as { stderr?: string }).stderr ?? '')) return [[]];
      throw error;
    }
  });
  return listed;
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
const report = { read: [] as string[], more: [] as string[], unmatched: [] as string[], dropped: [] as string[] };
const describe = (url: string, via: string[], paths: string[] = []) => {
  const issues = askedIn.get(url)?.map((n) => `#${n}`).join(', ');
  const shown = paths.slice(0, 20).map((p) => `\n  - \`${p}\``);
  if (paths.length > shown.length) shown.push(`\n  - and ${paths.length - shown.length} more`);
  return `- ${url} (${via.join(', ')}${issues ? `: ${issues}` : ''})${shown.join('')}`;
};
for (const list of [repos, unmatched]) {
  for (const url of [...list.keys()]) {
    if (!excludedBy(url)) continue;
    list.delete(url);
    changes.push(`excluded: ${url}`);
    report.dropped.push(`- ${url}`);
  }
}
// A listed repo is looked at even when no search returned it this time.
for (const url of repos.keys()) if (!added && !found.has(url)) found.set(url, new Set());
for (const [url, via] of found) {
  const rec = ids[url];
  const known = repos.get(url) ?? unmatched.get(url);
  const isAdded = added !== undefined && url === keyOf(added);
  const ref = isAdded ? option('--ref') : repos.get(url)?.ref;
  const listed = infoPaths(url, rec?.repoId, ref, known?.paths);
  // Not added on a failed or empty listing; one already here is never removed for it.
  if (!known && parseSource(url)?.forge === 'github' && !listed?.length) {
    if (listed) {
      console.log(`skipped: ${url} (${[...via].join(', ')}) has no info.yaml`);
      if (isAdded) problems.push(`${url} was not added: it has no info.yaml${ref ? ` on ${ref}` : ''}`);
    }
    continue;
  }
  const paths = listed ?? known?.paths;
  const fresh = (paths ?? []).filter((p) => !known?.paths?.includes(p));
  if (!rec) {
    const before = unmatched.get(url);
    const merged = [...new Set([...(before?.via ?? []), ...via])].sort();
    if (!before) {
      changes.push(`unmatched: ${url} (${merged.join(', ')})`);
      report.unmatched.push(describe(url, merged, fresh));
    } else if (fresh.length) {
      changes.push(`more: ${url} ${fresh.join(', ')}`);
      report.unmatched.push(describe(url, merged, fresh));
    }
    unmatched.set(url, { url, ...(paths ? { paths } : {}), via: merged });
    continue;
  }
  unmatched.delete(url);
  const before = repos.get(url);
  const merged = [...new Set([...(before?.via ?? []), ...via])].sort();
  if (!before) {
    changes.push(`new: ${url} (${merged.join(', ')})`);
    report.read.push(describe(url, merged, fresh));
  } else {
    if (ref !== before.ref) changes.push(`ref: ${url} ${before.ref ?? '(default)'} -> ${ref ?? '(default)'}`);
    if (fresh.length) {
      changes.push(`more: ${url} ${fresh.join(', ')}`);
      report.more.push(describe(url, merged, fresh));
    }
  }
  repos.set(url, { url, forge: rec.forge, repoId: rec.repoId, ...(ref ? { ref } : {}), ...(paths ? { paths } : {}), via: merged });
}

const next: InfoYamlRepos = {
  repos: [...repos.values()].sort((a, b) => a.url.localeCompare(b.url)),
  unmatched: [...unmatched.values()].sort((a, b) => a.url.localeCompare(b.url)),
};
console.log(changes.length ? changes.join('\n') : 'no changes');
console.log(`${next.repos.length} repo(s) with info.yaml to read, ${next.unmatched.length} unmatched`);
// A repo found in one more way, or a file that is gone, is not worth a commit on its own.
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
      'New files in repos already read',
      'The site already reads these repos, so an entry here whose `source` points at one of these projects takes its facts from the next build on. Check that each project has an entry; if not, review it and add one, or leave it. Merging only records the files as seen.',
      report.more,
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
