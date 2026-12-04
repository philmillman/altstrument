import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { parse } from 'yaml';
import { fixText } from '../src/lib/fix.js';
import { ID_PATTERN } from '../src/lib/identity.js';
import { ALTSTRUMENT_URL, CORE_URL, checkText, cli, errors, warnings, withTempDir } from './helpers.js';

const ID = 'ent_5VRP0NJCM9QH9P6XS69T92HEC4';

const BODY = `name: Test Project
kind: firmware
summary: Adds a test oscillator to the device.
authors:
  - name: Jane Doe
license: MIT
targets: [korg-nts-1]
`;

const CLEAN = `schema: ${CORE_URL}\nid: ${ID}\n${BODY}`;

/** fixText in a throwaway directory, offline. */
async function fix(text: string, file = 'info.yaml') {
  return withTempDir((dir) => fixText(file, text, { dir, offline: true }));
}

const changesMatching = (changes: string[], pattern: RegExp) => changes.filter((c) => pattern.test(c));

describe('a clean file', () => {
  test('is returned untouched with no changes', async () => {
    const r = await fix(CLEAN);
    assert.deepEqual(r.changes, []);
    assert.equal(r.text, CLEAN);
    assert.equal(r.problem, undefined);
  });

  test('comments and odd formatting survive when nothing changes', async () => {
    const text = `# header\n${CLEAN.replace('license: MIT', 'license:   MIT  # spdx')}`;
    assert.equal((await fix(text)).text, text);
  });
});

describe('schema and id', () => {
  test('adds schema and a minted id, in that order, at the top', async () => {
    const r = await fix(BODY);
    const data = parse(r.text);
    assert.equal(data.schema, CORE_URL);
    assert.match(data.id, ID_PATTERN);
    assert.deepEqual(Object.keys(data).slice(0, 3), ['schema', 'id', 'name']);
    assert.ok(changesMatching(r.changes, /^added `schema`$/).length === 1);
    assert.ok(changesMatching(r.changes, /^minted `id` ent_/).length === 1);
  });

  test('keeps an existing id and does not touch it', async () => {
    const r = await fix(`schema: ${CORE_URL}\nid: ${ID}\n${BODY.replace('MIT', 'GPL-3.0-only')}`);
    assert.deepEqual(r.changes, []);
  });

  test('adds only the id when schema is there', async () => {
    const r = await fix(`schema: ${CORE_URL}\n${BODY}`);
    assert.equal(r.changes.length, 1);
    assert.match(r.changes[0]!, /minted `id`/);
  });

  test('a header comment stays above the new first key', async () => {
    const r = await fix(`# yaml-language-server: $schema=${CORE_URL}\n\n${BODY}`);
    assert.ok(r.text.startsWith(`# yaml-language-server: $schema=${CORE_URL}\n`), r.text);
    assert.ok(r.text.indexOf('# yaml-language-server') < r.text.indexOf('schema: '));
  });

  test('a monorepo index gets a schema and no id', async () => {
    const r = await fix('projects:\n  - "a/info.yaml"\n');
    assert.deepEqual(r.changes, ['added `schema`']);
    assert.equal(parse(r.text).id, undefined);
    assert.equal(parse(r.text).schema, CORE_URL);
  });

  test('the fixed file validates without the missing-schema error', async () => {
    const r = await fix(BODY);
    assert.equal((await checkText(r.text)).valid, true);
  });
});

describe('key spelling', () => {
  test('respells keys to lowercase snake_case', async () => {
    const r = await fix(CLEAN.replace('license:', 'License:').replace('name:', 'Name:'));
    assert.ok(r.changes.includes('renamed `License` to `license`'));
    assert.ok(r.changes.includes('renamed `Name` to `name`'));
    const data = parse(r.text);
    assert.equal(data.license, 'MIT');
    assert.equal(data.License, undefined);
  });

  test('spaces and dashes become underscores', async () => {
    const r = await fix(`${CLEAN}License-Notes: ok\n`);
    assert.ok(r.changes.includes('renamed `License-Notes` to `license_notes`'));
    assert.equal(parse(r.text).license_notes, 'ok');
  });

  test('does not rename onto a key that already exists', async () => {
    const r = await fix(`${CLEAN}License: GPL\n`);
    assert.deepEqual(r.changes, []);
    assert.equal(parse(r.text).License, 'GPL');
  });

  test('leaves unknown keys and x- blocks alone', async () => {
    const text = `${CLEAN}Mystery: 1\nx-Odd: {a: 1}\n`;
    assert.deepEqual((await fix(text)).changes, []);
  });
});

