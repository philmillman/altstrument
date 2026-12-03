import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { stringify } from 'yaml';
import { checkFile } from '../src/commands/check.js';
import { expandProjects, findInfoFile, formatFor, loadInfo, parseInfo } from '../src/lib/document.js';
import { CORE_URL, MONOREPO_EXAMPLE, check, errors, minimal, warnings, withTempDir } from './helpers.js';

describe('formats', () => {
  test('the extension picks the format; unknown extensions are YAML', () => {
    assert.equal(formatFor('info.yaml').name, 'yaml');
    assert.equal(formatFor('info.YML').name, 'yaml');
    assert.equal(formatFor('info.json').name, 'json');
    assert.equal(formatFor('info').name, 'yaml');
  });

  test('YAML parses with comments', () => {
    const doc = parseInfo('info.yaml', '# header\nname: A  # trailing\n');
    assert.deepEqual(doc.data, { name: 'A' });
    assert.deepEqual(doc.problems, []);
  });

  test('JSON parses', () => assert.deepEqual(parseInfo('info.json', '{"name":"A"}').data, { name: 'A' }));

  test('a .json file may not have comments or trailing commas', () => {
    const doc = parseInfo('info.json', '{"name":"A",}');
    assert.equal(doc.data, undefined);
    assert.match(doc.problems[0]!.message, /invalid JSON/);
  });

  test('a YAML syntax error has a position', () => {
    const doc = parseInfo('info.yaml', 'a: 1\nb: [\n');
    assert.ok(doc.problems.length > 0);
    assert.equal(typeof doc.problems[0]!.line, 'number');
  });
});

describe('locate', () => {
  const doc = parseInfo('info.yaml', 'name: A\nauthors:\n  - name: B\n    url: x\ntargets: [a, b]\n');

  test('finds a key', () => assert.deepEqual(doc.locate('/name'), { line: 1, col: 1 }));
  test('finds an array item', () => assert.equal(doc.locate('/authors/0')?.line, 3));
  test('finds a nested key', () => assert.equal(doc.locate('/authors/0/url')?.line, 4));
  test('with a key, finds that key inside the mapping', () => assert.equal(doc.locate('/authors/0', 'url')?.line, 4));
  test('a flow-list item', () => assert.equal(doc.locate('/targets/1')?.line, 5));
  test('falls back to the nearest parent when the path is missing', () => assert.equal(doc.locate('/authors/0/nope')?.line, 3));
  test('the root pointer is the start of the file', () => assert.equal(doc.locate('')?.line, 1));

  test('works for JSON too', () => {
    const json = parseInfo('info.json', '{\n  "a": {\n    "b": 1\n  }\n}\n');
    assert.equal(json.locate('/a/b')?.line, 3);
  });
});

describe('findInfoFile', () => {
  test('prefers info.yaml, then info.yml, then info.json', () =>
    withTempDir(async (dir) => {
      assert.equal(findInfoFile(dir), undefined);
      await writeFile(join(dir, 'info.json'), '{}');
      assert.equal(findInfoFile(dir), join(dir, 'info.json'));
      await writeFile(join(dir, 'info.yml'), '');
      assert.equal(findInfoFile(dir), join(dir, 'info.yml'));
      await writeFile(join(dir, 'info.yaml'), '');
      assert.equal(findInfoFile(dir), join(dir, 'info.yaml'));
    }));

  test('loadInfo records the directory of the file', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), 'name: A\n');
      const doc = await loadInfo(join(dir, 'info.yaml'));
      assert.equal(doc.dir, dir);
      assert.equal(parseInfo('info.yaml', '').dir, undefined);
    }));
});

describe('expandProjects', () => {
  async function tree(dir: string, files: string[]) {
    for (const file of files) {
      await mkdir(join(dir, file, '..'), { recursive: true });
      await writeFile(join(dir, file), 'name: x\n');
    }
  }
  const names = (dir: string, found: string[]) => found.map((f) => f.slice(dir.length + 1));

  test('a literal path', () =>
    withTempDir(async (dir) => {
      await tree(dir, ['a/info.yaml']);
      const [hit] = expandProjects(dir, ['a/info.yaml']);
      assert.deepEqual(names(dir, hit!.files), ['a/info.yaml']);
    }));

  test('a star inside one segment, sorted', () =>
    withTempDir(async (dir) => {
      await tree(dir, ['releases/b/info.yaml', 'releases/a/info.yaml', 'releases/c/other.yaml']);
      const [hit] = expandProjects(dir, ['releases/*/info.yaml']);
      assert.deepEqual(names(dir, hit!.files), ['releases/a/info.yaml', 'releases/b/info.yaml']);
    }));

  test('a star within a name', () =>
    withTempDir(async (dir) => {
      await tree(dir, ['cards/03_Turing/info.yaml', 'cards/04_Other/info.yaml', 'cards/x/info.yaml']);
      const [hit] = expandProjects(dir, ['cards/0*/info.yaml']);
      assert.equal(hit!.files.length, 2);
    }));

  test('a leading ./ and backslashes are accepted', () =>
    withTempDir(async (dir) => {
      await tree(dir, ['a/info.yaml']);
      assert.equal(expandProjects(dir, ['./a/info.yaml'])[0]!.files.length, 1);
      assert.equal(expandProjects(dir, ['a\\info.yaml'])[0]!.files.length, 1);
    }));

  test('skips hidden folders and node_modules', () =>
    withTempDir(async (dir) => {
      await tree(dir, ['.hidden/info.yaml', 'node_modules/info.yaml', 'ok/info.yaml']);
      assert.deepEqual(names(dir, expandProjects(dir, ['*/info.yaml'])[0]!.files), ['ok/info.yaml']);
    }));

  test('a pattern that matches nothing is reported with no files', () =>
    withTempDir(async (dir) => {
      assert.deepEqual(expandProjects(dir, ['none/*/info.yaml']), [{ pattern: 'none/*/info.yaml', files: [] }]);
    }));

  test('regex characters in a name are literal', () =>
    withTempDir(async (dir) => {
      await tree(dir, ['a.b/info.yaml', 'axb/info.yaml']);
      assert.deepEqual(names(dir, expandProjects(dir, ['a.b/info.yaml'])[0]!.files), ['a.b/info.yaml']);
    }));
});

