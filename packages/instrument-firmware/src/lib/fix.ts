/**
 * The changes `ifw fix` makes: the ones with a single right answer. It edits
 * the YAML document in place, so comments and key order are kept.
 *
 * - keys respelled to lowercase snake_case (`License` -> `license`)
 * - `schema` added when missing
 * - an `id` pinned when missing
 * - unquoted numeric versions quoted (`1.50` stays `1.50`)
 * - `features` terms respelled to the vocabulary term, unknown ones moved to
 *   `tags`; `tags` that are vocabulary terms moved to `features`; tags
 *   normalised to kebab-case
 * - `schema` added to a block whose public schema `ifw` knows
 */
import { Scalar, isMap, isScalar, isSeq, parseDocument, type Document, type YAMLMap, type YAMLSeq } from 'yaml';
import { formatFor } from './document.js';
import { pinId } from './identity.js';
import { currentSchemaUrl, pluginForNamespace } from './plugins.js';
import { coreSchemaUrl, entryFields } from './schema.js';
import { normalizeKey } from './validate.js';
import { canonicalFeature, kebab } from './vocabulary.js';

export interface FixResult {
  /** The new file text; the same as the input when nothing changed. */
  text: string;
  changes: string[];
  /** Set when the file could not be parsed, so nothing was done. */
  problem?: string;
}

export interface FixOptions {
  /** Directory of the file, for computing the id from its repository. */
  dir?: string;
  /** Never ask a forge for the repository id; mint an id instead. */
  offline?: boolean;
}

const keyOf = (pair: { key: unknown }): string | undefined =>
  isScalar(pair.key) && typeof pair.key.value === 'string' ? pair.key.value : undefined;

const findPair = (map: YAMLMap, key: string) => map.items.find((pair) => keyOf(pair) === key);

function insertAfter(doc: Document, map: YAMLMap, after: string | undefined, key: string, value: unknown): void {
  const index = after === undefined ? -1 : map.items.findIndex((pair) => keyOf(pair) === after);
  const pair = doc.createPair(key, value);
  // A comment above the first key is the file's header; keep it at the top.
  const first = map.items[0]?.key;
  if (index === -1 && isScalar(first) && isScalar(pair.key) && first.commentBefore) {
    pair.key.commentBefore = first.commentBefore;
    pair.key.spaceBefore = first.spaceBefore;
    first.commentBefore = undefined;
    first.spaceBefore = false;
  }
  map.items.splice(index + 1, 0, pair);
}

function quoteNumber(node: unknown): string | undefined {
  if (!isScalar(node) || typeof node.value !== 'number') return undefined;
  const text = node.source ?? String(node.value);
  node.value = text;
  node.type = Scalar.QUOTE_DOUBLE;
  return text;
}

const strings = (seq: unknown): string[] =>
  isSeq(seq) ? seq.items.map((item) => (isScalar(item) ? String(item.value) : '')).filter(Boolean) : [];

/** Set a list of strings. A new key goes next to `beside`: before it, or after it. */
function setList(doc: Document, map: YAMLMap, key: string, values: string[], beside: string, where: 'before' | 'after'): void {
  const existing = findPair(map, key);
  if (values.length === 0) {
    if (existing) map.items.splice(map.items.indexOf(existing), 1);
    return;
  }
  const seq = doc.createNode(values) as YAMLSeq;
  seq.flow = isSeq(existing?.value) ? existing.value.flow : true;
  if (existing) {
    existing.value = seq;
    return;
  }
  const index = map.items.findIndex((pair) => keyOf(pair) === beside);
  if (index === -1) map.items.push(doc.createPair(key, seq));
  else map.items.splice(where === 'before' ? index : index + 1, 0, doc.createPair(key, seq));
}

