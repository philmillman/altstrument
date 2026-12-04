/**
 * Check a metadata file: structure against the core schema, each `x-<site>`
 * block against the schema that block names, then the rules a schema cannot
 * express (src/lib/checks.ts and the plugins).
 *
 * Three levels, as in the spec's validation table. An `error` is something a
 * consumer would reject or drop. A `warning` is kept but probably not what the
 * author meant. An `info` is a suggestion. Only errors make a file invalid.
 */
import type { ErrorObject } from 'ajv';
import { coreChecks } from './checks.js';
import { at, isMap, type Diagnostic, type FieldMap, type Severity } from './diagnostics.js';
import type { InfoDocument } from './document.js';
import { bundledSchema, currentSchemaUrl, fetchSchema, pluginForNamespace } from './plugins.js';
import { compile, coreSchemaUrl, coreSchemaVersion, loadCoreSchema, schemaVersion, type JsonSchema } from './schema.js';
import { canonicalFeature } from './vocabulary.js';
import { PLUGIN_CHECKS } from '../plugins/index.js';

export interface ExtensionReport {
  namespace: string;
  /**
   * `checked`: validated against its public schema. `unsupported`: no `schema`
   * URL, so not checked. `unresolved`: public, but the schema was not available.
   */
  status: 'checked' | 'unsupported' | 'unresolved';
  schema?: string;
}

export interface ValidationResult {
  file: string;
  valid: boolean;
  /** `entry`, or `index` for a monorepo index file. */
  kind: 'entry' | 'index';
  schema: string;
  schemaVersion: string;
  extensions: ExtensionReport[];
  diagnostics: Diagnostic[];
}

export interface ValidateOptions {
  /** Extension schemas to use for blocks that name their URL, ahead of the bundled copies. */
  schemas?: Map<string, JsonSchema>;
  /** Download public extension schemas that are not bundled. */
  online?: boolean;
  /** Look at the repository around the file (files, tags, the remote). Default: when the file came from disk. */
  local?: boolean;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
}

export function suggestion(name: string, candidates: string[]): string | undefined {
  const limit = Math.max(1, Math.floor(name.length / 3));
  return candidates
    .map((candidate) => ({ candidate, d: distance(name.toLowerCase(), candidate.toLowerCase()) }))
    .filter(({ d }) => d <= limit)
    .sort((a, b) => a.d - b.d)[0]?.candidate;
}

/** The one spelling a key may have: `Short-Description` -> `short_description`. */
export const normalizeKey = (key: string): string => key.trim().toLowerCase().replace(/[\s-]+/g, '_');

const FORMAT_NAMES: Record<string, string> = {
  uri: 'URL',
  date: 'date (YYYY-MM-DD)',
  'date-time': 'date-time',
};

const annotation = (error: ErrorObject, keyword: string): string | undefined => {
  const value = (error.parentSchema as JsonSchema | undefined)?.[keyword];
  return typeof value === 'string' ? value : undefined;
};

function describe(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>;
  const data = error.data;
  switch (error.keyword) {
    case 'required':
      return `missing required field \`${String(params.missingProperty)}\``;
    case 'enum':
      return `must be one of: ${(params.allowedValues as unknown[]).join(', ')}`;
    case 'const':
      return `must be \`${String(params.allowedValue)}\``;
    case 'type': {
      const expected = String(params.type);
      if (expected === 'string' && (typeof data === 'number' || typeof data === 'boolean')) {
        return 'must be a string (put the value in quotes)';
      }
      if (expected === 'array' && typeof data === 'string') return 'must be a list, for example `[value]`';
      return `must be ${/^[aeio]/.test(expected) ? 'an' : 'a'} ${expected}`;
    }
    case 'format':
      return `must be a valid ${FORMAT_NAMES[String(params.format)] ?? String(params.format)}`;
    case 'minLength':
      return params.limit === 1 ? 'must not be empty' : `must be at least ${String(params.limit)} characters`;
    case 'maxLength':
      return `must be ${String(params.limit)} characters or fewer (it is ${String((data as string).length)})`;
    case 'minItems':
      return params.limit === 1 ? 'needs at least one item' : `needs at least ${String(params.limit)} items`;
    case 'uniqueItems':
      return 'has duplicate items';
    case 'pattern':
      return `does not match the expected pattern ${String(params.pattern)}`;
    default:
      return error.message ?? `failed \`${error.keyword}\``;
  }
}

