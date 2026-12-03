import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { collectFlag } from '../src/lib/args.js';
import { normalizeRemote } from '../src/lib/git.js';
import { dottedPath } from '../src/lib/validate.js';

describe('collectFlag', () => {
  test('repeated flag', () => assert.deepEqual(collectFlag(['--for', 'a', '--for', 'b'], 'for'), ['a', 'b']));
  test('equals form', () => assert.deepEqual(collectFlag(['--for=a'], 'for'), ['a']));
  test('comma separated', () => assert.deepEqual(collectFlag(['--for', 'a,b'], 'for'), ['a', 'b']));
  test('mixed forms with spaces and blanks', () =>
    assert.deepEqual(collectFlag(['--for=a, b', '--for', 'c,,'], 'for'), ['a', 'b', 'c']));
  test('stops at --', () => assert.deepEqual(collectFlag(['--for', 'a', '--', '--for', 'b'], 'for'), ['a']));
  test('a flag with no value', () => assert.deepEqual(collectFlag(['--for'], 'for'), []));
  test('a flag followed by another flag takes no value', () =>
    assert.deepEqual(collectFlag(['--for', '--all', '--for', 'b'], 'for'), ['b']));
  test('ignores other flags and prefixes', () =>
    assert.deepEqual(collectFlag(['--format', 'json', '--forx', 'z'], 'for'), []));
});

describe('dottedPath', () => {
  test('empty pointer', () => assert.equal(dottedPath(''), ''));
  test('nested fields', () => assert.equal(dottedPath('/x-altstrument/video/url'), 'x-altstrument.video.url'));
  test('array indexes', () => assert.equal(dottedPath('/authors/0/name'), 'authors[0].name'));
  test('leading index', () => assert.equal(dottedPath('/0/a'), '[0].a'));
  test('unescapes ~1 and ~0', () => assert.equal(dottedPath('/a~1b/c~0d'), 'a/b.c~d'));
});

describe('normalizeRemote', () => {
  test('scp-style', () => assert.equal(normalizeRemote('git@github.com:owner/repo.git'), 'https://github.com/owner/repo'));
  test('scp-style without .git', () => assert.equal(normalizeRemote('git@github.com:owner/repo'), 'https://github.com/owner/repo'));
  test('ssh://', () => assert.equal(normalizeRemote('ssh://git@github.com/owner/repo.git'), 'https://github.com/owner/repo'));
  test('https with .git', () => assert.equal(normalizeRemote('https://github.com/owner/repo.git'), 'https://github.com/owner/repo'));
  test('https without .git', () => assert.equal(normalizeRemote('https://github.com/owner/repo'), 'https://github.com/owner/repo'));
  test('trailing slash', () => assert.equal(normalizeRemote('https://github.com/owner/repo/'), 'https://github.com/owner/repo'));
});
