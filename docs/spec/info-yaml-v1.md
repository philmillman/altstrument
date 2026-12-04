# `info.yaml` v1: draft spec

Status: **draft for discussion**. Nothing here is implemented.
Context: RFC 0001 §5.7 (repo-native metadata), next step #5 (Phil and Dune).

TODO:
- replace "altstrument" with extension wording
- support base info.yaml that is huge + importability of a hierarchy (monorepo use case)
- don't worry about promotion of properties into core in v0
- Testing should come out of core
- Substitution rules for field "the value of this field exists over here" (core says whether or not this is allowed) "Do you allow a top level field to be duplicated in extension field?" something like $fieldname + "my special thing" (kep as simple as possible). Add an arbitrary block of variables. use them in fields below the variables. 
- OPEN: Do we allow runtime data? When/how would folks retrieve that (not v1 but placeholder?)
- 


## 1. Two levels

| Level | What | Who defines it | Where it lives |
|---|---|---|---|
| **Core** | Ground truths about the firmware: facts with no opinions | RFC 0001, shared by every site | top-level keys of `info.yaml` |
| **altstrument profile** | What altstrument adds: author-stated preferences and self-assessments, altstrument-only features, and altstrument's own derived and editorial judgments | altstrument | `x-altstrument:` in `info.yaml` (author-written), plus altstrument's own data (derived and curated) |

Other sites add their own `x-<site>:` profiles the same way. A consumer reads core and ignores namespaces it doesn't know (RFC §5.8). Namespaces are first come, first served for now, with no registry. How a site combines author data with its own (overrides, precedence) is up to that site; core only defines what the file says.

### 1.2 Public and unsupported extensions

A namespace is **unsupported** by default. Its owner can change it at any time, and other consumers may read it at their own risk.

An owner can make a namespace **public** by giving the block a `schema` URL:

```yaml
x-altstrument:
  schema: https://altstrument.org/schema/x-altstrument/v1.json   # public: versioned, others may depend on it
  interface: { … }
```

- A public extension is versioned like core: additions are minor, breaking changes are major, and the major version is in the URL. Validators check the block against its schema.
- No registry is needed, because the file says which kind each block is.
- **Promotion:** when a second party wants to rely on a field in someone else's namespace, that field is proposed for core through the Schema Working Group. A promoted field keeps its name and shape (`x-altstrument.interface` → `interface`), and the owner keeps accepting the old location for one major version.

`x-altstrument` is public from the start.

### 1.1 The core test

A field belongs in core only when **anyone reading the repo would write the same value**. It is a fact, checkable against the code, the releases or the hardware.

TODO: Deprecated needs to be a top level property AND a property of a version too (likely main case is prop of version)

