/** Small read-only git helpers. Every function returns undefined outside a repo. */
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

export function git(cwd: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

export function repoRoot(cwd: string): string | undefined {
  return git(cwd, ['rev-parse', '--show-toplevel']);
}

/**
 * `path` relative to the repository root, with forward slashes; `.` for the
 * root itself. Git reports the root with symlinks resolved, so the path is
 * resolved the same way before the two are compared. Undefined outside a repo.
 */
export function pathInRepo(path: string): string | undefined {
  const real = existsSync(path) ? realpathSync(path) : resolve(path);
  const cwd = existsSync(real) && statSync(real).isDirectory() ? real : dirname(real);
  const root = repoRoot(cwd);
  if (!root) return undefined;
  return relative(realpathSync(root), real).replace(/\\/g, '/') || '.';
}

/** `git@github.com:owner/repo.git` and friends -> `https://github.com/owner/repo`. */
export function normalizeRemote(url: string): string {
  const scp = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(url);
  if (scp) return `https://${scp[1]}/${scp[2]}`;
  return url.replace(/\.git\/?$/, '').replace(/\/$/, '');
}

/** The `origin` remote as an https URL. */
export function remoteUrl(cwd: string): string | undefined {
  const url = git(cwd, ['remote', 'get-url', 'origin']);
  return url ? normalizeRemote(url) : undefined;
}

export function headSha(cwd: string): string | undefined {
  return git(cwd, ['rev-parse', 'HEAD']);
}

export function currentBranch(cwd: string): string | undefined {
  const branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return branch && branch !== 'HEAD' ? branch : undefined;
}

export function userName(cwd: string): string | undefined {
  return git(cwd, ['config', 'user.name']) || undefined;
}

/** The most recent tag reachable from HEAD, with the date of the commit it points at. */
export function latestTag(cwd: string): { tag: string; date?: string } | undefined {
  const tag = git(cwd, ['describe', '--tags', '--abbrev=0']);
  if (!tag) return undefined;
  const date = git(cwd, ['log', '-1', '--format=%cs', tag]);
  return { tag, date: date || undefined };
}

export type FileState = 'no-repo' | 'untracked' | 'modified' | 'committed';

/** Whether `file` is committed as it is on disk. */
export function fileState(cwd: string, file: string): FileState {
  if (!repoRoot(cwd)) return 'no-repo';
  const status = git(cwd, ['status', '--porcelain', '--', file]);
  if (status === undefined) return 'no-repo';
  if (status === '') return git(cwd, ['ls-files', '--', file]) ? 'committed' : 'untracked';
  return status.startsWith('??') ? 'untracked' : 'modified';
}

/** True when HEAD is on a remote branch; undefined when that cannot be told. */
export function headIsPushed(cwd: string): boolean | undefined {
  const branches = git(cwd, ['branch', '-r', '--contains', 'HEAD']);
  return branches === undefined ? undefined : branches.length > 0;
}
