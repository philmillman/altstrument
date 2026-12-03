/**
 * altstrument's checks on its own profile (spec sections 4.1, 5.2 and 7).
 *
 * altstrument has no control profiles published yet, so control ids in
 * `interface` are not checked against a device; only references inside the
 * block are.
 */
import { latestTag } from '../lib/git.js';
import { at, isMap, type Diagnostic } from '../lib/diagnostics.js';
import type { PluginCheckContext } from './index.js';

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function altstrumentChecks({ doc, data, block, namespace, local }: PluginCheckContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  const base = `/${namespace}`;

  if (Number.isInteger(block.featured_video)) {
    const item = list(data.media)[block.featured_video as number];
    if (!isMap(item)) {
      out.push(at(doc, 'error', `${base}/featured_video`, `points at \`media[${String(block.featured_video)}]\`, which does not exist`, namespace));
    } else if (item.type !== 'video') {
      out.push(at(doc, 'error', `${base}/featured_video`, `points at \`media[${String(block.featured_video)}]\`, which is not a video`, namespace));
    }
  }

  const released = data.version !== undefined || list(data.artifacts).length > 0 || Boolean(local && doc.dir && latestTag(doc.dir));
  if (block.maturity === 'stable' && !released) {
    out.push(at(doc, 'warning', `${base}/maturity`, 'is `stable`, but there is no release: no `version`, no `artifacts` and no tag in the repository', namespace));
  }

  const face = block.interface;
  if (isMap(face)) {
    const modes = new Set(list(face.modes).map((mode) => (isMap(mode) ? mode.id : undefined)));
    for (const group of ['controls', 'gestures', 'leds']) {
      list(face[group]).forEach((item, index) => {
        if (isMap(item) && typeof item.when === 'string' && !modes.has(item.when)) {
          out.push(at(doc, 'error', `${base}/interface/${group}/${index}/when`, `\`${item.when}\` is not the id of a mode in \`interface.modes\``, namespace));
        }
      });
    }
    out.push(at(doc, 'info', `${base}/interface`, 'control ids were not checked against the device: altstrument has not published control profiles yet', namespace));
  }
  return out;
}
