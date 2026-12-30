/**
 * The shared daily snapshot of The Firmware Hub's list (see src/lib/firmware-hub-snapshot.ts).
 *
 *   pnpm hub:snapshot              download the newest snapshot if needed and print its path
 *   pnpm hub:publish [--dry-run]   make today's and upload it to the `firmware-hub` release
 *
 * hub:publish is the only thing in this project that requests thefirmwarehub.com/catalog.json,
 * and only when today's (UTC) snapshot is neither on the release nor in node_modules. The
 * daily workflow runs it; run it by hand only when that failed. `--dry-run` leaves the
 * snapshot in node_modules, where builds here use it, and uploads nothing.
 *
 * With the list go the answers its entries need, so that builds don't ask for them either:
 * which GitHub repo each `owner/repo` is today, and YouTube's title for each video. When one
 * can't be had, the previous snapshot's answer is kept.
 *
 * Uses the `gh` CLI with its own auth (GH_TOKEN in Actions).
 */
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { excludedBy } from '../src/lib/exclusions';
import {
  assetDay,
  HUB_REPO,
  HUB_TAG,
  hubAsset,
  keepSnapshot,
  loadHubSnapshot,
  utcDay,
  type HubSnapshot,
  type LoadedHubSnapshot,
} from '../src/lib/firmware-hub-snapshot';
import { youtubeId } from '../src/lib/media';
import { politeFetch } from '../src/lib/polite-fetch';
import { toRow } from '../src/loaders/firmware-hub';
import { checkDemo } from '../src/loaders/workshop-computer';
import { githubRepoIds } from './lib/github';

const CATALOG_URL = 'https://thefirmwarehub.com/catalog.json';
const ROOT = process.cwd();
/** Assets older than this are deleted after an upload. */
const KEEP_DAYS = 30;

const NOTES = `Daily copies of [The Firmware Hub](https://thefirmwarehub.com)'s firmware list, so that altstrument's builds don't each request it.

Firmware list: The Firmware Hub – https://thefirmwarehub.com, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed here: the \`stock\` section and repositories on altstrument's exclusion list are left out, and GitHub repository ids and YouTube video titles are added. The texts and pictures belong to each firmware's maker, whose repository is named with it, and are not covered by that license.

For current data, use The Firmware Hub itself.`;

const run = (args: string[]) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

interface Asset {
  id: number;
  name: string;
}

/** The release's assets, or undefined when there is no release yet. Other failures throw. */
function listAssets(): Asset[] | undefined {
  let release: string;
  try {
    release = run(['api', `repos/${HUB_REPO}/releases/tags/${HUB_TAG}`]);
  } catch (e) {
    if (/HTTP 404/.test(String((e as { stderr?: string }).stderr))) return undefined;
    throw e;
  }
  const { id } = JSON.parse(release) as { id: number };
  return (JSON.parse(run(['api', '--paginate', '--slurp', `repos/${HUB_REPO}/releases/${id}/assets?per_page=100`])) as Asset[][]).flat();
}

/** Reads the Hub's list and looks up what its entries need. */
async function makeSnapshot(previous: HubSnapshot | undefined): Promise<HubSnapshot> {
  const res = await politeFetch(CATALOG_URL, { headers: { Accept: 'application/json' }, timeoutMs: 60_000 });
  if (!res.ok) throw new Error(`${CATALOG_URL}: HTTP ${res.status}`);
  const { stock: _stock, ...catalog } = (await res.json()) as HubSnapshot['catalog'];
  if (!Array.isArray(catalog.firmwares)) throw new Error(`${CATALOG_URL}: no firmwares in the response`);
  catalog.firmwares = catalog.firmwares.filter((f) => {
    const repo = (f as { repo?: unknown } | null)?.repo;
    return typeof repo !== 'string' || !excludedBy(`https://github.com/${repo}`);
  });
  const rows = catalog.firmwares.flatMap((f) => toRow(f) ?? []);
  // Publishing a broken list would take the Hub's fields off the site; the last good one stays instead.
  if (rows.length < catalog.firmwares.length / 2 || !rows.length) {
    throw new Error(`${CATALOG_URL}: only ${rows.length} of ${catalog.firmwares.length} items are usable; has the format changed?`);
  }

  const repos: HubSnapshot['repos'] = {};
  for (const [repo, now] of await githubRepoIds([...new Set(rows.map((r) => r.repo))])) {
    if (typeof now !== 'string') repos[repo] = { id: now.repoId, name: now.nameWithOwner };
    else if (/not found|could not resolve/i.test(now)) repos[repo] = { gone: true };
    else {
      console.warn(`${repo}: ${now}`);
      if (previous?.repos[repo]) repos[repo] = previous.repos[repo];
    }
  }

  const demos: HubSnapshot['demos'] = {};
  for (const url of new Set(rows.flatMap((r) => (r.video && youtubeId(r.video) ? [r.video] : [])))) {
    const demo = await checkDemo(url);
    const before = previous?.demos[url];
    // No title means YouTube could not be asked, not that the video is gone.
    const kept = demo?.ok && !demo.title && before ? before : demo;
    if (kept) demos[url] = kept;
  }
  return { fetchedAt: new Date().toISOString(), source: CATALOG_URL, license: 'CC-BY-4.0', catalog, repos, demos };
}

async function publish(dryRun: boolean) {
  const day = utcDay();
  const assets = listAssets();
  if (assets?.some((a) => a.name === hubAsset(day))) {
    console.log(`${hubAsset(day)} is already on the "${HUB_TAG}" release; The Firmware Hub was not read again`);
    return;
  }
  let made: LoadedHubSnapshot | undefined = await loadHubSnapshot(ROOT, { warn: () => {} });
  if (made?.day !== day) made = keepSnapshot(ROOT, day, JSON.stringify(await makeSnapshot(made?.snapshot)));
  const { catalog, repos, demos } = made.snapshot;
  const gone = Object.values(repos).filter((r) => 'gone' in r).length;
  console.log(`${hubAsset(day)}: ${catalog.firmwares.length} firmwares, ${Object.keys(repos).length} repos (${gone} gone), ${Object.keys(demos).length} videos`);
  if (dryRun) {
    console.log(`Not uploaded: ${made.file}`);
    return;
  }

  if (!assets) run(['release', 'create', HUB_TAG, '--repo', HUB_REPO, '--title', 'Firmware Hub snapshots', '--notes', NOTES, '--latest=false']);
  run(['release', 'upload', HUB_TAG, made.file, '--repo', HUB_REPO]);
  console.log(`Uploaded it to the "${HUB_TAG}" release`);

  const oldest = utcDay(KEEP_DAYS);
  for (const a of assets ?? []) {
    const assetFrom = assetDay(a.name);
    if (!assetFrom || assetFrom >= oldest) continue;
    run(['api', '-X', 'DELETE', `repos/${HUB_REPO}/releases/assets/${a.id}`]);
    console.log(`Deleted ${a.name}`);
  }
}

const { positionals, values } = parseArgs({ allowPositionals: true, options: { 'dry-run': { type: 'boolean', default: false } } });
try {
  if (positionals[0] === 'publish') await publish(values['dry-run']);
  else if (positionals[0] === 'snapshot') {
    const loaded = await loadHubSnapshot(ROOT);
    if (!loaded) throw new Error('No Firmware Hub snapshot to be had');
    console.log(loaded.file);
  } else {
    console.error('Usage: tsx scripts/firmware-hub.ts (snapshot | publish [--dry-run])');
    process.exitCode = 2;
  }
} catch (e) {
  console.error((e as { stderr?: string }).stderr || (e as Error).message);
  process.exitCode = 1;
}
