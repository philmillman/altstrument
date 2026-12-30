# altstrument plugin for `ifw`

What altstrument adds on top of the neutral [`ifw`](https://github.com/ifw-working-group/ifw-core) tool: the public schema of the `x-altstrument` block, and how `ifw publish altstrument` asks altstrument to read a project's `info.yaml`.

Instructions for authors are on the site: [Add a listing](https://altstrument.org/about/add-a-listing) (`src/pages/about/add-a-listing.astro`). Keep that page in step with this file.

The plugin is released from ifw-core. Its source is [`plugins/altstrument/`](https://github.com/ifw-working-group/ifw-core/tree/main/plugins/altstrument) there: `plugin.json`, the manifest, and `x-altstrument.v1.json`, the schema. Each change is a pull request on ifw-core with a bump file, and bumpy publishes it as the `ifw-plugin-altstrument@<version>` GitHub release of ifw-core. Authors install it with:

```bash
npm install -g instrument-firmware   # installs the ifw command
ifw plugins add altstrument
```

The first release is [`ifw-plugin-altstrument@0.1.0`](https://github.com/ifw-working-group/ifw-core/releases/tag/ifw-plugin-altstrument%400.1.0) (ifw-working-group/ifw-core#42), for `ifw` 0.2.0 or newer. `ifw plugins update` installs later releases.

## Files

| File | What it is |
|---|---|
| `x-altstrument.v1.json` | The copy of the `x-altstrument` v1 schema the site serves at its `$id`, https://altstrument.org/schema/x-altstrument/v1.json (`src/pages/schema/x-altstrument/v1.json.ts`). The plugin ships ifw-core's copy offline, so the two must match: change ifw-core's first, then copy it here. |

The manifest (`plugin.json`) is no longer kept here; change it in ifw-core.

## What an author may write in `x-altstrument`

Statements that are the author's own opinion or presentation choices (spec §3.2):

```yaml
x-altstrument:
  schema: https://altstrument.org/schema/x-altstrument/v1.json
  maturity: beta          # experimental | beta | stable
  featured_video: 2       # index into core `media`, when the main video isn't the first
  slug: my-firmware       # preferred page slug, for a new page only
```

- **`maturity`** is recorded as the author's statement, separate from altstrument's activity status. Pages don't show it yet.
- **`featured_video`** picks the embedded video and card thumbnail.
- **`slug`** names a new page. An entry that already has a page keeps its URL.

## What altstrument keeps on its own side

Never written by the author, and not in this schema (spec §3.3):

- **Status** (active, dormant, …): derived from release and commit dates, `archived` and `deprecated`.
- **`brick_risk`**: derived from the entry's `install` facts and the device's recovery paths.
- **Quality**, exclusions and pinning: altstrument's metrics and curators.
- **Concerns** (legal, trademark, redistribution): altstrument's judgment.
- **Tags**: curated here. An author's `tags` and `features` don't change them, and a seed never contains them.
- **Claimed**: altstrument derives it when a valid `info.yaml` is found in the repo an entry's `source` points at, matched by the forge's repo id. An author writing `claimed: true` would be grading themselves (#77).
- **Overrides** of author fields: a curator overlay, shown on the page as edited by altstrument.

## Publishing

`ifw publish altstrument` opens an issue on philmillman/altstrument through the author's own `gh` login. The issue is a pointer ("come look now"): altstrument reads the `info.yaml` from the repo itself, which is what shows the listing comes from the project.

Since `ifw` 0.3.0 an author can send one request per entry, so each project in a monorepo gets its own issue; older versions refused a second one for the same repository. The issue gives the entry's id even when the file doesn't pin one.

## Seeds

`ifw init --for altstrument` fetches a seed so an author's first `info.yaml` starts from what altstrument already shows on the entry's page:

```
https://altstrument.org/seed/{id}.json
```

`{id}` is the entry's computed fallback id (`ent_…`, spec §4.4): the forge host, the repo's numeric id and the entry's directory. altstrument serves one file per firmware entry whose `source` is on a recognised forge. Entries with no forge source, or hidden as stale, get none. When several altstrument entries share one repo and directory (one repo listed per device), they share one seed when they are the same project (same name): the entry whose page is canonical supplies the fields and the colliding entries' devices are unioned into `hosts`. When they are different projects, such as a monorepo listed by its root, no seed is served for that id, because one project's facts must never seed another's file.

```json
{ "site": "altstrument", "url": "<the entry's altstrument page>", "fields": { }, "references": { "description": "" } }
```

**What a seed contains.** `fields` holds core facts only, in core's shapes: `name`, `kind`, `summary`, `license` (and `license_notes`), `authors`, `homepage`, `source_status`, `hosts` as hardware registry ids (a tool's `runs_on` boards; the devices it serves go in `works_with`), and `links` (the project's own community links). `references.description` is altstrument's description, offered to the author to rewrite; it is never in `fields`.

**What a seed never contains.**

- altstrument's judgments: status, `brick_risk`, quality, concerns, tags, distribution.
- Author attestations: `hosts[].tested`, `project_status`, `deprecated`, `version_status`, `draft`.
- `id`, `schema`, `source` (core's `source` is for code that lives elsewhere than the repo) and any `x-` block.

Devices with no registry record are left out of `hosts`; when none map, `hosts` is omitted. `scripts/check-seed.ts` checks all of this against the built `dist/seed/` and the core JSON schema.

## Not yet in v1

- **`interface`** was floated in #78 but never defined. Left out; adding a field is a minor version.
- **Naming**: "plugin" vs "extension" (#78) is ifw-core's call. This folder follows ifw's current word, "plugin".
