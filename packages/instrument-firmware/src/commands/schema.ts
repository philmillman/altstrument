import { defineCommand } from 'citty';
import { fail } from '../lib/args.js';
import { bundledSchema, currentSchemaUrl, findPlugin, plugins } from '../lib/plugins.js';
import { loadCoreSchema } from '../lib/schema.js';

export default defineCommand({
  meta: {
    name: 'schema',
    description: 'Print a JSON Schema: the core, or the public schema of a bundled extension.',
  },
  args: {
    extension: {
      type: 'positional',
      required: false,
      description: 'A bundled extension, by namespace or plugin name (`x-altstrument`, `altstrument`). Default: the core schema.',
    },
  },
  run({ args }) {
    if (!args.extension) {
      console.log(JSON.stringify(loadCoreSchema(), null, 2));
      return;
    }
    const plugin = findPlugin(String(args.extension));
    const url = plugin && currentSchemaUrl(plugin);
    if (!plugin || !url) {
      const known = plugins()
        .filter((candidate) => currentSchemaUrl(candidate))
        .map((candidate) => candidate.namespace)
        .join(', ');
      return fail(`no bundled schema for \`${String(args.extension)}\`. Bundled extensions: ${known}.`);
    }
    console.log(JSON.stringify(bundledSchema(url), null, 2));
  },
});
