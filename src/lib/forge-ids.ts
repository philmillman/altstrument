/**
 * Numeric forge repo ids for firmware entries' `source` URLs, from the committed
 * src/data/forge-ids.json (filled by `pnpm releases:sync --forge-ids --write`, and by
 * releases:sync for the entries a change touches). An id survives renames and
 * transfers, which the URL does not, so the ifw claim matching and seed endpoints
 * use it instead of the URL.
 */
import ids from '../data/forge-ids.json';
import { parseSource, type Forge } from './forge-url';

export type { Forge } from './forge-url';

export interface RepoId {
  forge: Forge;
  /** The forge's numeric repo id, as a string of digits (it is a URL path segment, never arithmetic). */
  repoId: string;
  /** Folder inside the repo the source points at; empty for the root. */
  dir: string;
}

/** What forge-ids.json holds per normalised repo URL. */
export interface RepoIdRecord {
  forge: Forge;
  repoId: string;
}

const records = ids as Record<string, RepoIdRecord>;

/**
 * The repo id behind a firmware `source` URL, or undefined when the source is not on a
 * known forge or its id has not been recorded (private, deleted, or not looked up yet).
 * Monorepo entries share the repo's id and differ in `dir`.
 */
export function repoIdFor(sourceUrl: string): RepoId | undefined {
  const src = parseSource(sourceUrl);
  const rec = src && records[src.key];
  return src && rec ? { forge: rec.forge, repoId: rec.repoId, dir: src.dir } : undefined;
}
