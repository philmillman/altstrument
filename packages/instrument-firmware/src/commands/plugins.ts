import { defineCommand } from 'citty';
import { fail } from '../lib/args.js';
import { currentSchemaUrl, loadSchemaFile, plugins } from '../lib/plugins.js';
import { paint } from '../lib/report.js';
import { createAjv, schemaVersion, type JsonSchema } from '../lib/schema.js';

const list = defineCommand({
  meta: { name: 'list', description: 'List the bundled plugins: the sites ifw knows an extension schema or a publish method for.' },
  args: { json: { type: 'boolean', description: 'Print the manifests as JSON.' } },
  run({ args }) {
    const all = plugins();
    if (args.json) {
      console.log(JSON.stringify(all.map(({ dir: _dir, ...manifest }) => manifest), null, 2));
      return;
    }
    const width = Math.max(...all.map((plugin) => plugin.name.length));
    for (const plugin of all) {
      const url = currentSchemaUrl(plugin);
      const extension = plugin.namespace
        ? `${plugin.namespace} ${url ? `(public, ${schemaVersion(url)})` : '(unsupported: no public schema)'}`
        : 'no extension';
      console.log(
        `${paint('bold', plugin.name.padEnd(width))}  ${extension}  ${paint('dim', `publish: ${plugin.publish?.type ?? 'none'}`)}`,
      );
      if (plugin.description) console.log(`${' '.repeat(width)}  ${paint('dim', plugin.description)}`);
    }
    console.log('\nUse a name with `ifw publish <name>`, `ifw schema <name>` or `ifw init --for <name>`.');
  },
});

interface Finding {
  ok: boolean;
  message: string;
}

/**
 * What the spec asks of a public extension schema (section 1.2). Exported for
 * tests.
 */
export function checkExtensionSchema(schema: JsonSchema): Finding[] {
  const findings: Finding[] = [];
  try {
    // A fresh strict instance: unknown keywords are reported instead of ignored.
    const ajv = createAjv({ strict: true });
    ajv.opts.strictTypes = false;
    ajv.compile({ ...schema, $id: undefined } as JsonSchema);
    findings.push({ ok: true, message: 'compiles as JSON Schema 2020-12' });
  } catch (error) {
    findings.push({ ok: false, message: `does not compile: ${(error as Error).message}` });
    return findings;
  }

  const id = typeof schema.$id === 'string' ? schema.$id : '';
  if (!/^https:\/\//.test(id)) {
    findings.push({ ok: false, message: '`$id` must be the https URL the schema is published at; blocks name it in `schema`' });
  } else if (schemaVersion(id) === 'unversioned') {
    findings.push({ ok: false, message: `\`$id\` (${id}) must carry the major version and end in \`/v<N>.json\`` });
  } else {
    findings.push({ ok: true, message: `is published at a versioned URL (${schemaVersion(id)})` });
  }

  if (schema.type !== 'object') {
    findings.push({ ok: false, message: 'must describe the block itself: `type` should be `object`' });
  } else {
    findings.push({ ok: true, message: 'describes the block (`type: object`)' });
  }

  const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
  const own = properties.schema;
  if (!own) {
    findings.push({ ok: false, message: 'must allow the `schema` key, which is what marks a block as public' });
  } else if (own.const !== undefined && own.const !== id) {
    findings.push({ ok: false, message: `\`schema\` is pinned to ${String(own.const)}, which is not this schema's \`$id\`` });
  } else {
    findings.push({ ok: true, message: 'allows the `schema` key' });
  }

  const outside = Object.keys(properties).filter((key) => key.startsWith('x-'));
  if (outside.length) {
    findings.push({ ok: false, message: `names other namespaces (${outside.join(', ')}); an extension schema covers its own block only` });
  }
  return findings;
}

const check = defineCommand({
  meta: {
    name: 'check',
    description: 'Check an extension schema file: that it compiles and has what a public extension needs.',
  },
  args: {
    file: { type: 'positional', required: true, description: 'Path of the extension schema.' },
  },
  async run({ args }) {
    let loaded;
    try {
      loaded = await loadSchemaFile(String(args.file));
    } catch (error) {
      return fail((error as Error).message);
    }
    const findings = checkExtensionSchema(loaded.schema);
    console.log(paint('bold', String(args.file)));
    for (const finding of findings) {
      console.log(`  ${finding.ok ? paint('green', '✔') : paint('red', '✖')} ${finding.message}`);
    }
    if (findings.some((finding) => !finding.ok)) process.exitCode = 1;
  },
});

export default defineCommand({
  meta: { name: 'plugins', description: 'List bundled plugins, or check an extension schema.' },
  default: 'list',
  subCommands: { list, check },
});
