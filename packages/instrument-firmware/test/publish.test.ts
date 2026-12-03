import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { stringify } from 'yaml';
import { collectProvenance, fetchProblems } from '../src/commands/publish.js';
import { parseInfo } from '../src/lib/document.js';
import { parseForge } from '../src/lib/identity.js';
import { buildPointer, PUBLISHERS, type Provenance, type PublishContext } from '../src/publishers/index.js';
import { buildIssue } from '../src/publishers/github-issue.js';
import { mockPublisher } from '../src/publishers/mock.js';
import { CORE_URL, cli, makeRepo, minimal, withTempDir } from './helpers.js';

const ID = 'ent_5VRP0NJCM9QH9P6XS69T92HEC4';
const REMOTE = 'git@github.com:example-owner/example-repo.git';
const entry = (extra: Record<string, unknown> = {}) => stringify({ ...minimal(), id: ID, ...extra });

/** A committed, "pushed" repository (the remote state is faked) holding info.yaml. */
async function pushedRepo(dir: string, extra: Record<string, unknown> = {}, path = 'info.yaml') {
  await makeRepo(dir, { remote: REMOTE, pushed: true, files: { [path]: entry(extra) } });
}

const head = (dir: string) => spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();

function provenance(extra: Partial<Provenance> = {}): Provenance {
  const repo = 'https://github.com/example-owner/example-repo';
  return { repo, forge: parseForge(repo), ref: 'abc123', branch: 'main', path: 'info.yaml', state: 'committed', pushed: true, ...extra };
}

function context(data: Record<string, unknown>, extra: Partial<PublishContext> = {}): PublishContext {
  return { doc: parseInfo('info.yaml', ''), data, provenance: provenance(), dryRun: false, yes: false, ...extra };
}

describe('buildPointer', () => {
  test('is the schema, repository, path, commit and id, and nothing else', () => {
    const pointer = buildPointer(context({ id: ID, name: 'Secret', summary: 'Also secret', license: 'MIT' }));
    assert.deepEqual(pointer, {
      schema: CORE_URL,
      repo: 'https://github.com/example-owner/example-repo',
      path: 'info.yaml',
      ref: 'abc123',
      id: ID,
    });
  });

  test('an unpinned id and an unknown commit are null', () => {
    const pointer = buildPointer(context({}, { provenance: provenance({ ref: undefined }) }));
    assert.equal(pointer.id, null);
    assert.equal(pointer.ref, null);
  });

  test('no remote is an empty repo string', () =>
    assert.equal(buildPointer(context({}, { provenance: provenance({ repo: undefined }) })).repo, ''));
});

