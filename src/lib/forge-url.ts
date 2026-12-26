/**
 * Splits a firmware entry's `source` URL into the repo it lives in and the folder
 * inside it. Pure string work with no Astro or JSON imports, so scripts
 * (scripts/lib/forge-ids.ts) and the site (src/lib/forge-ids.ts) share it.
 *
 * Only hosts listed in FORGE_HOSTS are forges whose repo ids can be looked up.
 * To support another self-hosted Forgejo/Gitea or GitLab, add its host here and
 * run `pnpm releases:sync --forge-ids --write`.
 */

/** Forge kinds, named as in ifw-core's spec §4.4 fallback id. Gitea is covered by `forgejo`. */
export type Forge = 'github' | 'gitlab' | 'forgejo';

export const FORGE_HOSTS: Readonly<Record<string, Forge>> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
  'codeberg.org': 'forgejo',
  'git.pv.wtf': 'forgejo',
};

/** First path segments on github.com that are not owners. */
const NOT_OWNERS = new Set(['orgs', 'sponsors', 'topics', 'users', 'settings', 'marketplace', 'features', 'about']);

export interface ParsedSource {
  forge: Forge;
  host: string;
  /** Repo path as written (`owner/repo`; GitLab may have subgroups), no `.git`. */
  path: string;
  /** Folder inside the repo; empty for the repo root. */
  dir: string;
  /** Normalised repo-root URL, lowercase: `https://github.com/owner/repo`. The key of forge-ids.json. */
  key: string;
}

const clean = (segs: string[]) => segs.map((s) => s.trim()).filter(Boolean);

/** The folder of a `<ref>/<path...>` tail; for a file (`blob`) its parent folder. */
function dirFrom(rest: string[], isFile: boolean): string {
  const parts = isFile ? rest.slice(0, -1) : rest;
  return parts.join('/');
}

/** The repo a `source` URL points into, or undefined when its host is not a known forge or it is not a repo URL. */
export function parseSource(url: string): ParsedSource | undefined {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const forge = FORGE_HOSTS[host];
  if (!forge) return undefined;
  const segs = clean(u.pathname.split('/'));

  let path: string[];
  let dir = '';
  if (forge === 'gitlab') {
    // GitLab: `group[/subgroup]/project[/-/tree/<ref>/<dir>]`.
    const dash = segs.indexOf('-');
    path = dash === -1 ? segs : segs.slice(0, dash);
    if (dash !== -1 && (segs[dash + 1] === 'tree' || segs[dash + 1] === 'blob')) {
      dir = dirFrom(segs.slice(dash + 3), segs[dash + 1] === 'blob');
    }
  } else {
    const [owner, repo, ...rest] = segs;
    if (!owner || !repo) return undefined;
    path = [owner, repo];
    if (forge === 'github') {
      if (NOT_OWNERS.has(owner.toLowerCase())) return undefined;
      // `/tree/<branch>/<dir>`; a branch is one path segment here, as in releases.ts.
      if (rest[0] === 'tree' || rest[0] === 'blob') dir = dirFrom(rest.slice(2), rest[0] === 'blob');
    } else if (rest[0] === 'src') {
      // Forgejo/Gitea: `/src/branch|tag|commit/<ref>/<dir>`, or the old `/src/<branch>/<dir>`.
      const typed = ['branch', 'tag', 'commit'].includes(rest[1] ?? '');
      dir = dirFrom(rest.slice(typed ? 3 : 2), false);
    }
  }
  if (path.length < 2) return undefined;
  path[path.length - 1] = path[path.length - 1].replace(/\.git$/i, '');
  const joined = path.join('/');
  return { forge, host, path: joined, dir, key: `https://${host}/${joined.toLowerCase()}` };
}
