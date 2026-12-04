import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { cancel, confirm, intro, isCancel, multiselect, select, text } from '@clack/prompts';
import { defineCommand } from 'citty';
import { stringify } from 'yaml';
import { collectFlag, fail } from '../lib/args.js';
import { detectProject, type Detected } from '../lib/detect.js';
import { INFO_FILENAMES, findInfoFile, parseInfo } from '../lib/document.js';
import { pinId } from '../lib/identity.js';
import { DISCOVERY_TOPIC } from '../lib/paths.js';
import { bundledSchema, currentSchemaUrl, findPlugin, plugins, type Plugin } from '../lib/plugins.js';
import { paint, report } from '../lib/report.js';
import { coreSchemaUrl, entryFields, entrySchema, loadCoreSchema, type JsonSchema } from '../lib/schema.js';
import { detectAgents, installSkills } from '../lib/skills.js';
import { validateDocument } from '../lib/validate.js';

type Json = Record<string, unknown>;

/** Raised when the user cancels a prompt. */
class Cancelled extends Error {}

interface Draft {
  name: string;
  kind?: string;
  summary?: string;
  authors: { name: string; url?: string }[];
  license: string;
  targets: string[];
  firmwareType?: string;
  toolRole?: string[];
  runtime?: string[];
  /** Pinned entry id. */
  id?: string;
  /** The newest tag, shown as a comment: `version` defaults to it. */
  newestTag?: string;
  /** False when the directory has no git remote, so the hosting repo is not known yet. */
  hasRemote: boolean;
}

const obj = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/** The enum values of a core property (or of its array items). */
function enumOf(schema: JsonSchema, field: string): string[] {
  const property = obj(obj(schema.properties)[field]);
  return list(property.enum ?? obj(property.items).enum);
}

const scalar = (value: unknown): string => stringify(value, { lineWidth: 0 }).trimEnd();
const flow = (values: string[]): string => `[${values.map(scalar).join(', ')}]`;

function mark(text: string, todo?: string): string {
  return todo ? `${text}  # TODO: ${todo}` : text;
}

function comment(text: string, prefix = '# '): string[] {
  return text
    .replace(/`/g, '')
    .split('\n')
    .map((line) => `${prefix}${line}`.trimEnd());
}

/** A commented stub of a site's `x-<site>` block, built from its public schema. */
function pluginStub(plugin: Plugin, schema: JsonSchema): string[] {
  const namespace = plugin.namespace!;
  const properties = obj(schema.properties);
  const required = new Set(list(schema.required));
  const title = plugin.title ?? plugin.name;
  const lines = [
    '',
    `# ${title}${plugin.illustrative ? ' (illustrative site)' : ''}: optional. Remove the leading "# " from the block and the fields you use.`,
    `# ${namespace}:`,
  ];
  for (const [key, raw] of Object.entries(properties)) {
    const property = obj(raw);
    if (key === 'schema' && typeof property.const === 'string') {
      lines.push(`#   schema: ${property.const}  # marks the block as a public extension, so tools check it`);
      continue;
    }
    const notes: string[] = [];
    if (typeof property.description === 'string') notes.push(property.description);
    const choices = list(property.enum);
    if (choices.length) notes.push(`One of: ${choices.join(', ')}.`);
    for (const note of notes) lines.push(...comment(note, '#   # '));
    lines.push(mark(`#   ${key}:`, required.has(key) ? 'required when the block is used' : undefined));
  }
  return lines;
}

