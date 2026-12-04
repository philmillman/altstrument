import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { loadInfo } from '../src/lib/document.js';
import { loadSchemaFile } from '../src/lib/plugins.js';
import { validateDocument } from '../src/lib/validate.js';
import { ALTSTRUMENT_URL, RACKEARS_URL, check, errors, infos, makeRepo, minimal, warnings, withTempDir } from './helpers.js';

const withBlock = (namespace: string, block: unknown, extra: Record<string, unknown> = {}) => ({
  ...minimal(),
  ...extra,
  [namespace]: block,
});

describe('a draft schema with the URL of a bundled one', () => {
  test('is used in place of the bundled copy, even after the bundled copy has been used', async () => {
    const bundled = await check(withBlock('x-altstrument', { schema: ALTSTRUMENT_URL, maturity: 'beta' }));
    assert.deepEqual(errors(bundled), []);

    const draft = { $id: ALTSTRUMENT_URL, type: 'object', properties: { schema: { const: ALTSTRUMENT_URL }, maturity: { enum: ['done'] } } };
    const r = await check(withBlock('x-altstrument', { schema: ALTSTRUMENT_URL, maturity: 'beta' }), { schemas: new Map([[ALTSTRUMENT_URL, draft]]) });
    assert.deepEqual(r.extensions, [{ namespace: 'x-altstrument', status: 'checked', schema: ALTSTRUMENT_URL }]);
    assert.ok(errors(r).some((d) => d.path === 'x-altstrument.maturity' && /done/.test(d.message)));
  });
});

describe('a block that names a bundled schema', () => {
  test('is checked, and recorded as checked', async () => {
    const r = await check(withBlock('x-altstrument', { schema: ALTSTRUMENT_URL, maturity: 'beta' }));
    assert.deepEqual(r.extensions, [{ namespace: 'x-altstrument', status: 'checked', schema: ALTSTRUMENT_URL }]);
    assert.deepEqual(errors(r), []);
    assert.deepEqual(warnings(r), []);
  });

  test('errors are reported against the block, with its namespace as the source', async () => {
    const r = await check(withBlock('x-altstrument', { schema: ALTSTRUMENT_URL, maturity: 'finished' }));
    assert.equal(r.valid, false);
    const d = errors(r)[0]!;
    assert.equal(d.path, 'x-altstrument.maturity');
    assert.equal(d.source, 'x-altstrument');
    assert.match(d.message, /must be one of: experimental, beta, stable/);
  });

  test('an unknown key in the block is a warning', async () => {
    const r = await check(withBlock('x-altstrument', { schema: ALTSTRUMENT_URL, rating: 5 }));
    assert.equal(r.valid, true);
    assert.ok(warnings(r).some((d) => d.path === 'x-altstrument.rating' && /unknown field `rating`/.test(d.message)));
  });

  test('a slug that is not kebab-case is an error', async () => {
    const r = await check(withBlock('x-altstrument', { schema: ALTSTRUMENT_URL, slug: 'Not Kebab' }));
    assert.ok(errors(r).some((d) => d.path === 'x-altstrument.slug'));
  });

  test('a second site is checked on its own schema', async () => {
    const r = await check({
      ...withBlock('x-altstrument', { schema: ALTSTRUMENT_URL }),
      'x-rackears': { schema: RACKEARS_URL, format: 'eurorack' },
    });
    assert.deepEqual(
      r.extensions.map((e) => [e.namespace, e.status]),
      [['x-altstrument', 'checked'], ['x-rackears', 'checked']],
    );
    assert.deepEqual(errors(r), []);
  });

  test('one bad block does not hide the other', async () => {
    const r = await check({
      ...withBlock('x-altstrument', { schema: ALTSTRUMENT_URL, maturity: 'nope' }),
      'x-rackears': { schema: RACKEARS_URL, format: 'nope' },
    });
    assert.ok(errors(r).some((d) => d.source === 'x-altstrument'));
    assert.ok(errors(r).some((d) => d.source === 'x-rackears'));
  });

  test('another schema URL for the same namespace is looked up by URL, not by namespace', async () => {
    const r = await check(withBlock('x-altstrument', { schema: 'https://altstrument.org/schema/x-altstrument/v9.json' }));
    assert.deepEqual(r.extensions, [{ namespace: 'x-altstrument', status: 'unresolved', schema: 'https://altstrument.org/schema/x-altstrument/v9.json' }]);
  });
});

