import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { canonicalFeature, featureTerms, featuresAreProvisional, findEvaluative, kebab } from '../src/lib/vocabulary.js';
import { PKG, cli } from './helpers.js';

const readJson = (path: string) => JSON.parse(readFileSync(`${PKG}${path}`, 'utf8'));

describe('kebab', () => {
  test('spaces, underscores and case', () => {
    assert.equal(kebab('Wave Tables'), 'wave-tables');
    assert.equal(kebab('wave_tables'), 'wave-tables');
    assert.equal(kebab('  MIDI  Clock '), 'midi-clock');
  });
  test('drops other characters and tidies dashes', () => {
    assert.equal(kebab('fm!!'), 'fm');
    assert.equal(kebab('--a--b--'), 'a-b');
  });
});

describe('canonicalFeature', () => {
  test('a term is itself', () => assert.equal(canonicalFeature('wavetable'), 'wavetable'));
  test('an alias gives its term', () => assert.equal(canonicalFeature('arp'), 'arpeggiator'));
  test('respellings are normalised first', () => {
    assert.equal(canonicalFeature('MIDI Clock'), 'midi-clock');
    assert.equal(canonicalFeature('FM_Synth'), 'fm');
  });
  test('something else is undefined', () => assert.equal(canonicalFeature('quantum-reverb'), undefined));
});

describe('findEvaluative', () => {
  test('finds whole words, any case, in running text', () =>
    assert.deepEqual(findEvaluative('The BEST, most powerful engine.'), ['best', 'powerful']));
  test('hyphenated words are matched as one word', () => assert.deepEqual(findEvaluative('a beginner-friendly tool'), ['beginner-friendly']));
  test('substrings of other words are not matched', () => assert.deepEqual(findEvaluative('bestiary and greatest-hits'), []));
  test('plain text finds nothing', () => assert.deepEqual(findEvaluative('Replaces the stock OS.'), []));
});

describe('the vocabulary files', () => {
  const file = readJson('schemas/vocabulary/features.json');
  const core = readJson('schemas/info/v1.json');
  const enumInSchema: string[] = core.$defs.entry.properties.features.items.enum;

  test('every term in features.json is in the features enum of the core schema, and the reverse', () => {
    const terms = file.terms.map((t: { term: string }) => t.term);
    assert.deepEqual([...terms].sort(), [...enumInSchema].sort());
    assert.equal(new Set(terms).size, terms.length, 'no duplicate terms');
  });

  test('the loader returns the same terms and says the list is provisional', () => {
    assert.deepEqual(featureTerms().map((t) => t.term), file.terms.map((t: { term: string }) => t.term));
    assert.equal(featuresAreProvisional(), true);
  });

  test('no alias collides with a term or with another alias', () => {
    const terms = new Set<string>(file.terms.map((t: { term: string }) => t.term));
    const seen = new Map<string, string>();
    for (const entry of file.terms as { term: string; aliases: string[] }[]) {
      for (const alias of entry.aliases) {
        assert.ok(!terms.has(alias), `alias \`${alias}\` of \`${entry.term}\` is also a term`);
        assert.ok(!seen.has(alias), `alias \`${alias}\` is on both \`${seen.get(alias)}\` and \`${entry.term}\``);
        seen.set(alias, entry.term);
      }
    }
  });

  test('terms and aliases are kebab-case, and every term has a definition', () => {
    for (const entry of file.terms as { term: string; definition: string; aliases: string[] }[]) {
      assert.equal(kebab(entry.term), entry.term);
      assert.ok(entry.definition.length > 0, entry.term);
      for (const alias of entry.aliases) assert.equal(kebab(alias), alias);
    }
  });

  test('terms are sorted, so the enum diff stays readable', () => {
    const terms: string[] = file.terms.map((t: { term: string }) => t.term);
    assert.deepEqual(terms, [...terms].sort());
  });

  test('no evaluative word is a features term or alias', () => {
    const evaluative = new Set<string>(readJson('schemas/vocabulary/evaluative.json').words);
    for (const entry of file.terms as { term: string; aliases: string[] }[]) {
      assert.ok(![entry.term, ...entry.aliases].some((word) => evaluative.has(word)), entry.term);
    }
  });
});

describe('ifw vocabulary', () => {
  test('prints each term with its aliases', () => {
    const r = cli(['vocabulary']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /arpeggiator\s+Turns held notes into a repeating note pattern\.\s+\(also: arp\)/);
    assert.match(r.stdout, /placeholder/);
    assert.match(r.stdout, /goes in `tags`/);
  });

  test('--json is parseable and matches the file', () => {
    const r = cli(['vocabulary', '--json']);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.provisional, true);
    assert.deepEqual(out.terms, readJson('schemas/vocabulary/features.json').terms);
  });
});
