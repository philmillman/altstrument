/**
 * Checks a plugin adds for its own block, beyond what its JSON Schema says.
 * Keyed by plugin name (plugins/<name>/plugin.json).
 */
import type { InfoDocument } from '../lib/document.js';
import type { Diagnostic, FieldMap } from '../lib/diagnostics.js';
import { altstrumentChecks } from './altstrument.js';

export interface PluginCheckContext {
  doc: InfoDocument;
  /** The whole file. */
  data: FieldMap;
  /** The plugin's own `x-<site>` block. */
  block: FieldMap;
  namespace: string;
  /** True when the repository around the file may be looked at. */
  local: boolean;
}

export type PluginCheck = (context: PluginCheckContext) => Diagnostic[];

export const PLUGIN_CHECKS: Record<string, PluginCheck> = {
  altstrument: altstrumentChecks,
};