function yamlFile(draft: Draft, schemaUrl: string, entry: JsonSchema, stubs: string[][]): string {
  const kinds = enumOf(entry, 'kind');
  const out: string[] = [`# yaml-language-server: $schema=${schemaUrl}`, `schema: ${schemaUrl}`];
  if (draft.id) out.push(`id: ${draft.id}  # permanent; never edit`);
  out.push(
    mark(`name: ${scalar(draft.name)}`),
    draft.kind ? `kind: ${scalar(draft.kind)}` : mark('kind: ""', `set to ${kinds.join(' or ')}`),
    draft.summary
      ? `summary: ${scalar(draft.summary)}`
      : mark('summary: ""', 'what it does, in one plain sentence; describe, do not judge'),
    'authors:',
  );
  if (draft.authors.length) {
    for (const author of draft.authors) {
      out.push(`  - name: ${scalar(author.name)}`);
      if (author.url) out.push(`    url: ${scalar(author.url)}`);
    }
  } else {
    out.push(mark('  - name: ""', "your name or your project's"));
  }
  out.push(
    draft.license === 'unspecified'
      ? mark('license: unspecified', 'an SPDX id such as MIT or GPL-3.0-only, or proprietary')
      : `license: ${scalar(draft.license)}`,
  );
  out.push(
    draft.targets.length
      ? `targets: ${flow(draft.targets)}`
      : mark('targets: []', 'device slugs in kebab-case, for example korg-nts-1; the one you first wrote for goes first'),
  );
  if (draft.kind === 'firmware') {
    const types = enumOf(entry, 'firmware_type');
    out.push(
      draft.firmwareType ? `firmware_type: ${scalar(draft.firmwareType)}` : `# firmware_type: ${types.join(' | ')}`,
    );
  } else if (draft.kind === 'tool') {
    const roles = enumOf(entry, 'tool_role');
    const runtimes = enumOf(entry, 'runtime');
    out.push(draft.toolRole?.length ? `tool_role: ${flow(draft.toolRole)}` : `# tool_role: [${roles.join(' | ')}]`);
    out.push(draft.runtime?.length ? `runtime: ${flow(draft.runtime)}` : `# runtime: [${runtimes.join(' | ')}]`);
  } else {
    out.push('# Once `kind` is set, add firmware_type (firmware) or tool_role and runtime (tool).');
  }

  out.push(
    '',
    '# Not written here, because sites read them from the repository: the source URL,',
    `# release dates and activity. \`version\` defaults to the newest tag${draft.newestTag ? ` (now ${draft.newestTag})` : ''}.`,
  );
  if (!draft.hasRemote) {
    out.push(
      '# This directory has no git remote yet. If the code will live somewhere other than',
      '# the repository that holds this file, set `source`.',
    );
  }

  const shown = new Set([
    'schema', '$schema', 'id', 'name', 'kind', 'summary', 'authors', 'license', 'targets',
    'firmware_type', 'tool_role', 'runtime',
  ]);
  const more = entryFields().filter((key) => !shown.has(key));
  out.push(`# More you can add (see \`ifw schema\`): ${more.join(', ')}.`);

  for (const stub of stubs) out.push(...stub);
  return `${out.join('\n')}\n`;
}

function jsonFile(draft: Draft, schemaUrl: string): string {
  const data: Json = { $schema: schemaUrl, schema: schemaUrl };
  if (draft.id) data.id = draft.id;
  data.name = draft.name;
  data.kind = draft.kind ?? '';
  data.summary = draft.summary ?? '';
  data.authors = draft.authors.length ? draft.authors : [{ name: '' }];
  data.license = draft.license;
  data.targets = draft.targets;
  if (draft.firmwareType) data.firmware_type = draft.firmwareType;
  if (draft.toolRole?.length) data.tool_role = draft.toolRole;
  if (draft.runtime?.length) data.runtime = draft.runtime;
  return `${JSON.stringify(data, null, 2)}\n`;
}

async function ask<T>(prompt: Promise<T>): Promise<Exclude<T, symbol>> {
  const answer = await prompt;
  if (isCancel(answer)) throw new Cancelled();
  return answer as Exclude<T, symbol>;
}

const options = (values: string[]) => values.map((value) => ({ value, label: value }));

