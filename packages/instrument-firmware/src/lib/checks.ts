/**
 * Core rules that a JSON Schema cannot express: rules across fields, rules
 * against the vocabulary, and rules about the repository around the file.
 *
 * Still not checked here, because the data does not exist yet or needs the
 * network: resolving `targets` against the shared device list, verifying a
 * `sha256` against a download, and looking up `release_asset` patterns.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { InfoDocument } from './document.js';
import { latestTag } from './git.js';
import { locateRepo } from './identity.js';
import { canonicalFeature, findEvaluative } from './vocabulary.js';
import { at, isMap, type Diagnostic, type FieldMap } from './diagnostics.js';

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const bareVersion = (value: string): string => value.trim().replace(/^v(?=\d)/i, '');

export function coreChecks(doc: InfoDocument, data: FieldMap, local: boolean): Diagnostic[] {
  const out: Diagnostic[] = [];
  const dir = local ? doc.dir : undefined;
  const location = dir ? locateRepo(dir) : undefined;

  // ---- identity ----
  if (data.id === undefined) {
    if (location?.forge) {
      out.push(at(doc, 'info', '', 'no `id`: consumers will compute one from this repository. `ifw fix` pins it, so it survives a move', 'core', { fixable: true }));
    } else if (location?.remote) {
      out.push(
        at(doc, 'error', '', `\`id\` is required, because ${new URL(location.remote).hostname} is not a forge consumers can compute one from. \`ifw fix\` mints one`, 'core', {
          fixable: true,
        }),
      );
    } else if (location) {
      out.push(at(doc, 'warning', '', 'no `id`, and no forge remote to compute one from. `ifw fix` mints one', 'core', { fixable: true }));
    } else {
      out.push(at(doc, 'info', '', 'no `id`: `ifw fix` pins one', 'core', { fixable: true }));
    }
  }

  // ---- lifecycle ----
  if (data.superseded_by !== undefined && data.deprecated !== true) {
    out.push(at(doc, 'warning', '/superseded_by', 'only means something with `deprecated: true`', 'core'));
  }

  // ---- prose and tags: descriptive only ----
  if (typeof data.summary === 'string') {
    const words = findEvaluative(data.summary);
    if (words.length) {
      out.push(
        at(doc, 'warning', '/summary', `reads as a judgment (${words.map((word) => `\`${word}\``).join(', ')}). Say what it does instead; sites form their own view of quality`, 'core'),
      );
    }
  }
  list(data.tags).forEach((tag, index) => {
    if (typeof tag !== 'string') return;
    const term = canonicalFeature(tag);
    if (term) {
      const which = term === tag ? 'is a `features` term' : `is another spelling of the \`features\` term \`${term}\``;
      out.push(at(doc, 'warning', `/tags/${index}`, `\`${tag}\` ${which}; list it under \`features\``, 'core', { fixable: true }));
    } else if (findEvaluative(tag).length) {
      out.push(at(doc, 'warning', `/tags/${index}`, `\`${tag}\` is a judgment, not a description; tags say what it has or does`, 'core'));
    }
  });

  // ---- artifacts and media ----
  const artifacts = list(data.artifacts);
  artifacts.forEach((artifact, index) => {
    if (!isMap(artifact)) return;
    if (dir && typeof artifact.file === 'string' && !existsSync(resolve(dir, artifact.file))) {
      out.push(at(doc, 'error', `/artifacts/${index}/file`, `no file at \`${artifact.file}\` (paths are relative to this file)`, 'core'));
    }
    if (typeof artifact.release_asset === 'string' && location?.remote && location.forge?.kind !== 'github') {
      out.push(
        at(doc, 'warning', `/artifacts/${index}/release_asset`, 'release assets can only be read from GitHub for now; use `url` with a `sha256` on this host', 'core'),
      );
    }
  });
  list(data.media).forEach((item, index) => {
    if (!isMap(item)) return;
    if (dir && typeof item.file === 'string' && !existsSync(resolve(dir, item.file))) {
      out.push(at(doc, 'error', `/media/${index}/file`, `no file at \`${item.file}\` (paths are relative to this file)`, 'core'));
    }
  });
  if (artifacts.length === 0) {
    out.push(at(doc, 'info', '', 'no `artifacts`: installers cannot offer a download, and sites fall back to the release page', 'core'));
  }
  if (data.install === undefined) {
    out.push(at(doc, 'info', '', 'no `install` facts: sites cannot say what an install writes or how to recover', 'core'));
  }

  // ---- facts the repository already holds ----
  if (dir && typeof data.version === 'string') {
    const tag = latestTag(dir)?.tag;
    if (tag && bareVersion(tag) !== bareVersion(data.version)) {
      out.push(at(doc, 'warning', '/version', `is \`${data.version}\`, but the newest tag is \`${tag}\`. Leave \`version\` out to follow the newest tag`, 'core'));
    }
  }
  if (typeof data.source === 'string' && location?.remote && data.source.replace(/(\.git)?\/?$/, '') === location.remote) {
    out.push(at(doc, 'info', '/source', 'is this repository, which is already implied; `source` is only for code that lives somewhere else', 'core'));
  }

  return out;
}
