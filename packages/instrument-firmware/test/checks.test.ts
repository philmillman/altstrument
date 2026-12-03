import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { stringify } from 'yaml';
import { loadInfo } from '../src/lib/document.js';
import { validateDocument, type ValidateOptions } from '../src/lib/validate.js';
import { check, errors, infos, makeRepo, minimal, warnings, withTempDir } from './helpers.js';

const GITHUB = 'git@github.com:example-owner/example-repo.git';

/** Write `data` as info.yaml in `dir` and check it as the CLI would, from disk. */
async function checkOnDisk(dir: string, data: Record<string, unknown>, options: ValidateOptions = {}) {
  const file = join(dir, 'info.yaml');
  await writeFile(file, stringify(data));
  return validateDocument(await loadInfo(file), options);
}

const hasMessage = (list: { message: string }[], pattern: RegExp) => list.some((d) => pattern.test(d.message));

describe('id presence depends on where the file is', () => {
  test('not in a repository: the same warning as a repository with no remote', () =>
    withTempDir(async (dir) => {
      const r = await checkOnDisk(dir, minimal());
      const d = warnings(r).find((x) => /no `id`, and no forge remote/.test(x.message))!;
      assert.ok(d);
      assert.equal(d.fixable, true);
    }));

  test('a repository with no remote: a warning', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir);
      const r = await checkOnDisk(dir, minimal());
      assert.ok(hasMessage(warnings(r), /no `id`, and no forge remote/));
      assert.equal(r.valid, true);
    }));

  test('a GitHub remote: an info, because consumers can compute one', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: GITHUB });
      const r = await checkOnDisk(dir, minimal());
      assert.ok(hasMessage(infos(r), /consumers will compute one from this repository/));
      assert.deepEqual(errors(r), []);
    }));

  test('a remote that is not a known forge: an error', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'https://git.example.org/o/r.git' });
      const r = await checkOnDisk(dir, minimal());
      assert.equal(r.valid, false);
      assert.ok(hasMessage(errors(r), /`id` is required, because git\.example\.org is not a forge/));
    }));

  test('a pinned id silences all of them', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'https://git.example.org/o/r.git' });
      const r = await checkOnDisk(dir, { ...minimal(), id: 'ent_5VRP0NJCM9QH9P6XS69T92HEC4' });
      assert.equal(r.valid, true);
      assert.ok(!hasMessage(r.diagnostics, /no `id`/));
    }));

  test('local: false skips the repository, whatever the remote', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'https://git.example.org/o/r.git' });
      const r = await checkOnDisk(dir, minimal(), { local: false });
      assert.equal(r.valid, true);
      assert.ok(infos(r).some((d) => /no `id`: `ifw fix` pins one/.test(d.message)));
    }));

  test('data that did not come from disk has no repository to look at', async () => {
    const r = await check(minimal());
    assert.ok(infos(r).some((d) => /no `id`: `ifw fix` pins one/.test(d.message)));
  });
});

describe('lifecycle', () => {
  test('superseded_by without deprecated warns', async () => {
    const r = await check({ ...minimal(), superseded_by: 'ent_5VRP0NJCM9QH9P6XS69T92HEC4' });
    assert.ok(warnings(r).some((d) => d.path === 'superseded_by' && /only means something with `deprecated: true`/.test(d.message)));
  });

  test('deprecated: false does not make it mean something', async () => {
    const r = await check({ ...minimal(), deprecated: false, superseded_by: 'x' });
    assert.ok(warnings(r).some((d) => d.path === 'superseded_by'));
  });

  test('with deprecated: true it is fine', async () => {
    const r = await check({ ...minimal(), deprecated: true, superseded_by: 'https://github.com/o/new' });
    assert.deepEqual(warnings(r), []);
  });
});

describe('descriptive only', () => {
  test('an evaluative word in the summary warns and names the words', async () => {
    const r = await check({ ...minimal(), summary: 'The best and most powerful oscillator.' });
    const d = warnings(r).find((x) => x.path === 'summary')!;
    assert.match(d.message, /`best`, `powerful`/);
    assert.equal(r.valid, true);
  });

  test('a plain summary does not warn', async () => {
    assert.deepEqual(warnings(await check(minimal())), []);
  });

  test('words match whole words only', async () => {
    const r = await check({ ...minimal(), summary: 'Adds a bestiary of oscillators.' });
    assert.deepEqual(warnings(r), []);
  });

  test('an evaluative tag warns', async () => {
    const r = await check({ ...minimal(), tags: ['essential'] });
    assert.ok(warnings(r).some((d) => d.path === 'tags[0]' && /is a judgment/.test(d.message)));
  });

  test('a tag that is a features term warns and is fixable', async () => {
    const r = await check({ ...minimal(), tags: ['wavetable'] });
    const d = warnings(r).find((x) => x.path === 'tags[0]')!;
    assert.match(d.message, /is a `features` term/);
    assert.equal(d.fixable, true);
  });

  test('a tag that is an alias of a term says which', async () => {
    const r = await check({ ...minimal(), tags: ['midi-sync'] });
    assert.match(warnings(r).find((x) => x.path === 'tags[0]')!.message, /another spelling of the `features` term `midi-clock`/);
  });

  test('an ordinary tag is fine', async () => {
    assert.deepEqual(warnings(await check({ ...minimal(), tags: ['four-voice'] })), []);
  });
});