function fixVocabulary(doc: Document, map: YAMLMap, changes: string[]): void {
  const features = strings(findPair(map, 'features')?.value);
  const tags = strings(findPair(map, 'tags')?.value);
  if (features.length === 0 && tags.length === 0) return;

  const nextFeatures: string[] = [];
  const nextTags: string[] = [];
  const add = (target: string[], value: string) => {
    if (value && !target.includes(value)) target.push(value);
  };

  for (const feature of features) {
    const term = canonicalFeature(feature);
    if (term) {
      if (term !== feature) changes.push(`features: \`${feature}\` -> \`${term}\``);
      add(nextFeatures, term);
    } else {
      changes.push(`moved \`${feature}\` from features to tags (it is not in the vocabulary)`);
      add(nextTags, kebab(feature));
    }
  }
  for (const tag of tags) {
    const term = canonicalFeature(tag);
    if (term) {
      changes.push(`moved \`${tag}\` from tags to features${term === tag ? '' : ` as \`${term}\``}`);
      add(nextFeatures, term);
    } else {
      const normal = kebab(tag);
      if (normal !== tag) changes.push(`tags: \`${tag}\` -> \`${normal}\``);
      add(nextTags, normal);
    }
  }

  if (nextFeatures.join('\n') !== features.join('\n')) setList(doc, map, 'features', nextFeatures, 'tags', 'before');
  if (nextTags.join('\n') !== tags.join('\n')) setList(doc, map, 'tags', nextTags, 'features', 'after');
}

export async function fixText(file: string, text: string, options: FixOptions = {}): Promise<FixResult> {
  const doc = parseDocument(text, { prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length) return { text, changes: [], problem: doc.errors[0]!.message };
  const map = doc.contents;
  if (!isMap(map)) return { text, changes: [], problem: 'the file must contain a mapping of fields at the top level' };

  const changes: string[] = [];
  const isIndex = Boolean(findPair(map, 'projects'));

  // Key spelling.
  const known = entryFields();
  for (const pair of map.items) {
    const key = keyOf(pair);
    if (key === undefined || known.includes(key) || key.startsWith('x-')) continue;
    const spelled = normalizeKey(key);
    if (known.includes(spelled) && !findPair(map, spelled)) {
      (pair.key as Scalar).value = spelled;
      changes.push(`renamed \`${key}\` to \`${spelled}\``);
    }
  }

  if (!findPair(map, 'schema')) {
    insertAfter(doc, map, undefined, 'schema', coreSchemaUrl());
    changes.push('added `schema`');
  }

  if (!isIndex) {
    if (!findPair(map, 'id')) {
      const pinned = await pinId(options.dir ?? process.cwd(), { offline: options.offline });
      insertAfter(doc, map, 'schema', 'id', pinned.id);
      changes.push(
        pinned.how === 'computed'
          ? `pinned \`id\` ${pinned.id} (computed from the repository, the same value every consumer would compute)`
          : `minted \`id\` ${pinned.id} (${pinned.reason})`,
      );
    }

    // Versions are strings.
    const version = quoteNumber(findPair(map, 'version')?.value);
    if (version !== undefined) changes.push(`quoted \`version\` ("${version}")`);
    const targets = findPair(map, 'targets')?.value;
    if (isSeq(targets)) {
      for (const target of targets.items) {
        const tested = isMap(target) ? findPair(target, 'tested')?.value : undefined;
        if (!isSeq(tested)) continue;
        for (const run of tested.items) {
          const quoted = isMap(run) ? quoteNumber(findPair(run, 'version')?.value) : undefined;
          if (quoted !== undefined) changes.push(`quoted a tested \`version\` ("${quoted}")`);
        }
      }
    }
    const media = findPair(map, 'media')?.value;
    if (isSeq(media)) {
      for (const item of media.items) {
        const quoted = isMap(item) ? quoteNumber(findPair(item, 'version')?.value) : undefined;
        if (quoted !== undefined) changes.push(`quoted a media \`version\` ("${quoted}")`);
      }
    }

    fixVocabulary(doc, map, changes);

    // Public extensions say so.
    for (const pair of map.items) {
      const namespace = keyOf(pair);
      if (!namespace?.startsWith('x-') || !isMap(pair.value) || findPair(pair.value, 'schema')) continue;
      const plugin = pluginForNamespace(namespace);
      const url = plugin && currentSchemaUrl(plugin);
      if (url) {
        insertAfter(doc, pair.value, undefined, 'schema', url);
        changes.push(`added \`schema\` to \`${namespace}\``);
      }
    }
  }

  if (changes.length === 0) return { text, changes };
  const next = formatFor(file).name === 'json' ? `${JSON.stringify(doc.toJS(), null, 2)}\n` : doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  return { text: next, changes };
}