describe('versions', () => {
  test('quotes a numeric version and keeps the source text', async () => {
    const r = await fix(`${CLEAN}version: 1.50\n`);
    assert.ok(r.changes.includes('quoted `version` ("1.50")'));
    assert.match(r.text, /version: "1\.50"/);
    assert.equal(parse(r.text).version, '1.50');
  });

  test('quotes an integer version', async () => {
    const r = await fix(`${CLEAN}version: 2\n`);
    assert.equal(parse(r.text).version, '2');
  });

  test('leaves a string version alone', async () => {
    assert.deepEqual((await fix(`${CLEAN}version: "1.50"\n`)).changes, []);
  });

  test('quotes versions in tested runs and media', async () => {
    const text = `${CLEAN.replace('targets: [korg-nts-1]', 'targets:\n  - device: korg-nts-1\n    tested:\n      - { version: 1.10, result: works }')}media:\n  - { type: video, url: "https://example.com/v", version: 2.0 }\n`;
    const r = await fix(text);
    assert.ok(r.changes.includes('quoted a tested `version` ("1.10")'));
    assert.ok(r.changes.includes('quoted a media `version` ("2.0")'));
    const data = parse(r.text);
    assert.equal(data.targets[0].tested[0].version, '1.10');
    assert.equal(data.media[0].version, '2.0');
  });
});

describe('features and tags', () => {
  test('respells a feature alias to its term', async () => {
    const r = await fix(`${CLEAN}features: [arp, wavetable]\n`);
    assert.ok(r.changes.includes('features: `arp` -> `arpeggiator`'));
    assert.deepEqual(parse(r.text).features, ['arpeggiator', 'wavetable']);
  });

  test('moves a feature that is not in the vocabulary to tags', async () => {
    const r = await fix(`${CLEAN}features: [wavetable, Quantum Reverb]\n`);
    const data = parse(r.text);
    assert.deepEqual(data.features, ['wavetable']);
    assert.deepEqual(data.tags, ['quantum-reverb']);
    assert.ok(changesMatching(r.changes, /moved `Quantum Reverb` from features to tags/).length === 1);
  });

  test('moves a tag that is a vocabulary term to features', async () => {
    const r = await fix(`${CLEAN}tags: [midi-sync, four-voice]\n`);
    const data = parse(r.text);
    assert.deepEqual(data.features, ['midi-clock']);
    assert.deepEqual(data.tags, ['four-voice']);
    assert.ok(r.changes.includes('moved `midi-sync` from tags to features as `midi-clock`'));
  });

  test('merges moved tags into the features already listed', async () => {
    const r = await fix(`${CLEAN}tags: [fm, four-voice]\nfeatures: [looper]\n`);
    assert.deepEqual(parse(r.text).features, ['looper', 'fm']);
    assert.deepEqual(parse(r.text).tags, ['four-voice']);
  });

  test('creates features when the file had none, and drops an emptied tags list', async () => {
    const r = await fix(`${CLEAN}tags: [fm]\n`);
    const data = parse(r.text);
    assert.deepEqual(data.features, ['fm']);
    assert.equal(data.tags, undefined);
    const both = parse((await fix(`${CLEAN}tags: [fm, four-voice]\n`)).text);
    assert.deepEqual(both.features, ['fm']);
    assert.deepEqual(both.tags, ['four-voice']);
    const keys = Object.keys(both);
    assert.ok(keys.indexOf('features') < keys.indexOf('tags'), 'features is written before tags');
  });

  test('normalises tags to kebab-case', async () => {
    const r = await fix(`${CLEAN}tags: [Four Voice, low_noise]\n`);
    assert.deepEqual(parse(r.text).tags, ['four-voice', 'low-noise']);
    assert.ok(r.changes.includes('tags: `Four Voice` -> `four-voice`'));
  });

  test('does not duplicate a term that is already listed', async () => {
    const r = await fix(`${CLEAN}features: [fm]\ntags: [fm]\n`);
    assert.deepEqual(parse(r.text).features, ['fm']);
  });

  test('keeps the flow style of the list', async () => {
    const r = await fix(`${CLEAN}features: [arp]\n`);
    assert.match(r.text, /features: \[arpeggiator\]/);
  });
});

describe('extension blocks', () => {
  test('adds schema to a block a bundled plugin owns', async () => {
    const r = await fix(`${CLEAN}x-altstrument:\n  maturity: beta\n`);
    assert.ok(r.changes.includes('added `schema` to `x-altstrument`'));
    assert.equal(parse(r.text)['x-altstrument'].schema, ALTSTRUMENT_URL);
    assert.equal(parse(r.text)['x-altstrument'].maturity, 'beta');
  });

  test('leaves a block that already names a schema, and unknown blocks, alone', async () => {
    const text = `${CLEAN}x-altstrument:\n  schema: ${ALTSTRUMENT_URL}\nx-other:\n  a: 1\nx-fwradar:\n  b: 2\n`;
    assert.deepEqual((await fix(text)).changes, []);
  });

  test('the fix removes the warning that asked for it', async () => {
    const before = `${CLEAN}x-altstrument:\n  maturity: beta\n`;
    assert.ok(warnings(await checkText(before)).some((d) => d.fixable && d.source === 'x-altstrument'));
    const after = await checkText((await fix(before)).text);
    assert.deepEqual(warnings(after), []);
  });
});

