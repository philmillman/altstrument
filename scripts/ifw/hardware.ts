/**
 * Gets the newest ifw hardware lists with ifw's own command, `ifw hardware update`,
 * into the folder src/lib/registry.ts reads them from. Run by `pnpm validate`, and so
 * by `pnpm build`.
 *
 * It never fails the run. Offline, or when GitHub refuses, the site uses the newest copy
 * it has: the last download, or the one in the `instrument-firmware` package.
 */
import { spawnSync } from 'node:child_process';
import { IFW_HOME } from '../../src/lib/registry';

/** True when the lists are known to be the newest this ifw can read. */
export function updateHardwareLists(): boolean {
  if (process.env.ALTSTRUMENT_SKIP_REMOTE) {
    console.log('ifw hardware lists not updated: ALTSTRUMENT_SKIP_REMOTE set');
    return false;
  }
  const { status, error, stdout, stderr } = spawnSync('node_modules/.bin/ifw', ['hardware', 'update'], {
    env: { ...process.env, IFW_HOME },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (status === 0) {
    console.log(stdout.trim());
    return true;
  }
  console.warn(`ifw hardware lists not updated, using the newest copy here: ${(stderr || error?.message || 'ifw stopped').trim()}`);
  return false;
}