/** Runs the prompts and fills `draft` in place. */
async function prompts(draft: Draft, core: JsonSchema, summaryLimit: number, kindGiven: boolean): Promise<void> {
  const properties = obj(core.properties);
  const targetPattern = new RegExp(String(obj(obj(loadCoreSchema().$defs).slug).pattern ?? '.'));
  const licensePattern = new RegExp(String(obj(properties.license).pattern ?? '.'));
  const nameMax = Number(obj(properties.name).maxLength ?? 120);

  draft.name = await ask(
    text({
      message: 'Project name',
      initialValue: draft.name,
      validate: (v) =>
        !v?.trim() ? 'Required.' : v.length > nameMax ? `${nameMax} characters or fewer.` : undefined,
    }),
  );
  draft.name = draft.name.trim();

  if (!kindGiven) {
    draft.kind = await ask(
      select({
        message: 'Kind: does it run on the device (firmware) or elsewhere (tool)?',
        options: options(enumOf(core, 'kind')),
        initialValue: draft.kind,
      }),
    );
  }

  draft.summary = (
    await ask(
      text({
        message: `Summary: what it does, in plain words, without judging it (up to ${summaryLimit} characters)`,
        initialValue: draft.summary ?? '',
        validate: (v) =>
          !v?.trim() ? 'Required.' : v.length > summaryLimit ? `${summaryLimit} characters or fewer.` : undefined,
      }),
    )
  ).trim();

  const targets = await ask(
    text({
      message: 'Targets: devices it is for, as comma-separated kebab-case slugs, the one you first wrote for first (for example korg-nts-1, daisy-seed)',
      placeholder: 'korg-nts-1',
      initialValue: draft.targets.join(', '),
      validate: (v) => {
        const items = (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        if (!items.length) return 'At least one target is required.';
        const bad = items.find((item) => !targetPattern.test(item));
        if (bad) return `\`${bad}\` is not a kebab-case slug such as korg-nts-1.`;
        return new Set(items).size === items.length ? undefined : 'Targets must be unique.';
      },
    }),
  );
  draft.targets = [...new Set(targets.split(',').map((s) => s.trim()).filter(Boolean))];

  draft.license = (
    await ask(
      text({
        message: 'License: an SPDX id (MIT, GPL-3.0-only), or proprietary / unspecified',
        initialValue: draft.license,
        validate: (v) => (v && licensePattern.test(v.trim()) ? undefined : 'Not a valid SPDX id or expression.'),
      }),
    )
  ).trim();

  if (!draft.authors.length) {
    const author = (await ask(text({ message: 'Author name (blank to fill in later)', initialValue: '' }))).trim();
    if (author) draft.authors.push({ name: author });
  }
  if (draft.kind === 'firmware') {
    draft.firmwareType = await ask(
      select({ message: 'Firmware type', options: options(enumOf(core, 'firmware_type')) }),
    );
  } else if (draft.kind === 'tool') {
    draft.toolRole = await ask(
      multiselect({ message: 'Tool role (space to select)', options: options(enumOf(core, 'tool_role')), required: true }),
    );
    draft.runtime = await ask(
      multiselect({ message: 'Runtime: where it runs', options: options(enumOf(core, 'runtime')), required: true }),
    );
  }
}

export default defineCommand({
  meta: {
    name: 'init',
    description: 'Create an info.yaml for a firmware or tool repo, prefilled from git and package files.',
  },
  args: {
    dir: { type: 'positional', required: false, description: 'Directory to write the file in. Default: the current directory.' },
    format: { type: 'string', default: 'yaml', valueHint: 'yaml|json', description: 'File format: yaml (info.yaml, with comments) or json (info.json).' },
    kind: { type: 'string', valueHint: 'firmware|tool', description: 'Whether this is firmware or a tool.' },
    for: { type: 'string', valueHint: 'site', description: "Add a commented stub of this site's `x-<site>` block (see `ifw plugins`). Repeatable." },
    offline: { type: 'boolean', description: 'Do not ask the forge for the repository id; mint an entry id instead of computing it.' },
    yes: { type: 'boolean', alias: 'y', description: 'No prompts: take what was detected and mark the rest with TODO.' },
    force: { type: 'boolean', description: 'Overwrite an existing file.' },
    skills: { type: 'boolean', description: 'Install the agent skill (--no-skills to skip it). Default: ask, or skip with --yes.' },
  },
  async run({ args, rawArgs }) {
    const dir = resolve(String(args.dir ?? process.cwd()));
    const format = String(args.format ?? 'yaml');
    if (format !== 'yaml' && format !== 'json') return fail(`--format must be yaml or json, not \`${format}\`.`);
    const core = entrySchema();
    const kinds = enumOf(core, 'kind');
    if (args.kind !== undefined && !kinds.includes(String(args.kind))) {
      return fail(`--kind must be one of: ${kinds.join(', ')}.`);
    }

    const existing = existsSync(dir) ? findInfoFile(dir) : undefined;
    if (existing && !args.force) {
      return fail(`${relative(process.cwd(), existing) || existing} already exists. Edit it, run \`ifw check\`, or pass --force to overwrite.`);
    }

    const stubs: string[][] = [];
    const sites: Plugin[] = [];
    for (const name of [...new Set(collectFlag(rawArgs, 'for'))]) {
      const plugin = findPlugin(name);
      if (!plugin) {
        return fail(`unknown site \`${name}\`. Known: ${plugins().map((candidate) => candidate.name).join(', ')}.`);
      }
      sites.push(plugin);
      const url = currentSchemaUrl(plugin);
      const schema = url ? bundledSchema(url) : undefined;
      if (schema) stubs.push(pluginStub(plugin, schema));
      else console.log(paint('dim', `${plugin.name} publishes no extension schema, so no block was added for it.`));
    }

    const summaryLimit = Number(obj(obj(core.properties).summary).maxLength ?? 280);

    const detected = existsSync(dir) ? detectProject(dir, { summaryLimit }) : {};
    const draft: Draft = {
      name: detected.name?.value ?? '',
      kind: args.kind ? String(args.kind) : undefined,
      summary: detected.summary?.value,
      authors: detected.author ? [{ ...detected.author.value }] : [],
      license: detected.license?.value ?? 'unspecified',
      targets: [],
      newestTag: detected.version?.value.version,
      hasRemote: Boolean(detected.source),
    };

    const sources: [string, Detected<unknown> | undefined][] = [
      ['name', detected.name],
      ['summary', detected.summary],
      ['license', detected.license],
      ['repository', detected.source],
      ['authors', detected.author],
      ['newest tag', detected.version],
    ];
    const found = sources.filter((entry): entry is [string, Detected<unknown>] => Boolean(entry[1]));

    const interactive = !args.yes;
    const skillsWanted = rawArgs.includes('--no-skills') ? false : rawArgs.includes('--skills') || args.skills === true ? true : undefined;

    try {
      if (interactive) {
        if (!process.stdin.isTTY) return fail('no terminal to ask questions in. Pass --yes to take the detected values.');
        intro(paint('bold', 'ifw init'));
      }
      if (found.length) {
        const show = (value: unknown): string => {
          if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 57)}…` : value;
          const fields = obj(value);
          return String(fields.name ?? fields.version ?? '');
        };
        const lines = found.map(([field, hit]) => `  ${field}: ${show(hit.value)}  ${paint('dim', `(from ${hit.from})`)}`);
        console.log(`Detected:\n${lines.join('\n')}`);
      } else {
        console.log('Nothing detected in this directory.');
      }
      if (interactive) await prompts(draft, core, summaryLimit, Boolean(draft.kind));
    } catch (error) {
      if (error instanceof Cancelled) {
        cancel('Cancelled. Nothing was written.');
        process.exitCode = 1;
        return;
      }
      throw error;
    }
    if (!draft.name) draft.name = resolve(dir).split('/').pop() ?? '';

    // An id from the start, so the entry keeps it wherever the repo moves.
    const offline = Boolean(args.offline) || process.env.IFW_OFFLINE === '1';
    const pinned = await pinId(existsSync(dir) ? dir : process.cwd(), { offline });
    draft.id = pinned.id;
    console.log(
      pinned.how === 'computed'
        ? `Entry id ${pinned.id}: computed from the repository, the value every site would compute.`
        : `Entry id ${pinned.id}: newly minted, because ${pinned.reason}.`,
    );

    const schemaUrl = coreSchemaUrl();
    const fileName = format === 'json' ? 'info.json' : 'info.yaml';
    const file = join(dir, fileName);
    const shown = relative(process.cwd(), file) || fileName;
    const body =
      format === 'json' ? jsonFile(draft, schemaUrl) : yamlFile(draft, schemaUrl, core, stubs);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, body);
    const others = INFO_FILENAMES.filter((name) => name !== fileName && existsSync(join(dir, name)));
    console.log(`\n${paint('green', 'Wrote')} ${shown}`);
    if (others.length) console.log(paint('yellow', `Note: ${others.join(', ')} is also in this directory. Keep only one.`));
    if (format === 'json' && stubs.length) {
      console.log(paint('dim', 'Extension stubs are comments, so none were added to the JSON file.'));
    }

    const result = await validateDocument({ ...parseInfo(shown, body), dir });
    console.log(`\n${report([result], 'pretty')}`);
    if (!result.valid) {
      console.log(
        paint(
          'yellow',
          `\n${shown} is not finished: it does not validate yet.${format === 'yaml' ? ' Fill in the TODO lines, then run `ifw check`.' : ' Fix the fields above, then run `ifw check`.'}`,
        ),
      );
      // Not a failure: the file was written. `ifw check` is the gate.
    }

    let wantSkills = skillsWanted;
    if (wantSkills === undefined && interactive) {
      try {
        wantSkills = await ask(
          confirm({ message: 'Install the ifw skill so coding agents can keep this file up to date?', initialValue: true }),
        );
      } catch {
        wantSkills = false;
      }
    }
    if (wantSkills) {
      try {
        const installs = await installSkills({ cwd: dir, agents: detectAgents(dir) });
        for (const install of installs) {
          const why = install.reason ? ` (${install.reason})` : '';
          console.log(`skill ${install.agent}: ${install.action} ${install.path}${why}`);
        }
      } catch (error) {
        console.log(paint('yellow', `Could not install the agent skill: ${(error as Error).message}. Carrying on.`));
      }
    }

    const site = sites.find((plugin) => plugin.publish)?.name ?? '<site>';
    console.log(
      [
        '',
        'Next steps:',
        '  1. ifw check   (and `ifw fix` for the changes it can make itself)',
        `  2. Commit and push ${fileName} to the root of the repo.`,
        `  3. ifw publish   adds the \`${DISCOVERY_TOPIC}\` topic, so every crawler finds it`,
        `  4. ifw publish ${site}   asks one site directly (\`ifw plugins\` lists them)`,
      ].join('\n'),
    );
  },
});
