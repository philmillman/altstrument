import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { parseInfo } from '../src/lib/document.js';
import { validateDocument, type ValidateOptions, type ValidationResult } from '../src/lib/validate.js';

export const PKG = fileURLToPath(new URL('../', import.meta.url));
export const EXAMPLES = `${PKG}examples/`;
export const FIRMWARE_EXAMPLE = `${EXAMPLES}firmware/info.yaml`;
export const TOOL_EXAMPLE = `${EXAMPLES}tool/info.yaml`;
export const MONOREPO_EXAMPLE = `${EXAMPLES}monorepo/info.yaml`;
export const INVALID_EXAMPLE = `${EXAMPLES}invalid/info.yaml`;

export const CORE_URL = 'https://instrument-firmware.example/info/v1.json';
export const ALTSTRUMENT_URL = 'https://altstrument.org/schema/x-altstrument/v1.json';
export const RACKEARS_URL = 'https://rackears.example/schema/x-rackears/v1.json';

/** The smallest entry that has no errors and no warnings (only infos). */
export function minimal(): Record<string, any> {
  return {
    schema: CORE_URL,
    name: 'Test Project',
    kind: 'firmware',
    summary: 'Adds a test oscillator to the device.',
    authors: [{ name: 'Jane Doe' }],
    license: 'MIT',
    targets: ['korg-nts-1'],
  };
}

/** Validate data as if it were a file that did not come from disk (no repository checks). */
export function check(data: unknown, options: ValidateOptions = {}, file = 'info.yaml'): Promise<ValidationResult> {
  const text = file.endsWith('.json') ? JSON.stringify(data, null, 2) : stringify(data);
  return validateDocument(parseInfo(file, text), options);
}

export function checkText(text: string, file = 'info.yaml', options: ValidateOptions = {}): Promise<ValidationResult> {
  return validateDocument(parseInfo(file, text), options);
}

export const errors = (r: ValidationResult) => r.diagnostics.filter((d) => d.severity === 'error');
export const warnings = (r: ValidationResult) => r.diagnostics.filter((d) => d.severity === 'warning');
export const infos = (r: ValidationResult) => r.diagnostics.filter((d) => d.severity === 'info');

export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  // The real path: git reports real paths, and macOS tmpdir() is a symlink.
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'ifw-test-')));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export interface CliResult {
  status: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs the CLI in a child process. `IFW_OFFLINE` keeps `init` and `fix` from
 * asking a forge for a repository id, and stdin is closed so nothing can
 * prompt or confirm.
 */
export function cli(args: string[], cwd = PKG): CliResult {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', IFW_OFFLINE: '1' };
  delete env.FORCE_COLOR;
  delete env.IFW_GITHUB_REPO;
  const r = spawnSync(process.execPath, [`${PKG}node_modules/tsx/dist/cli.mjs`, `${PKG}src/cli.ts`, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

function git(cwd: string, args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
}

export interface TempRepoOptions {
  /** Remote URL for `origin`. Nothing is ever fetched from it. */
  remote?: string;
  /** Pretend HEAD is on the remote's main branch, with no network. */
  pushed?: boolean;
  /** Files to write before the commit, by relative path. */
  files?: Record<string, string>;
  /** Tag the commit. */
  tag?: string;
  /** Commit the files (default true). */
  commit?: boolean;
}

/** A throwaway git repository in `dir`. Remote state is faked locally. */
export async function makeRepo(dir: string, options: TempRepoOptions = {}): Promise<void> {
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.name', 'Test User']);
  git(dir, ['config', 'user.email', 'test@example.invalid']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  for (const [name, content] of Object.entries(options.files ?? {})) {
    const path = join(dir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  if (options.commit !== false) {
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '--allow-empty', '-m', 'initial']);
    if (options.tag) git(dir, ['tag', options.tag]);
  }
  if (options.remote) git(dir, ['remote', 'add', 'origin', options.remote]);
  if (options.pushed && options.commit !== false) git(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
}
