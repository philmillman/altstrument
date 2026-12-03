import { readFileSync } from 'node:fs';
import { defineCommand } from 'citty';
import { GUIDE_FILE } from '../lib/paths.js';

export default defineCommand({
  meta: { name: 'guide', description: 'Print the author guide: how to write an info.yaml, and the facts-only rule.' },
  run() {
    console.log(readFileSync(GUIDE_FILE, 'utf8').trimEnd());
  },
});