describe('a block with no schema', () => {
  test('on an unknown namespace is unsupported, with an info', async () => {
    const r = await check(withBlock('x-somesite', { anything: 'goes' }));
    assert.deepEqual(r.extensions, [{ namespace: 'x-somesite', status: 'unsupported' }]);
    const d = infos(r).find((x) => x.source === 'x-somesite')!;
    assert.match(d.message, /unsupported extension: the block has no `schema` URL/);
    assert.equal(d.path, 'x-somesite');
    assert.equal(r.valid, true);
  });

  test('its contents are not checked at all', async () => {
    const r = await check(withBlock('x-somesite', { maturity: 12, nested: { a: [1, 2] } }));
    assert.deepEqual(errors(r), []);
    assert.deepEqual(warnings(r), []);
  });

  test('a plugin without a public schema (fwradar) is unsupported too', async () => {
    const r = await check(withBlock('x-fwradar', { tier: 'gold' }));
    assert.deepEqual(r.extensions, [{ namespace: 'x-fwradar', status: 'unsupported' }]);
  });

  test('a bundled plugin owns the namespace: checked anyway, with a fixable warning', async () => {
    const r = await check(withBlock('x-altstrument', { maturity: 'beta' }));
    assert.deepEqual(r.extensions, [{ namespace: 'x-altstrument', status: 'checked', schema: ALTSTRUMENT_URL }]);
    const d = warnings(r).find((x) => x.source === 'x-altstrument')!;
    assert.match(d.message, /is a public extension; add `schema: https:\/\/altstrument\.org/);
    assert.equal(d.fixable, true);
    assert.equal(r.valid, true);
  });

  test('a bundled plugin still reports errors in the block', async () => {
    const r = await check(withBlock('x-altstrument', { maturity: 'finished' }));
    assert.equal(r.valid, false);
    assert.ok(errors(r).some((d) => d.path === 'x-altstrument.maturity'));
  });

  test('a block that is not a mapping is ignored', async () => {
    const r = await check(withBlock('x-altstrument', 'text'));
    assert.deepEqual(r.extensions, []);
  });
});

describe('a public block whose schema is not available', () => {
  const URL = 'https://other.example/schema/x-other/v1.json';

  test('is unresolved, with a warning that points at --online', async () => {
    const r = await check(withBlock('x-other', { schema: URL, whatever: 1 }));
    assert.deepEqual(r.extensions, [{ namespace: 'x-other', status: 'unresolved', schema: URL }]);
    const d = warnings(r).find((x) => x.source === 'x-other')!;
    assert.match(d.message, /ifw` has no copy of its schema/);
    assert.match(d.message, /--online/);
    assert.equal(r.valid, true);
  });

  test('the warning points at the schema key', async () => {
    const r = await check(withBlock('x-other', { schema: URL }));
    assert.equal(warnings(r).find((x) => x.source === 'x-other')!.path, 'x-other.schema');
  });
});

describe('a schema supplied by the caller', () => {
  const URL = 'https://other.example/schema/x-other/v1.json';
  const schema = {
    $id: URL,
    type: 'object',
    properties: { schema: { const: URL }, level: { enum: ['low', 'high'] } },
    required: ['level'],
    additionalProperties: false,
  };

  test('checks a block that names its $id', async () => {
    const options = { schemas: new Map([[URL, schema]]) };
    const ok = await check(withBlock('x-other', { schema: URL, level: 'low' }), options);
    assert.deepEqual(ok.extensions, [{ namespace: 'x-other', status: 'checked', schema: URL }]);
    assert.deepEqual(errors(ok), []);

    const bad = await check(withBlock('x-other', { schema: URL, level: 'mid' }), options);
    assert.ok(errors(bad).some((d) => d.path === 'x-other.level' && d.source === 'x-other'));
    const missing = await check(withBlock('x-other', { schema: URL }), options);
    assert.ok(errors(missing).some((d) => /missing required field `level`/.test(d.message)));
  });

  test('is matched by $id, so a block naming another URL is not checked', async () => {
    const r = await check(withBlock('x-other', { schema: `${URL}?v=2`, level: 'mid' }), { schemas: new Map([[URL, schema]]) });
    assert.equal(r.extensions[0]!.status, 'unresolved');
  });

  test('a schema that does not compile leaves the block unresolved, with a warning', async () => {
    const broken = { $id: URL, type: 'not-a-type' };
    const r = await check(withBlock('x-other', { schema: URL }), { schemas: new Map([[URL, broken]]) });
    assert.equal(r.extensions[0]!.status, 'unresolved');
    assert.ok(warnings(r).some((d) => /not a usable JSON Schema/.test(d.message)));
    assert.equal(r.valid, true);
  });

  test('loadSchemaFile keys a file by its $id', () =>
    withTempDir(async (dir) => {
      const file = join(dir, 's.json');
      await writeFile(file, JSON.stringify(schema));
      const loaded = await loadSchemaFile(file);
      assert.equal(loaded.url, URL);
    }));

  test('loadSchemaFile refuses a file with no $id', () =>
    withTempDir(async (dir) => {
      const file = join(dir, 's.json');
      await writeFile(file, JSON.stringify({ type: 'object' }));
      await assert.rejects(loadSchemaFile(file), /has no `\$id`/);
    }));

  test('loadSchemaFile refuses something that is not a schema object', () =>
    withTempDir(async (dir) => {
      const file = join(dir, 's.json');
      await writeFile(file, '[1]');
      await assert.rejects(loadSchemaFile(file), /not a JSON Schema object/);
    }));
});

