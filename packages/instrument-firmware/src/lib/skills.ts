/**
 * Installing the ifw agent skill into a project.
 *
 * Each agent is one entry in TARGETS: how to tell it is in use, where its
 * file goes, and how to write it. Adding an agent means adding an entry.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SKILLS_DIR } from './paths.js';

export type AgentTarget = 'claude' | 'agents-md';

export const AGENT_TARGETS: AgentTarget[] = ['claude', 'agents-md'];

export interface SkillInstall {
  agent: AgentTarget;
  /** Path written, relative to `cwd`. */
  path: string;
  action: 'created' | 'updated' | 'unchanged' | 'skipped';
  /** Why it was skipped, when it was. */
  reason?: string;
}

export const BLOCK_START = '<!-- ifw:start -->';
export const BLOCK_END = '<!-- ifw:end -->';

const CLAUDE_SKILL_PATH = '.claude/skills/ifw/SKILL.md';

interface Target {
  /** Where the agent's file lives, relative to the project. */
  path: string;
  /** Short description for `ifw skills list`. */
  description: string;
  /** Is this agent already set up in `cwd`? */
  detect(cwd: string): boolean;
  /** The text this target should hold. For a marked block, the block alone. */
  render(context: { cwd: string; agents: AgentTarget[] }): Promise<string>;
  /** `file` writes the whole file; `block` owns only the marked block in it. */
  mode: 'file' | 'block';
}

/** Content of the bundled skill. */
export async function bundledSkill(): Promise<string> {
  return readFile(`${SKILLS_DIR}ifw/SKILL.md`, 'utf8');
}

const TARGETS: Record<AgentTarget, Target> = {
  claude: {
    path: CLAUDE_SKILL_PATH,
    description: 'Claude Code skill (whole file)',
    mode: 'file',
    detect: (cwd) => existsSync(join(cwd, '.claude')),
    render: () => bundledSkill(),
  },
  'agents-md': {
    path: 'AGENTS.md',
    description: 'marked block in AGENTS.md',
    mode: 'block',
    detect: (cwd) => existsSync(join(cwd, 'AGENTS.md')),
    async render({ cwd, agents }) {
      const hasSkill = agents.includes('claude') || existsSync(join(cwd, CLAUDE_SKILL_PATH));
      const lines = [
        BLOCK_START,
        '## Project metadata (ifw)',
        '',
        'This repo describes itself in `info.yaml` (or `info.yml` / `info.json`) at the root, for sites that list music-gear firmware. After editing it, run `ifw fix`, then `ifw check --format json`, and fix every error until `valid` is true. `ifw guide` is the author guide; read field names and values from `ifw schema` and `ifw vocabulary` rather than guessing. Do not run `ifw publish` unless the user asks for it.',
      ];
      if (hasSkill) lines.push('', `Full instructions: \`${CLAUDE_SKILL_PATH}\`.`);
      lines.push(BLOCK_END);
      return lines.join('\n');
    },
  },
};

/** Where each target installs, relative to the project, and how. */
export function describeTargets(): { agent: AgentTarget; path: string; description: string }[] {
  return AGENT_TARGETS.map((agent) => ({ agent, path: TARGETS[agent].path, description: TARGETS[agent].description }));
}

/** Agent targets already set up in `cwd`; `['claude']` when none is. */
export function detectAgents(cwd: string): AgentTarget[] {
  const found = AGENT_TARGETS.filter((agent) => TARGETS[agent].detect(cwd));
  return found.length ? found : ['claude'];
}

async function readIfExists(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function write(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

/** The marked block's span in `text`, when both markers are present in order. */
function findBlock(text: string): { start: number; end: number } | undefined {
  const start = text.indexOf(BLOCK_START);
  if (start === -1) return undefined;
  const endMarker = text.indexOf(BLOCK_END, start);
  if (endMarker === -1) return undefined;
  return { start, end: endMarker + BLOCK_END.length };
}

/** `text` with the block set to `block`: replaced in place, or appended. */
function withBlock(text: string, block: string): string {
  const span = findBlock(text);
  if (span) return text.slice(0, span.start) + block + text.slice(span.end);
  if (text === '') return `${block}\n`;
  const gap = text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  return `${text}${gap}${block}\n`;
}

/** The block currently in `text`, if any. */
function currentBlock(text: string): string | undefined {
  const span = findBlock(text);
  return span ? text.slice(span.start, span.end) : undefined;
}

export async function installSkills(options: {
  cwd: string;
  agents?: AgentTarget[];
  force?: boolean;
}): Promise<SkillInstall[]> {
  const { cwd, force = false } = options;
  const agents = [...new Set(options.agents ?? detectAgents(cwd))];
  const results: SkillInstall[] = [];

  for (const agent of AGENT_TARGETS.filter((name) => agents.includes(name))) {
    const target = TARGETS[agent];
    const file = join(cwd, target.path);
    const wanted = await target.render({ cwd, agents });
    const existing = await readIfExists(file);

    if (target.mode === 'file') {
      if (existing === undefined) {
        await write(file, wanted);
        results.push({ agent, path: target.path, action: 'created' });
      } else if (existing === wanted) {
        results.push({ agent, path: target.path, action: 'unchanged' });
      } else if (force) {
        await write(file, wanted);
        results.push({ agent, path: target.path, action: 'updated' });
      } else {
        results.push({
          agent,
          path: target.path,
          action: 'skipped',
          reason: 'differs from the bundled skill (it may have been edited); use --force to overwrite',
        });
      }
      continue;
    }

    // Marked block: ifw owns the text between the markers.
    if (existing === undefined) {
      await write(file, withBlock('', wanted));
      results.push({ agent, path: target.path, action: 'created' });
    } else if (currentBlock(existing) === wanted) {
      results.push({ agent, path: target.path, action: 'unchanged' });
    } else {
      const hadBlock = findBlock(existing) !== undefined;
      await write(file, withBlock(existing, wanted));
      // A block added to a file that did not have one is new.
      results.push({ agent, path: target.path, action: hadBlock ? 'updated' : 'created' });
    }
  }
  return results;
}

/** For `ifw skills list`: is the target installed in `cwd`, and is it current? */
export async function skillStatus(
  cwd: string,
  agent: AgentTarget,
  agents: AgentTarget[] = [],
): Promise<'missing' | 'current' | 'outdated'> {
  const target = TARGETS[agent];
  const existing = await readIfExists(join(cwd, target.path));
  if (existing === undefined) return 'missing';
  const wanted = await target.render({ cwd, agents });
  if (target.mode === 'file') return existing === wanted ? 'current' : 'outdated';
  const block = currentBlock(existing);
  if (block === undefined) return 'missing';
  return block === wanted ? 'current' : 'outdated';
}
