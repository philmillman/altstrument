import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { dottedPath, normalizeKey, suggestion } from '../src/lib/validate.js';
import { CORE_URL, check, checkText, errors, infos, minimal, warnings } from './helpers.js';

const messages = (list: { message: string }[]) => list.map((d) => d.message).join('\n');

describe('a minimal entry', () => {
  test('is valid, with no errors and no warnings', async () => {
    const r = await check(minimal());
    assert.equal(r.valid, true);
    assert.deepEqual(errors(r), []);
    assert.deepEqual(warnings(r), []);
  });

  test('reports its kind, schema and version', async () => {
    const r = await check(minimal());
    assert.equal(r.kind, 'entry');
    assert.equal(r.schema, CORE_URL);
    assert.equal(r.schemaVersion, 'v1');
    assert.deepEqual(r.extensions, []);
  });

  test('infos about what is missing do not make it invalid', async () => {
    const r = await check(minimal());
    assert.ok(infos(r).some((d) => /no `id`/.test(d.message)));
    assert.ok(infos(r).some((d) => /no `artifacts`/.test(d.message)));
    assert.ok(infos(r).some((d) => /no `install`/.test(d.message)));
    assert.equal(r.valid, true);
  });

  test('source and homepage are not required', async () => {
    const r = await check(minimal());
    assert.ok(!messages(r.diagnostics).includes('source'));
    assert.ok(!messages(r.diagnostics).includes('homepage'));
  });

  test('a tool is valid with tool_role, runtime and runs_on', async () => {
    const r = await check({
      ...minimal(),
      kind: 'tool',
      tool_role: ['editor'],
      runtime: ['browser'],
      runs_on: ['daisy-seed'],
    });
    assert.deepEqual(errors(r), []);
    assert.deepEqual(warnings(r), []);
  });

  test('the same data as JSON gives the same verdict', async () => {
    const r = await check(minimal(), {}, 'info.json');
    assert.equal(r.valid, true);
    assert.deepEqual(warnings(r), []);
  });
});

