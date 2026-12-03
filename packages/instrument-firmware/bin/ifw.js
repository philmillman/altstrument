#!/usr/bin/env node
import('../dist/cli.js').catch((error) => {
  if (error?.code === 'ERR_MODULE_NOT_FOUND') {
    console.error('ifw is not built yet. Run `pnpm --filter instrument-firmware build`, or use `pnpm ifw` from the repo root.');
  } else {
    console.error(error);
  }
  process.exit(1);
});
