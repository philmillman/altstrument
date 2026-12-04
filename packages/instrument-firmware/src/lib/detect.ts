/**
 * Prefill for `ifw init`: what can be read from a repository without asking.
 * Every detector is tolerant. A missing or unreadable file is "not detected".
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { latestTag, remoteUrl, userName } from './git.js';

export interface Detected<T> {
  value: T;
  /** Where it came from, for messages such as "from git remote". */
  from: string;
}

export interface DetectedVersion {
  version: string;
  date?: string;
  url?: string;
}

export interface Detection {
  name?: Detected<string>;
  summary?: Detected<string>;
  license?: Detected<string>;
  source?: Detected<string>;
  author?: Detected<{ name: string; url?: string }>;
  version?: Detected<DetectedVersion>;
}

export interface DetectOptions {
  /** Longest summary to produce. Default 280, the core limit. */
  summaryLimit?: number;
}

function readText(file: string): string | undefined {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

function readJson(file: string): Record<string, unknown> | undefined {
  const text = readText(file);
  if (!text) return undefined;
  try {
    const data = JSON.parse(text) as unknown;
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Recognise a licence by its text. Order matters: the longer names come first. */
export function recogniseLicense(text: string): string | undefined {
  const t = text.replace(/\s+/g, ' ').trim();
  const has = (re: RegExp) => re.test(t);
  if (has(/GNU AFFERO GENERAL PUBLIC LICENSE/i)) return has(/Version 3/i) ? 'AGPL-3.0-only' : undefined;
  if (has(/GNU LESSER GENERAL PUBLIC LICENSE/i)) {
    if (has(/Version 3/i)) return 'LGPL-3.0-only';
    if (has(/Version 2\.1/i)) return 'LGPL-2.1-only';
    return undefined;
  }
  if (has(/GNU GENERAL PUBLIC LICENSE/i)) {
    if (has(/Version 3, 29 June 2007/i) || has(/Version 3/i)) return 'GPL-3.0-only';
    if (has(/Version 2, June 1991/i) || has(/Version 2/i)) return 'GPL-2.0-only';
    return undefined;
  }
  if (has(/Mozilla Public License,? (?:Version|v\.?) ?2\.0/i)) return 'MPL-2.0';
  if (has(/Apache License,? Version 2\.0/i)) return 'Apache-2.0';
  if (has(/CC0 1\.0 Universal/i)) return 'CC0-1.0';
  if (has(/This is free and unencumbered software released into the public domain/i)) return 'Unlicense';
  if (has(/Permission is hereby granted, free of charge/i)) return 'MIT';
  if (has(/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee/i)) {
    return 'ISC';
  }
  if (has(/Redistribution and use in source and binary forms/i)) {
    return has(/Neither the name of/i) ? 'BSD-3-Clause' : 'BSD-2-Clause';
  }
  return undefined;
}

const LICENSE_FILES = [
  'LICENSE',
  'LICENSE.md',
  'LICENSE.txt',
  'LICENCE',
  'LICENCE.md',
  'LICENSE-MIT',
  'COPYING',
  'COPYING.md',
  'COPYING.txt',
  'UNLICENSE',
];

function detectLicense(dir: string, pkg: Record<string, unknown> | undefined): Detected<string> | undefined {
  for (const file of LICENSE_FILES) {
    const text = readText(join(dir, file));
    const id = text ? recogniseLicense(text) : undefined;
    if (id) return { value: id, from: file };
  }
  const field = pkg?.license;
  if (typeof field === 'string' && /^[A-Za-z0-9.+-]+(?: (?:AND|OR|WITH) [A-Za-z0-9.+-]+)*$/.test(field)) {
    if (field !== 'UNLICENSED' && field !== 'SEE LICENSE IN LICENSE') return { value: field, from: 'package.json' };
  }
  return undefined;
}

function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_]{1,3}([^`*_]+)[`*_]{1,3}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The first `# Heading` and the first plain paragraph after it. */
function readmeParts(dir: string): { heading?: string; paragraph?: string } {
  let text: string | undefined;
  for (const file of ['README.md', 'readme.md', 'Readme.md', 'README']) {
    text = readText(join(dir, file));
    if (text) break;
  }
  if (!text) return {};
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const headingAt = lines.findIndex((line) => /^#\s+\S/.test(line));
  const heading = headingAt >= 0 ? plainText(lines[headingAt]!.replace(/^#\s+/, '')) || undefined : undefined;

  let paragraph: string | undefined;
  let inFence = false;
  let current: string[] = [];
  const flush = () => {
    if (!paragraph && current.length) {
      const first = current[0]!.trim();
      const skip = /^(?:!\[|\[!\[|<|\||>|[-*+] |\d+\. |#|---|===)/.test(first);
      const candidate = skip ? '' : plainText(current.join(' '));
      if (candidate) paragraph = candidate;
    }
    current = [];
  };
  for (const line of lines.slice(headingAt + 1)) {
    if (/^\s*(```|~~~)/.test(line)) {
      flush();
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*$/.test(line)) flush();
    else if (/^#{1,6}\s/.test(line)) {
      flush();
      if (paragraph) break;
    } else current.push(line);
    if (paragraph) break;
  }
  flush();
  return { heading, paragraph };
}

/** One line, at most `limit` characters, cut at a word boundary. */
export function fitSummary(text: string, limit: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= limit) return line;
  const cut = line.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > limit / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

export function githubOwner(source: string | undefined): string | undefined {
  return source ? /^https:\/\/github\.com\/([^/]+)\//.exec(`${source}/`)?.[1] : undefined;
}

export function detectProject(dirInput: string, options: DetectOptions = {}): Detection {
  const dir = resolve(dirInput);
  const limit = options.summaryLimit ?? 280;
  const found: Detection = {};
  const pkg = readJson(join(dir, 'package.json'));
  const readme = readmeParts(dir);

  const url = remoteUrl(dir);
  if (url) found.source = { value: url, from: 'git remote' };

  found.license = detectLicense(dir, pkg);

  if (typeof pkg?.name === 'string' && pkg.name.trim()) {
    found.name = { value: pkg.name.trim(), from: 'package.json' };
  } else if (readme.heading) {
    found.name = { value: readme.heading, from: 'README.md heading' };
  } else if (basename(dir)) {
    found.name = { value: basename(dir), from: 'directory name' };
  }

  if (typeof pkg?.description === 'string' && pkg.description.trim()) {
    found.summary = { value: fitSummary(pkg.description, limit), from: 'package.json' };
  } else if (readme.paragraph) {
    found.summary = { value: fitSummary(readme.paragraph, limit), from: 'README.md' };
  }

  const user = userName(dir);
  if (user) {
    const owner = githubOwner(found.source?.value);
    found.author = {
      value: { name: user, ...(owner ? { url: `https://github.com/${owner}` } : {}) },
      from: owner ? 'git config user.name and the remote owner' : 'git config user.name',
    };
  }

  const tag = latestTag(dir);
  if (tag) {
    const source = found.source?.value;
    const github = source && /^https:\/\/github\.com\//.test(source);
    found.version = {
      value: {
        version: tag.tag.replace(/^v(?=\d)/, ''),
        ...(tag.date ? { date: tag.date } : {}),
        ...(github ? { url: `${source}/releases/tag/${encodeURIComponent(tag.tag)}` } : {}),
      },
      from: 'latest git tag',
    };
  }
  return found;
}
