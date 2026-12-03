/**
 * Finding and loading the metadata file.
 *
 * A Format turns text into data plus a way to map a JSON pointer back to a
 * line and column. Supporting another file format means adding one entry to
 * FORMATS and its file names to INFO_FILENAMES.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { LineCounter, isMap, isScalar, isSeq, parseDocument, type Node } from 'yaml';

/** Looked for in this order when no file is named. */
export const INFO_FILENAMES = ['info.yaml', 'info.yml', 'info.json'] as const;

export interface Position {
  line: number;
  col: number;
}

export interface SyntaxProblem extends Partial<Position> {
  message: string;
}

export interface ParsedText {
  /** Undefined when the text did not parse. */
  data: unknown;
  problems: SyntaxProblem[];
  /**
   * Position of the value at a JSON pointer. With `key`, the position of that
   * key inside the mapping at the pointer. Falls back to the nearest parent.
   */
  locate(pointer: string, key?: string): Position | undefined;
}

export type FormatName = 'yaml' | 'json';

export interface Format {
  name: FormatName;
  extensions: string[];
  parse(text: string): ParsedText;
}

function pointerSegments(pointer: string): string[] {
  if (pointer === '') return [];
  return pointer
    .split('/')
    .slice(1)
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/**
 * JSON is a subset of YAML 1.2, so one parser gives source positions for both
 * formats.
 */
function parseWithPositions(text: string): ParsedText {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false, uniqueKeys: true });

  const problems: SyntaxProblem[] = doc.errors.map((error) => {
    const pos = lineCounter.linePos(error.pos[0]);
    return { message: error.message, line: pos.line, col: pos.col };
  });

  const position = (node: unknown): Position | undefined => {
    const range = (node as Node | null | undefined)?.range;
    if (!range) return undefined;
    const pos = lineCounter.linePos(range[0]);
    return { line: pos.line, col: pos.col };
  };

  const findPair = (node: unknown, key: string) =>
    isMap(node)
      ? node.items.find((pair) => isScalar(pair.key) && String(pair.key.value) === key)
      : undefined;

  const locate = (pointer: string, key?: string): Position | undefined => {
    let node: unknown = doc.contents;
    let anchor: unknown = doc.contents;
    for (const segment of pointerSegments(pointer)) {
      if (isMap(node)) {
        const pair = findPair(node, segment);
        if (!pair) break;
        anchor = pair.key;
        node = pair.value;
      } else if (isSeq(node)) {
        const item = node.items[Number(segment)];
        if (item === undefined) break;
        anchor = item;
        node = item;
      } else {
        break;
      }
    }
    if (key !== undefined) {
      const pair = findPair(node, key);
      if (pair) anchor = pair.key;
    }
    return position(anchor) ?? { line: 1, col: 1 };
  };

  return { data: problems.length ? undefined : doc.toJS(), problems, locate };
}

const yamlFormat: Format = {
  name: 'yaml',
  extensions: ['.yaml', '.yml'],
  parse: parseWithPositions,
};

const jsonFormat: Format = {
  name: 'json',
  extensions: ['.json'],
  parse(text) {
    try {
      JSON.parse(text);
    } catch (error) {
      // YAML would accept comments and single quotes; a .json file should not.
      return {
        data: undefined,
        problems: [{ message: `invalid JSON: ${(error as Error).message}` }],
        locate: () => undefined,
      };
    }
    return parseWithPositions(text);
  },
};

export const FORMATS: Format[] = [yamlFormat, jsonFormat];

export function formatFor(file: string): Format {
  const ext = extname(file).toLowerCase();
  return FORMATS.find((format) => format.extensions.includes(ext)) ?? yamlFormat;
}

export interface InfoDocument extends ParsedText {
  /** Path as given, used in output. */
  file: string;
  format: FormatName;
  text: string;
  /**
   * The directory the file is in. Set when the file was read from disk; checks
   * that look at the repository (files, tags, the remote) only run then.
   */
  dir?: string;
}

export function parseInfo(file: string, text: string): InfoDocument {
  const format = formatFor(file);
  return { file, format: format.name, text, ...format.parse(text) };
}

export async function loadInfo(file: string): Promise<InfoDocument> {
  return { ...parseInfo(file, await readFile(file, 'utf8')), dir: dirname(resolve(file)) };
}

/** The first metadata file that exists in `dir`, or undefined. */
export function findInfoFile(dir: string): string | undefined {
  for (const name of INFO_FILENAMES) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const escapeRegExp = (text: string): string => text.replace(/[.+?^$(){}|[\]\\]/g, '\\$&');

// The metadata files a monorepo index names. Each entry of `projects` is a
// path relative to the index, where `*` stands for any run of characters
// inside one path segment, as in `releases/*/info.yaml`. Returns each pattern
// with the files it matched, so a pattern that matches nothing can be reported.
export function expandProjects(dir: string, patterns: string[]): { pattern: string; files: string[] }[] {
  const expand = (base: string, segments: string[]): string[] => {
    const [head, ...rest] = segments;
    if (head === undefined) return existsSync(base) && statSync(base).isFile() ? [base] : [];
    if (!head.includes('*')) return expand(join(base, head), rest);
    if (!existsSync(base) || !statSync(base).isDirectory()) return [];
    const matcher = new RegExp(`^${head.split('*').map(escapeRegExp).join('.*')}$`);
    return readdirSync(base)
      .filter((name) => matcher.test(name) && !name.startsWith('.') && name !== 'node_modules')
      .sort()
      .flatMap((name) => expand(join(base, name), rest));
  };
  return patterns.map((pattern) => ({
    pattern,
    files: expand(dir, pattern.replace(/\\/g, '/').split('/').filter((segment) => segment && segment !== '.')),
  }));
}
