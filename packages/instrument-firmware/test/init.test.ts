import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { parse } from 'yaml';
import { ID_PATTERN } from '../src/lib/identity.js';
import { CORE_URL, checkText, cli, errors, makeRepo, withTempDir } from './helpers.js';

const exists = (path: string) => access(path).then(() => true, () => false);

describe('ifw init --yes', () => {
  test('writes schema and a pinned id, and none of the fields the spec dropped', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--kind', 'firmware'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const data = parse(await readFile(join(dir, 'info.yaml'), 'utf8'));
      assert.equal(data.schema, CORE_URL);
      assert.match(data.id, ID_PATTERN);
      for (const gone of ['status', 'source', 'versions', 'audience', 'install_risk', 'compatibility']) {
        assert.equal(data[gone], undefined, gone);
      }
      assert.match(r.stdout, /Entry id ent_[0-9A-Z]{26}: newly minted, because there is no forge remote yet/);
    }));

  test('starts with the editor schema comment and marks the id as permanent', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes'], dir);
      const text = await readFile(join(dir, 'info.yaml'), 'utf8');
      assert.ok(text.startsWith(`# yaml-language-server: $schema=${CORE_URL}\nschema: ${CORE_URL}\nid: ent_`));
      assert.match(text, /^id: ent_\S+  # permanent; never edit$/m);
    }));

  test('exits 0 with TODOs left, says it is not finished, and check on it then exits 1', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes'], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /info\.yaml is not finished: it does not validate yet/);
      assert.match(r.stdout, /Next steps:/);
      assert.match(await readFile(join(dir, 'info.yaml'), 'utf8'), /# TODO: set to firmware or tool/);
      const checked = cli(['check'], dir);
      assert.equal(checked.status, 1);
      assert.match(checked.stdout, /kind: must be one of: firmware, tool/);
      assert.match(checked.stdout, /targets: needs at least one item/);
    }));

  test('filling in the TODO lines makes it valid', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes', '--kind', 'firmware'], dir);
      const file = join(dir, 'info.yaml');
      const text = (await readFile(file, 'utf8')).replace(/^targets: \[\].*$/m, 'targets: [korg-nts-1]').replace(/^summary: "".*$/m, 'summary: Adds a test oscillator.');
      await writeFile(file, text);
      const r = cli(['check'], dir);
      assert.equal(r.status, 0, r.stdout);
    }));

  test('reads name, summary and license from package.json, and does not write source', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'thing', description: 'Does a thing.', license: 'MIT' }));
      const r = cli(['init', '--yes'], dir);
      assert.match(r.stdout, /name: thing\s+\(from package\.json\)/);
      const data = parse(await readFile(join(dir, 'info.yaml'), 'utf8'));
      assert.equal(data.name, 'thing');
      assert.equal(data.summary, 'Does a thing.');
      assert.equal(data.license, 'MIT');
      assert.equal(data.source, undefined);
    }));

  test('a repository with a GitHub remote does not make init ask the forge (IFW_OFFLINE)', () =>
    withTempDir(async (dir) => {
      await makeRepo(dir, { remote: 'git@github.com:example-owner/example-repo.git' });
      const r = cli(['init', '--yes'], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /repository: https:\/\/github\.com\/example-owner\/example-repo/);
      assert.match(r.stdout, /newly minted, because running offline/);
    }));

  test('--kind tool leaves tool_role and runtime as hints', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes', '--kind', 'tool'], dir);
      const text = await readFile(join(dir, 'info.yaml'), 'utf8');
      assert.match(text, /^# tool_role: \[editor \| librarian/m);
      assert.match(text, /^# runtime: \[browser \| desktop/m);
      assert.ok(!/firmware_type/.test(text.replace(/More you can add.*/, '')));
    }));

  test('--kind firmware leaves firmware_type as a hint', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes', '--kind', 'firmware'], dir);
      assert.match(await readFile(join(dir, 'info.yaml'), 'utf8'), /^kind: firmware\n[\s\S]*^# firmware_type: full-replacement \|/m);
    }));

  test('an unknown --kind is an error and writes nothing', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--kind', 'hardware'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /--kind must be one of: firmware, tool/);
      assert.equal(await exists(join(dir, 'info.yaml')), false);
    }));

  test('an unknown --format is an error', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--format', 'toml'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /--format must be yaml or json/);
    }));

  test('without --yes and without a terminal it explains', () =>
    withTempDir(async (dir) => {
      const r = cli(['init'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /no terminal to ask questions in\. Pass --yes/);
      assert.equal(await exists(join(dir, 'info.yaml')), false);
    }));

  test('refuses to overwrite, and --force does', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'info.yaml'), 'name: mine\n');
      const refused = cli(['init', '--yes'], dir);
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /already exists/);
      assert.equal(await readFile(join(dir, 'info.yaml'), 'utf8'), 'name: mine\n');
      const forced = cli(['init', '--yes', '--force'], dir);
      assert.equal(forced.status, 0, forced.stderr);
      assert.match(await readFile(join(dir, 'info.yaml'), 'utf8'), /^schema: /m);
    }));

  test('writes into a directory given on the command line, creating it', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', 'nested/project'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(await exists(join(dir, 'nested/project/info.yaml')), true);
    }));
});

