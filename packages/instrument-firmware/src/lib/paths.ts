import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Package root. This file sits at src/lib/ under tsx and dist/lib/ once built,
 * so two levels up is the package root either way.
 */
export const PKG_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const SCHEMAS_DIR = `${PKG_ROOT}schemas/`;
export const PLUGINS_DIR = `${PKG_ROOT}plugins/`;
export const SKILLS_DIR = `${PKG_ROOT}skills/`;
export const GUIDE_FILE = `${PKG_ROOT}guide/author-guide.md`;

/** The GitHub topic crawlers search for (spec section 6.3). */
export const DISCOVERY_TOPIC = 'instrument-firmware';

export const VERSION: string = (
  JSON.parse(readFileSync(`${PKG_ROOT}package.json`, 'utf8')) as { version: string }
).version;
