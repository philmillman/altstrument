/** Output for check results: for people, for agents and scripts, and for CI. */
import { styleText } from 'node:util';
import type { Severity } from './diagnostics.js';
import { schemaVersion, type ValidationResult } from './validate.js';

export type ReportFormat = 'pretty' | 'json' | 'github';
export const REPORT_FORMATS: ReportFormat[] = ['pretty', 'json', 'github'];

type Style = Parameters<typeof styleText>[0];
export const paint = (style: Style, text: string) => styleText(style, text);

const LABELS: Record<Severity, string> = {
  error: paint('red', 'error  '),
  warning: paint('yellow', 'warning'),
  info: paint('cyan', 'info   '),
};

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 || word === 'info' ? '' : 's'}`;
}

export function counts(result: ValidationResult): Record<Severity, number> {
  const totals: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of result.diagnostics) totals[diagnostic.severity]++;
  return totals;
}

function tally(result: ValidationResult, levels: Severity[]): string {
  const totals = counts(result);
  return levels
    .filter((level) => totals[level] > 0)
    .map((level) => plural(totals[level], level))
    .join(', ');
}

/** `info v1, x-altstrument v1`: the schemas the file was checked against. */
function checkedAgainst(result: ValidationResult): string {
  const extensions = result.extensions
    .filter((extension) => extension.status === 'checked')
    .map((extension) => `${extension.namespace} ${schemaVersion(extension.schema ?? '')}`);
  return [`info ${result.schemaVersion}`, ...extensions].join(', ');
}

function pretty(results: ValidationResult[]): string {
  const lines: string[] = [];
  for (const result of results) {
    if (result.diagnostics.length) {
      lines.push(paint('underline', result.file));
      const where = result.diagnostics.map((d) => (d.line ? `${d.line}:${d.col ?? 1}` : ''));
      const width = Math.max(...where.map((w) => w.length));
      result.diagnostics.forEach((d, i) => {
        const subject = d.path ? `${paint('bold', d.path)}: ` : '';
        const source = d.source === 'core' ? '' : paint('dim', `  [${d.source}]`);
        lines.push(`  ${paint('dim', where[i]!.padStart(width))}  ${LABELS[d.severity]}  ${subject}${d.message}${source}`);
      });
      lines.push('');
    }

    const what = result.kind === 'index' ? ' (monorepo index)' : '';
    if (result.valid) {
      const rest = tally(result, ['warning', 'info']);
      lines.push(`${paint('green', '✔')} ${result.file}${what} is valid (${checkedAgainst(result)})${rest ? `, with ${rest}` : ''}`);
    } else {
      lines.push(`${paint('red', '✖')} ${result.file}${what}: ${tally(result, ['error', 'warning', 'info'])} (checked against ${checkedAgainst(result)})`);
    }
  }
  if (results.some((result) => result.diagnostics.some((d) => d.fixable))) {
    lines.push(paint('dim', '\n`ifw fix` can make some of these changes for you.'));
  }
  return lines.join('\n');
}

function json(results: ValidationResult[]): string {
  return JSON.stringify({ valid: results.every((result) => result.valid), files: results }, null, 2);
}

/** GitHub Actions workflow commands, so findings show as annotations on the PR. */
function github(results: ValidationResult[]): string {
  const escape = (text: string) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const commands: Record<Severity, string> = { error: 'error', warning: 'warning', info: 'notice' };
  const lines: string[] = [];
  for (const result of results) {
    for (const d of result.diagnostics) {
      const location = [`file=${result.file}`, d.line ? `line=${d.line}` : '', d.col ? `col=${d.col}` : '']
        .filter(Boolean)
        .join(',');
      const subject = d.path ? `${d.path}: ` : '';
      lines.push(`::${commands[d.severity]} ${location},title=ifw (${d.source})::${escape(subject + d.message)}`);
    }
  }
  return lines.join('\n');
}

export function report(results: ValidationResult[], format: ReportFormat): string {
  if (format === 'json') return json(results);
  if (format === 'github') return [github(results), pretty(results)].filter(Boolean).join('\n');
  return pretty(results);
}
