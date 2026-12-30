/**
 * Skills the site publishes for agents: public/.well-known/agent-skills/<name>/SKILL.md.
 * The name and description come from each file's frontmatter, so the index
 * (/.well-known/agent-skills/index.json) and the AI catalog can't drift from it.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const ROOT = '/.well-known/agent-skills';

export interface AgentSkill {
  name: string;
  description: string;
  /** Site-relative path of the SKILL.md. */
  path: string;
  /** "sha256:<hex>" of the file's bytes, which are served unchanged. */
  digest: string;
}

export function getAgentSkills(): AgentSkill[] {
  const dir = join(process.cwd(), 'public', ROOT);
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map(({ name }) => {
      const bytes = readFileSync(join(dir, name, 'SKILL.md'));
      const front = parse(bytes.toString('utf8').match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '') as Partial<AgentSkill> | null;
      if (front?.name !== name || !front.description) {
        throw new Error(`public${ROOT}/${name}/SKILL.md: frontmatter needs a description, and a name matching its folder`);
      }
      return {
        name,
        description: front.description,
        path: `${ROOT}/${name}/SKILL.md`,
        digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      };
    });
}