describe('ifw init --for', () => {
  test('adds a commented stub built from the plugin schema', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--for', 'rackears'], dir);
      assert.equal(r.status, 0, r.stderr);
      const text = await readFile(join(dir, 'info.yaml'), 'utf8');
      assert.match(text, /^# x-rackears:$/m);
      assert.match(text, /^#   schema: https:\/\/rackears\.example\/schema\/x-rackears\/v1\.json/m);
      assert.match(text, /One of: eurorack, buchla, serge, other\./);
      assert.match(text, /\(illustrative site\)/);
      assert.ok(!parse(text)['x-rackears'], 'the stub is all comments');
    }));

  test('altstrument has a stub with its own fields', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes', '--for', 'altstrument'], dir);
      const text = await readFile(join(dir, 'info.yaml'), 'utf8');
      assert.match(text, /^# x-altstrument:$/m);
      assert.match(text, /^#   maturity:/m);
      assert.match(text, /^#   featured_video:/m);
    }));

  test('fwradar publishes no schema: no block, and it says so', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--for', 'fwradar'], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /fwradar publishes no extension schema, so no block was added for it/);
      assert.ok(!/x-fwradar/.test(await readFile(join(dir, 'info.yaml'), 'utf8')));
    }));

  test('several sites, by repeating the flag or with commas', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes', '--for', 'rackears,altstrument'], dir);
      const text = await readFile(join(dir, 'info.yaml'), 'utf8');
      assert.match(text, /^# x-rackears:$/m);
      assert.match(text, /^# x-altstrument:$/m);
    }));

  test('an unknown site fails and writes nothing', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--for', 'nonesuch'], dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /unknown site `nonesuch`\. Known: altstrument, fwradar, rackears/);
      assert.equal(await exists(join(dir, 'info.yaml')), false);
    }));

  test('the next steps name the first site that can be asked', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--for', 'fwradar'], dir);
      assert.match(r.stdout, /ifw publish fwradar\s+asks one site directly/);
    }));

  test('uncommenting a stub produces a block that checks clean', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes', '--kind', 'firmware', '--for', 'rackears'], dir);
      const text = (await readFile(join(dir, 'info.yaml'), 'utf8'))
        .replace(/^targets: \[\].*$/m, 'targets: [korg-nts-1]')
        .replace(/^summary: "".*$/m, 'summary: Adds a test oscillator.')
        .replace(/^# x-rackears:$/m, 'x-rackears:')
        .replace(/^#   schema: (\S+).*$/m, '  schema: $1')
        .replace(/^#   format:$/m, '  format: eurorack');
      const r = await checkText(text);
      assert.deepEqual(errors(r), []);
      assert.deepEqual(r.extensions.map((e) => e.status), ['checked']);
    }));
});

describe('ifw init --format json', () => {
  test('writes info.json with $schema, schema and id', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--format', 'json', '--kind', 'tool'], dir);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const data = JSON.parse(await readFile(join(dir, 'info.json'), 'utf8'));
      assert.equal(data.$schema, CORE_URL);
      assert.equal(data.schema, CORE_URL);
      assert.match(data.id, ID_PATTERN);
      assert.equal(data.kind, 'tool');
      assert.equal(await exists(join(dir, 'info.yaml')), false);
      assert.match(r.stdout, /info\.json is not finished/);
    }));

  test('stubs are comments, so none go into JSON, and it says so', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--format', 'json', '--for', 'rackears'], dir);
      assert.match(r.stdout, /Extension stubs are comments, so none were added to the JSON file/);
      assert.ok(!('x-rackears' in JSON.parse(await readFile(join(dir, 'info.json'), 'utf8'))));
    }));
});

describe('ifw init --skills', () => {
  test('--skills installs the agent skill', () =>
    withTempDir(async (dir) => {
      const r = cli(['init', '--yes', '--skills'], dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /skill claude: created \.claude\/skills\/ifw\/SKILL\.md/);
      assert.equal(await exists(join(dir, '.claude/skills/ifw/SKILL.md')), true);
    }));

  test('--yes alone installs nothing', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes'], dir);
      assert.equal(await exists(join(dir, '.claude')), false);
    }));

  test('--no-skills installs nothing', () =>
    withTempDir(async (dir) => {
      cli(['init', '--yes', '--no-skills'], dir);
      assert.equal(await exists(join(dir, '.claude')), false);
    }));
});
