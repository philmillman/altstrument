import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { checkFile } from '../src/commands/check.js';
import { loadInfo } from '../src/lib/document.js';
import { validateDocument } from '../src/lib/validate.js';
import { FIRMWARE_EXAMPLE, INVALID_EXAMPLE, MONOREPO_EXAMPLE, TOOL_EXAMPLE, errors, warnings } from './helpers.js';

const load = async (file: string) => validateDocument(await loadInfo(file));

describe('examples', () => {
  test('examples/firmware has no errors and no warnings', async () => {
    const r = await load(FIRMWARE_EXAMPLE);
    assert.deepEqual(errors(r), []);
    assert.deepEqual(warnings(r), []);
    assert.equal(r.valid, true);
    assert.deepEqual(r.extensions.map((e) => [e.namespace, e.status]), [['x-altstrument', 'checked']]);
  });

  test('examples/firmware shows the main features: object targets, tested runs, all three artifact kinds', async () => {
    const data = (await loadInfo(FIRMWARE_EXAMPLE)).data as Record<string, any>;
    assert.equal(data.id, 'ent_5VRP0NJCM9QH9P6XS69T92HEC4');
    assert.equal(data.targets[1].tested[0].result, 'works');
    const kinds = data.artifacts.map((a: Record<string, string>) => ['file', 'release_asset', 'url'].find((k) => k in a));
    assert.deepEqual(kinds, ['file', 'release_asset', 'url']);
  });

  test('examples/tool has no errors and no warnings, a checked and an unsupported extension', async () => {
    const r = await load(TOOL_EXAMPLE);
    assert.deepEqual(errors(r), []);
    assert.deepEqual(warnings(r), []);
    assert.deepEqual(r.extensions.map((e) => [e.namespace, e.status]), [['x-rackears', 'checked'], ['x-somesite', 'unsupported']]);
  });

  test('examples/monorepo is an index whose projects are all valid with no errors', async () => {
    const results = await checkFile(MONOREPO_EXAMPLE, {});
    assert.deepEqual(results.map((r) => r.kind), ['index', 'entry', 'entry']);
    for (const r of results) {
      assert.deepEqual(errors(r), [], r.file);
      assert.equal(r.valid, true, r.file);
    }
  });

  test('examples/invalid is invalid, with errors, warnings and fixable findings', async () => {
    const r = await load(INVALID_EXAMPLE);
    assert.equal(r.valid, false);
    assert.ok(errors(r).length >= 10);
    assert.ok(warnings(r).length >= 5);
    assert.ok(r.diagnostics.some((d) => d.fixable));
  });

  test('examples/invalid shows each kind of finding it was written for', async () => {
    const messages = (await load(INVALID_EXAMPLE)).diagnostics.map((d) => `${d.severity}: ${d.message}`).join('\n');
    for (const pattern of [
      /error: missing required field `schema`/,
      /warning: unknown field `Name`/,
      /warning: unknown field `status`; core has no status/,
      /warning: .*reads as a judgment/,
      /error: .*`wavetables` is another spelling/,
      /warning: .*`essential` is a judgment/,
      /error: a `url` download needs a `sha256`/,
      /error: no file at `build\/missing\.bin`/,
      /error: when `source_status` is not `open`/,
      /warning: `x-altstrument` is a public extension; add `schema/,
      /error: points at `media\[2\]`/,
      /warning: only means something with `deprecated: true`/,
    ]) {
      assert.match(messages, pattern);
    }
  });
});
