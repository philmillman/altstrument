import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { detectProject, fitSummary, githubOwner, recogniseLicense } from '../src/lib/detect.js';
import { withTempDir } from './helpers.js';

const MIT = `MIT License

Copyright (c) 2026 Jane Doe

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction.
`;

const GPL3 = `                    GNU GENERAL PUBLIC LICENSE
                       Version 3, 29 June 2007

 Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.
`;

describe('recogniseLicense', () => {
  test('MIT', () => assert.equal(recogniseLicense(MIT), 'MIT'));
  test('GPL-3.0', () => assert.equal(recogniseLicense(GPL3), 'GPL-3.0-only'));
  test('GPL-2.0', () =>
    assert.equal(recogniseLicense('GNU GENERAL PUBLIC LICENSE\n Version 2, June 1991\n'), 'GPL-2.0-only'));
  test('LGPL is not mistaken for GPL', () =>
    assert.equal(recogniseLicense('GNU LESSER GENERAL PUBLIC LICENSE\n Version 3, 29 June 2007\n'), 'LGPL-3.0-only'));
  test('unrecognised text', () => assert.equal(recogniseLicense('All rights reserved.'), undefined));
});

describe('detectProject', () => {
  test('an empty directory detects nothing useful and does not throw', () =>
    withTempDir(async (dir) => {
      const found = detectProject(dir);
      assert.equal(found.license, undefined);
      assert.equal(found.summary, undefined);
      assert.equal(found.source, undefined);
      assert.equal(found.version, undefined);
      assert.deepEqual(found.name, { value: basename(dir), from: 'directory name' });
    }));

  test('a missing directory does not throw', () => {
    assert.doesNotThrow(() => detectProject('/nonexistent/alts-test-dir'));
  });

  test('reads an MIT LICENSE file', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'LICENSE'), MIT);
      assert.deepEqual(detectProject(dir).license, { value: 'MIT', from: 'LICENSE' });
    }));

  test('reads a GPL-3.0 COPYING file', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'COPYING'), GPL3);
      assert.deepEqual(detectProject(dir).license, { value: 'GPL-3.0-only', from: 'COPYING' });
    }));

  test('LICENSE text wins over package.json license', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'LICENSE'), MIT);
      await writeFile(join(dir, 'package.json'), JSON.stringify({ license: 'Apache-2.0' }));
      assert.equal(detectProject(dir).license?.value, 'MIT');
    }));

  test('package.json name, description and license', () =>
    withTempDir(async (dir) => {
      await writeFile(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'my-firmware', description: 'Does a thing.', license: 'ISC' }),
      );
      const found = detectProject(dir);
      assert.deepEqual(found.name, { value: 'my-firmware', from: 'package.json' });
      assert.deepEqual(found.summary, { value: 'Does a thing.', from: 'package.json' });
      assert.deepEqual(found.license, { value: 'ISC', from: 'package.json' });
    }));

  test('package.json UNLICENSED is not a licence', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ license: 'UNLICENSED' }));
      assert.equal(detectProject(dir).license, undefined);
    }));

  test('a broken package.json is ignored', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'package.json'), '{ not json');
      assert.doesNotThrow(() => detectProject(dir));
    }));

  test('README heading and first paragraph', () =>
    withTempDir(async (dir) => {
      await writeFile(
        join(dir, 'README.md'),
        '# My Project\n\n![badge](x.png)\n\nReplacement **firmware** for the\n[Example Synth](https://x.example).\n\nSecond paragraph.\n',
      );
      const found = detectProject(dir);
      assert.deepEqual(found.name, { value: 'My Project', from: 'README.md heading' });
      assert.deepEqual(found.summary, { value: 'Replacement firmware for the Example Synth.', from: 'README.md' });
    }));

  test('README paragraph inside a code fence is skipped', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'README.md'), '# P\n\n```\nnot this\n```\n\nThis one.\n');
      assert.equal(detectProject(dir).summary?.value, 'This one.');
    }));

  test('package.json name wins over the README heading', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'README.md'), '# Heading\n\nText.\n');
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'pkg-name' }));
      assert.equal(detectProject(dir).name?.value, 'pkg-name');
    }));

  test('summaryLimit truncates the summary', () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ description: 'word '.repeat(100) }));
      const summary = detectProject(dir, { summaryLimit: 50 }).summary!.value;
      assert.ok(summary.length <= 50, String(summary.length));
      assert.ok(summary.endsWith('…'));
    }));
});

describe('detect helpers', () => {
  test('fitSummary leaves short text alone and collapses whitespace', () =>
    assert.equal(fitSummary('a  b\n c', 20), 'a b c'));
  test('githubOwner', () => {
    assert.equal(githubOwner('https://github.com/janedoe/repo'), 'janedoe');
    assert.equal(githubOwner('https://gitlab.com/janedoe/repo'), undefined);
    assert.equal(githubOwner(undefined), undefined);
  });
});
