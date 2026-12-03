/** The GitHub CLI, which acts under the author's own GitHub account. */
import { execFileSync } from 'node:child_process';

export function gh(args: string[], input?: string): string {
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

export function ghReady(): 'ok' | 'missing' | 'signed-out' {
  try {
    gh(['--version']);
  } catch {
    return 'missing';
  }
  try {
    gh(['auth', 'status']);
    return 'ok';
  } catch {
    return 'signed-out';
  }
}

export const ghProblem = (ready: 'missing' | 'signed-out'): string =>
  ready === 'missing' ? 'the GitHub CLI (`gh`) is not installed' : '`gh` is not signed in (run `gh auth login`)';

export const ghError = (error: unknown): string =>
  (error as { stderr?: string }).stderr?.trim() || (error as Error).message.trim();

/** True when there is a terminal to ask a question on. */
export const canAsk = (): boolean => Boolean(process.stdin.isTTY && process.stdout.isTTY);