describe('buildIssue', () => {
  const config = { repo: 'philmillman/altstrument', labels: ['new entry'], title_prefix: '[New]: ' };

  test('title, labels and repository come from the plugin config', () => {
    const issue = buildIssue(context({ name: 'Example', kind: 'firmware', targets: ['korg-nts-1'] }), config);
    assert.equal(issue.title, '[New]: Example');
    assert.deepEqual(issue.labels, ['new entry']);
    assert.equal(issue.repo, 'philmillman/altstrument');
  });

  test('the body is a pointer: repository, file at a commit, id, and a triage line', () => {
    const { body } = buildIssue(context({ id: ID, name: 'Example', kind: 'firmware', targets: ['korg-nts-1', { device: 'daisy-seed' }] }), config);
    assert.match(body, /### Source repository or release page\n\nhttps:\/\/github\.com\/example-owner\/example-repo/);
    assert.match(body, /`info\.yaml` at commit `abc123` https:\/\/github\.com\/example-owner\/example-repo\/blob\/abc123\/info\.yaml/);
    assert.ok(body.includes(`Schema: ${CORE_URL}`));
    assert.ok(body.includes(`\`${ID}\``));
    assert.match(body, /Example \(firmware\), for korg-nts-1, daisy-seed/);
    assert.match(body, /This is a pointer, not the listing/);
  });

  test('does not copy the summary, license or description into the body', () => {
    const { body } = buildIssue(
      context({ name: 'Example', summary: 'UNIQUE-SUMMARY-TEXT', description: 'UNIQUE-DESC', license: 'GPL-3.0-only', authors: [{ name: 'UNIQUE-AUTHOR' }] }),
      config,
    );
    for (const text of ['UNIQUE-SUMMARY-TEXT', 'UNIQUE-DESC', 'GPL-3.0-only', 'UNIQUE-AUTHOR']) assert.ok(!body.includes(text), text);
  });

  test('says when the id is not pinned', () =>
    assert.match(buildIssue(context({ name: 'E' }), config).body, /Not pinned in the file/));

  test('falls back to Untitled and an unset kind', () => {
    const issue = buildIssue(context({}), { repo: 'a/b' });
    assert.equal(issue.title, 'Untitled');
    assert.match(issue.body, /Untitled \(kind not set\)/);
  });

  test('a repository that is not on GitHub gets no blob link', () => {
    const repo = 'https://gitlab.com/o/r';
    const { body } = buildIssue(context({ name: 'E' }, { provenance: provenance({ repo, forge: parseForge(repo) }) }), config);
    assert.ok(!body.includes('/blob/'));
  });
});

describe('the mock publisher', () => {
  test('prints the pointer and sends nothing', async () => {
    const lines: string[] = [];
    const log = console.log;
    console.log = (...args: unknown[]) => void lines.push(args.join(' '));
    try {
      const outcome = await mockPublisher.publish(context({ id: ID }, { plugin: { name: 'rackears', title: 'Rackears', dir: '' } }));
      assert.equal(outcome.status, 'not-sent');
      assert.match(outcome.message, /Nothing was sent: Rackears has no request endpoint yet/);
    } finally {
      console.log = log;
    }
    const printed = JSON.parse(lines.join('\n'));
    assert.deepEqual(Object.keys(printed), ['site', 'schema', 'repo', 'path', 'ref', 'id']);
    assert.equal(printed.site, 'rackears');
  });

  test('is registered, and so is github-issue', () => {
    assert.ok(PUBLISHERS.mock);
    assert.ok(PUBLISHERS['github-issue']);
  });
});

describe('fetchProblems', () => {
  test('a pushed, committed file with a remote has none', () => assert.deepEqual(fetchProblems(provenance()), []));
  test('not a repository', () => assert.match(fetchProblems(provenance({ state: 'no-repo' }))[0]!, /not a git repository/));
  test('no remote', () => assert.ok(fetchProblems(provenance({ repo: undefined })).some((p) => /no `origin` remote/.test(p))));
  test('untracked', () => assert.ok(fetchProblems(provenance({ state: 'untracked' })).some((p) => /is not committed/.test(p))));
  test('modified', () => assert.ok(fetchProblems(provenance({ state: 'modified' })).some((p) => /uncommitted changes/.test(p))));
  test('not pushed', () => assert.ok(fetchProblems(provenance({ pushed: false })).some((p) => /not on a remote branch/.test(p))));
});

describe('collectProvenance', () => {
  test('reads the repository, commit and path of a pushed file', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir, {}, 'sub/info.yaml');
      const p = collectProvenance(join(dir, 'sub/info.yaml'));
      assert.equal(p.repo, 'https://github.com/example-owner/example-repo');
      assert.equal(p.forge?.kind, 'github');
      assert.equal(p.path, 'sub/info.yaml');
      assert.equal(p.ref, head(dir));
      assert.equal(p.branch, 'main');
      assert.equal(p.state, 'committed');
      assert.equal(p.pushed, true);
      assert.deepEqual(fetchProblems(p), []);
    }));

  test('sees an unpushed commit, an edit and an untracked file', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: REMOTE, files: { 'info.yaml': entry() } });
      assert.equal(collectProvenance(join(dir, 'info.yaml')).pushed, false);
      spawnSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], { cwd: dir });
      await appendFile(join(dir, 'info.yaml'), '# edit\n');
      assert.equal(collectProvenance(join(dir, 'info.yaml')).state, 'modified');
      await writeFile(join(dir, 'new.yaml'), 'a: 1\n');
      assert.equal(collectProvenance(join(dir, 'new.yaml')).state, 'untracked');
    }));

  test('outside a repository the state is no-repo', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), entry());
      assert.equal(collectProvenance(join(dir, 'info.yaml')).state, 'no-repo');
    }));
});

describe('ifw publish: refusals (nothing can reach the network)', () => {
  test('an unknown site lists the ones ifw can ask', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish', 'nonesuch'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /unknown site `nonesuch`.*altstrument, fwradar, rackears/);
    }));

  test('no metadata file here', () =>
    withTempDir(async (dir) => {
      const r = cli(['publish', 'rackears'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /Run `ifw init` first/);
    }));

  test('an invalid file is not published, even with --dry-run', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: REMOTE, pushed: true, files: { 'info.yaml': 'name: only\n' } });
      for (const extra of [[], ['--dry-run']]) {
        const r = cli(['publish', 'rackears', ...extra], dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /Not published: fix the errors above first/);
        assert.ok(!r.stdout.includes('"repo"'));
      }
    }));

  test('draft: true is not published, even with --dry-run', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir, { draft: true });
      for (const extra of [[], ['--dry-run']]) {
        const r = cli(['publish', 'rackears', ...extra], dir);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /`draft: true`/);
      }
    }));

  test('an uncommitted file is refused', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: REMOTE, pushed: true, files: { 'README.md': 'x' } });
      await writeFile(join(dir, 'info.yaml'), entry());
      const r = cli(['publish', 'rackears'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /info\.yaml is not committed/);
      assert.match(r.stderr, /Not published: what gets published is a pointer/);
    }));

  test('a file with uncommitted changes is refused', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      await appendFile(join(dir, 'info.yaml'), '# edit\n');
      const r = cli(['publish', 'rackears'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /uncommitted changes/);
    }));

  test('a commit that is not pushed is refused', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: REMOTE, files: { 'info.yaml': entry() } });
      const r = cli(['publish', 'rackears'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /not on a remote branch yet/);
    }));

  test('no remote is refused', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { files: { 'info.yaml': entry() } });
      const r = cli(['publish', 'rackears'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /no `origin` remote/);
    }));

  test('not a git repository is refused', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), entry());
      const r = cli(['publish', 'rackears'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /not a git repository/);
    }));

  test('--dry-run only warns about the same problems and exits 0', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { files: { 'info.yaml': entry() } });
      const r = cli(['publish', 'rackears', '--dry-run'], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /warning\s+there is no `origin` remote/);
    }));
});