describe('a monorepo index', () => {
  test('is recognised by `projects` and needs only schema and projects', async () => {
    const r = await check({ schema: CORE_URL, projects: ['releases/*/info.yaml'] });
    assert.equal(r.kind, 'index');
    assert.equal(r.valid, true);
    assert.deepEqual(r.extensions, []);
  });

  test('an index with other fields warns about them', async () => {
    const r = await check({ schema: CORE_URL, projects: ['a/info.yaml'], name: 'Mono' });
    assert.equal(r.valid, true);
    assert.ok(warnings(r).some((d) => d.path === 'name' && /unknown field/.test(d.message)));
  });

  test('projects must be a non-empty list of unique strings', async () => {
    assert.equal((await check({ schema: CORE_URL, projects: [] })).valid, false);
    assert.equal((await check({ schema: CORE_URL, projects: ['a', 'a'] })).valid, false);
    assert.equal((await check({ schema: CORE_URL, projects: [''] })).valid, false);
  });

  test('an index needs schema', async () => {
    const r = await check({ projects: ['a/info.yaml'] });
    assert.ok(errors(r).some((d) => /missing required field `schema`/.test(d.message)));
  });
});

describe('checkFile', () => {
  test('a plain entry gives one result', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), stringify(minimal()));
      const results = await checkFile(join(dir, 'info.yaml'), {});
      assert.equal(results.length, 1);
      assert.equal(results[0]!.kind, 'entry');
    }));

  test('the monorepo example gives the index and each project', async () => {
    const results = await checkFile(MONOREPO_EXAMPLE, {});
    assert.deepEqual(results.map((r) => r.kind), ['index', 'entry', 'entry']);
    assert.ok(results.every((r) => r.valid));
    assert.ok(results[1]!.file.endsWith('releases/one/info.yaml'));
  });

  test('a pattern that matches no file is a warning on the index', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), stringify({ schema: CORE_URL, projects: ['none/*/info.yaml'] }));
      const [index] = await checkFile(join(dir, 'info.yaml'), {});
      assert.equal(index!.valid, true);
      const d = warnings(index!).find((x) => /matches no file/.test(x.message))!;
      assert.equal(d.path, 'projects[0]');
    }));

  test('a file named twice is checked once', () =>
    withTempDir(async (dir) => {
      await mkdir(join(dir, 'a'));
      await writeFile(join(dir, 'a', 'info.yaml'), stringify(minimal()));
      await writeFile(join(dir, 'info.yaml'), stringify({ schema: CORE_URL, projects: ['a/info.yaml', 'a/*.yaml'] }));
      const results = await checkFile(join(dir, 'info.yaml'), {});
      assert.equal(results.length, 2);
    }));

  test('a project that is itself an index is an error', () =>
    withTempDir(async (dir) => {
      await mkdir(join(dir, 'a'));
      await writeFile(join(dir, 'a', 'info.yaml'), stringify({ schema: CORE_URL, projects: ['x/info.yaml'] }));
      await writeFile(join(dir, 'info.yaml'), stringify({ schema: CORE_URL, projects: ['a/info.yaml'] }));
      const results = await checkFile(join(dir, 'info.yaml'), {});
      assert.equal(results[1]!.valid, false);
      assert.ok(errors(results[1]!).some((d) => /an index cannot name another index/.test(d.message)));
    }));

  test('an invalid project does not make the index invalid, but is its own result', () =>
    withTempDir(async (dir) => {
      await mkdir(join(dir, 'a'));
      await writeFile(join(dir, 'a', 'info.yaml'), 'name: only\n');
      await writeFile(join(dir, 'info.yaml'), stringify({ schema: CORE_URL, projects: ['a/info.yaml'] }));
      const results = await checkFile(join(dir, 'info.yaml'), {});
      assert.deepEqual(results.map((r) => r.valid), [true, false]);
    }));
});