/** The message for a value that is not in a governed vocabulary. */
function vocabularyMessage(vocabulary: string, value: unknown): string {
  if (vocabulary === 'features' && typeof value === 'string') {
    const term = canonicalFeature(value);
    if (term) return `\`${value}\` is another spelling of the \`features\` term \`${term}\`; use \`${term}\``;
    return `\`${value}\` is not in the \`features\` vocabulary (see \`ifw vocabulary\`); put it in \`tags\``;
  }
  return `is not in the \`${vocabulary}\` vocabulary`;
}

function translate(errors: ErrorObject[], doc: InfoDocument, source: string, base: string): Diagnostic[] {
  // An error on a schema that carries `errorMessage` replaces the errors
  // raised beneath it (the branches of an anyOf, for example).
  const replaced = errors.filter((error) => annotation(error, 'errorMessage')).map((error) => `${error.schemaPath}/`);
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();

  for (const error of errors) {
    if (error.keyword === 'if') continue;
    if (replaced.some((prefix) => error.schemaPath.startsWith(prefix))) continue;

    const params = error.params as Record<string, unknown>;
    const pointer = base + error.instancePath;
    let key: string | undefined;
    let message = annotation(error, 'errorMessage') ?? describe(error);
    let severity: Severity = annotation(error, 'severity') === 'warning' ? 'warning' : 'error';
    let fixable = false;

    if (error.keyword === 'unevaluatedProperties' || error.keyword === 'additionalProperties') {
      // Unknown keys are kept and ignored by consumers, so they warn.
      severity = 'warning';
      const name = String(params.unevaluatedProperty ?? params.additionalProperty);
      key = name;
      const known = Object.keys(
        ((error.parentSchema as JsonSchema | undefined)?.properties ?? {}) as Record<string, unknown>,
      );
      const respelled = known.find((candidate) => candidate === normalizeKey(name));
      const former = ((error.parentSchema as JsonSchema | undefined)?.formerFields ?? {}) as Record<string, string>;
      const near = respelled ?? suggestion(name, known);
      message = `unknown field \`${name}\``;
      if (former[name]) {
        message += `; ${former[name]}`;
      } else if (respelled) {
        message += `; keys are lowercase snake_case, use \`${respelled}\``;
        fixable = true;
      } else if (near) message += ` (did you mean \`${near}\`?)`;
      else if (pointer === '' && /^x[-_]/i.test(name)) {
        message += '; extension namespaces are lowercase and look like `x-name`';
      }
    } else if (error.keyword === 'enum' && annotation(error, 'vocabulary')) {
      message = vocabularyMessage(annotation(error, 'vocabulary')!, error.data);
      fixable = true;
    } else if (error.keyword === 'type' && params.type === 'string' && typeof error.data === 'number') {
      fixable = severity === 'warning';
    } else if (error.keyword === 'required' && params.missingProperty === 'schema' && pointer === '') {
      fixable = true;
    }

    const diagnostic = at(doc, severity, pointer, message, source, { key, fixable });
    const id = `${diagnostic.path}|${message}`;
    if (seen.has(id)) continue;
    seen.add(id);
    diagnostics.push(diagnostic);
  }
  return diagnostics;
}

function run(schema: JsonSchema, value: unknown, doc: InfoDocument, source: string, base = ''): Diagnostic[] {
  const validate = compile(schema);
  if (validate(value)) return [];
  return translate(validate.errors ?? [], doc, source, base);
}

