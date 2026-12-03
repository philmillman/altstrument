import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { checkExtensionSchema } from '../src/commands/plugins.js';
import {
  bundledSchema,
  checkManifest,
  currentSchemaUrl,
  findPlugin,
  pluginForNamespace,
  plugins,
} from '../src/lib/plugins.js';
import { ALTSTRUMENT_URL, PKG, RACKEARS_URL, cli, withTempDir } from './helpers.js';

const failures = (schema: Record<string, unknown>) => checkExtensionSchema(schema).filter((f) => !f.ok).map((f) => f.message);

describe('bundled plugins', () => {
  test('are altstrument, fwradar and rackears, sorted', () =>
    assert.deepEqual(plugins().map((p) => p.name), ['altstrument', 'fwradar', 'rackears']));

  test('findPlugin works by name and by namespace', () => {
    assert.equal(findPlugin('altstrument')?.namespace, 'x-altstrument');
    assert.equal(findPlugin('x-rackears')?.name, 'rackears');
    assert.equal(findPlugin('nope'), undefined);
  });

  test('pluginForNamespace only matches namespaces', () => {
    assert.equal(pluginForNamespace('x-fwradar')?.name, 'fwradar');
    assert.equal(pluginForNamespace('rackears'), undefined);
  });

  test('currentSchemaUrl is the schema a plugin bundles, and undefined for fwradar', () => {
    assert.equal(currentSchemaUrl(findPlugin('altstrument')!), ALTSTRUMENT_URL);
    assert.equal(currentSchemaUrl(findPlugin('rackears')!), RACKEARS_URL);
    assert.equal(currentSchemaUrl(findPlugin('fwradar')!), undefined);
  });

  test('bundledSchema is found by URL only', () => {
    assert.equal(bundledSchema(ALTSTRUMENT_URL)?.$id, ALTSTRUMENT_URL);
    assert.equal(bundledSchema('https://example.com/x.json'), undefined);
  });

  test('every plugin that publishes names a publisher type', () => {
    for (const plugin of plugins()) if (plugin.publish) assert.equal(typeof plugin.publish.type, 'string');
  });

  test('the illustrative plugins say so', () => {
    assert.equal(findPlugin('fwradar')?.illustrative, true);
    assert.equal(findPlugin('rackears')?.illustrative, true);
    assert.equal(findPlugin('altstrument')?.illustrative, undefined);
  });
});

describe('checkManifest', () => {
  test('accepts a minimal manifest', () => assert.equal(checkManifest({ name: 'a' }, 'x').name, 'a'));
  test('needs a name', () => assert.throws(() => checkManifest({}, 'x.json'), /`name` is required/));
  test('rejects a namespace that is not x-name', () =>
    assert.throws(() => checkManifest({ name: 'a', namespace: 'Altstrument' }, 'x'), /must look like `x-name`/));
  test('schemas need a namespace', () =>
    assert.throws(() => checkManifest({ name: 'a', schemas: { u: 'f' } }, 'x'), /`schemas` needs a `namespace`/));
  test('publish needs a type', () =>
    assert.throws(() => checkManifest({ name: 'a', publish: {} }, 'x'), /`publish\.type` is required/));
  test('not an object', () => assert.throws(() => checkManifest(null, 'x'), /not a plugin manifest/));
});

