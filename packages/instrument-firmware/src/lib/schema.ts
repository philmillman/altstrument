/**
 * The core schema, and the Ajv setup shared by the core and every extension
 * schema. JSON Schema files are the source of truth for structure; nothing
 * here knows field names.
 */
import { readFileSync } from 'node:fs';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { SCHEMAS_DIR } from './paths.js';

export type JsonSchema = Record<string, unknown>;

// ajv-formats is CommonJS with both `module.exports` and `exports.default`.
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ??
  addFormatsModule) as (ajv: Ajv2020) => void;

/** Keywords `ifw` reads from a schema; other validators ignore them. */
export const IFW_KEYWORDS = ['errorMessage', 'severity', 'vocabulary', 'formerFields'];

let core: JsonSchema | undefined;

export function loadCoreSchema(): JsonSchema {
  core ??= JSON.parse(readFileSync(`${SCHEMAS_DIR}info/v1.json`, 'utf8')) as JsonSchema;
  return core;
}

/** The URL every file names in `schema`. The major version is part of it. */
export function coreSchemaUrl(): string {
  return String(loadCoreSchema().$id);
}

/** `v1`, from a schema URL that ends in `/v1.json`. */
export function schemaVersion(url: string): string {
  return /\/(v\d+)\.json$/.exec(url)?.[1] ?? 'unversioned';
}

export function coreSchemaVersion(): string {
  return schemaVersion(coreSchemaUrl());
}

/** The part of the core schema that describes one entry (not a monorepo index). */
export function entrySchema(): JsonSchema {
  return (loadCoreSchema().$defs as Record<string, JsonSchema>).entry!;
}

export function entryFields(): string[] {
  return Object.keys(entrySchema().properties as Record<string, unknown>);
}

/**
 * `strict: false` when validating documents, because extension schemas come
 * from other sites and may use keywords this version does not know.
 * `strict: true` is for `ifw plugins check`, where the author of a schema
 * wants typos in keywords reported.
 */
export function createAjv(options: { strict?: boolean } = {}): Ajv2020 {
  const ajv = new Ajv2020({
    allErrors: true,
    verbose: true,
    strict: options.strict ?? false,
    allowUnionTypes: true,
  });
  addFormats(ajv);
  if (options.strict) for (const keyword of IFW_KEYWORDS) ajv.addKeyword(keyword);
  return ajv;
}

let shared: Ajv2020 | undefined;
const compiled = new WeakMap<JsonSchema, ValidateFunction>();

/** Compile once per schema object; Ajv refuses to add the same `$id` twice. */
export function compile(schema: JsonSchema): ValidateFunction {
  let validate = compiled.get(schema);
  if (!validate) {
    shared ??= createAjv();
    try {
      validate = shared.compile(schema);
    } catch (error) {
      // A draft given with `--schema` may carry the `$id` of a schema already
      // compiled (the bundled copy). It gets an instance of its own.
      if (!/already exists/.test((error as Error).message)) throw error;
      validate = createAjv().compile(schema);
    }
    compiled.set(schema, validate);
  }
  return validate;
}
