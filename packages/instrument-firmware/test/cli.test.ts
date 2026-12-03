import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { stringify } from 'yaml';
import { CORE_URL, FIRMWARE_EXAMPLE, INVALID_EXAMPLE, MONOREPO_EXAMPLE, PKG, RACKEARS_URL, TOOL_EXAMPLE, cli, minimal, withTempDir } from './helpers.js';

const ID = 'ent_5VRP0NJCM9QH9P6XS69T92HEC4';
const withId = (extra: Record<string, unknown> = {}) => stringify({ ...minimal(), id: ID, ...extra });
const diagnosticsOf = (stdout: string): { severity: string; message: string; source: string }[] =>
  JSON.parse(stdout).files.flatMap((f: { diagnostics: [] }) => f.diagnostics);

describe('ifw check', () => {
  test('a valid example exits 0 and names what it was checked against', () => {
    const r = cli(['check', FIRMWARE_EXAMPLE]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /is valid \(info v1, x-altstrument v1\)/);
  });

  test('the invalid example exits 1 with all three severities in the tally', () => {
    const r = cli(['check', INVALID_EXAMPLE]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /\d+ errors, \d+ warnings, 1 info/);
    assert.match(r.stdout, /`ifw fix` can make some of these changes/);
  });

  test('validate is an alias and behaves the same', () => {
    const a = cli(['check', TOOL_EXAMPLE, '--format', 'json']);
    const b = cli(['validate', TOOL_EXAMPLE, '--format', 'json']);
    assert.equal(a.status, b.status);
    assert.equal(a.stdout, b.stdout);
  });

  test('--format json prints parseable JSON with the new result shape', () => {
    const r = cli(['check', INVALID_EXAMPLE, '--format', 'json']);
    assert.equal(r.status, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.valid, false);
    const file = out.files[0];
    assert.equal(file.kind, 'entry');
    assert.equal(file.schema, CORE_URL);
    assert.equal(file.schemaVersion, 'v1');
    assert.deepEqual(file.extensions, [{ namespace: 'x-altstrument', status: 'checked', schema: 'https://altstrument.org/schema/x-altstrument/v1.json' }]);
    assert.deepEqual([...new Set(file.diagnostics.map((d: { severity: string }) => d.severity))].sort(), ['error', 'info', 'warning']);
  });

  test('--format github prints workflow annotations', () => {
    const r = cli(['check', INVALID_EXAMPLE, '--format', 'github']);
    const lines = r.stdout.split('\n');
    assert.ok(lines.some((l) => l.startsWith('::error file=')));
    assert.ok(lines.some((l) => l.startsWith('::warning file=')));
    assert.ok(lines.some((l) => l.startsWith('::notice file=')));
  });

  test('an unknown --format is rejected', () => assert.notEqual(cli(['check', FIRMWARE_EXAMPLE, '--format', 'xml']).status, 0));

  test('with no file named it checks the info file in the current directory', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), withId());
      const r = cli(['check'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /info\.yaml is valid/);
    }));

  test('with no file anywhere it says how to make one', () =>
    withTempDir(async (dir) => {
      const r = cli(['check'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /no info\.yaml, info\.yml, info\.json here\. Run `ifw init`/);
    }));

  test('a file that is not there is an error', () => {
    const r = cli(['check', 'nope.yaml']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /file not found: nope\.yaml/);
  });

  test('--for and --all are gone from the options', () => {
    const help = cli(['check', '--help']).stdout;
    assert.ok(!/--for\b/.test(help));
    assert.ok(!/--all\b/.test(help));
    for (const flag of ['--schema', '--online', '--strict', '--format']) assert.ok(help.includes(flag), flag);
  });

  test('several files are checked, and one bad file fails the run', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'good.yaml'), withId());
      await writeFile(join(dir, 'bad.yaml'), 'name: only\n');
      const r = cli(['check', 'good.yaml', 'bad.yaml', '--format', 'json'], dir);
      assert.equal(r.status, 1);
      assert.deepEqual(JSON.parse(r.stdout).files.map((f: { valid: boolean }) => f.valid), [true, false]);
    }));

  test('checks a JSON file', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.json'), JSON.stringify({ ...minimal(), id: ID }, null, 2));
      assert.equal(cli(['check'], dir).status, 0);
    }));

  test('a syntax error exits 1 with its line', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), 'name: [unclosed\n');
      const r = cli(['check'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /\d+:\d+\s+error/);
    }));
});

describe('ifw check --strict', () => {
  const withWarning = () => withId({ licence: 'MIT' });

  test('exits 0 on warnings without it, 1 with it', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), withWarning());
      assert.equal(cli(['check'], dir).status, 0);
      const strict = cli(['check', '--strict'], dir);
      assert.equal(strict.status, 1);
      assert.match(strict.stdout, /unknown field `licence`/);
    }));

  test('infos alone do not fail it', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), withId());
      assert.equal(cli(['check', '--strict'], dir).status, 0);
    }));

  test('a clean example passes it', () => assert.equal(cli(['check', '--strict', FIRMWARE_EXAMPLE]).status, 0));
});