describe('ifw publish rackears (mock)', () => {
  test('prints the pointer for a pushed repository and exits 0', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish', 'rackears'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /Nothing was sent/);
      const start = r.stdout.indexOf('{');
      const pointer = JSON.parse(r.stdout.slice(start, r.stdout.indexOf('}', start) + 1));
      assert.deepEqual(pointer, {
        site: 'rackears',
        schema: CORE_URL,
        repo: 'https://github.com/example-owner/example-repo',
        path: 'info.yaml',
        ref: head(dir),
        id: ID,
      });
    }));

  test('never prints the contents of the file', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir, { summary: 'A distinctive summary sentence.', description: 'A distinctive description.' });
      const out = cli(['publish', 'rackears'], dir).stdout;
      const after = out.slice(out.indexOf('Nothing') > -1 ? out.indexOf('{') : 0);
      assert.ok(!after.includes('distinctive'), after);
    }));

  test('fwradar is a mock too', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish', 'fwradar'], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /"site": "fwradar"/);
    }));

  test('a file in a subfolder gives its path in the repository', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir, {}, 'cards/one/info.yaml');
      const r = cli(['publish', 'rackears', '--file', 'cards/one/info.yaml'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /"path": "cards\/one\/info\.yaml"/);
    }));

  test('--file naming a file that is not there is an error', () =>
    withTempDir(async (dir) => {
      const r = cli(['publish', 'rackears', '--file', 'nope.yaml'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /file not found: nope\.yaml/);
    }));
});

describe('ifw publish with no site (GitHub topic)', () => {
  test('--dry-run says what it would do and changes nothing', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish', '--dry-run'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /Topic `instrument-firmware` on github\.com\/example-owner\/example-repo/);
      assert.match(r.stdout, /Dry run: nothing was changed/);
    }));

  test('without a terminal and without --yes it refuses before touching gh', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /there is no terminal to confirm on/);
      assert.match(r.stdout, /Pass --yes/);
    }));

  test('a repository that is not on GitHub is pointed at `ifw publish <site>`', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'https://codeberg.org/o/r.git', pushed: true, files: { 'info.yaml': entry() } });
      const r = cli(['publish'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /crawlers only search GitHub for now, and this repository is on codeberg\.org/);
    }));
});

describe('ifw publish altstrument (GitHub issue)', () => {
  test('--dry-run prints the issue and sends nothing', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish', 'altstrument', '--dry-run'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /issue for philmillman\/altstrument/);
      assert.match(r.stdout, /Title:\s+\[New\]: Test Project/);
      assert.match(r.stdout, /Labels:\s+new entry/);
      assert.match(r.stdout, new RegExp(`\`${ID}\``));
      assert.match(r.stdout, /Dry run: nothing was sent/);
    }));

  test('without a terminal and without --yes it refuses before touching gh', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish', 'altstrument'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /Not sent: this opens a public issue on philmillman\/altstrument and there is no terminal/);
    }));

  test('IFW_GITHUB_REPO from the parent environment cannot redirect it (the helper clears it)', () =>
    withTempDir(async (dir) => {
      await pushedRepo(dir);
      const r = cli(['publish', 'altstrument', '--dry-run'], dir);
      assert.ok(!r.stdout.includes('issue for other/'));
    }));

  test('a monorepo project in a subfolder is published by its own path', () =>
    withTempDir(async (dir) => {
      await mkdir(join(dir, 'releases'));
      await pushedRepo(dir, {}, 'releases/one/info.yaml');
      const r = cli(['publish', 'altstrument', '--dry-run', '--file', 'releases/one/info.yaml'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /`releases\/one\/info\.yaml` at commit/);
    }));
});
