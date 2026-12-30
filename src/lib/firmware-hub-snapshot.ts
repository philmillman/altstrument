/**
 * The shared daily copy of The Firmware Hub's list, read by the FM-1 loader
 * (src/loaders/firmware-hub.ts) and by /discover (`pnpm hub:snapshot`).
 *
 * The Firmware Hub asks for at most one read of its catalog.json a day. Builds run many
 * times a day in places that share no cache (CI on each branch, Cloudflare, every
 * worktree), so none of them reads it. One workflow does, once a day
 * (.github/workflows/firmware-hub.yml, scripts/firmware-hub.ts), and uploads what it got to
 * the long-lived GitHub release `firmware-hub`. Everything else downloads that.
 *
 * Storage: one asset per UTC day, `firmware-hub-v<format>-<YYYY-MM-DD>.json`, never
 * overwritten. A second run on the same day finds the asset and does not read the Hub again.
 *
 * Loading (loadHubSnapshot):
 *   - The newest asset is found by name, today's first, then back a day at a time. No API
 *     call or token is needed.
 *   - The one in use is kept in node_modules/.astro/firmware-hub/, which CI and Cloudflare
 *     keep between builds. Only newer days are asked for.
 *   - With no newer asset, no network or ALTSTRUMENT_SKIP_REMOTE=1, the kept copy is used,
 *     whatever its age. Without one there is no snapshot. It never throws.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { downloadAsset, METRICS_REPO } from './repo-metrics';
import type { Demo } from '../loaders/workshop-computer';

export const HUB_REPO = METRICS_REPO;
export const HUB_TAG = 'firmware-hub';
export const HUB_CACHE_DIR = 'node_modules/.astro/firmware-hub';
/** Bump when HubSnapshot's shape changes. Branches on the old format keep reading the old assets. */
const FORMAT = 1;
/** How many days back an asset is looked for. */
const LOOK_BACK_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const ASSET_NAME = new RegExp(`^firmware-hub-v${FORMAT}-(\\d{4}-\\d{2}-\\d{2})\\.json$`);

/** What GitHub says a repo is now; `gone` when it is deleted or private. */
export type RepoNow = { id: string; name: string } | { gone: true };

export interface HubSnapshot {
  /** When catalog.json was read (ISO). */
  fetchedAt: string;
  source: string;
  license: string;
  /** catalog.json as served, without `stock` and without repos on our exclusion list. */
  catalog: { firmwares: unknown[]; [key: string]: unknown };
  /** By `owner/repo` as the list spells it. A repo GitHub gave no answer for is missing. */
  repos: Record<string, RepoNow>;
  /** YouTube oEmbed answers by video URL. */
  demos: Record<string, Demo>;
}

export interface LoadedHubSnapshot {
  snapshot: HubSnapshot;
  /** The UTC day it was made, YYYY-MM-DD. */
  day: string;
  /** Path of the kept copy. */
  file: string;
}

/** The UTC day `daysAgo` days before `now`, YYYY-MM-DD. */
export const utcDay = (daysAgo = 0, now = Date.now()) => new Date(now - daysAgo * DAY_MS).toISOString().slice(0, 10);
export const hubAsset = (day: string) => `firmware-hub-v${FORMAT}-${day}.json`;
/** The day in an asset's name, or undefined when it is not a snapshot of this format. */
export const assetDay = (name: string): string | undefined => ASSET_NAME.exec(name)?.[1];

function parseSnapshot(text: string): HubSnapshot {
  const s = JSON.parse(text) as HubSnapshot;
  if (!Array.isArray(s?.catalog?.firmwares) || !s.repos || !s.demos) throw new Error('not a Firmware Hub snapshot');
  return s;
}

/** The newest readable copy in node_modules. */
function readKept(root: string): LoadedHubSnapshot | undefined {
  const dir = join(root, HUB_CACHE_DIR);
  if (!existsSync(dir)) return undefined;
  for (const name of readdirSync(dir).filter(assetDay).sort().reverse()) {
    const file = join(dir, name);
    try {
      return { snapshot: parseSnapshot(readFileSync(file, 'utf8')), day: assetDay(name)!, file };
    } catch {
      /* cut short or damaged: try the one before */
    }
  }
  return undefined;
}

/** Keeps a snapshot in node_modules in place of the ones there. */
export function keepSnapshot(root: string, day: string, text: string): LoadedHubSnapshot {
  const snapshot = parseSnapshot(text);
  const dir = join(root, HUB_CACHE_DIR);
  const file = join(dir, hubAsset(day));
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
  for (const name of readdirSync(dir)) if (assetDay(name) && assetDay(name)! < day) rmSync(join(dir, name), { force: true });
  return { snapshot, day, file };
}

/** The newest snapshot there is, see the top of this file. */
export async function loadHubSnapshot(
  root = process.cwd(),
  opts: { warn?: (msg: string) => void } = {},
): Promise<LoadedHubSnapshot | undefined> {
  const warn = opts.warn ?? ((m: string) => console.warn(m));
  const kept = readKept(root);
  if (process.env.ALTSTRUMENT_SKIP_REMOTE) return kept;
  const otherwise = kept ? `using the copy from ${kept.day}` : 'there is no copy to use';
  try {
    for (let ago = 0; ago <= LOOK_BACK_DAYS; ago++) {
      const day = utcDay(ago);
      if (kept && kept.day >= day) return kept;
      const url = `https://github.com/${HUB_REPO}/releases/download/${HUB_TAG}/${hubAsset(day)}`;
      const res = await downloadAsset(url);
      if (res.buf) return keepSnapshot(root, day, res.buf.toString('utf8'));
      if (res.status !== 404) throw new Error(`${url}: HTTP ${res.status}`);
    }
    warn(`no snapshot from the last ${LOOK_BACK_DAYS} days on the "${HUB_TAG}" release (is firmware-hub.yml failing?); ${otherwise}`);
  } catch (e) {
    warn(`${(e as Error).message}; ${otherwise}`);
  }
  return kept;
}
