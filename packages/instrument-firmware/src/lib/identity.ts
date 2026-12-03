/**
 * Entry ids (spec section 6.2).
 *
 * An id is `ent_` plus 26 Crockford base32 characters. When a file has none,
 * every consumer computes the same fallback from three stable facts: the
 * forge's hostname, the repository's permanent numeric id, and the directory
 * holding the file. `ifw init` and `ifw fix` write that value into the file so
 * it survives a move. With no forge to ask, they mint a ULID instead.
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { VERSION } from './paths.js';
import { pathInRepo, remoteUrl } from './git.js';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Crockford base32 of `bytes`, read left to right in 5-bit groups. */
function base32(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/** `releases\\03_Turing_Machine\\` -> `releases/03_Turing_Machine`; the root is `.`. */
export function normalizeDir(dir: string): string {
  const cleaned = dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
  return cleaned === '' ? '.' : cleaned;
}

export function idKey(host: string, repoId: string | number, dir: string): string {
  return `${host.toLowerCase().replace(/^www\./, '')}:${String(repoId)}:${normalizeDir(dir)}`;
}

/** The fallback id every consumer computes for a file with no `id`. */
export function computeId(host: string, repoId: string | number, dir: string): string {
  const digest = createHash('sha256').update(idKey(host, repoId, dir), 'utf8').digest();
  return `ent_${base32(digest.subarray(0, 16)).slice(0, 26)}`;
}

/** A new ULID-based id, for a file with no forge repository behind it. */
export function mintId(now = Date.now()): string {
  let time = '';
  let rest = now;
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[rest % 32] + time;
    rest = Math.floor(rest / 32);
  }
  return `ent_${time}${base32(randomBytes(10))}`;
}

export const ID_PATTERN = /^ent_[0-9A-HJKMNP-TV-Z]{26}$/;

export type ForgeKind = 'github' | 'gitlab' | 'forgejo';

export interface Forge {
  host: string;
  kind: ForgeKind;
  /** `owner/repo`, or a longer group path on GitLab. */
  path: string;
}

/** Hosts whose numeric repository id `ifw` knows how to ask for. */
const FORGES: Record<string, ForgeKind> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
  'codeberg.org': 'forgejo',
};

/** The forge a remote URL points at, or undefined when the host is not recognised. */
export function parseForge(remote: string | undefined): Forge | undefined {
  if (!remote) return undefined;
  let url: URL;
  try {
    url = new URL(remote);
  } catch {
    return undefined;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const kind = FORGES[host];
  const path = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!kind || path.split('/').length < 2) return undefined;
  return { host, kind, path };
}

export interface RepoLocation {
  /** https URL of the `origin` remote. */
  remote?: string;
  forge?: Forge;
  /** Directory of the metadata file relative to the repo root, `.` at the root. */
  dir: string;
}

/** Where a metadata file's directory sits: its remote, forge and path in the repo. */
export function locateRepo(dir: string): RepoLocation {
  const inRepo = pathInRepo(dir);
  const remote = inRepo !== undefined ? remoteUrl(dir) : undefined;
  return { remote, forge: parseForge(remote), dir: normalizeDir(inRepo ?? '.') };
}

async function getJson(url: string): Promise<{ id?: unknown }> {
  const response = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': `ifw/${VERSION}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return (await response.json()) as { id?: unknown };
}

/**
 * The forge's permanent numeric id for a repository. It survives renames and
 * transfers, which is why the fallback id is built on it and not on the URL.
 * Asks the forge, so `ifw` only calls this from `init` and `fix`.
 */
export async function fetchRepoId(forge: Forge): Promise<string> {
  let id: unknown;
  if (forge.kind === 'github') {
    try {
      // `gh` is signed in, so this also works for private repositories.
      id = execFileSync('gh', ['api', `repos/${forge.path}`, '--jq', '.id'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      id = (await getJson(`https://api.github.com/repos/${forge.path}`)).id;
    }
  } else if (forge.kind === 'gitlab') {
    id = (await getJson(`https://${forge.host}/api/v4/projects/${encodeURIComponent(forge.path)}`)).id;
  } else {
    id = (await getJson(`https://${forge.host}/api/v1/repos/${forge.path}`)).id;
  }
  if (!/^\d+$/.test(String(id))) throw new Error(`${forge.host} did not return a numeric id for ${forge.path}`);
  return String(id);
}

export interface PinnedId {
  id: string;
  /** `computed`: the shared fallback. `minted`: a new ULID. */
  how: 'computed' | 'minted';
  /** Why a ULID was minted, for the message. */
  reason?: string;
}

/**
 * The id to write into a file: the computed fallback when the repository is
 * on a recognised forge and it answers, otherwise a minted ULID.
 */
export async function pinId(dir: string, options: { offline?: boolean } = {}): Promise<PinnedId> {
  const location = locateRepo(dir);
  if (!location.forge) {
    return {
      id: mintId(),
      how: 'minted',
      reason: location.remote ? `${new URL(location.remote).hostname} is not a recognised forge` : 'there is no forge remote yet',
    };
  }
  if (options.offline) return { id: mintId(), how: 'minted', reason: 'running offline' };
  try {
    return { id: computeId(location.forge.host, await fetchRepoId(location.forge), location.dir), how: 'computed' };
  } catch (error) {
    return { id: mintId(), how: 'minted', reason: `could not read the repository id (${(error as Error).message})` };
  }
}