describe('checkExtensionSchema', () => {
  for (const plugin of plugins()) {
    const url = currentSchemaUrl(plugin);
    if (!url) continue;
    test(`the bundled ${plugin.namespace} schema passes every check`, () => {
      const findings = checkExtensionSchema(bundledSchema(url)!);
      assert.deepEqual(findings.filter((f) => !f.ok), []);
      assert.equal(findings.length, 4);
    });
  }

  const good = {
    $id: 'https://site.example/schema/x-site/v1.json',
    type: 'object',
    properties: { schema: { const: 'https://site.example/schema/x-site/v1.json' } },
  };

  test('a good schema passes', () => assert.deepEqual(failures(good), []));

  test('a schema that does not compile fails and stops', () => {
    const findings = checkExtensionSchema({ ...good, type: 'bogus' });
    assert.equal(findings.length, 1);
    assert.match(findings[0]!.message, /does not compile/);
  });

  test('an unknown keyword is reported (strict mode)', () => {
    assert.match(failures({ ...good, whatever: true })[0]!, /does not compile.*whatever/);
  });

  test('$id must be https', () => assert.match(failures({ ...good, $id: 'http://site.example/v1.json' })[0]!, /https URL/));
  test('$id must carry the version', () =>
    assert.match(failures({ ...good, $id: 'https://site.example/x.json', properties: {} })[0]!, /end in `\/v<N>\.json`/));
  test('must describe an object', () => assert.ok(failures({ ...good, type: 'array' }).some((m) => /`type` should be `object`/.test(m))));
  test('must allow the schema key', () => assert.ok(failures({ ...good, properties: {} }).some((m) => /must allow the `schema` key/.test(m))));
  test('schema pinned to another URL fails', () =>
    assert.ok(failures({ ...good, properties: { schema: { const: 'https://other.example/v1.json' } } }).some((m) => /pinned to/.test(m))));
  test('must not name other namespaces', () =>
    assert.ok(failures({ ...good, properties: { ...good.properties, 'x-other': {} } }).some((m) => /other namespaces \(x-other\)/.test(m))));
});

describe('ifw plugins', () => {
  test('lists the plugins', () => {
    const r = cli(['plugins']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /altstrument\s+x-altstrument \(public, v1\)\s+publish: github-issue/);
    assert.match(r.stdout, /fwradar\s+x-fwradar \(unsupported: no public schema\)/);
    assert.match(r.stdout, /rackears\s+x-rackears \(public, v1\)/);
  });

  test('list --json is parseable and has no directories', () => {
    const r = cli(['plugins', '--json']);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout) as { name: string; dir?: string; schemas?: object }[];
    assert.deepEqual(out.map((p) => p.name), ['altstrument', 'fwradar', 'rackears']);
    assert.ok(out.every((p) => p.dir === undefined));
    assert.ok(Object.keys(out[0]!.schemas!).includes(ALTSTRUMENT_URL));
  });

  test('`plugins list --json` is the same as `plugins --json`', () =>
    assert.equal(cli(['plugins', 'list', '--json']).stdout, cli(['plugins', '--json']).stdout));

  test('check passes a bundled schema', () => {
    const r = cli(['plugins', 'check', `${PKG}plugins/rackears/x-rackears.v1.json`]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /✔ allows the `schema` key/);
    assert.ok(!r.stdout.includes('✖'));
  });

  test('check fails a schema with problems', () =>
    withTempDir(async (dir) => {
      const file = join(dir, 's.json');
      await writeFile(file, JSON.stringify({ $id: 'https://site.example/s.json', type: 'array' }));
      const r = cli(['plugins', 'check', file]);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /✖ `\$id`/);
      assert.match(r.stdout, /✖ must describe the block itself/);
    }));

  test('check reports a file with no $id', () =>
    withTempDir(async (dir) => {
      const file = join(dir, 's.json');
      await writeFile(file, '{"type":"object"}');
      const r = cli(['plugins', 'check', file]);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /has no `\$id`/);
    }));

  test('check reports a file that is not there', () => {
    const r = cli(['plugins', 'check', '/nonexistent/s.json']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ifw:/);
  });
});

describe('ifw schema', () => {
  test('prints the core schema', () => {
    const r = cli(['schema']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), JSON.parse(readFileSync(`${PKG}schemas/info/v1.json`, 'utf8')));
  });

  test('prints an extension by plugin name or namespace', () => {
    for (const name of ['altstrument', 'x-altstrument']) {
      const r = cli(['schema', name]);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(JSON.parse(r.stdout).$id, ALTSTRUMENT_URL);
    }
  });

  test('a plugin with no public schema is an error that lists the ones there are', () => {
    const r = cli(['schema', 'fwradar']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no bundled schema for `fwradar`.*x-altstrument, x-rackears/);
  });

  test('an unknown name is an error', () => assert.equal(cli(['schema', 'nonesuch']).status, 1));
});