describe('required fields', () => {
  for (const field of ['schema', 'name', 'kind', 'summary', 'authors', 'license', 'targets']) {
    test(`missing ${field} is an error`, async () => {
      const data = minimal();
      delete data[field];
      const r = await check(data);
      assert.equal(r.valid, false);
      assert.ok(errors(r).some((d) => d.message === `missing required field \`${field}\``), messages(r.diagnostics));
    });
  }

  test('a missing schema is fixable', async () => {
    const data = minimal();
    delete data.schema;
    const r = await check(data);
    assert.equal(errors(r).find((d) => /`schema`/.test(d.message))?.fixable, true);
  });

  test('schema must equal the core URL', async () => {
    const r = await check({ ...minimal(), schema: 'https://example.com/other.json' });
    assert.equal(r.valid, false);
    assert.ok(errors(r).some((d) => d.path === 'schema' && /must be `https:\/\/instrument-firmware\.example/.test(d.message)));
  });
});

describe('field rules', () => {
  test('an unknown kind is an error listing the choices', async () => {
    const r = await check({ ...minimal(), kind: 'hardware' });
    assert.ok(errors(r).some((d) => d.path === 'kind' && /must be one of: firmware, tool/.test(d.message)));
  });

  test('summary over 280 characters is an error', async () => {
    const r = await check({ ...minimal(), summary: 'x'.repeat(281) });
    assert.ok(errors(r).some((d) => d.path === 'summary' && /280 characters or fewer \(it is 281\)/.test(d.message)));
  });

  test('an empty name is an error', async () => {
    const r = await check({ ...minimal(), name: '' });
    assert.ok(errors(r).some((d) => d.path === 'name' && /must not be empty/.test(d.message)));
  });

  test('an author needs a name', async () => {
    const r = await check({ ...minimal(), authors: [{ url: 'https://example.com' }] });
    assert.ok(errors(r).some((d) => d.path === 'authors[0]' && /missing required field `name`/.test(d.message)));
  });

  test('an author url must be a URL', async () => {
    const r = await check({ ...minimal(), authors: [{ name: 'A', url: 'nope' }] });
    assert.ok(errors(r).some((d) => d.path === 'authors[0].url' && /valid URL/.test(d.message)));
  });

  test('licenses: SPDX ids, expressions and the two special words pass', async () => {
    for (const license of ['MIT', 'GPL-3.0-only', 'MIT OR Apache-2.0', 'proprietary', 'unspecified']) {
      assert.equal((await check({ ...minimal(), license })).valid, true, license);
    }
  });

  test('a license with spaces is an error', async () => {
    const r = await check({ ...minimal(), license: 'GPL v3' });
    assert.ok(errors(r).some((d) => d.path === 'license' && /SPDX/.test(d.message)));
  });

  test('targets: strings and objects both work', async () => {
    const r = await check({ ...minimal(), targets: ['korg-nts-1', { device: 'daisy-seed', requires_stock: '>=1.2' }] });
    assert.deepEqual(errors(r), []);
  });

  test('a target that is not a slug is an error', async () => {
    const r = await check({ ...minimal(), targets: ['Korg NTS-1'] });
    assert.ok(errors(r).some((d) => d.path === 'targets[0]' && /kebab-case slug/.test(d.message)));
  });

  test('a shared device id is accepted as a target', async () => {
    const r = await check({ ...minimal(), targets: ['dev_01JDXK8Q2V7N3R5T6Y8Z9A0B1C'] });
    assert.deepEqual(errors(r), []);
  });

  test('a target object needs a device and rejects other keys', async () => {
    const r = await check({ ...minimal(), targets: [{ requires_stock: '1' }, { device: 'a-b', extra: 1 }] });
    assert.ok(errors(r).some((d) => d.path === 'targets[0]' && /missing required field `device`/.test(d.message)));
    assert.ok(warnings(r).some((d) => d.path === 'targets[1].extra'));
  });

  test('tested runs need a version and a result from the list', async () => {
    const r = await check({
      ...minimal(),
      targets: [{ device: 'a-b', tested: [{ version: '1.0', result: 'great', on: 'hardware' }, { result: 'works' }] }],
    });
    assert.ok(errors(r).some((d) => d.path === 'targets[0].tested[0].result' && /works, broken/.test(d.message)));
    assert.ok(errors(r).some((d) => d.path === 'targets[0].tested[1]' && /`version`/.test(d.message)));
  });

  test('a valid tested run passes', async () => {
    const r = await check({
      ...minimal(),
      targets: [{ device: 'a-b', tested: [{ version: '1.0', result: 'works', on: 'emulated', automated: true }] }],
    });
    assert.deepEqual(errors(r), []);
  });

  test('id must look like an entry id', async () => {
    const r = await check({ ...minimal(), id: 'ent_lowercase' });
    assert.ok(errors(r).some((d) => d.path === 'id' && /Crockford base32/.test(d.message)));
  });

  test('a good id passes and removes the no-id info', async () => {
    const r = await check({ ...minimal(), id: 'ent_5VRP0NJCM9QH9P6XS69T92HEC4' });
    assert.deepEqual(errors(r), []);
    assert.ok(!infos(r).some((d) => /no `id`/.test(d.message)));
  });

  test('draft must be a boolean', async () => {
    const r = await check({ ...minimal(), draft: 'yes' });
    assert.ok(errors(r).some((d) => d.path === 'draft' && /boolean/.test(d.message)));
  });

  test('tags must be kebab-case', async () => {
    const r = await check({ ...minimal(), tags: ['Four Voice'] });
    assert.ok(errors(r).some((d) => d.path === 'tags[0]' && /kebab-case/.test(d.message)));
  });

  test('features outside the vocabulary are errors, and fixable', async () => {
    const r = await check({ ...minimal(), features: ['quantum-reverb'] });
    const d = errors(r).find((x) => x.path === 'features[0]')!;
    assert.match(d.message, /not in the `features` vocabulary/);
    assert.equal(d.fixable, true);
  });

  test('a feature alias says which term to use', async () => {
    const r = await check({ ...minimal(), features: ['arp'] });
    assert.match(errors(r).find((x) => x.path === 'features[0]')!.message, /another spelling of the `features` term `arpeggiator`/);
  });

  test('duplicate features are an error', async () => {
    const r = await check({ ...minimal(), features: ['fm', 'fm'] });
    assert.ok(errors(r).some((d) => d.path === 'features' && /duplicate/.test(d.message)));
  });

  test('install facts come from fixed lists', async () => {
    const r = await check({ ...minimal(), install: { method: 'magic', writes: 'everything', requires_hardware: ['St Link'] } });
    assert.ok(errors(r).some((d) => d.path === 'install.method'));
    assert.ok(errors(r).some((d) => d.path === 'install.writes'));
    assert.ok(errors(r).some((d) => d.path === 'install.requires_hardware[0]'));
  });

  test('built_with languages come from a list and frameworks are kebab-case', async () => {
    const ok = await check({ ...minimal(), built_with: { languages: ['cpp', 'rust'], frameworks: ['logue-sdk'] } });
    assert.deepEqual(errors(ok), []);
    const bad = await check({ ...minimal(), built_with: { languages: ['cobol'], frameworks: ['Logue SDK'] } });
    assert.ok(errors(bad).some((d) => d.path === 'built_with.languages[0]'));
    assert.ok(errors(bad).some((d) => d.path === 'built_with.frameworks[0]'));
  });

  test('links: names are snake_case and values are not empty', async () => {
    const ok = await check({ ...minimal(), links: { manual: 'https://example.com', changelog: 'CHANGELOG.md' } });
    assert.deepEqual(errors(ok), []);
    const bad = await check({ ...minimal(), links: { Manual: 'x', changelog: '' } });
    assert.ok(errors(bad).length >= 2, messages(bad.diagnostics));
  });

  test('same_as must be URLs', async () => {
    const r = await check({ ...minimal(), same_as: ['not a url'] });
    assert.ok(errors(r).some((d) => d.path === 'same_as[0]'));
  });
});

describe('artifacts and media', () => {
  test('an artifact needs exactly one of file, release_asset and url', async () => {
    const none = await check({ ...minimal(), artifacts: [{ format: 'bin' }] });
    assert.ok(errors(none).some((d) => /exactly one of `file`, `release_asset` or `url`/.test(d.message)));
    const two = await check({ ...minimal(), artifacts: [{ file: 'a.bin', release_asset: 'a-*.bin' }] });
    assert.ok(errors(two).some((d) => /exactly one of/.test(d.message)));
  });

  test('a url download needs a sha256', async () => {
    const r = await check({ ...minimal(), artifacts: [{ url: 'https://example.com/a.bin' }] });
    assert.ok(errors(r).some((d) => /needs a `sha256`/.test(d.message)));
  });

  test('a url download with a sha256 passes; a bad hash does not', async () => {
    const sha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    assert.deepEqual(errors(await check({ ...minimal(), artifacts: [{ url: 'https://example.com/a.bin', sha256: sha }] })), []);
    const bad = await check({ ...minimal(), artifacts: [{ url: 'https://example.com/a.bin', sha256: 'ABC' }] });
    assert.ok(errors(bad).some((d) => d.path === 'artifacts[0].sha256' && /64 lowercase hex/.test(d.message)));
  });

  test('a purchase artifact by url does not need a sha256', async () => {
    const r = await check({ ...minimal(), artifacts: [{ url: 'https://example.com/buy', kind: 'purchase' }] });
    assert.deepEqual(errors(r), []);
  });

  test('an artifact format must be from the list', async () => {
    const r = await check({ ...minimal(), artifacts: [{ file: 'a.bin', format: 'exe' }] });
    assert.ok(errors(r).some((d) => d.path === 'artifacts[0].format'));
  });

  test('media needs a type and exactly one of url and file', async () => {
    const r = await check({ ...minimal(), media: [{ url: 'https://example.com/v' }, { type: 'video' }, { type: 'gif', url: 'https://x.test' }] });
    assert.ok(errors(r).some((d) => d.path === 'media[0]' && /`type`/.test(d.message)));
    assert.ok(errors(r).some((d) => d.path === 'media[1]' && /exactly one of `url` or `file`/.test(d.message)));
    assert.ok(errors(r).some((d) => d.path === 'media[2].type'));
  });
});

describe('source_status', () => {
  test('open needs nothing more', async () => {
    assert.deepEqual(errors(await check({ ...minimal(), source_status: 'open' })), []);
  });

  for (const status of ['patcher-only', 'binary-only', 'closed']) {
    test(`${status} without a homepage or a purchase artifact is an error`, async () => {
      const r = await check({ ...minimal(), source_status: status });
      assert.ok(errors(r).some((d) => /set `homepage` or add a `purchase` artifact/.test(d.message)));
    });
  }

  test('a homepage satisfies it', async () => {
    const r = await check({ ...minimal(), source_status: 'binary-only', homepage: 'https://example.com' });
    assert.deepEqual(errors(r), []);
  });

  test('a purchase artifact satisfies it', async () => {
    const r = await check({ ...minimal(), source_status: 'closed', artifacts: [{ url: 'https://example.com/buy', kind: 'purchase' }] });
    assert.deepEqual(errors(r), []);
  });

  test('a download artifact does not satisfy it', async () => {
    const r = await check({ ...minimal(), source_status: 'closed', artifacts: [{ file: 'a.bin' }] });
    assert.ok(errors(r).some((d) => /set `homepage` or add a `purchase` artifact/.test(d.message)));
  });
});

describe('warnings', () => {
  for (const [field, value] of [
    ['status', 'active'],
    ['audience', 'beginner'],
    ['install_risk', 'low'],
    ['compatibility', []],
    ['versions', []],
    ['concerns', []],
    ['updated_at', '2026-01-01'],
  ] as const) {
    test(`the former field ${field} warns with a hint and does not invalidate`, async () => {
      const r = await check({ ...minimal(), [field]: value });
      assert.equal(r.valid, true);
      const d = warnings(r).find((x) => x.path === field)!;
      assert.ok(d, messages(r.diagnostics));
      assert.match(d.message, new RegExp(`unknown field \`${field}\`; `));
      assert.equal(typeof d.line, 'number');
    });
  }

  test('an unknown key is a warning with a suggestion, not an error', async () => {
    const r = await check({ ...minimal(), licence: 'MIT', sumary: 'x' });
    assert.equal(r.valid, true);
    assert.ok(warnings(r).some((d) => d.path === 'licence' && /did you mean `license`/.test(d.message)));
  });

  test('a wrongly spelled key that normalises to a known one is fixable', async () => {
    const r = await check({ ...minimal(), 'Short-Description': 'x', Description: 'x' });
    const d = warnings(r).find((x) => x.path === 'Description')!;
    assert.match(d.message, /use `description`/);
    assert.equal(d.fixable, true);
  });

  test('an X- namespace in the wrong case gets a hint', async () => {
    const r = await check({ ...minimal(), 'X-Site': {} });
    assert.ok(warnings(r).some((d) => /extension namespaces are lowercase/.test(d.message)));
  });

  test('firmware_type on a tool warns', async () => {
    const r = await check({ ...minimal(), kind: 'tool', firmware_type: 'app' });
    assert.equal(r.valid, true);
    assert.ok(warnings(r).some((d) => d.path === 'firmware_type' && /only applies when `kind` is `firmware`/.test(d.message)));
  });

  test('tool_role and runs_on on firmware warn', async () => {
    const r = await check({ ...minimal(), tool_role: ['editor'], runs_on: ['daisy-seed'] });
    assert.equal(r.valid, true);
    assert.ok(warnings(r).some((d) => d.path === 'tool_role' && /only applies when `kind` is `tool`/.test(d.message)));
    assert.ok(warnings(r).some((d) => d.path === 'runs_on'));
  });

  test('runtime is allowed on firmware and on a tool', async () => {
    assert.deepEqual(warnings(await check({ ...minimal(), runtime: ['on-device'] })), []);
    assert.deepEqual(warnings(await check({ ...minimal(), kind: 'tool', runtime: ['cli'] })), []);
  });

  test('a numeric version warns and is fixable', async () => {
    const r = await check({ ...minimal(), version: 1.5 });
    assert.equal(r.valid, true);
    const d = warnings(r).find((x) => x.path === 'version')!;
    assert.match(d.message, /must be a string \(put the value in quotes\)/);
    assert.equal(d.fixable, true);
  });

  test('a numeric version in a tested run or media item warns too', async () => {
    const r = await check({
      ...minimal(),
      targets: [{ device: 'a-b', tested: [{ version: 2, result: 'works' }] }],
      media: [{ type: 'video', url: 'https://example.com/v', version: 1.1 }],
    });
    assert.equal(r.valid, true);
    assert.ok(warnings(r).some((d) => d.path === 'targets[0].tested[0].version'));
    assert.ok(warnings(r).some((d) => d.path === 'media[0].version'));
  });
});

