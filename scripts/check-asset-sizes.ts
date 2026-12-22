/**
 * Fails the build when a file in dist/ is over Cloudflare's 25 MiB limit for
 * Workers static assets, and warns from 20 MiB. `wrangler deploy` refuses the
 * whole deploy over one such file, and CI doesn't deploy, so check it here.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MIB = 1024 * 1024;
const LIMIT = 25 * MIB;
const WARN = 20 * MIB;

let failed = false;
let largest = { file: '', size: 0 };
for (const entry of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const file = join(entry.parentPath, entry.name);
  const { size } = statSync(file);
  if (size > largest.size) largest = { file, size };
  if (size < WARN) continue;
  const over = size >= LIMIT;
  failed ||= over;
  console.error(`${over ? 'x' : '!'} ${file}: ${(size / MIB).toFixed(1)} MiB; Cloudflare's limit is 25 MiB per file`);
}
if (failed) process.exit(1);
console.log(`Asset sizes OK: largest is ${largest.file} at ${(largest.size / MIB).toFixed(1)} MiB.`);
