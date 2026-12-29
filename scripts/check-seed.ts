/**
 * Checks the built seed files (dist/seed/*.json, from src/pages/seed/[id].json.ts):
 *   - no forbidden key at any depth (altstrument's judgments, author attestations, id/schema/x-)
 *   - every `hosts` / `works_with` value is a registry id (the canonical slug)
 *   - `fields` validates against the core info.yaml JSON schema
 *   - the file is named after an entry id and the seed has the {site, url, fields, references} shape
 * Prints counts, and the collisions (one repo listed per device) that were merged into one seed.
 *
 *   SITE_URL=https://altstrument.org pnpm build && npx tsx scripts/check-seed.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { FORBIDDEN_SEED_KEYS, buildSeeds, type SeedEntry } from '../src/lib/seed';
import { loadRegistry, resolveRegistryRef } from '../src/lib/registry';

const DIR = fileURLToPath(new URL('../dist/seed/', import.meta.url));
if (!existsSync(DIR)) {
  console.error('dist/seed/ not found: run `SITE_URL=https://altstrument.org pnpm build` first');
  process.exit(1);
}

// ajv is a dependency of instrument-firmware, not of this site: load it from there.
const req = createRequire(import.meta.resolve('instrument-firmware/core'));
const { Ajv2020 } = req('ajv/dist/2020.js');
const addFormats = req('ajv-formats');
const ajv = new Ajv2020({ strict: false, allErrors: true });
(addFormats.default ?? addFormats)(ajv);
const core = JSON.parse(
  readFileSync(fileURLToPath(new URL('../schemas/info/v1.json', import.meta.resolve('instrument-firmware/core'))), 'utf8'),
) as { $id: string };
const validate = ajv.compile(core);

const registry = loadRegistry();
const forbidden = new Set<string>(FORBIDDEN_SEED_KEYS);
const ENT_ID = /^ent_[0-9A-HJKMNP-TV-Z]{26}$/;
const errors: string[] = [];
const fail = (file: string, msg: string) => errors.push(`${file}: ${msg}`);

/** Every key at every depth, as a path. */
function* keys(value: unknown, path = ''): Generator<[string, string]> {
  if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) yield* keys(v, `${path}[${i}]`);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      yield [k, `${path}.${k}`];
      yield* keys(v, `${path}.${k}`);
    }
  }
}

const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
let noHosts = 0;
for (const file of files) {
  const id = file.slice(0, -'.json'.length);
  if (!ENT_ID.test(id)) fail(file, 'file name is not an ent_ id');
  let seed: any;
  try {
    seed = JSON.parse(readFileSync(DIR + file, 'utf8'));
  } catch (e) {
    fail(file, `not JSON: ${(e as Error).message}`);
    continue;
  }
  if (Object.keys(seed).sort().join() !== 'fields,references,site,url') fail(file, `top-level keys are ${Object.keys(seed).join(',')}`);
  if (seed.site !== 'altstrument') fail(file, `site is "${seed.site}"`);
  if (typeof seed.url !== 'string' || !/^https:\/\/altstrument\.org\/firmware\/[^/]+\/[^/]+$/.test(seed.url)) fail(file, `url is "${seed.url}"`);
  if (typeof seed.references?.description !== 'string' || !seed.references.description) fail(file, 'references.description missing');
  if (Object.keys(seed.references ?? {}).join() !== 'description') fail(file, 'references holds more than description');

  for (const [k, path] of keys(seed)) {
    if (forbidden.has(k) || k.startsWith('x-')) fail(file, `forbidden key ${path}`);
  }
  const f = seed.fields ?? {};
  for (const h of f.hosts ?? []) {
    if (typeof h !== 'string' || resolveRegistryRef(registry, h) !== h) fail(file, `hosts "${JSON.stringify(h)}" is not a registry id`);
  }
  for (const w of f.works_with ?? []) {
    if (typeof w?.device !== 'string' || resolveRegistryRef(registry, w.device) !== w.device) fail(file, `works_with "${JSON.stringify(w)}" is not a registry id`);
  }
  if (!f.hosts && !f.works_with) noHosts++;
  if (!validate({ schema: core.$id, ...f })) {
    for (const e of validate.errors ?? []) fail(file, `fields${e.instancePath} ${e.message}`);
  }
}

// Collisions come from the same mapping the build used, rerun on the catalog.
async function collisions() {
  // Astro's content layer is not available outside a build, so read the YAML directly.
  const { parse } = await import('yaml');
  const { readdirSync: ls, readFileSync: rd } = await import('node:fs');
  const root = fileURLToPath(new URL('../src/content/firmwares/', import.meta.url));
  const entries: SeedEntry[] = [];
  for (const dev of ls(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of ls(root + dev.name).filter((n) => n.endsWith('.yaml'))) {
      const data = parse(rd(`${root}${dev.name}/${f}`, 'utf8'));
      if (!data?.source) continue;
      entries.push({
        id: `${dev.name}/${f.slice(0, -5)}`,
        url: `/firmware/${dev.name}/${f.slice(0, -5)}`,
        data: { also_devices: [], runs_on: [], kind: 'firmware', community: [], ...data, device: { id: dev.name } },
      });
    }
  }
  return buildSeeds(entries, 'https://altstrument.org/');
}

const set = await collisions();
const merged = set.collisions;
console.log(`seeds written: ${files.length}`);
console.log(`seeds with no hosts or works_with (no registry mapping): ${noHosts}`);
console.log(`collisions merged into one seed (before stale filtering): ${merged.length}`);
for (const c of merged) console.log(`  ${c.id}: ${c.entries.join(', ')}`);
console.log(`ambiguous ids, no seed served (different projects share one repo folder): ${set.ambiguous.length}`);
for (const c of set.ambiguous) console.log(`  ${c.id}: ${c.entries.join(', ')}`);

if (errors.length) {
  console.error(`\n${errors.length} problem(s):`);
  for (const e of errors.slice(0, 50)) console.error(`  ${e}`);
  process.exit(1);
}
console.log('seed check passed');