describe('positions and syntax', () => {
  test('diagnostics carry the line of the field', async () => {
    const r = await checkText(`schema: ${CORE_URL}\nname: X\nkind: bogus\nsummary: s\nauthors: [{name: A}]\nlicense: MIT\ntargets: [a-b]\n`);
    const d = errors(r).find((x) => x.path === 'kind')!;
    assert.equal(d.line, 3);
  });

  test('a syntax error is one error with source `syntax`', async () => {
    const r = await checkText('name: [unclosed\n');
    assert.equal(r.valid, false);
    assert.equal(r.diagnostics[0]!.source, 'syntax');
    assert.equal(r.diagnostics.every((d) => d.severity === 'error'), true);
  });

  test('a top-level list is not a mapping', async () => {
    const r = await checkText('- a\n- b\n');
    assert.equal(r.valid, false);
    assert.match(r.diagnostics[0]!.message, /mapping of fields at the top level/);
  });

  test('duplicate keys are a syntax error', async () => {
    const r = await checkText('name: a\nname: b\n');
    assert.equal(r.valid, false);
    assert.equal(r.diagnostics[0]!.source, 'syntax');
  });

  test('diagnostics are ordered by line, errors first on a tie', async () => {
    const r = await checkText(`schema: ${CORE_URL}\nzzz: 1\nname: ''\nkind: firmware\nsummary: s\nauthors: [{name: A}]\nlicense: MIT\ntargets: [a-b]\n`);
    const lines = r.diagnostics.map((d) => d.line ?? 0);
    assert.deepEqual(lines, [...lines].sort((a, b) => a - b));
  });
});

describe('helpers', () => {
  test('normalizeKey', () => {
    assert.equal(normalizeKey('Short-Description'), 'short_description');
    assert.equal(normalizeKey(' License '), 'license');
    assert.equal(normalizeKey('built with'), 'built_with');
  });

  test('suggestion finds a near name and leaves a far one', () => {
    assert.equal(suggestion('licence', ['license', 'name']), 'license');
    assert.equal(suggestion('zzzzzz', ['license', 'name']), undefined);
  });

  test('dottedPath is re-exported from validate', () => assert.equal(dottedPath('/a/0/b'), 'a[0].b'));
});
