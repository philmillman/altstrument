import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { counts, report } from '../src/lib/report.js';
import type { ValidationResult } from '../src/lib/validate.js';
import { CORE_URL } from './helpers.js';

const result = (extra: Partial<ValidationResult> = {}): ValidationResult => ({
  file: 'info.yaml',
  valid: true,
  kind: 'entry',
  schema: CORE_URL,
  schemaVersion: 'v1',
  extensions: [],
  diagnostics: [],
  ...extra,
});

const mixed = (): ValidationResult =>
  result({
    valid: false,
    extensions: [
      { namespace: 'x-altstrument', status: 'checked', schema: 'https://altstrument.org/schema/x-altstrument/v1.json' },
      { namespace: 'x-other', status: 'unsupported' },
    ],
    diagnostics: [
      { severity: 'error', path: 'kind', message: 'must be one of: firmware, tool', line: 3, col: 7, source: 'core' },
      { severity: 'warning', path: 'x-altstrument.rating', message: 'unknown field `rating`', line: 20, col: 3, source: 'x-altstrument', fixable: true },
      { severity: 'info', path: '', message: 'no `install` facts', line: 1, col: 1, source: 'core' },
    ],
  });

describe('counts', () => {
  test('tallies each severity', () => assert.deepEqual(counts(mixed()), { error: 1, warning: 1, info: 1 }));
  test('zero when clean', () => assert.deepEqual(counts(result()), { error: 0, warning: 0, info: 0 }));
});

describe('report: json', () => {
  test('is parseable, with valid and the files as given', () => {
    const out = JSON.parse(report([result(), mixed()], 'json'));
    assert.equal(out.valid, false);
    assert.equal(out.files.length, 2);
    assert.equal(out.files[1].kind, 'entry');
    assert.equal(out.files[1].schemaVersion, 'v1');
    assert.equal(out.files[1].extensions[0].status, 'checked');
    assert.equal(out.files[1].diagnostics[1].fixable, true);
    assert.equal(out.files[1].diagnostics[1].severity, 'warning');
  });

  test('valid is true only when every file is', () => {
    assert.equal(JSON.parse(report([result()], 'json')).valid, true);
    assert.equal(JSON.parse(report([result(), result({ valid: false })], 'json')).valid, false);
  });
});

describe('report: github', () => {
  const lines = () => report([mixed()], 'github').split('\n');

  test('maps error, warning and info to error, warning and notice', () => {
    assert.ok(lines().some((l) => l.startsWith('::error file=info.yaml,line=3,col=7,title=ifw (core)::kind: must be one of')));
    assert.ok(lines().some((l) => l.startsWith('::warning file=info.yaml,line=20,col=3,title=ifw (x-altstrument)::x-altstrument.rating: unknown field')));
    assert.ok(lines().some((l) => l.startsWith('::notice file=info.yaml,line=1,col=1,title=ifw (core)::no `install` facts')));
  });

  test('has exactly one annotation per diagnostic, then the pretty summary', () => {
    const annotations = lines().filter((l) => l.startsWith('::'));
    assert.equal(annotations.length, 3);
    assert.ok(lines().some((l) => l.includes('info.yaml: 1 error, 1 warning, 1 info')));
  });

  test('escapes newlines and percent signs', () => {
    const out = report(
      [result({ valid: false, diagnostics: [{ severity: 'error', path: 'a', message: '100%\nbad', line: 1, col: 1, source: 'core' }] })],
      'github',
    );
    assert.ok(out.includes('a: 100%25%0Abad'));
  });

  test('omits line and col when the diagnostic has none', () => {
    const out = report([result({ valid: false, diagnostics: [{ severity: 'error', path: '', message: 'x', source: 'core' }] })], 'github');
    assert.ok(out.startsWith('::error file=info.yaml,title=ifw (core)::x'));
  });
});

describe('report: pretty', () => {
  const text = (results = [mixed()]) => report(results, 'pretty');

  test('shows each diagnostic with its position, level and path', () => {
    assert.match(text(), / 3:7\s+error\s+kind: must be one of: firmware, tool/);
    assert.match(text(), /20:3\s+warning\s+x-altstrument\.rating: unknown field `rating`\s+\[x-altstrument\]/);
    assert.match(text(), / 1:1\s+info\s+no `install` facts/);
  });

  test('does not repeat the source for core findings', () => assert.ok(!/\[core\]/.test(text())));

  test('an invalid file ends in a tally and what it was checked against', () =>
    assert.match(text(), /✖ info\.yaml: 1 error, 1 warning, 1 info \(checked against info v1, x-altstrument v1\)/));

  test('unsupported extensions are not listed as checked against', () => assert.ok(!/x-other v/.test(text())));

  test('offers `ifw fix` when something is fixable', () => assert.match(text(), /`ifw fix` can make some of these changes for you\./));

  test('a valid file is a single line', () => {
    const out = text([result()]);
    assert.equal(out, '✔ info.yaml is valid (info v1)');
  });

  test('a valid file with findings says how many, and does not offer fix when nothing is fixable', () => {
    const out = text([
      result({ diagnostics: [{ severity: 'warning', path: 'a', message: 'w', line: 2, col: 1, source: 'core' }, { severity: 'info', path: '', message: 'i', line: 1, col: 1, source: 'core' }] }),
    ]);
    assert.match(out, /✔ info\.yaml is valid \(info v1\), with 1 warning, 1 info/);
    assert.ok(!out.includes('ifw fix'));
  });

  test('says when a file is a monorepo index', () => assert.match(text([result({ kind: 'index' })]), /info\.yaml \(monorepo index\) is valid/));

  test('several files each get a summary line', () => {
    const out = text([result({ file: 'a/info.yaml' }), mixed()]);
    assert.match(out, /✔ a\/info\.yaml is valid/);
    assert.match(out, /✖ info\.yaml:/);
  });
});
