# instrument-firmware (`ifw`)

`ifw` is a demo CLI for the `info.yaml` v1 draft spec ([docs/spec/info-yaml-v1.md](https://github.com/philmillman/altstrument/pull/56), from RFC 0001). It creates, checks, fixes and publishes the `info.yaml` metadata file that the spec puts at the root of each firmware or tool repo.

This is a scaffold to show how the pieces could work together. The spec is a draft, so field names and shapes will change. The package name and the command name are the spec's working names.

## Try it

Run these from this directory (`packages/instrument-firmware`). From the repo root the same CLI is `pnpm ifw <args>`. To use it in another repo, run `pnpm --filter instrument-firmware build` once and call `node <path to>/packages/instrument-firmware/bin/ifw.js <args>`. It is not on npm.

```sh
pnpm exec tsx src/cli.ts check examples/firmware/info.yaml
pnpm exec tsx src/cli.ts check examples/tool/info.yaml
```

Both pass. The tool example has two site blocks. `x-rackears` names its schema, so it is checked. `x-somesite` does not, so it is reported as unsupported and left alone.

```sh
pnpm exec tsx src/cli.ts check examples/invalid/info.yaml
```

This file is wrong on purpose. Part of its output:

```text
   2:1  warning  Name: unknown field `Name`; keys are lowercase snake_case, use `name`
   4:1  warning  summary: reads as a judgment (`best`, `powerful`). Say what it does instead; sites form their own view of quality
   8:1  warning  status: unknown field `status`; core has no status: each site derives activity from the repository. Declare end of life with `deprecated`
  11:1  warning  version: must be a string (put the value in quotes)
 12:12  error    features[0]: `wavetables` is another spelling of the `features` term `wavetable`; use `wavetable`
  17:5  error    artifacts[0]: a `url` download needs a `sha256`; without one consumers drop the artifact
  24:3  error    x-altstrument.maturity: must be one of: experimental, beta, stable  [x-altstrument]

✖ examples/invalid/info.yaml: 15 errors, 10 warnings, 1 info (checked against info v1, x-altstrument v1)
```

There are three levels, as in the spec's validation table. An error is something a site would reject or drop. A warning is kept but is probably not what the author meant. An info is a suggestion. Only errors give exit code 1, unless `--strict` is passed.

```sh
cp examples/invalid/info.yaml /tmp/info.yaml
pnpm exec tsx src/cli.ts fix --offline /tmp/info.yaml
```

`fix` makes the changes that have one right answer, and keeps comments:

```text
  + renamed `Name` to `name`
  + added `schema`
  + minted `id` ent_01M8Y9SJ8P20MAV88XZC6Y2123 (there is no forge remote yet)
  + quoted `version` ("1.50")
  + features: `wavetables` -> `wavetable`
  + moved `quantum-reverb` from features to tags (it is not in the vocabulary)
  + moved `midi-sync` from tags to features as `midi-clock`
  + added `schema` to `x-altstrument`
```

```sh
DIR=$(mktemp -d)
pnpm exec tsx src/cli.ts init --yes --for altstrument "$DIR"
pnpm exec tsx src/cli.ts check "$DIR/info.yaml"
```

`init --yes` writes a file from what it can detect, pins an entry id, and marks the rest with `# TODO`. In an empty directory the result does not pass `check` yet, and the output says what is missing.

```sh
pnpm exec tsx src/cli.ts publish altstrument --dry-run --file examples/firmware/info.yaml
```

This prints the GitHub issue that `publish altstrument` would open, and sends nothing. The issue is a pointer: the repository, the path and commit of the file, and the entry id. It does not carry the file's contents.

## Commands

| Command | What it does |
| --- | --- |
| `ifw init [dir]` | Writes `info.yaml` (or `info.json` with `--format json`), prefilled from the README, LICENSE, package.json and git, with a pinned `id`. `--yes` skips prompts and leaves `# TODO` lines. `--for <site>` adds a commented stub of that site's block. `--skills` installs the agent skill. `--offline` mints the id without asking the forge. |
| `ifw check [files...]` | Checks files against the core schema, each public `x-<site>` block against its own schema, and the rules a schema cannot express. A monorepo index is followed to the files it names. `--schema <file>` uses a local extension schema. `--online` downloads extension schemas that are not bundled. `--strict` fails on warnings. `--format pretty, json or github`. `ifw validate` is the same command. |
| `ifw fix [files...]` | Pins an `id`, adds `schema`, quotes numeric versions, respells keys, and sorts terms between `features` and `tags`. `--dry-run` lists the changes. |
| `ifw publish` | Adds the `instrument-firmware` topic to the GitHub repository, so crawlers find it. |
| `ifw publish <site>` | Asks one site to list the project, by sending a pointer to the file. `--dry-run` prints what would happen. `--yes` skips the confirmation. |
| `ifw schema [site]` | Prints the core JSON Schema, or a bundled extension schema. |
| `ifw vocabulary` | Lists the `features` terms with their definitions and aliases. |
| `ifw plugins` | Lists the bundled sites. `ifw plugins check <file>` checks an extension schema. |
| `ifw guide` | Prints the author guide. |
| `ifw skills install` | Installs the agent skill as `.claude/skills/ifw/SKILL.md`, a marked block in `AGENTS.md`, or both. |

## How checking works

Structure comes from JSON Schema files, validated with Ajv. The core is `schemas/info/v1.json`. Rules that a schema cannot express are in `src/lib/checks.ts`: rules across fields, rules against the vocabulary, and rules about the repository around the file (an artifact `file` exists, `version` matches the newest tag).

The schema carries four keywords that `ifw` reads and other validators ignore: `errorMessage`, `severity` (for rules the spec says warn), `vocabulary`, and `formerFields` (the hint for a field an earlier draft had).

The schema file is closed, so an editor flags unknown keys. `ifw check` reports them as warnings, because the spec says consumers keep and ignore them.

## Extensions

There is no registry of namespaces. A block says for itself what it is:

```yaml
x-altstrument:
  schema: https://altstrument.org/schema/x-altstrument/v1.json   # public: checked against this schema
  maturity: beta

x-somesite:        # unsupported: no schema, so nothing checks it
  anything: goes
```

An extension schema covers its own block only. It cannot add rules to core fields.

A plugin is a folder under `plugins/` with what one site adds to the neutral tool: an offline copy of its public schema, and how to ask it for a listing. Checks a schema cannot express live in `src/plugins/`. The altstrument plugin checks that `featured_video` points at a video, that `interface` entries name real modes, and that `maturity: stable` has a release behind it.

`rackears` and `fwradar` are illustrative. Neither site defines or endorses what is here. `rackears` shows a second public extension, and `fwradar` shows a site with no published schema.

## Publishing

The spec has no push step. Sites find a repo by its topic or are given its URL, read the file themselves, and review the change on their side. So `publish` only makes the project findable.

`ifw publish` adds the `instrument-firmware` topic through the `gh` CLI. `ifw publish <site>` uses the method in that site's plugin: `github-issue` opens an issue on the site's repository, and `mock` prints the pointer and sends nothing. Both real paths act under the author's GitHub account, so they show what they will do and ask first. Without a terminal they refuse unless `--yes` is passed. `IFW_GITHUB_REPO=owner/repo` sends the issue to another repository, for testing.

`publish` stops when the file has errors, when it says `draft: true`, or when it is not committed and pushed, because a pointer to a file the site cannot fetch is no use.

## Entry ids

`ifw init` and `ifw fix` write the id every site would compute for the repo: a hash of the forge hostname, the repository's numeric id and the directory of the file (spec section 6.2). The example in the spec is a test case here. Reading the numeric id means asking the forge, through `gh` or its public API. With `--offline`, or with no recognised forge, they mint a ULID instead.

## Agent skill

`ifw skills install` puts a skill in the repo so coding agents know the file exists and how to check it. The skill is a pointer: it sends the agent to `ifw guide`, `ifw schema` and `ifw vocabulary`, and says the guide wins. It also tells the agent to publish only when the user asks.

## Where this goes beyond or falls short of the spec

- The schema host is a placeholder (`instrument-firmware.example`). The spec has not named one.
- The `features` vocabulary and the list of evaluative words are placeholders in `schemas/vocabulary/`.
- `targets` are checked by shape only. There is no shared device list to resolve them against.
- Only github.com, gitlab.com and codeberg.org count as recognised forges. The spec also covers self-hosted Forgejo and Gitea, which `ifw` cannot tell from a plain website.
- `license` is checked by shape, not against the SPDX list.
- A fork that copied its parent's `id` is not detected. That needs a record of which repository used the id first.
- Nothing is downloaded to verify a `sha256`, and `release_asset` patterns are not looked up.
- `interface` control ids are not checked against a device, because no control profiles exist yet.
- `info.json` is accepted as well as `info.yaml`. The spec only names `info.yaml`.
- An artifact or media `file` is resolved relative to the metadata file. The spec says "in this repo" and does not say from where.
- `ifw publish <site>` and the plugin manifest are not in the spec. The spec expects sites to offer a request form that takes a repo URL.
- Not built: `llms.txt`, the GitHub Action, the tolerant ingestion mode sites use, and the crawler.

## Layout

- `bin/ifw.js`: entry point. It loads `dist/cli.js`, so build first.
- `schemas/info/v1.json`: the core schema. `schemas/vocabulary/`: the placeholder lists.
- `plugins/<site>/`: `plugin.json` and the site's extension schema.
- `guide/author-guide.md`: the author guide. `skills/ifw/SKILL.md`: the agent skill.
- `examples/`: `firmware/`, `tool/` and `monorepo/` are valid. `invalid/` has deliberate problems.
- `src/commands/`: one file per command. `src/lib/`: checking, fixing, ids, plugins, git and output. `src/plugins/`: site checks. `src/publishers/`: the topic, the issue and the mock.
- `test/`: `pnpm test` runs the tests, and `pnpm typecheck` type-checks source and tests.