describe('altstrument checks', () => {
  const block = (extra: Record<string, unknown>) => ({ schema: ALTSTRUMENT_URL, ...extra });

  test('featured_video must point at a media item', async () => {
    const r = await check(withBlock('x-altstrument', block({ featured_video: 2 }), { media: [{ type: 'video', url: 'https://example.com/v' }] }));
    assert.ok(errors(r).some((d) => d.path === 'x-altstrument.featured_video' && /`media\[2\]`, which does not exist/.test(d.message)));
  });

  test('featured_video must point at a video', async () => {
    const r = await check(withBlock('x-altstrument', block({ featured_video: 0 }), { media: [{ type: 'audio', url: 'https://example.com/a' }] }));
    assert.ok(errors(r).some((d) => /which is not a video/.test(d.message)));
  });

  test('featured_video pointing at a video passes', async () => {
    const r = await check(withBlock('x-altstrument', block({ featured_video: 1 }), {
      media: [{ type: 'audio', url: 'https://example.com/a' }, { type: 'video', url: 'https://example.com/v' }],
    }));
    assert.deepEqual(errors(r), []);
  });

  test('stable with no release warns', async () => {
    const r = await check(withBlock('x-altstrument', block({ maturity: 'stable' })));
    const d = warnings(r).find((x) => x.path === 'x-altstrument.maturity')!;
    assert.match(d.message, /is `stable`, but there is no release/);
  });

  test('stable with a version, or with artifacts, is fine', async () => {
    assert.deepEqual(warnings(await check(withBlock('x-altstrument', block({ maturity: 'stable' }), { version: '1.0.0' }))), []);
    assert.deepEqual(warnings(await check(withBlock('x-altstrument', block({ maturity: 'stable' }), { artifacts: [{ release_asset: 'a-*.bin' }] }))), []);
  });

  test('stable with a tag in the repository is fine', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { tag: 'v1.0.0' });
      const file = join(dir, 'info.yaml');
      await writeFile(file, stringify(withBlock('x-altstrument', block({ maturity: 'stable' }))));
      const r = await validateDocument(await loadInfo(file));
      assert.ok(!warnings(r).some((d) => d.path === 'x-altstrument.maturity'));
      const untagged = await validateDocument(await loadInfo(file), { local: false });
      assert.ok(warnings(untagged).some((d) => d.path === 'x-altstrument.maturity'));
    }));

  test('an interface mode reference that does not exist is an error', async () => {
    const r = await check(withBlock('x-altstrument', block({
      interface: {
        modes: [{ id: 'play', name: 'Play' }],
        controls: [{ id: 'knob-1', name: 'Cutoff', when: 'play' }, { id: 'knob-2', name: 'Res', when: 'edit' }],
        gestures: [{ control: 'knob-1', action: 'press', name: 'Reset', when: 'missing' }],
        leds: [{ id: 'led-1', name: 'Status', when: 'play' }],
      },
    })));
    const bad = errors(r).map((d) => d.path);
    assert.deepEqual(bad, ['x-altstrument.interface.controls[1].when', 'x-altstrument.interface.gestures[0].when']);
  });

  test('an interface always carries the info that control ids were not checked', async () => {
    const r = await check(withBlock('x-altstrument', block({ interface: { modes: [] } })));
    const d = infos(r).find((x) => x.path === 'x-altstrument.interface')!;
    assert.match(d.message, /control ids were not checked against the device/);
    assert.equal(r.valid, true);
  });
});