describe('artifacts and media on disk', () => {
  test('a missing artifact file is an error', () =>
    withTempDir(async (dir) => {
      const r = await checkOnDisk(dir, { ...minimal(), artifacts: [{ file: 'build/missing.bin' }] });
      assert.equal(r.valid, false);
      assert.ok(errors(r).some((d) => d.path === 'artifacts[0].file' && /no file at `build\/missing\.bin`/.test(d.message)));
    }));

  test('an artifact file that exists passes', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { files: { 'build/a.bin': 'x' } });
      const r = await checkOnDisk(dir, { ...minimal(), artifacts: [{ file: 'build/a.bin' }] });
      assert.deepEqual(errors(r), []);
      assert.ok(!hasMessage(r.diagnostics, /no `artifacts`/), 'having artifacts removes the info');
    }));

  test('a missing media file is an error', () =>
    withTempDir(async (dir) => {
      const r = await checkOnDisk(dir, { ...minimal(), media: [{ type: 'image', file: 'shots/one.png' }] });
      assert.ok(errors(r).some((d) => d.path === 'media[0].file'));
    }));

  test('paths are relative to the file, not to the working directory', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { files: { 'sub/pic.png': 'x' } });
      const file = join(dir, 'sub', 'info.yaml');
      await writeFile(file, stringify({ ...minimal(), media: [{ type: 'image', file: 'pic.png' }] }));
      const r = await validateDocument(await loadInfo(file));
      assert.deepEqual(errors(r), []);
    }));

  test('file existence is not checked when local is false', () =>
    withTempDir(async (dir) => {
      const r = await checkOnDisk(dir, { ...minimal(), artifacts: [{ file: 'nope.bin' }] }, { local: false });
      assert.deepEqual(errors(r), []);
    }));

  test('file existence is not checked for data that did not come from disk', async () => {
    assert.deepEqual(errors(await check({ ...minimal(), artifacts: [{ file: 'nope.bin' }] })), []);
  });

  test('release_asset on a GitHub remote is fine', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: GITHUB });
      const r = await checkOnDisk(dir, { ...minimal(), artifacts: [{ release_asset: 'a-*.bin' }] });
      assert.ok(!hasMessage(r.diagnostics, /release assets can only be read from GitHub/));
    }));

  test('release_asset on another host warns', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'https://gitlab.com/o/r.git' });
      const r = await checkOnDisk(dir, { ...minimal(), artifacts: [{ release_asset: 'a-*.bin' }] });
      const d = warnings(r).find((x) => x.path === 'artifacts[0].release_asset')!;
      assert.match(d.message, /release assets can only be read from GitHub for now/);
    }));

  test('release_asset with no remote at all does not warn', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir);
      const r = await checkOnDisk(dir, { ...minimal(), artifacts: [{ release_asset: 'a-*.bin' }] });
      assert.ok(!hasMessage(r.diagnostics, /release assets/));
    }));
});

describe('infos about missing facts', () => {
  test('install present removes the install info', async () => {
    const r = await check({ ...minimal(), install: { method: 'download' } });
    assert.ok(!infos(r).some((d) => /no `install`/.test(d.message)));
    assert.ok(infos(r).some((d) => /no `artifacts`/.test(d.message)));
  });

  test('a monorepo index gets none of them', async () => {
    const r = await check({ schema: minimal().schema, projects: ['a/info.yaml'] });
    assert.equal(r.kind, 'index');
    assert.deepEqual(r.diagnostics, []);
  });
});

describe('facts the repository already holds', () => {
  test('a version that differs from the newest tag warns', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { tag: 'v1.2.0' });
      const r = await checkOnDisk(dir, { ...minimal(), version: '1.3.0' });
      const d = warnings(r).find((x) => x.path === 'version')!;
      assert.match(d.message, /is `1\.3\.0`, but the newest tag is `v1\.2\.0`/);
    }));

  test('a leading v is ignored when comparing', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { tag: 'v1.2.0' });
      const r = await checkOnDisk(dir, { ...minimal(), version: '1.2.0' });
      assert.ok(!warnings(r).some((d) => d.path === 'version'));
    }));

  test('no version, no tags, or local: false: nothing to compare', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { tag: 'v1.2.0' });
      assert.ok(!warnings(await checkOnDisk(dir, minimal())).some((d) => d.path === 'version'));
      assert.ok(!warnings(await checkOnDisk(dir, { ...minimal(), version: '9' }, { local: false })).some((d) => d.path === 'version'));
    }));

  test('a source equal to the remote is redundant', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: GITHUB });
      const r = await checkOnDisk(dir, { ...minimal(), source: 'https://github.com/example-owner/example-repo.git' });
      const d = infos(r).find((x) => x.path === 'source')!;
      assert.match(d.message, /this repository, which is already implied/);
    }));

  test('a source elsewhere is left alone', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: GITHUB });
      const r = await checkOnDisk(dir, { ...minimal(), source: 'https://github.com/other/repo' });
      assert.ok(!infos(r).some((d) => d.path === 'source'));
    }));
});
