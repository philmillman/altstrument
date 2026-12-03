import { resolve } from 'node:path';
import { defineCommand } from 'citty';
import { collectFlag, fail } from '../lib/args.js';
import { paint } from '../lib/report.js';
import {
  AGENT_TARGETS,
  describeTargets,
  installSkills,
  skillStatus,
  type AgentTarget,
} from '../lib/skills.js';

const install = defineCommand({
  meta: {
    name: 'install',
    description: 'Install the ifw skill so coding agents in a repo know about info.yaml.',
  },
  args: {
    dir: { type: 'positional', required: false, description: 'Project directory. Default: the current directory.' },
    agent: {
      type: 'string',
      description: `Agent to install for: ${AGENT_TARGETS.join(', ')} or all. Repeatable. Default: the agents detected in the project.`,
    },
    force: { type: 'boolean', description: 'Overwrite an installed skill file that differs from the bundled one.' },
  },
  async run({ args, rawArgs }) {
    const names = collectFlag(rawArgs, 'agent');
    let agents: AgentTarget[] | undefined;
    if (names.length) {
      const unknown = names.filter((name) => name !== 'all' && !AGENT_TARGETS.includes(name as AgentTarget));
      if (unknown.length) {
        return fail(`unknown agent ${unknown.join(', ')}. Choose from: ${AGENT_TARGETS.join(', ')}, all.`);
      }
      agents = names.includes('all') ? [...AGENT_TARGETS] : (names as AgentTarget[]);
    }

    const cwd = resolve(args.dir ? String(args.dir) : process.cwd());
    let results;
    try {
      results = await installSkills({ cwd, agents, force: Boolean(args.force) });
    } catch (error) {
      return fail((error as Error).message);
    }

    const width = Math.max(...results.map((result) => result.action.length));
    for (const result of results) {
      const color = { created: 'green', updated: 'green', unchanged: 'dim', skipped: 'yellow' }[result.action] as
        | 'green'
        | 'dim'
        | 'yellow';
      console.log(`${paint(color, result.action.padEnd(width))}  ${result.path}`);
      if (result.reason) console.log(`${' '.repeat(width)}  ${paint('dim', result.reason)}`);
    }
    if (results.some((result) => result.action === 'skipped')) {
      console.error('\nifw: some files were left alone. Run again with --force to overwrite them.');
      process.exitCode = 1;
    }
  },
});

const list = defineCommand({
  meta: { name: 'list', description: 'Show where the skill installs and whether it is installed here.' },
  args: {
    dir: { type: 'positional', required: false, description: 'Project directory. Default: the current directory.' },
  },
  async run({ args }) {
    const cwd = resolve(args.dir ? String(args.dir) : process.cwd());
    const targets = describeTargets();
    const width = Math.max(...targets.map((target) => target.agent.length));
    const pathWidth = Math.max(...targets.map((target) => target.path.length));
    for (const target of targets) {
      const status = await skillStatus(cwd, target.agent);
      const label = {
        current: paint('green', 'installed, up to date'),
        outdated: paint('yellow', 'installed, differs from the bundled version'),
        missing: paint('dim', 'not installed'),
      }[status];
      console.log(
        `${paint('bold', target.agent.padEnd(width))}  ${target.path.padEnd(pathWidth)}  ${label}  ${paint('dim', target.description)}`,
      );
    }
    console.log('\nInstall with `ifw skills install [--agent <name>|all] [--force]`.');
  },
});

export default defineCommand({
  meta: { name: 'skills', description: 'Install the ifw skill for coding agents.' },
  default: 'list',
  subCommands: { install, list },
});
