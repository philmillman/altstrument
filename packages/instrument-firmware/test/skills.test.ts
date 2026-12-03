import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { BLOCK_END, BLOCK_START, bundledSkill, describeTargets, detectAgents, installSkills, skillStatus } from '../src/lib/skills.js';
import { PKG, cli, withTempDir } from './helpers.js';

const SKILL = '.claude/skills/ifw/SKILL.md';

describe('skills', () => {
  test('first install creates the Claude skill identical to the bundled file', () =>
    withTempDir(async (dir) => {
      const r = await installSkills({ cwd: dir, agents: ['claude'] });
      assert.deepEqual(r, [{ agent: 'claude', path: SKILL, action: 'created' }]);
      assert.equal(await readFile(join(dir, SKILL), 'utf8'), await readFile(`${PKG}skills/ifw/SKILL.md`, 'utf8'));
    }));

  test('second run is unchanged', () =>
    withTempDir(async (dir) => {
      await installSkills({ cwd: dir, agents: ['claude'] });
      const r = await installSkills({ cwd: dir, agents: ['claude'] });
      assert.equal(r[0]!.action, 'unchanged');
      assert.equal(await skillStatus(dir, 'claude'), 'current');
    }));

  test('an edited skill is skipped and left untouched', () =>
    withTempDir(async (dir) => {
      await installSkills({ cwd: dir, agents: ['claude'] });
      await writeFile(join(dir, SKILL), 'my edits\n');
      const r = await installSkills({ cwd: dir, agents: ['claude'] });
      assert.equal(r[0]!.action, 'skipped');
      assert.match(r[0]!.reason!, /--force/);
      assert.equal(await readFile(join(dir, SKILL), 'utf8'), 'my edits\n');
      assert.equal(await skillStatus(dir, 'claude'), 'outdated');
    }));

  test('force overwrites an edited skill', () =>
    withTempDir(async (dir) => {
      await installSkills({ cwd: dir, agents: ['claude'] });
      await writeFile(join(dir, SKILL), 'my edits\n');
      const r = await installSkills({ cwd: dir, agents: ['claude'], force: true });
      assert.equal(r[0]!.action, 'updated');
      assert.equal(await readFile(join(dir, SKILL), 'utf8'), await bundledSkill());
    }));

  test('skillStatus is missing before install', () =>
    withTempDir(async (dir) => {
      assert.equal(await skillStatus(dir, 'claude'), 'missing');
      assert.equal(await skillStatus(dir, 'agents-md'), 'missing');
    }));

  test('describeTargets says where each agent installs', () =>
    assert.deepEqual(describeTargets().map((t) => [t.agent, t.path]), [['claude', SKILL], ['agents-md', 'AGENTS.md']]));

  describe('agents-md', () => {
    test('creates AGENTS.md with a marked block that uses the new commands', () =>
      withTempDir(async (dir) => {
        const r = await installSkills({ cwd: dir, agents: ['agents-md'] });
        assert.deepEqual(r, [{ agent: 'agents-md', path: 'AGENTS.md', action: 'created' }]);
        const text = await readFile(join(dir, 'AGENTS.md'), 'utf8');
        assert.equal(BLOCK_START, '<!-- ifw:start -->');
        assert.equal(BLOCK_END, '<!-- ifw:end -->');
        assert.ok(text.startsWith(BLOCK_START));
        assert.ok(text.trimEnd().endsWith(BLOCK_END));
        assert.ok(!text.includes('Full instructions'), 'no pointer to a skill that was not installed');
        assert.match(text, /`ifw fix`.*`ifw check --format json`/);
        assert.match(text, /Do not run `ifw publish` unless the user asks/);
        assert.ok(!/\balts\b/.test(text));
        assert.equal(await skillStatus(dir, 'agents-md'), 'current');
      }));

    test('points to the Claude skill when it is installed too', () =>
      withTempDir(async (dir) => {
        await installSkills({ cwd: dir, agents: ['claude', 'agents-md'] });
        assert.match(await readFile(join(dir, 'AGENTS.md'), 'utf8'), /Full instructions: `\.claude\/skills\/ifw\/SKILL\.md`/);
      }));

    test('appends to an existing AGENTS.md without changing its other content', () =>
      withTempDir(async (dir) => {
        const original = '# Agents\n\nBe nice.\n';
        await writeFile(join(dir, 'AGENTS.md'), original);
        const r = await installSkills({ cwd: dir, agents: ['agents-md'] });
        assert.equal(r[0]!.action, 'created');
        const text = await readFile(join(dir, 'AGENTS.md'), 'utf8');
        assert.ok(text.startsWith(original));
        assert.ok(text.includes(BLOCK_START));
        const again = await installSkills({ cwd: dir, agents: ['agents-md'] });
        assert.equal(again[0]!.action, 'unchanged');
        assert.equal(await readFile(join(dir, 'AGENTS.md'), 'utf8'), text);
      }));

    test('restores a hand-edited block and keeps text around it', () =>
      withTempDir(async (dir) => {
        await installSkills({ cwd: dir, agents: ['agents-md'] });
        const file = join(dir, 'AGENTS.md');
        const good = await readFile(file, 'utf8');
        await writeFile(file, `before\n\n${good.replace('Project metadata', 'Hacked')}\nafter\n`);
        assert.equal(await skillStatus(dir, 'agents-md'), 'outdated');
        const r = await installSkills({ cwd: dir, agents: ['agents-md'] });
        assert.equal(r[0]!.action, 'updated');
        const fixed = await readFile(file, 'utf8');
        assert.ok(fixed.startsWith('before\n\n'));
        assert.ok(fixed.endsWith('\nafter\n'));
        assert.ok(!fixed.includes('Hacked'));
        assert.equal(fixed.split(BLOCK_START).length, 2);
      }));

    test('a block from an older name (alts) is not mistaken for ours', () =>
      withTempDir(async (dir) => {
        const old = '<!-- alts:start -->\nold\n<!-- alts:end -->\n';
        await writeFile(join(dir, 'AGENTS.md'), old);
        await installSkills({ cwd: dir, agents: ['agents-md'] });
        const text = await readFile(join(dir, 'AGENTS.md'), 'utf8');
        assert.ok(text.startsWith(old));
        assert.ok(text.includes(BLOCK_START));
      }));
  });

  describe('detectAgents', () => {
    test("returns ['claude'] in an empty dir", () =>
      withTempDir(async (dir) => assert.deepEqual(detectAgents(dir), ['claude'])));

    test('finds AGENTS.md', () =>
      withTempDir(async (dir) => {
        await writeFile(join(dir, 'AGENTS.md'), '');
        assert.deepEqual(detectAgents(dir), ['agents-md']);
      }));

    test('finds .claude and AGENTS.md together', () =>
      withTempDir(async (dir) => {
        await installSkills({ cwd: dir, agents: ['claude'] });
        await writeFile(join(dir, 'AGENTS.md'), '');
        assert.deepEqual(detectAgents(dir), ['claude', 'agents-md']);
      }));
  });

  describe('bundled SKILL.md', () => {
    test('has name: ifw frontmatter', async () => {
      const text = await bundledSkill();
      const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
      assert.ok(m, 'frontmatter');
      assert.match(m[1]!, /^name: ifw$/m);
      assert.match(m[1]!, /^description: .+/m);
    });

    test('does not use the old name or the old flag', async () => {
      const text = await bundledSkill();
      assert.ok(!/\balts\b/.test(text), 'mentions alts');
      assert.ok(!text.includes('validate --for'));
    });

    test('does not carry a table of field names', async () => {
      const text = await bundledSkill();
      assert.ok(!text.includes('firmware_type'));
      assert.ok(!text.includes('tool_role'));
    });

    test('mentions the commands it relies on', async () => {
      const text = await bundledSkill();
      for (const command of ['ifw check', 'ifw fix', 'ifw schema', 'ifw vocabulary']) assert.ok(text.includes(command), command);
    });
  });
});

