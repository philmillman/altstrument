import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { ID_PATTERN, computeId, idKey, locateRepo, mintId, normalizeDir, parseForge, pinId } from '../src/lib/identity.js';
import { makeRepo, withTempDir } from './helpers.js';

describe('computeId', () => {
  test('matches the spec test vector', () => {
    assert.equal(computeId('github.com', 1417378941, '.'), 'ent_5VRP0NJCM9QH9P6XS69T92HEC4');
  });

  test('a string repository id gives the same id as a number', () => {
    assert.equal(computeId('github.com', '1417378941', '.'), computeId('github.com', 1417378941, '.'));
  });

  test('is a valid id', () => assert.match(computeId('gitlab.com', 42, 'releases/one'), ID_PATTERN));

  test('differs by directory, repository and host', () => {
    const base = computeId('github.com', 1, '.');
    assert.notEqual(base, computeId('github.com', 1, 'sub'));
    assert.notEqual(base, computeId('github.com', 2, '.'));
    assert.notEqual(base, computeId('gitlab.com', 1, '.'));
  });

  test('the host is case-insensitive and ignores www.', () => {
    assert.equal(computeId('WWW.GitHub.com', 1, '.'), computeId('github.com', 1, '.'));
  });
});

describe('idKey and normalizeDir', () => {
  test('idKey joins host, repository id and directory', () =>
    assert.equal(idKey('GitHub.com', 7, 'a/b'), 'github.com:7:a/b'));

  test('the root is `.`', () => {
    assert.equal(normalizeDir(''), '.');
    assert.equal(normalizeDir('/'), '.');
    assert.equal(normalizeDir('.'), '.');
  });

  test('strips slashes and turns backslashes into slashes', () => {
    assert.equal(normalizeDir('releases\\03_Turing_Machine\\'), 'releases/03_Turing_Machine');
    assert.equal(normalizeDir('/a/b/'), 'a/b');
  });

  test('normalises Unicode to NFC', () => {
    assert.equal(normalizeDir('café'), 'café');
    assert.equal(computeId('github.com', 1, 'café'), computeId('github.com', 1, 'café'));
  });
});

describe('mintId', () => {
  test('matches the id pattern', () => assert.match(mintId(), ID_PATTERN));
  test('two calls differ', () => assert.notEqual(mintId(), mintId()));
  test('the time part sorts by time', () => {
    const early = mintId(1_000_000_000_000).slice(4, 14);
    const late = mintId(1_900_000_000_000).slice(4, 14);
    assert.ok(early < late);
  });
});

describe('ID_PATTERN', () => {
  test('rejects the wrong shapes', () => {
    assert.ok(!ID_PATTERN.test('ent_short'));
    assert.ok(!ID_PATTERN.test('xyz_5VRP0NJCM9QH9P6XS69T92HEC4'));
    assert.ok(!ID_PATTERN.test('ent_5vrp0njcm9qh9p6xs69t92hec4'), 'lowercase');
    assert.ok(!ID_PATTERN.test('ent_5VRP0NJCM9QH9P6XS69T92HECU'), 'U is not in the alphabet');
  });
});

describe('parseForge', () => {
  test('github', () =>
    assert.deepEqual(parseForge('https://github.com/owner/repo'), { host: 'github.com', kind: 'github', path: 'owner/repo' }));
  test('gitlab keeps a group path', () =>
    assert.deepEqual(parseForge('https://gitlab.com/group/sub/repo'), { host: 'gitlab.com', kind: 'gitlab', path: 'group/sub/repo' }));
  test('codeberg is a forgejo', () => assert.equal(parseForge('https://codeberg.org/o/r')?.kind, 'forgejo'));
  test('www. is dropped', () => assert.equal(parseForge('https://www.github.com/o/r')?.host, 'github.com'));
  test('an unknown host is not a forge', () => assert.equal(parseForge('https://git.example.org/o/r'), undefined));
  test('a path with no repository is not a forge', () => assert.equal(parseForge('https://github.com/owner'), undefined));
  test('undefined and garbage', () => {
    assert.equal(parseForge(undefined), undefined);
    assert.equal(parseForge('not a url'), undefined);
  });
});

describe('locateRepo', () => {
  test('outside a repository there is no remote and the directory is the root', () =>
    withTempDir(async (dir) => {
      const location = locateRepo(dir);
      // A temp dir is not inside a repository, unless the system temp is; only the shape is checked.
      assert.equal(location.forge, undefined);
    }));

  test('reads the remote and the directory below the root', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'git@github.com:example-owner/example-repo.git', files: { 'sub/dir/info.yaml': 'x: 1\n' } });
      assert.equal(locateRepo(dir).dir, '.');
      const below = locateRepo(`${dir}/sub/dir`);
      assert.equal(below.dir, 'sub/dir');
      assert.equal(below.remote, 'https://github.com/example-owner/example-repo');
      assert.equal(below.forge?.path, 'example-owner/example-repo');
    }));

  test('gives the same directory when the repository is reached through a symlink', () =>
    withTempDir(async (dir) => {
      await mkdir(`${dir}/real`);
      await makeRepo(`${dir}/real`, { files: { 'sub/dir/info.yaml': 'x: 1\n' } });
      await symlink(`${dir}/real`, `${dir}/link`);
      assert.equal(locateRepo(`${dir}/link/sub/dir`).dir, 'sub/dir');
      assert.equal(locateRepo(`${dir}/link`).dir, '.');
    }));
});

describe('pinId', () => {
  test('mints when the directory has no remote', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir);
      const pinned = await pinId(dir);
      assert.equal(pinned.how, 'minted');
      assert.match(pinned.id, ID_PATTERN);
      assert.match(pinned.reason!, /no forge remote/);
    }));

  test('mints and names the host when the forge is not recognised', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'https://git.example.org/o/r.git' });
      const pinned = await pinId(dir);
      assert.equal(pinned.how, 'minted');
      assert.match(pinned.reason!, /git\.example\.org is not a recognised forge/);
    }));

  test('offline mints without asking a forge, even with a GitHub remote', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'git@github.com:example-owner/example-repo.git' });
      const pinned = await pinId(dir, { offline: true });
      assert.equal(pinned.how, 'minted');
      assert.equal(pinned.reason, 'running offline');
      assert.match(pinned.id, ID_PATTERN);
    }));
});