| Passes (fact) | Fails (opinion, judgment or threshold) |
|---|---|
| "installs over USB DFU", "writes the bootloader" | "low risk", "can brick" (a judgment about severity) |
| "the author tested 1.3 on the MK II" | "stable", "works well" |
| "requires a build step", "runs in the browser" | "newcomer-friendly" |
| "last release 2026-03-01" (derived) | "active" / "dormant" (a threshold someone chose) |
| "deprecated, superseded by X" (the author's declared fact) | "recommended", "best for beginners" |
| `midi-clock` (a feature it has) | `essential`, `experimental` as tags |

Prose (`summary`, `description`) and free `tags` can't be checked mechanically. The core rule for them is **descriptive only**: what it does, not how good it is. Validators can flag obvious superlatives, but that is guidance, not enforcement.

TODO: consumer level decide whether this flows or not (incl. prescribed tags) Do not allow DDOS of consumers via tag flood

**Three kinds of value lists:**

| Kind | Fields | Changed by |
|---|---|---|
| Spec-defined lists (structural) | `kind`, `firmware_type`, `tool_role`, `runtime`, `install.*`, `built_with.languages` | spec versions (additions minor, removals major) |
| Governed vocabulary (descriptive) | `features` | the Schema Working Group, under checkable admission criteria (§11) |
| Open | `tags`, `built_with.frameworks` | nobody. `tags` are free, descriptive only, and the source for new `features`. Frameworks get spelling suggestions. |

When a useful field fails the test, the fix is usually to **put the underlying facts in core and let each site derive its own label**. Examples: `audience` becomes artifacts + `source_status` + `runtime`; `brick_risk` becomes `writes` + `mechanism` + `recovery`; `status` becomes release and commit dates.


TODO: CUT this section
## 2. What the Workshop Computer experience taught us

| WC learning | v1 rule |
|---|---|
| Keys are case- and punctuation-insensitive. `Name`/`name` and `License`/`license` both exist in the wild, so every consumer has to normalise. | One spelling per key: lowercase `snake_case`. |
| `Version: 1.5` parses as a number. | Strings are strings. The validator flags unquoted numerics, and `fix` quotes them. |
| `Status` is free text (`Released`, `Beta`, `WIP`) and mixes the author's opinion with activity. | Core has no status. Activity is derived by each site. The author's maturity label moves to the profile. |
| `License` is free text, so it needs an alias table. | SPDX expression, or `proprietary` / `unspecified`. |
| `Creator: A, B` is split on commas and "and". | `authors` is a list of objects. |
| `date-updated` goes stale. | No authored dates. They are derived from git and releases. |
| `uf2:` with path or URL + sha256 + `flash_size` works and drives a browser flasher. | Core `artifacts`, generalised. |
| `Editor` is overloaded. | A companion tool is its own entry, linked by `companion_of`. |
| `panel` / `controls` is rich but tied to one device. | altstrument profile `interface`, with a path to core (§5.2). |
| Unknown keys warn instead of failing. `draft` flag. | Same. |

## 3. Core

### 3.1 Minimal file

TODO: add related-targets

```yaml
# yaml-language-server: $schema=https://<tbd>/info/v1.json
schema: https://<tbd>/info/v1.json
id: ent_01JDXK8Q2V7N3R5T6Y8Z9A0B1C
name: Example Firmware
kind: firmware
summary: Replaces the NTS-1 stock OS with a four-voice wavetable engine.
authors:
  - name: Jane Doe
    url: https://github.com/janedoe
license: GPL-3.0-only
targets: [korg-nts-1]
```

Required: `schema`, `name`, `kind`, `summary`, `authors`, `license`, `targets`.

### 3.2 All core fields

```yaml
# yaml-language-server: $schema=https://<tbd>/info/v1.json

# ---- identity ----
schema: https://<tbd>/info/v1.json   # REQUIRED. Major version in the URL. Marks the file as ours.
id: ent_5VRP0NJCM9QH9P6XS69T92HEC4   # RECOMMENDED. Pinned by `ifw init`/`fix` (the computed fallback, or a ULID off-forge). Never edit. Required when not on a recognised forge (§6.2).
draft: false                          # OPTIONAL. true: not ready to be listed anywhere.

# ---- what it is ----
name: Example Firmware                # REQUIRED
kind: firmware                        # REQUIRED. firmware (runs on the device) | tool (runs elsewhere)
summary: >-                           # REQUIRED. 1 to 280 characters, descriptive, no evaluative language.
  Replaces the NTS-1 stock OS with a four-voice wavetable engine.
description: |                        # OPTIONAL. Markdown, descriptive.
  …

# Shared vocabulary (RFC §5.3). Each term has a written definition, so the
# classification is checkable.
firmware_type: full-replacement       # kind: firmware. full-replacement | framework | engine | app | content-pack | user-plugin | reference-template
tool_role: [editor, librarian]        # kind: tool. editor | librarian | flasher | patcher | sdk | emulator | companion | converter | utility
runtime: [on-device]                  # browser | desktop | mobile | cli | on-device | daw-plugin
features: [wavetable, polyphonic, midi-clock]   # governed vocabulary, each term defined. An unknown term is an error; `fix` moves it to tags.
tags: [granular-looper]               # open, lowercase kebab-case, descriptive only. Site-neutral.

# OPTIONAL. Implementation. When omitted, consumers fall back to the host's detected languages.
built_with:
  languages: [cpp, c]                 # spec-defined list: c | cpp | rust | lua | python | javascript | typescript | faust | max | pd | supercollider | assembly | other
  frameworks: [libdaisy, daisysp]     # open, kebab-case; SDKs and libraries (not hardware, which goes in targets). The validator suggests canonical spellings.

# ---- who and terms ----
authors:                              # REQUIRED, at least one
  - name: Jane Doe
    url: https://github.com/janedoe
license: GPL-3.0-only                 # REQUIRED. SPDX expression | proprietary | unspecified
license_notes: Wavetables in assets/ are CC-BY-4.0.
# OPTIONAL. Defaults to open. Describes the firmware's code, not this repo.
# Not open: this repo holds metadata (and maybe binaries) only; then
# homepage or a purchase artifact is required.
source_status: open                   # open | patcher-only | binary-only | closed

TODO: distribution instead of host (this is existing) with multiple dists each has metadata, one is patch-your-own
TODO: works-with relationship with a device and a role on that relationship with a fixed set of options (zero or more is allowed):
- Controller
- Flasher
TODO: resolve distribution vs runs_on vs targets vs artifacts tension 
- distributions with artifacts as optional child 
- Rename existing targets to hosts (top level list of devices a firmware/tool runs on)

TODO: hardware revisions: do they have their own separate unique iDs?

# ---- what it runs on (RFC §5.2) ----

TODO: anything firmware specific needs to move to distributions/artifacts

TODO: Testing in core is limited to author attestation
TODO: Future-looking: attestation on testing (artifacts? Signed CI stuff / YouTube? etc)

targets:                              # REQUIRED. Device | variant | platform, by shared slug, alias or id
  - korg-nts-1
  - device: korg-nts-1-mk2
    requires_stock: ">=1.2"           # OPTIONAL
    tested:                           # OPTIONAL. A fact: the author ran this version on this target.
      - version: "1.3.0"
        result: works                 # works | broken. Anything community-sourced is aggregator data, not here.
        on: hardware                  # OPTIONAL. hardware | emulated. Omitted: unspecified (never assumed hardware).
        automated: true               # OPTIONAL. Run by CI (hardware-in-the-loop or emulator), not by hand.
runs_on: [m5stack-cardputer]          # kind: tool only. Boards the tool itself runs on as firmware.

# ---- lifecycle facts ----
version: "1.3.0"                      # OPTIONAL. Defaults to the newest tag or release.
deprecated: false                     # OPTIONAL. The author declares end of life.
superseded_by: ent_01J…               # OPTIONAL. With deprecated: true.

# ---- relations ----
based_on: ent_01J…                    # entry id, alias or repo URL. Only when NOT a GitHub fork.
companion_of: ent_01J…
same_as: [https://patchstorage.com/example-firmware/]

# ---- getting it onto the device ----
artifacts:
  - file: build/example-1.3.0.bin     # in this repo. Consumers compute sha256.
    format: bin                       # uf2 | bin | hex | syx | dfu | zip | elf | other
    name: Example 1.3.0
  - release_asset: "example-*.bin"    # newest GitHub release asset matching the pattern. No hash in the file; consumers record it at crawl time.
    format: bin
  - url: https://example.com/example-1.3.0-mk2.bin
    sha256: e3b0c442…                 # REQUIRED with url
    format: bin
    target: korg-nts-1-mk2            # OPTIONAL. This build is only for that device or variant.
  - url: https://example.com/store
    kind: purchase                    # download (default) | purchase | installer-page
  - file: build/example-full.bin
    format: bin
    # OPTIONAL. Overrides any `install` field below for this artifact only.
    install: { mechanism: [swd-jtag], writes: full-flash, recovery: external-programmer, requires_hardware: [st-link] }

# Facts behind risk (RFC §5.4). No level: each site derives its own.
# The entry-level default; an artifact's own `install` overrides any of these fields.
# Recovery that depends on the hardware (e.g. a mask-ROM rescue on one variant)
# belongs on the device or variant in the hardware graph, not here.

TODO: Don't love install as the name, should be a device property with potential firmware-specific override (per-version). Device itself has a bootloader location ie. writable vs read-only / ROM vs flash. Firmware flash access - extension prop

install:
  method: download                    # download | browser-installer | patch-your-own | source-only | commercial
  mechanism: [usb-dfu]                # usb-dfu | uf2 | sd-card | midi-sysex | web-installer | vendor-updater | swd-jtag | other
  writes: app-region                  # app-region | bootloader | full-flash | external-storage-only | unknown
  recovery: built-in-rescue           # documented path: built-in-rescue | vendor-tool | external-programmer | none-known | unknown
  recovery_notes: Hold SHIFT on power-up for mask-ROM DFU.
  notes: |                            # Markdown, the steps
    …
  requires_hardware: [usb-c-cable]    # dev_hardware node slugs (RFC §5.2), e.g. st-link

# ---- pointers ----
TODO: media should be top level and then version specific override

media:                                # links to demos. The first video is the author's main one.
  - { type: video, url: "https://www.youtube.com/watch?v=…", version: "1.3.0" }
  - { type: audio, url: "https://soundcloud.com/janedoe/demo" }
  - { type: image, file: docs/screenshot.png, alt: Main page }
homepage: https://janedoe.dev/example        # OPTIONAL. Project site, forum thread or installer page (RFC core field).
source: https://codeberg.org/janedoe/example  # OPTIONAL. ONLY when the code isn't in this repo; otherwise the hosting repo (RFC core field, always filled in the feed).
links:                                # everything else
  manual: https://janedoe.dev/example/manual
  changelog: CHANGELOG.md
  discussion: https://discord.gg/…    # the project's own community
  editor: https://janedoe.github.io/editor/

# ---- site profiles ----
x-altstrument: { … }                  # §4
```

### 3.3 Derived core facts (never authored; any site can compute them)

`source` (the hosting repo), `versions[]` with dates, last commit and last release dates, `archived` (the repo's archived flag), fork parent, `updated_at` / `revision` (RFC §5.6), artifact `sha256` for repo files. These are facts, so they are core, but they come from the repo, not the file.

Core is host-neutral: the file can live on any forge or website that serves it at a raw URL. Derived facts are **best effort per host**, because each depends on that host's API. A plain website yields none. `release_asset` only works on hosts with a releases API that the consumer supports.

**Availability, derived from `source_status` and what can be downloaded** (releases, or artifacts other than `purchase`), per target where artifacts name one:

| `source_status` | Releases or artifacts | Derived |
|---|---|---|
| `open` | yes | downloadable |
| `open` | no | `needs_build`: source-only, you build it yourself |
| not `open` | yes | downloadable or purchasable |
| not `open` | no | `nothing_installable`: announced, nothing to install yet |

Neither is authored. Whether open code is ready to use is a judgment, so it belongs in a site profile (for example `x-altstrument.maturity`).

## 4. altstrument profile

### 4.1 `x-altstrument`: what the author may write

Author statements that are opinion, self-assessment or presentation, plus altstrument-only features. Validated by altstrument's tooling, and ignored by other sites.

```yaml
x-altstrument:
  schema: https://altstrument.org/schema/x-altstrument/v1.json   # public extension (§1.2)
  maturity: stable                # experimental | beta | stable. The author's own judgment.
  featured_video: 0               # index into media[] when the main one isn't the first
  interface: { … }                # §5.2
  slug: example-firmware          # preferred URL slug on altstrument
```

### 4.2 What altstrument adds on its own side (not in the author's file)

| altstrument field | Built from |
|---|---|
| `status` (active / maintained / dormant / archived / announced) | derived dates + `archived` + `deprecated` + `nothing_installable` (§3.3), by altstrument's thresholds |
| `brick_risk` / risk level | core `install.writes` / `recovery` / `mechanism`, by the CONTRIBUTING "Setting brick_risk" rule |
| audience label ("newcomer-friendly") | derived `needs_build` (§3.3), `runtime`, `install.method` |
| quality rating | GitHub metrics, catalog relations |
| `concerns[]`, exclusions | curators (RFC §5.9) |
| primary device (page URL, owning device page) | the first listed target; a curator can override it |
| `pinned`, `hide`, stale hiding | curators |
| overrides of author fields | curator overlay, shown on the page as "edited by altstrument" |

An author can't set these. Opinions about a project from the project itself would undermine them.

### 4.3 Ingestion and review

To begin with, **every change is reviewed**. A crawl that finds a new or changed `info.yaml` opens a PR in the altstrument repo with the resulting entry diff (the same flow as the release sync), and nothing goes live until it is merged. Once there's a track record, routine edits may skip review, with only new entries, `targets` changes and new artifact hosts still reviewed.

## 5. Field placement (for review)

### 5.1 Decisions

| Field | Level | Reason |
|---|---|---|
| name, kind, summary, description, authors, license, targets, version, artifacts, links, media, based_on, same_as, companion_of, runs_on, requires_stock | core | facts |
| firmware_type, tool_role, runtime | core | facts, given a defined vocabulary |
| features | core | descriptive facts from the governed vocabulary ("has MIDI clock"), each term defined |
| tags | core | open and descriptive. Site-neutral, so every site reads them. Feeds promotion into `features`. |
| built_with | core | facts about the implementation, readable from the repo |
| install.mechanism / writes / recovery / requires_hardware | core | facts about the install |
| targets[].tested | core | fact about what the author did, stated as one |
| deprecated, superseded_by | core | the author's declared fact |
| status (activity) | altstrument, derived | thresholds are opinion |
| risk level, brick_risk | altstrument, derived | judgment |
| audience | altstrument, derived | opinion |
| maturity | `x-altstrument`, author | self-assessment |
| featured video | `x-altstrument`, author | presentation |
| quality, concerns, pinning | altstrument, curated | editorial |

### 5.2 `interface`: altstrument profile first, core candidate

What each knob, jack, LED and switch position does is factual. But it needs **control profiles** on device and platform nodes (ids, kinds, positions), which only altstrument would maintain at first. So v1 puts it in `x-altstrument.interface`, and it is proposed for core once the hardware graph carries profiles that other sites use.

```yaml
x-altstrument:
  interface:
    modes:
      - { id: mix, name: Mix, trigger: "switch-z=up" }
    controls:
      - { id: knob-main, name: Reverb, description: Wet/dry into an 8 s plate }
      - { id: knob-main, when: mix, name: Volume }      # WC when.z override semantics
      - { id: audio-in-1, name: Reverb In 1, signal: audio }
    gestures:
      - { control: switch-z, action: tap, name: New piece }   # WC switch.tap
    leds:
      - { id: led-0, name: Piano (left) }
```

Validated against the target's control profile when one exists. Workshop Computer is the first profile.

## 6. Location, identity, discovery

### 6.1 File

- One file is one entry, at `info.yaml` in the repo root.
- Monorepos put one per project folder. The root may hold an index with only `schema` and `projects: ["releases/*/info.yaml"]`.
- The filename is `info.yaml` (for now). A file only counts when `schema:` is the shared URL, which avoids collisions with unrelated `info.yaml` files.

### 6.2 Identity

Entry ids are opaque, permanent and prefixed `ent_` (RFC §5.1). `ent_` covers firmware and tools alike, so correcting `kind` never changes an id.

**Optional in the file, the same everywhere.** When `id` is absent, every consumer computes the same **fallback id** from stable facts, with no coordination:

| Part | Value | Example |
|---|---|---|
| host | the forge's lowercase hostname, no scheme or `www` | `github.com`, `codeberg.org`, `gitlab.com`, `git.example.org` |
| repo id | the forge's permanent numeric repository id, in decimal (GitHub `GET /repos/{owner}/{repo}` → `id`; GitLab project `id`; Forgejo/Gitea `/api/v1/repos/{owner}/{repo}` → `id`). It survives renames and transfers. | `1417378941` |
| dir | the directory holding `info.yaml`, relative to the repo root: forward slashes, no leading or trailing slash, case kept, Unicode NFC, `.` for the root. The directory, not the file, so `info.yml` ↔ `info.yaml` changes nothing. The branch is not part of it. | `.`, `releases/03_Turing_Machine` |

```
key = "<host>:<repo-id>:<dir>"                 github.com:1417378941:.
id  = "ent_" + Crockford base32 (the ULID alphabet) of the first 16 bytes of SHA-256(UTF-8 key), cut to 26 characters
                                               ent_5VRP0NJCM9QH9P6XS69T92HEC4
```

- **Pinning:** `ifw init` and `ifw fix` write the computed id into the file, so a project has one id whether or not it was written down. A pinned id then survives the things that would change the computed one: moving to another host, moving the folder in a monorepo, or re-creating the repo.
- **Minted ULIDs:** used only when there is no forge repo id: before the repo exists at `init`, or for files on a plain website or an unsupported host. For files not on a recognised forge, `id` is **required** (a validation error), because the only other key would be the URL.
- **Changed ids:** when a known repo appears with a different `id`, consumers record the old id as an alias.
- **Forks:** a fork carrying a copied `id` is detected (a different repo id from the first one seen). `ifw check` in the fork warns, offers to replace it with the fork's own computed id, and suggests `based_on`.

### 6.3 Discovery

The GitHub topic `instrument-firmware` (for now). Crawlers search for it, and site request forms can also accept a repo URL.

In v1 the schema repo's crawler searches GitHub only. Projects on other hosts (Codeberg, GitLab, SourceHut, a plain website) are added by URL through a site's request form. Later additions: topic crawling on Codeberg/Forgejo and GitLab, and a well-known URL (`/.well-known/instrument-firmware.yaml`) for sites with no forge.

## 7. Validation

| Level | Core examples | altstrument profile examples |
|---|---|---|
| error | missing required key; invalid SPDX; target that resolves to nothing; missing `file:`; `url` artifact without `sha256`; value outside the vocabulary; no `id` on a file outside a recognised forge; `source_status` other than `open` with no `homepage` or purchase artifact | `interface` id not in the control profile |
| warning | unknown core key; unquoted numeric `version`; `version` ≠ newest tag; `firmware_type` on a tool; evaluative words in `summary` or `tags`; a tag that is an alias of a `features` term (`fix` moves it) or looks like a respelling of a common tag; `release_asset` on a host the validator can't read releases from (use `url` + `sha256`) | `maturity: stable` with no release |
| info | no `id` on a recognised forge (`ifw fix` pins the computed one), no artifacts, no `install` facts | no `interface` on a target that has a profile |

**Consumer behaviour on errors** (every site does the same, so a file never shows on one site and not another). Validation is strict for authors, and ingestion is tolerant for consumers:
- **Reject the file** on a YAML syntax error, or when a required field is missing or invalid. A file whose targets are all invalid counts as missing `targets`.
- **Drop and report** any other invalid value, at the smallest unit that contains it: one artifact, one target, one media item or one field. Use the rest of the file.
- **Always drop** an artifact with a missing or malformed `sha256` where one is required. Never offer it as a download.
- **Keep and ignore** unknown keys (a warning).
- Dropped values are reported to the author (in altstrument's case, in the sync PR, §4.3). `ifw check` and the GitHub Action fail on any error, so authors catch problems before a crawler does.

**Tooling.** The neutral package (working name `instrument-firmware`, CLI `ifw`) is published from the schema repo. It has:
- the validator library and CLI (`ifw check`), covering structure plus the cross-file and network rules: target resolution against the shared device list, files, `sha256`, release tags;
- `ifw init` (works out what it can from the repo) and `ifw fix`;
- a GitHub Action for authors' repos;
- validation of any public extension against its `schema` URL.

The core JSON Schema (`/info/v1.json`) is generated from the same source as the validator. altstrument's extra checks (`interface` control profiles), its sync and review PRs (§4.3) and its page preview are an `ifw` plugin, or live in the altstrument repo. Its extension schema is published at `https://altstrument.org/schema/x-altstrument/v1.json`.

**Author and AI-assistant support.**
- **One source of truth:** an author guide in the schema repo. It states the facts-only rule plainly, with examples of descriptive and evaluative wording.
- **Thin pointers to it:** an `llms.txt` and an author skill. Each says the guide wins over it, so they never drift from it.
- **Fix-oriented messages from `ifw check`,** so a person or an assistant can draft, check and repeat. For evaluative words it suggests a concrete rewrite. The recommended path is `ifw init` → `ifw check`.
- **Discovery:** the schema site lists the JSON Schema and vocabulary in an RFC 9727 API catalog, and its robots.txt welcomes AI input.
- **Editor support** comes from the `# yaml-language-server: $schema=…` comment that `ifw init` writes. The schema is not registered with SchemaStore by filename, because `info.yaml` is too generic and would match unrelated files.
- The schema repo's crawler follows robots.txt, Content-Signal and exclusion lists, even for repos carrying the topic.

## 8. Where this differs from the RFC strawman

1. **No `status` in core, in the file or as a shared label.** It is derived per site (it fails the core test). Core has derived dates, `archived`, `nothing_installable` (which covers the RFC's `announced`) and the authored `deprecated` instead. Sites can publish their own labels in `x-<site>.status`.
2. **No `audience` in core.** Consumers derive it from `runtime`, `install.method` and the derived `needs_build` (§3.3). There is no authored build flag.
3. **The block is `install`, not `install_risk`, and its risk `level` is computed per site, and `assessed_from` is provenance in the feed only.** This answers the RFC's "stored or computed?" question with: computed, by each site, because turning facts into a level means weighing them. The author file has only the facts (`install`). In the shared feed, install facts carry `assessed_from` (`author`, `platform-architecture`, `user-report`…), a fact about evidence, so they stay core. In `info.yaml` it is always `author`, so it is not written. `level` is not shared, or appears only in `x-<site>`. In the file, `recovery` means the path this install leaves available; a device's own rescue mode lives on its graph node (item 9).
4. **Compatibility in the file** is only `targets[].tested`: what the author ran, `{ version, result, on?, automated? }`. It is the author's input to the RFC §5.5 record. Community confirmation, flash metrics, `confirmations` and `last_checked` are aggregator data. Proposed feed mapping, which splits the RFC's `author-tested`:

   | File | Feed `status` |
   |---|---|
   | `result: works, on: hardware` | `author-tested-hardware` |
   | `result: works, on: emulated` | `author-tested-emulated` |
   | `result: works`, no `on` | `author-tested` |
   | `result: broken` | `known-broken`, with `on` kept as a qualifier |

   `automated: true` maps to the RFC's `hardware-ci` or `simulator` sources. A missing row means untested. Whether sites pool community confirmations is left to the RFC group; author claims stay separate either way.
5. **Curated `features` plus open `tags`, both in core.** This follows the RFC's curated vocabulary, but free tags sit in a site-neutral core field instead of an extension namespace, so authors never write tags for one particular site. Free tags are the pipeline for new curated terms (§11). The initial `features` list is seeded from altstrument, WC and the other sites' classifications (RFC next step #2).
6. **`source` is implicit**, and **entry ids come from the author side.** An explicit `id` in the file, or else a fallback that every site computes the same way from host + repo id + directory (§6.2). This answers the RFC's "who mints" question for entries with an `info.yaml`. Entries without one (curator-written) and hardware records follow whatever the RFC decides. Note for the hardware-graph discussion: a prefix per node type (`dev_`, `var_`, `plt_`) fixes the type into the id, so "is a platform also a device?" becomes an id-migration problem. A broader hardware prefix avoids that.
7. **`artifacts`** added to core: a repo `file`, a `release_asset` pattern, or a `url` + `sha256`, with `format`, optional `target`, `kind` and an optional `install` override. These are pure facts, and installers need them (otherwise they scrape release pages). The derived availability (§3.3) also depends on them. Safety rules:
   - a `url` needs a `sha256`, and an artifact without a valid hash is always dropped (§7);
   - a `release_asset` has no hash in the file, so consumers compute and record its `sha256` at crawl time. A change to an asset already seen for the same release is flagged and not offered for download until reviewed;
   - browser-download support (CORS) is not authored, because it depends on which site is asking. Installer sites check it themselves from their own origin.

   Whether a site links to a particular artifact (for example a patched stock image) is site policy and `concerns` (RFC §5.9), not core.
8. **`source_status`** added to core (authored, defaults to `open`), so closed-source and binary-only firmware can publish from a metadata-only repo.
9. **Install facts per entry, with a per-artifact override; hardware recovery on the graph.** This answers the RFC §5.4 question "per entry, per version, or per entry × device?". We suggest device- and variant-level recovery facts belong on hardware graph nodes, and sites combine them with what an artifact writes.

## 9. Workshop Computer → v1

| WC | v1 |
|---|---|
| `Name` | `name` |
| `short-description` | `summary` |
| `summary`, `readme` | `description` / `links.manual` |
| `Creator` | `authors[]` |
| `Version` | `version` |
| `Status` | `x-altstrument.maturity` (Released → stable…) |
| `License` | `license` |
| `date-*` | dropped (derived) |
| `Language` | `built_with` ("C++ (Pico SDK + ComputerCard)" → `languages: [cpp]`, `frameworks: [pico-sdk, computercard]`) |
| `Editor`, `host` | `links` / companion entry |
| `repository`, `discussion` | `source`, `links.discussion` |
| `demo-link`, `audio-sample` | `media[]` |
| `tags` | `features` (terms in the vocabulary, via aliases) + `tags` (the rest, normalised to kebab-case) |
| `panel`, `controls` | `x-altstrument.interface` |
| `uf2[]` | `artifacts[]` (`flash_size: 16mb` → `target: <16mb variant>`) |
| (none) | `targets: [music-thing-workshop-computer]`, `firmware_type: app` |

## 10. Open questions

1. ~~Filename and topic name~~ Decided for now: `info.yaml` and the topic `instrument-firmware`.
2. ~~Prose in core~~ Decided: descriptive only, as guidance.
3. ~~Tag vocabulary~~ Decided: governed `features` + open `tags` (§11). Nomination threshold: 10 entries, adjustable (§11). Hosting and counting decided too (§11).
4. ~~Language / stack~~ Decided: optional core `built_with` with a spec-defined `languages` list and open `frameworks` (§3.2).
5. ~~`tested` granularity~~ Decided: per target × version list, `{ version, result: works | broken, on?: hardware | emulated, automated? }` (§3.2, §8 item 4).
6. ~~Trust~~ Decided (altstrument): everything is reviewed to begin with (§4.3).
7. ~~Closed-source firmware~~ Decided: a public metadata-only repo with core `source_status`. A hosted form is a possible altstrument service after v1; until then the request form and curators cover authors without GitHub.
8. ~~Reading other namespaces~~ Decided: unsupported by default, public when the block has a `schema` URL, and cross-party reliance triggers promotion to core (§1.2). `x-altstrument` is public.
9. ~~Primary target~~ Decided: no meaning in core (authors are advised to list the original target first). altstrument uses the first target, and a curator can override it (§4.2).
10. ~~Granularity of install facts~~ Decided: per entry, with an optional per-artifact `install` override (§3.2). Hardware-dependent recovery goes on the graph (§8).
11. ~~Non-GitHub hosts~~ Decided: core is host-neutral and derived facts are best effort (§3.3). v1 crawls GitHub only, and other hosts are added by URL (§6.3).
12. ~~Localisation~~ Decided: no rule in v1. Prose may be in any language, with no language declared. A language field or an `i18n:` block can be added later as a minor version.
TODO: Filename standard? Simple language tag in filename. No tag = english-can. COULD have .ifw at root to point to dir or folder for ifw metadata
13. ~~Nomination counting~~ Decided: distinct entries (§11). A monorepo's entries each count. Admission review still filters terms that are only used within one project.
14. ~~Neutral tooling~~ Decided: a neutral `instrument-firmware` package with a CLI and a GitHub Action, in the schema repo. altstrument adds a plugin (§7). The command name is Q17.
15. ~~Error recovery~~ Decided: tiered. Reject the file on a required-field or syntax error; otherwise drop the smallest invalid unit and report it (§7).
16. ~~Agent support~~ Decided: an author guide as the single source of truth, `llms.txt` and a skill as thin pointers to it, fix-oriented `ifw check`, and an RFC 9727 catalog (§7). No MCP server in v1.
17. **CLI command name:** `ifw` is the proposed starting point (§7). It's short, but it isn't self-explanatory.

## 11. Governance

The core schema and the `features` vocabulary are governed by the **Schema Working Group**. It is meant to represent every interested party that builds on the schema: a catalog site, an installer, a service, a tool, or anything else that consumes `info.yaml` or wants its own `x-<namespace>` extension. It expands as new parties take part. Members usually also represent their own project, so decisions follow checkable rules rather than judgment calls, and happen in public.

**`features` vocabulary.** Each term has a one-sentence definition and a list of aliases.

**Nomination.** A tag is automatically nominated when it appears in `tags` on **10 or more distinct entries** (counted by a scheduled job in the schema repo that crawls the `instrument-firmware` topic, with obvious respellings folded together; no site data needed). A tag can also be nominated by request from at least 2 sites. Automation opens a public proposal issue for each nomination. The threshold is a single setting, expected to change as the catalog grows.

**Admission.** A nominated tag becomes a feature when it:

1. describes a capability or fact, with nothing evaluative;
2. has a definition someone could check against the firmware;
3. isn't a synonym of an existing term. If it is, it becomes an alias of that term, and the nomination is closed.

A nomination that fails criterion 1 or 2 is closed with the reason recorded, so the same tag isn't nominated again unless its usage changes materially.

On promotion, tooling suggests moving matching `tags` (and their aliases) into `features`.

**Spec-defined lists and fields** change through spec versions: additions are minor, renames and removals are major.

**Home.** One neutral repo owned by the Schema Working Group (working name `instrument-firmware/spec`) holds the spec, the JSON Schema, the validator, the `features` vocabulary and the alias table. The vocabulary is built into the published JSON Schema, so editors autocomplete it offline, and each new term is a minor release.

**Process.** Proposals and decisions are public issues on the schema repo, and the vocabulary is versioned with a changelog. This answers RFC rollup question #2 (who governs changes). Once RFC 0001 settles the core, each later change is its own proposal, not a reopening of the whole RFC.