describe('ifw skills', () => {
  test('list shows where each agent installs and that nothing is installed', () =>
    withTempDir(async (dir) => {
      const r = cli(['skills', 'list', dir]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /claude\s+\.claude\/skills\/ifw\/SKILL\.md\s+not installed/);
      assert.match(r.stdout, /agents-md\s+AGENTS\.md\s+not installed/);
    }));

  test('install --agent all writes both, and list then says up to date', () =>
    withTempDir(async (dir) => {
      const r = cli(['skills', 'install', dir, '--agent', 'all']);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /created\s+\.claude\/skills\/ifw\/SKILL\.md/);
      assert.match(r.stdout, /created\s+AGENTS\.md/);
      assert.match(cli(['skills', 'list', dir]).stdout, /claude\s+\S+\s+installed, up to date/);
    }));

  test('an unknown agent is an error', () =>
    withTempDir(async (dir) => {
      const r = cli(['skills', 'install', dir, '--agent', 'vim']);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /unknown agent vim/);
    }));

  test('an edited skill is skipped with exit 1 until --force', () =>
    withTempDir(async (dir) => {
      cli(['skills', 'install', dir, '--agent', 'claude']);
      await writeFile(join(dir, SKILL), 'mine\n');
      const skipped = cli(['skills', 'install', dir, '--agent', 'claude']);
      assert.equal(skipped.status, 1);
      assert.match(skipped.stderr, /Run again with --force/);
      const forced = cli(['skills', 'install', dir, '--agent', 'claude', '--force']);
      assert.equal(forced.status, 0, forced.stderr);
      assert.match(forced.stdout, /updated/);
    }));
});
