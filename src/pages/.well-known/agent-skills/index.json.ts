import { getAgentSkills } from '@/lib/agent-skills';

// Agent Skills discovery index, v0.2.0: https://github.com/cloudflare/agent-skills-discovery-rfc
export function GET() {
  const skills = getAgentSkills().map(({ name, description, path, digest }) => ({ name, type: 'skill-md', description, url: path, digest }));
  return new Response(JSON.stringify({ $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills }, null, 2), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