describe('comments and idempotence', () => {
  const MESSY = `# my notes
${BODY.replace('name:', 'Name:')}# a comment between fields
tags: [fm, Four Voice]  # trailing
version: 1.50
x-altstrument:
  maturity: beta
`;

  test('comments are kept', async () => {
    const r = await fix(MESSY);
    assert.match(r.text, /# my notes/);
    assert.match(r.text, /# a comment between fields/);
  });

  test('running it twice changes nothing the second time', async () => {
    const first = await fix(MESSY);
    assert.ok(first.changes.length > 0);
    // The id is pinned by the first run, so the second run has none to add.
    const second = await fix(first.text);
    assert.deepEqual(second.changes, []);
    assert.equal(second.text, first.text);
  });

  test('a fixed file has no fixable diagnostics left', async () => {
    const r = await checkText((await fix(MESSY)).text);
    assert.deepEqual(r.diagnostics.filter((d) => d.fixable), []);
  });
});

describe('JSON files', () => {
  test('fixes a .json file and writes JSON', async () => {
    const r = await fix(JSON.stringify({ Name: 'A', kind: 'firmware', version: 1.5, tags: ['fm'] }), 'info.json');
    assert.ok(r.changes.length > 0);
    const data = JSON.parse(r.text);
    assert.equal(data.schema, CORE_URL);
    assert.match(data.id, ID_PATTERN);
    assert.equal(data.name, 'A');
    assert.equal(data.version, '1.5');
    assert.deepEqual(data.features, ['fm']);
    assert.ok(r.text.endsWith('}\n'));
  });

  test('a clean .json file is unchanged', async () => {
    const text = `${JSON.stringify({ schema: CORE_URL, id: ID, name: 'A' }, null, 2)}\n`;
    assert.deepEqual((await fix(text, 'info.json')).changes, []);
  });
});

describe('problems', () => {
  test('unparseable YAML is reported and the text is returned unchanged', async () => {
    const text = 'name: [unclosed\n';
    const r = await fix(text);
    assert.ok(r.problem);
    assert.equal(r.text, text);
    assert.deepEqual(r.changes, []);
  });

  test('duplicate keys are a problem', async () => {
    assert.ok((await fix('name: a\nname: b\n')).problem);
  });

  test('a top-level list is a problem', async () => {
    assert.match((await fix('- a\n')).problem!, /mapping of fields/);
  });
});

describe('ifw fix', () => {
  test('rewrites the file, then checks it', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), `${BODY}version: 1.50\n`);
      const r = cli(['fix'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /\+ added `schema`/);
      assert.match(r.stdout, /\+ minted `id`/);
      assert.match(r.stdout, /info\.yaml.*is valid/);
      const data = parse(await readFile(join(dir, 'info.yaml'), 'utf8'));
      assert.equal(data.version, '1.50');
    }));

  test('says there is nothing to fix on a clean file', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), CLEAN);
      const r = cli(['fix', 'info.yaml'], dir);
      assert.equal(r.status, 0);
      assert.match(r.stdout, /nothing to fix/);
    }));

  test('--dry-run lists the changes and writes nothing', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), BODY);
      const r = cli(['fix', '--dry-run'], dir);
      assert.equal(r.status, 0);
      assert.match(r.stdout, /dry run, not written/);
      assert.match(r.stdout, /added `schema`/);
      assert.equal(await readFile(join(dir, 'info.yaml'), 'utf8'), BODY);
    }));

  test('exits 1 when the fixed file still has errors', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), 'name: Only a name\n');
      const r = cli(['fix'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /missing required field `kind`/);
    }));

  test('exits 1 and leaves the file when it cannot be parsed', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), 'name: [unclosed\n');
      const r = cli(['fix'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /was not changed/);
      assert.equal(await readFile(join(dir, 'info.yaml'), 'utf8'), 'name: [unclosed\n');
    }));

  test('with no file here, says how to make one', () =>
    withTempDir(async (dir) => {
      const r = cli(['fix'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /Run `ifw init`/);
    }));

  test('a missing file named on the command line is reported', () =>
    withTempDir(async (dir) => {
      const r = cli(['fix', 'nope.yaml'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /file not found: nope\.yaml/);
    }));

  test('after fixing, a check on the same file finds no errors from what was fixed', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), `${BODY}tags: [arp]\n`);
      cli(['fix'], dir);
      const r = await checkText(await readFile(join(dir, 'info.yaml'), 'utf8'));
      assert.deepEqual(errors(r), []);
    }));
});
