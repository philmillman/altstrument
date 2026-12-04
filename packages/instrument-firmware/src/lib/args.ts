/** Helpers shared by commands for reading flags. */
import { loadSchemaFile } from './plugins.js';
import type { JsonSchema } from './schema.js';

/**
 * Every value of a repeatable flag. citty keeps only the last occurrence, so
 * this reads the raw arguments: `--for a --for b`, `--for=a` and `--for a,b`
 * all work.
 */
export function collectFlag(rawArgs: string[], name: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i]!;
    if (arg === '--') break;
    if (arg === `--${name}`) {
      const next = rawArgs[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        values.push(next);
        i++;
      }
    } else if (arg.startsWith(`--${name}=`)) {
      values.push(arg.slice(name.length + 3));
    }
  }
  return values
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);
}

/** Extension schema files named with `--schema`, keyed by their `$id`. */
export async function schemasFromFlags(rawArgs: string[]): Promise<Map<string, JsonSchema>> {
  const schemas = new Map<string, JsonSchema>();
  for (const path of collectFlag(rawArgs, 'schema')) {
    const { url, schema } = await loadSchemaFile(path);
    schemas.set(url, schema);
  }
  return schemas;
}

/** Print a message and mark the run as failed, without a stack trace. */
export function fail(message: string): void {
  console.error(`ifw: ${message}`);
  process.exitCode = 1;
}