describe('ifw check: extensions', () => {
  test('a public block with an unavailable schema warns, and exits 0', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), withId({ 'x-other': { schema: 'https://other.example/v1.json' } }));
      const r = cli(['check', '--format', 'json'], dir);
      assert.equal(r.status, 0, r.stdout);
      const out = JSON.parse(r.stdout);
      assert.equal(out.files[0].extensions[0].status, 'unresolved');
      assert.ok(diagnosticsOf(r.stdout).some((d) => d.severity === 'warning' && /no copy of its schema/.test(d.message)));
    }));

  test('--strict fails on an unresolved block', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), withId({ 'x-other': { schema: 'https://other.example/v1.json' } }));
      assert.equal(cli(['check', '--strict'], dir).status, 1);
    }));

  test('--schema <file> checks a block that names its $id', () =>
    withTempDir(async (dir) => {
      const url = 'https://other.example/schema/x-other/v1.json';
      await writeFile(
        join(dir, 'schema.json'),
        JSON.stringify({ $id: url, type: 'object', properties: { schema: { const: url }, level: { enum: ['low', 'high'] } }, additionalProperties: false }),
      );
      await writeFile(join(dir, 'info.yaml'), withId({ 'x-other': { schema: url, level: 'mid' } }));
      const without = cli(['check'], dir);
      assert.equal(without.status, 0, 'unresolved is only a warning');
      const withSchema = cli(['check', '--schema', 'schema.json'], dir);
      assert.equal(withSchema.status, 1);
      assert.match(withSchema.stdout, /x-other\.level: must be one of: low, high/);
    }));

  test('--schema with a file that has no $id is an error', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'schema.json'), '{"type":"object"}');
      await writeFile(join(dir, 'info.yaml'), withId());
      const r = cli(['check', '--schema', 'schema.json'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /has no `\$id`/);
    }));

  test('the tool example uses a bundled public schema without any flag', () => {
    const r = cli(['check', TOOL_EXAMPLE, '--format', 'json']);
    assert.equal(JSON.parse(r.stdout).files[0].extensions[0].schema, RACKEARS_URL);
  });
});

describe('ifw check: monorepo index', () => {
  test('checks the index and each project it names', () => {
    const r = cli(['check', MONOREPO_EXAMPLE]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /info\.yaml \(monorepo index\) is valid/);
    assert.match(r.stdout, /releases\/one\/info\.yaml is valid/);
    assert.match(r.stdout, /releases\/two\/info\.yaml is valid/);
  });

  test('an invalid project fails the run', () =>
    withTempDir(async (dir) => {
      await mkdir(join(dir, 'a'));
      await writeFile(join(dir, 'a', 'info.yaml'), 'name: only\n');
      await writeFile(join(dir, 'info.yaml'), stringify({ schema: CORE_URL, projects: ['a/info.yaml'] }));
      const r = cli(['check', '--format', 'json'], dir);
      assert.equal(r.status, 1);
      assert.deepEqual(JSON.parse(r.stdout).files.map((f: { kind: string; valid: boolean }) => [f.kind, f.valid]), [['index', true], ['entry', false]]);
    }));

  test('a pattern that matches nothing warns, and --strict fails on it', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), stringify({ schema: CORE_URL, projects: ['none/*/info.yaml'] }));
      assert.equal(cli(['check'], dir).status, 0);
      assert.equal(cli(['check', '--strict'], dir).status, 1);
    }));
});

describe('ifw guide', () => {
  test('prints the author guide', () => {
    const r = cli(['guide']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trimEnd(), readFileSync(`${PKG}guide/author-guide.md`, 'utf8').trimEnd());
    assert.match(r.stdout, /^# Writing an info\.yaml/);
    assert.match(r.stdout, /Facts only/);
  });

  test('uses the new commands only', () => {
    const text = cli(['guide']).stdout;
    assert.ok(!/\balts\b/.test(text));
    assert.ok(!text.includes('validate --for'));
    assert.match(text, /ifw check/);
    assert.match(text, /ifw fix/);
  });
});

describe('ifw', () => {
  test('--version prints the package version', () => {
    const r = cli(['--version']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^\d+\.\d+\.\d+/);
  });

  test('--help lists the commands of the new design and not consumers', () => {
    const r = cli(['--help']);
    for (const name of ['init', 'check', 'validate', 'fix', 'publish', 'schema', 'vocabulary', 'plugins', 'guide', 'skills']) {
      assert.match(r.stdout, new RegExp(`\\b${name}\\b`), name);
    }
    assert.ok(!/\bconsumers\b/.test(r.stdout));
  });

  test('the old `consumers` command is gone', () => assert.notEqual(cli(['consumers']).status, 0));
});