/** Check every `x-<site>` block against the schema it names. */
async function checkExtensions(
  doc: InfoDocument,
  data: FieldMap,
  options: ValidateOptions,
  local: boolean,
  result: ValidationResult,
): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];

  for (const [namespace, block] of Object.entries(data)) {
    if (!namespace.startsWith('x-') || !isMap(block)) continue;
    const plugin = pluginForNamespace(namespace);
    let url = typeof block.schema === 'string' ? block.schema : undefined;

    if (!url) {
      const current = plugin && currentSchemaUrl(plugin);
      if (!current) {
        result.extensions.push({ namespace, status: 'unsupported' });
        diagnostics.push(
          at(doc, 'info', '', 'unsupported extension: the block has no `schema` URL, so its contents were not checked', namespace, {
            key: namespace,
          }),
        );
        continue;
      }
      diagnostics.push(
        at(doc, 'warning', '', `\`${namespace}\` is a public extension; add \`schema: ${current}\` to the block so every tool checks it`, namespace, {
          key: namespace,
          fixable: true,
        }),
      );
      url = current;
    }

    let schema = options.schemas?.get(url) ?? bundledSchema(url);
    let why = 'run with `--online` to download it';
    if (!schema && options.online) {
      try {
        schema = await fetchSchema(url);
      } catch (error) {
        why = `it could not be downloaded (${(error as Error).message})`;
      }
    }
    if (!schema) {
      result.extensions.push({ namespace, status: 'unresolved', schema: url });
      diagnostics.push(
        at(doc, 'warning', `/${namespace}`, `public extension, but \`ifw\` has no copy of its schema (${url}), so the block was not checked; ${why}`, namespace, {
          key: typeof block.schema === 'string' ? 'schema' : undefined,
        }),
      );
      continue;
    }

    try {
      diagnostics.push(...run(schema, block, doc, namespace, `/${namespace}`));
    } catch (error) {
      result.extensions.push({ namespace, status: 'unresolved', schema: url });
      diagnostics.push(
        at(doc, 'warning', `/${namespace}`, `the schema at ${url} is not a usable JSON Schema (${(error as Error).message}), so the block was not checked`, namespace),
      );
      continue;
    }
    result.extensions.push({ namespace, status: 'checked', schema: url });

    const check = plugin && PLUGIN_CHECKS[plugin.name];
    if (check) diagnostics.push(...check({ doc, data, block, namespace, local }));
  }
  return diagnostics;
}

export async function validateDocument(doc: InfoDocument, options: ValidateOptions = {}): Promise<ValidationResult> {
  const result: ValidationResult = {
    file: doc.file,
    valid: false,
    kind: 'entry',
    schema: coreSchemaUrl(),
    schemaVersion: coreSchemaVersion(),
    extensions: [],
    diagnostics: [],
  };

  if (doc.problems.length) {
    result.diagnostics = doc.problems.map((problem) => ({
      severity: 'error',
      path: '',
      message: problem.message,
      line: problem.line,
      col: problem.col,
      source: 'syntax',
    }));
    return result;
  }

  const data = doc.data;
  if (!isMap(data)) {
    result.diagnostics.push({
      severity: 'error',
      path: '',
      message: 'the file must contain a mapping of fields at the top level',
      line: 1,
      col: 1,
      source: 'core',
    });
    return result;
  }

  const diagnostics = run(loadCoreSchema(), data, doc, 'core');

  if ('projects' in data) {
    result.kind = 'index';
  } else {
    const local = options.local ?? doc.dir !== undefined;
    diagnostics.push(...(await checkExtensions(doc, data, options, local, result)));
    diagnostics.push(...coreChecks(doc, data, local));
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  diagnostics.sort(
    (a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.col ?? 0) - (b.col ?? 0) || order[a.severity] - order[b.severity],
  );
  result.diagnostics = diagnostics;
  result.valid = !diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  return result;
}

export { at, dottedPath, isMap, type Diagnostic, type FieldMap, type Severity } from './diagnostics.js';
export { schemaVersion };
