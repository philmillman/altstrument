import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { defineCommand } from 'citty';
import { fail } from '../lib/args.js';
import { INFO_FILENAMES, findInfoFile, loadInfo } from '../lib/document.js';
import { fixText } from '../lib/fix.js';
import { paint, report } from '../lib/report.js';
import { validateDocument } from '../lib/validate.js';

export default defineCommand({
  meta: {
    name: 'fix',
    description: 'Make the changes that have one right answer: pin an id, quote versions, respell keys, sort features and tags.',
  },
  args: {
    files: {
      type: 'positional',
      required: false,
      description: `Files to fix. Default: ${INFO_FILENAMES.join(', ')} in the current directory.`,
    },
    'dry-run': { type: 'boolean', description: 'List the changes and write nothing.' },
    offline: { type: 'boolean', description: 'Do not ask the forge for the repository id; mint an id instead of computing it.' },
  },
  async run({ args }) {
    let files = [...new Set(args._.map(String))];
    if (files.length === 0) {
      const found = findInfoFile(process.cwd());
      if (!found) return fail(`no ${INFO_FILENAMES.join(', ')} here. Run \`ifw init\` to create one, or name a file.`);
      files = [relative(process.cwd(), found)];
    }
    const missing = files.filter((file) => !existsSync(file));
    if (missing.length) return fail(`file not found: ${missing.join(', ')}`);

    const offline = Boolean(args.offline) || process.env.IFW_OFFLINE === '1';
    const dryRun = Boolean(args['dry-run']);
    for (const file of files) {
      const text = await readFile(file, 'utf8');
      const result = await fixText(file, text, { dir: dirname(resolve(file)), offline });
      if (result.problem) {
        fail(`${file} was not changed: ${result.problem}`);
        continue;
      }
      if (result.changes.length === 0) {
        console.log(`${paint('green', '✔')} ${file}: nothing to fix`);
      } else {
        console.log(`${paint('bold', file)}${dryRun ? paint('dim', '  (dry run, not written)') : ''}`);
        for (const change of result.changes) console.log(`  ${paint('green', '+')} ${change}`);
        if (!dryRun) await writeFile(file, result.text);
      }
      if (dryRun) continue;
      const checked = await validateDocument(await loadInfo(file));
      console.log(`\n${report([checked], 'pretty')}\n`);
      if (!checked.valid) process.exitCode = 1;
    }
  },
});
