import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { defineCommand } from 'citty';
import { fail, schemasFromFlags } from '../lib/args.js';
import { at } from '../lib/diagnostics.js';
import { INFO_FILENAMES, expandProjects, findInfoFile, loadInfo } from '../lib/document.js';
import { REPORT_FORMATS, report, type ReportFormat } from '../lib/report.js';
import { validateDocument, type ValidateOptions, type ValidationResult } from '../lib/validate.js';

/**
 * Check a file, and when it is a monorepo index, the files it names. Used by
 * `check` and `publish`.
 */
export async function checkFile(file: string, options: ValidateOptions): Promise<ValidationResult[]> {
  const doc = await loadInfo(file);
  const result = await validateDocument(doc, options);
  if (result.kind !== 'index' || !doc.dir) return [result];

  const results = [result];
  const patterns = ((doc.data as { projects?: unknown }).projects ?? []) as unknown[];
  const expanded = expandProjects(doc.dir, patterns.filter((pattern): pattern is string => typeof pattern === 'string'));
  expanded.forEach(({ pattern, files }) => {
    if (files.length === 0) {
      const index = patterns.indexOf(pattern);
      result.diagnostics.push(at(doc, 'warning', `/projects/${index}`, `\`${pattern}\` matches no file`, 'core'));
    }
  });
  const seen = new Set<string>([resolve(file)]);
  for (const project of expanded.flatMap(({ files }) => files)) {
    if (seen.has(project)) continue;
    seen.add(project);
    const display = relative(process.cwd(), project) || project;
    const child = await validateDocument(await loadInfo(display), options);
    if (child.kind === 'index') {
      child.valid = false;
      child.diagnostics.push({ severity: 'error', path: 'projects', message: 'an index cannot name another index', line: 1, col: 1, source: 'core' });
    }
    results.push(child);
  }
  return results;
}

export default defineCommand({
  meta: {
    name: 'check',
    description: 'Check a metadata file against the core schema, its public extensions and the rules a schema cannot express.',
  },
  args: {
    files: {
      type: 'positional',
      required: false,
      description: `Files to check. Default: ${INFO_FILENAMES.join(', ')} in the current directory.`,
    },
    schema: {
      type: 'string',
      valueHint: 'path',
      description: 'Use this extension schema file for blocks that name its `$id`, for a site drafting one. Repeatable.',
    },
    online: { type: 'boolean', description: 'Download public extension schemas that are not bundled.' },
    strict: { type: 'boolean', description: 'Exit with 1 on warnings as well as errors.' },
    format: {
      type: 'enum',
      options: REPORT_FORMATS,
      default: 'pretty',
      description: 'Output: pretty, json (for agents and scripts) or github (workflow annotations).',
    },
  },
  async run({ args, rawArgs }) {
    let files = [...new Set(args._.map(String))];
    if (files.length === 0) {
      const found = findInfoFile(process.cwd());
      if (!found) {
        return fail(`no ${INFO_FILENAMES.join(', ')} here. Run \`ifw init\` to create one, or name a file.`);
      }
      files = [relative(process.cwd(), found)];
    }
    const missing = files.filter((file) => !existsSync(file));
    if (missing.length) return fail(`file not found: ${missing.join(', ')}`);

    let schemas;
    try {
      schemas = await schemasFromFlags(rawArgs);
    } catch (error) {
      return fail((error as Error).message);
    }

    const results: ValidationResult[] = [];
    for (const file of files) results.push(...(await checkFile(file, { schemas, online: Boolean(args.online) })));
    console.log(report(results, args.format as ReportFormat));

    const failed = results.some(
      (result) => !result.valid || (args.strict && result.diagnostics.some((d) => d.severity === 'warning')),
    );
    if (failed) process.exitCode = 1;
  },
});

