/**
 * The governed `features` vocabulary and the evaluative-word list. Both are
 * placeholder data for the demo; the spec leaves the real lists to the Schema
 * Working Group.
 */
import { readFileSync } from 'node:fs';
import { SCHEMAS_DIR } from './paths.js';

export interface FeatureTerm {
  term: string;
  definition: string;
  aliases: string[];
}

interface FeaturesFile {
  provisional?: boolean;
  terms: FeatureTerm[];
}

let features: FeaturesFile | undefined;

function load(): FeaturesFile {
  features ??= JSON.parse(readFileSync(`${SCHEMAS_DIR}vocabulary/features.json`, 'utf8')) as FeaturesFile;
  return features;
}

export const featureTerms = (): FeatureTerm[] => load().terms;
export const featuresAreProvisional = (): boolean => Boolean(load().provisional);

/** `Wave Tables` and `wave_tables` -> `wave-tables`. */
export function kebab(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * The vocabulary term a value stands for: the term itself, or the term it is
 * an alias or respelling of. Undefined when it is not in the vocabulary.
 */
export function canonicalFeature(value: string): string | undefined {
  const key = kebab(value);
  for (const entry of featureTerms()) {
    if (entry.term === key || entry.aliases.includes(key)) return entry.term;
  }
  return undefined;
}

let evaluative: string[] | undefined;

function evaluativeWords(): string[] {
  evaluative ??= (
    JSON.parse(readFileSync(`${SCHEMAS_DIR}vocabulary/evaluative.json`, 'utf8')) as { words: string[] }
  ).words;
  return evaluative;
}

/** The evaluative words that appear in `text`, as whole words. */
export function findEvaluative(text: string): string[] {
  const haystack = ` ${text.toLowerCase().replace(/[^a-z0-9-]+/g, ' ')} `;
  return evaluativeWords().filter((word) => haystack.includes(` ${word} `));
}
