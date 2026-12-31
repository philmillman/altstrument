# Contributing

Thanks for adding to the catalog. Every entry is a YAML file checked against the schema in `src/content/schema.ts` by `scripts/validate.ts`. The templates below use placeholder values that pass the schema; replace them with real ones.

Not writing YAML? Use the [request form](https://altstrument.org/request), which needs no GitHub account, or email [hello@altstrument.org](mailto:hello@altstrument.org). If you use GitHub, [open an issue](https://github.com/philmillman/altstrument/issues/new/choose): there are forms for suggesting a new device or firmware, requesting an update or removal, and reporting a bug on the site.

Wrote the firmware yourself? You don't need to add YAML here. Keep an `info.yaml` in your own repository instead: [Add a listing](https://altstrument.org/about/add-a-listing) explains how.

## Adding a device

1. Create `src/content/devices/<slug>.yaml`.
2. The slug is lowercase kebab-case (`^[a-z0-9]+(?:-[a-z0-9]+)*$`), built as `manufacturer-device`, for example `elektron-digitakt`.
3. Fill in the template below. A device with no firmware entries needs a `notes` value explaining why.
4. Run `pnpm validate`. If it says the slug isn't a hardware registry id, add the slug to `src/data/registry-map.yaml`: under `mapped` with the registry ids it stands for, or under `unmapped` when the [ifw hardware registry](https://ifw-wg.org/hardware/) has no record of it. `pnpm ifw hardware <name>` searches the registry, in the same lists the site uses.

The registry is ifw's, and this repository keeps no copy of it. `pnpm validate`, and so `pnpm build`, first runs `ifw hardware update` to get the newest lists into `node_modules/.cache/ifw/`; when it can't, the site uses the last download or the copy in the `instrument-firmware` package, whichever is newer. A new release of the lists never fails a build. When one adds or renames a device that `registry-map.yaml` has a row for, `pnpm validate` ends with the rows to tidy, and the site already uses the new record.

## Adding a firmware

1. Create `src/content/firmwares/<device-slug>/<firmware-slug>.yaml`. The directory must already exist as a device slug, so the device file comes first.
2. The `device` field must equal the directory name, and that device file must exist.
3. The firmware slug is lowercase kebab-case, named after the firmware (`octabam`).
4. If the same entry applies to more than one device, write one file and list the other devices in `also_devices`. See "One project, several devices" below.

## Entries fetched at build time

Some entries are not files in this repository. They are fetched from an upstream data source when the site builds, by a content loader under `src/loaders/`. There are two sources.

**Music Thing Workshop Computer program cards**, every one of them: the loader reads each card's `info.yaml` from the `releases/` folder of the Workshop_Computer repository and adds one entry per card to the `firmwares` collection, alongside the file-based entries. The only file under `src/content/firmwares/music-thing-workshop-computer/` is the hand-written `program-card-library.yaml`.

**M-VAVE FM-1 firmware from [The Firmware Hub](https://thefirmwarehub.com/)**, as new entries for what has no file here and as the default for many fields of what does: `src/loaders/firmware-hub.ts` reads our daily snapshot of The Firmware Hub's [`catalog.json`](https://thefirmwarehub.com/kb/#catalog), which includes each maker's `fmhub.json`.

- No second entry is added when a file entry has the same repo (also after a rename, by GitHub repo id), links to its page on The Firmware Hub, or has the same name. To replace a synced entry with a researched one, add a file as usual.
- A repo filed only under another device, such as an SMK-37 firmware with an FM-1 build, does get an FM-1 entry, as on The Firmware Hub.
- Repos on the `/discover` `ignore` list or in `src/data/exclusions.yaml` are never added.
- On a file entry, The Firmware Hub's fields are the default on the site: summary, homepage, picture, YouTube video, plus the name and author when the maker set them in `fmhub.json`. Links to a browser player, web editor and cheat sheet are added as `hub_play`, `hub_editor` and `hub_cheat_sheet`; the `hub_` fields are inherited, so never write them in a file. The page says which fields these are and links The Firmware Hub. Everything else is the file's, including the license unless it is `unspecified`. To correct one of these fields, the maker edits `fmhub.json`.
- A maker's `info.yaml` takes precedence over The Firmware Hub for every field it sets, on file entries and on those added from The Firmware Hub. `IFW_INFO_YAML=0` leaves those files out.
- A file entry whose `versions` lacks The Firmware Hub's newest release gets a row for it on the site, by the same rules as `pnpm releases:sync`. Once the file lists that release, its own row is used.
- The Firmware Hub asks for at most one read a day, so builds never request it. `.github/workflows/firmware-hub.yml` reads it once a day, looks up the GitHub repo ids and YouTube titles its entries need, and uploads the result to the `firmware-hub` release as `firmware-hub-v1-<date>.json`. Builds, worktrees and `/discover` download the newest one (no token needed) and keep it in `node_modules/.astro/firmware-hub/`; if they can't, they use the copy they have, or our files alone. A new snapshot reaches the site at its next build.
- `pnpm hub:snapshot` prints the path of the newest snapshot. `pnpm hub:publish` makes and uploads today's, for when the workflow failed; once today's (UTC) is on the release it does nothing. Don't fetch `catalog.json` any other way.
- Its list is CC BY 4.0. Keep the credit on the About page and in the README.

For both:

- Such entries carry a `generated_from` field with the URL of the upstream file they were built from, and their pages show a "Synced from" row.
- To correct one, fix it upstream (the card's `info.yaml`, or the maker's `fmhub.json`); a later build picks it up. There is nothing to edit here.
- To change how fields are mapped (status, license, tags), edit the loader.
- Builds need network access for these entries. The Workshop Computer loader caches on the directory listing's ETag, so an unchanged upstream costs one request. Set `GITHUB_TOKEN` to raise the GitHub API rate limit, or `ALTSTRUMENT_SKIP_REMOTE=1` to build offline from the cached data store.

### Facts from authors' info.yaml files

Hand-written entries can also take facts from their author. When the repository an entry's `source` points at holds an [ifw](https://ifw-wg.org/) `info.yaml`, the loader in `src/loaders/info-yaml.ts` puts the author's facts in place of the hand-written ones at build time. Which fields it replaces is in `src/lib/ifw-ingest.ts`; status, `brick_risk`, quality, tags, install notes and distribution always stay ours. The YAML file here is not changed, and is what the page shows if the author's file can't be used.

- Only GitHub repositories listed in `src/data/info-yaml-repos.json` are read. `pnpm ifw:sync` looks for new ones (GitHub code search, the `instrument-firmware` topic, and `ifw publish altstrument` issues) and reports them; `--write` saves the list. `pnpm ifw:sync --add <repo-url> --write` adds one by hand.
- **New repositories arrive as a pull request.** `.github/workflows/ifw-sync.yml` runs the sync every day, and as soon as an author sends an `ifw publish:` issue, and opens a pull request from the `ifw-sync` branch when the list changes. Nothing is read from a new repository until you merge it.
  - Repositories under "Now read by the site" have an entry here. Merge to start reading them.
  - "New files in repos already read" lists another `info.yaml` in a repository that is already on the list, usually a second project. The build reads it without this pull request, but shows it only if an entry points at that project; add one if it's missing. Merging records the file as seen.
  - Repositories under "Need an entry first" have no file here, and merging adds no page. If The Firmware Hub loader already lists the firmware, merging does start reading its `info.yaml` for that page. Otherwise review the project and write its entry as usual, in this pull request or another; a pull request that touches an entry also records its repo id. The next run after it is merged then moves the repository to the ones that are read.
  - The workflow leaves the pull request alone once someone else has committed to it, and doesn't reopen one you closed until the list changes again. To refuse a project for good, add it to `src/data/exclusions.yaml`.
  - A request for a project whose file is already on the list changes nothing, so it brings no pull request. If the project has no entry yet, its `ifw publish:` issue is the only notice: write the entry from there.
  - The run fails when a search fails or finds nothing at all. It never removes a repository because of that; rerun it from the Actions tab.
- An author's later edits need no pull request, but they only show after the next build, and only a push to `main` starts one.
- Device names in an author's file are looked up in the newest ifw hardware lists, so a device added there is recognised from the next build, without a change here.
- The build log says which entries were claimed, why a file wasn't used, and how many of its values weren't. The reasons for those are in the entry's `ifw` field (`dropped` and `unused`) in `/api/devices/<id>.json`.
- To correct an author's fact, ask the author to change their `info.yaml`; editing the entry here has no effect on a field they state.
- `IFW_INFO_YAML=0` builds with the hand-written facts only.

## Build cache

Builds reuse the previous output for OG cards and catalog pages whose inputs have not changed. The cache lives in `node_modules/.astro`, and Cloudflare's build cache and the GitHub CI cache keep it between builds. A page's cached output is invalidated by its props (`cacheKey`), by any device photo or logo its OG card shows, by changes to the route's code or to the components and packages it imports, and by changes to `astro.config.mjs` or `pnpm-lock.yaml`. A page that renders something not in its props or code, such as a file read from disk, must include that input in its cacheKey via `src/lib/cache-key.ts`. To force a full rebuild, run `rm -rf node_modules/.astro` locally, or clear the build cache in the Cloudflare dashboard under Settings → Build → Build cache. `pnpm build:timings` prints a per-phase timing report.

## Finding new entries

The repository ships a Claude Code skill, `/discover`, that looks for custom firmware projects and devices missing from the catalog. Run it in a Claude Code session opened at the repository root. It:

1. runs `pnpm discover:candidates`, which reads synth news and forum feeds, searches GitHub, and checks the catalogs listed under "Prior art" in the README, then drops anything already linked from `src/content`;
2. researches each remaining candidate against the rules in this file;
3. writes draft device and firmware YAML and runs `pnpm validate`;
4. stops without committing, so you review the files like any other change.

Feeds, search queries, keywords and the list of rejected candidates live in `.claude/skills/discover/config.yaml`. Rejected candidates are recorded under `ignore` with a reason so they are not shown again; edit that list by hand to un-reject one. `pnpm discover:candidates --help` lists the gather script's flags for running it on its own.

## Exclusions and fetching

`src/data/exclusions.yaml` lists projects, authors and sites that asked not to be listed. An entry there is permanent:

- `pnpm validate` fails if any catalog file links to it (any http(s) URL in a device, manufacturer or firmware file), so it can't come back through a new entry, an author link or a hotlinked image;
- the `/discover` gather drops it from every result, and its pages are never fetched (see below).

A removal request with "Exclude permanently" ticked (request form, email, or the removal issue form) ends with the entry's files deleted, a 301 for its page in `public/_redirects`, and an `exclusions:` item with `url`, `reason`, `date` and `issue`. `url` can be one repository (`https://github.com/jane/fw`), a whole GitHub owner (`https://github.com/jane`), a URL prefix, or a bare domain (`example.com`, which covers its subdomains too). The comment at the top of the file has the details.

Every request this project makes to other sites goes through `src/lib/polite-fetch.ts`: one identifying user agent, robots.txt (including the AI-crawler groups and `Content-Signal: ai-input=no` when an AI agent will read the page), Crawl-delay, and the exclusion list. The `/discover` agent's own WebFetch calls are checked by the same rules through a hook in `.claude/settings.json`. Check a URL by hand with `pnpm robots:check <url>`. GitHub's API (and the `gh` CLI) is exempt: it is an API governed by its own terms. The public explanation is on [the About page](https://altstrument.org/about#crawling).

## Device template

```yaml
# src/content/devices/example-co-example-synth.yaml

# REQUIRED. Display name.
name: Example Synth

# REQUIRED. Manufacturer display name.
manufacturer: Example Co

# REQUIRED. One of: synth, groovebox, sampler, drum-machine, controller,
# foot-controller, pedal, eurorack, diy-platform, handheld, tools, other
# (handheld: game consoles and handhelds that run music software)
category: synth

# REQUIRED. The date you add the device (YYYY-MM-DD). Orders the homepage's
# latest devices.
added: 2026-01-31

# OPTIONAL. Up to 140 characters, plain text.
tagline: pocket FM synth

# OPTIONAL. 2 to 4 factual sentences about what the device is. Plain prose,
# blank line between paragraphs. Firmware caveats go in notes, not here.
description: >-
  Example description. Say what the device is and does, in plain factual terms.

# OPTIONAL. MCU, SoC or DSP family.
platform: ARM Cortex-M4

# OPTIONAL. Stock OS version that most mods currently target.
stock_firmware: 1.2.0

# OPTIONAL. Defaults to { community: [] }.
links:
  # OPTIONAL. Official product page.
  manufacturer: https://example.com/example-synth
  # OPTIONAL. Defaults to []. Forums, wikis, community hubs.
  community:
    - label: Example forum
      url: https://forum.example.com/

# OPTIONAL. Device-level caveats: brick risk, platform policy, "no custom
# firmware exists". Plain text, may span lines.
notes: >-
  Example note.

# OPTIONAL. Defaults to []. Slugs of other devices that share firmware or
# hardware. Each slug must have a device file.
related: []

# OPTIONAL. Defaults to []. The same product sold under other brands. See
# "Rebranded devices".
sold_as:
  - name: Sample Synth          # REQUIRED. Model name, without the brand.
    brand: Other Brand          # REQUIRED. The brand on the product.
    # OPTIONAL. Its own device slug, only when it has a page.
    # device: other-brand-sample-synth
    # REQUIRED. The page that says it is the same product.
    source_url: https://github.com/example/examplefw

# OPTIONAL. Device-level quality. shared_repo: entries whose source is in this
# monorepo share one rating for the repo and the device's community (see
# "Quality ratings"). rating: a hand-set rating (foundational | established |
# rising | notable). score + reason: a hand-set internal score. hide: true
# shows no rating for any of the device's entries.
quality:
  shared_repo: https://github.com/example-co/example-programs
```

## Firmware template

```yaml
# src/content/firmwares/example-co-example-synth/examplefw.yaml

# REQUIRED. Must equal the directory name (the device slug). The entry's page
# lives under this device.
device: example-co-example-synth

# OPTIONAL. Defaults to []. Other device slugs this same entry targets, when
# the build and text apply to them unchanged. Each must have a device file,
# must differ from `device`, and must not already have a file with this
# entry's name. See "One project, several devices".
also_devices: []

# OPTIONAL. Defaults to []. Only with kind: tool. Devices this tool runs on as
# firmware while it serves `device`, such as a Cardputer firmware that flashes
# an FM-1. Those devices list it under Firmware. See "Tools that run as
# firmware on another device".
runs_on: []

# REQUIRED. Display name of the firmware or tool.
name: ExampleFW

# OPTIONAL. Defaults to firmware. One of:
#   firmware  replaces or modifies what runs on the device
#   tool      host-side tool that supports the scene (editor, flasher, emulator, SDK)
kind: firmware

# REQUIRED. 1 to 280 characters, plain factual prose.
summary: Replaces the stock OS with a reworked oscillator engine and a MIDI clock sync option.

# OPTIONAL. Longer plain prose.
description: >-
  Example description. Say what the firmware changes, in plain factual terms.

# OPTIONAL. Defaults to unknown. One of:
#   active | maintained | dormant | archived | announced | unknown
status: maintained

# REQUIRED. At least one author.
authors:
  - name: Jane Doe
    # OPTIONAL. Profile or project page.
    url: https://github.com/janedoe

# REQUIRED when source_status is open. Must be absent when source_status is closed.
# Source repository or release page.
source: https://github.com/janedoe/examplefw

# REQUIRED. One of: open | patcher-only | binary-only | closed
source_status: open

# REQUIRED. An SPDX id from the list in src/content/schema.ts, or proprietary
# or unspecified. See "Choosing a license" below.
license: MIT

# OPTIONAL. Qualifier for the license, e.g. "patch/ directory excluded".
license_notes: Example qualifier.

# REQUIRED when source is absent. Otherwise optional. Primary non-repo link:
# project site, forum thread or installer page.
homepage: https://example.com/examplefw

# OPTIONAL. The catalog entry this one derives from, as <device>/<slug>, or the
# parent's repo URL. Set it only when this entry is NOT a GitHub fork of that
# parent. GitHub forks are detected automatically.
based_on: example-co-other-synth/otherfw

# OPTIONAL. Defaults to []. The project's own Discord, subreddit or forum, not
# the device's. Each item needs a label and a url.
community:
  - label: Example forum
    url: https://forum.example.com/

# OPTIONAL. Only when the GitHub numbers mislead. rating: a hand-set rating
# (foundational | established | rising | notable). score + reason: a hand-set
# internal score (0 to 100), which also decides whether the entry is rated.
# hide: true shows no rating (the entry still sorts by its score).
quality:
  rating: foundational
  reason: The library every Daisy project builds on; projects using it as a library are not tracked as building on it.

# OPTIONAL. One of: download | browser-installer | file-export | patch-your-own | commercial | source-only
distribution: source-only

# OPTIONAL. Stock firmware version(s) this targets, if specific.
requires_stock: 1.2.0

# OPTIONAL. Install steps and warnings, plain text.
install_notes: >-
  Example install note.

# OPTIONAL. Defaults to false. Set to true when installing can leave the
# device unrecoverable without a programmer, opening the case or a factory
# repair. See "Setting brick_risk" below.
brick_risk: false

# OPTIONAL. Defaults to []. Lowercase letters, digits and hyphens only.
tags: [oscillator, midi-clock]

# OPTIONAL. A demo video. YouTube only (watch, youtu.be, shorts or live links;
# a t= offset is honoured). Prefer a video linked from the firmware's own
# README or homepage: set first_party: true and found_via to the page that
# links it. Otherwise use a third-party demo of this firmware, with
# first_party: false. Take title and credit (the channel) from YouTube oEmbed.
# This is the main video: the page embeds it and cards use its thumbnail.
video:
  url: https://www.youtube.com/watch?v=dQw4w9WgXcQ
  title: ExampleFW 1.3 walkthrough
  credit: Example Channel
  first_party: true
  found_via: https://github.com/janedoe/examplefw/releases/tag/v1.3.0
  # OPTIONAL. The release the video shows, exactly as in versions[].
  version: 1.3.0

# OPTIONAL. Defaults to []. More videos, same fields as `video`, listed under
# it on the page. Newest first; needs `video`, which holds the newest. Use it
# for one first-party walkthrough per release, not for every demo you find.
videos:
  - url: https://www.youtube.com/watch?v=jNQXAC9IVRw
    title: ExampleFW 1.2 walkthrough
    credit: Example Channel
    first_party: true
    found_via: https://github.com/janedoe/examplefw#readme
    version: 1.2.0

# OPTIONAL. Use only when there is no video. A hotlinked screenshot or photo:
# a direct https image URL (raw.githubusercontent.com or the project's own
# site), never a github.com/.../blob/ page. Not copied into the repo.
image:
  url: https://example.com/examplefw/screenshot.png
  alt: ExampleFW main screen showing the oscillator page
  credit: Jane Doe
  # Page the image appears on.
  source_url: https://example.com/examplefw
  first_party: true

# OPTIONAL. Defaults to []. Newest first. Each version string must be unique
# within the entry.
versions:
  - version: 1.3.0
    # OPTIONAL. ISO date (YYYY-MM-DD), only when confirmed. Otherwise omit.
    date: 2026-01-31
    # OPTIONAL. Release page or commit.
    url: https://github.com/janedoe/examplefw/releases/tag/v1.3.0
    # OPTIONAL. One-line summary of the change.
    notes: Adds MIDI clock sync.
  - version: 1.2.0
    url: https://github.com/janedoe/examplefw/releases/tag/v1.2.0

# OPTIONAL. Defaults to []. Releases of the source repo left out of `versions`
# on purpose, by tag: for example a release with no file for this device, in a
# repo that several entries share. Say why in a comment. Not shown on the site.
skip_releases: [v1.2.5]
```

When you update an entry whose `source` is a GitHub repo, you don't need to type out new releases. The Release sync workflow runs `pnpm releases:sync` on the firmware files a change touches: it finds GitHub releases (or, for repos without releases, tags) newer than the entry's newest listed version and adds them at the top of `versions[]` with their date and URL. On a branch in this repository it commits the rows to the PR branch. For a PR from a fork it adds them after merge, with a follow-up PR from the bot, and comments on your PR only to say so and to name any entry it will leave alone. Other pushes to `main` are not checked, so run it locally before pushing there directly. It follows the tag style the entry already uses: when your rows link tags with a component prefix, such as `king-ex65-v1.0.0`, only tags with that whole prefix count, so other components of a monorepo are left out and listed as skipped. It skips pre-releases unless the entry already lists one. It leaves an entry alone, and says why, when the top version is a `<branch> @ <sha>` commit or when it can't tell which releases are new. To leave a release out for good, name its tag in `skip_releases`: neither this workflow nor the `/discover` sweep offers it again. `pnpm validate` fails when a release is in both `versions` and `skip_releases`. Rows you add by hand are fine too; it only adds what is missing. Add a `notes:` line in your own words if the release notes say something concrete. To run it locally before pushing: `pnpm releases:sync --base origin/main` reports, and `--write` edits the files.

When a release brings its own first-party video, put it in `video` and move the previous one to the top of `videos`. See `m-vave-fm-1/mutable-dreams.yaml`. The same YouTube video may appear only once per entry, whatever the URL form. `pnpm validate` warns when a video's `version` is missing from `versions[]` or when `video` and `videos` are not in the same newest-first order as `versions[]`.

`pnpm validate` checks every `video` and `videos` entry against YouTube's oEmbed endpoint and every `image` URL for an image content type. A removed or missing target (404) is an error; network trouble, and an image host that answers 401 or 403 (many block automated checkers), is only a warning. Set `ALTSTRUMENT_SKIP_REMOTE=1` to skip these checks. In a pull request, CI only checks the media of the files the PR changes, so a link that broke elsewhere in the catalog won't fail your PR.

The media check has three modes, set with `--media=strict|soft|off` or `ALTSTRUMENT_MEDIA_CHECK`. `pnpm validate` and pull requests use `strict`. The deploy build (`pnpm build`), pushes to `main` and the daily run use `soft`, which reports broken links as warnings (and in the CI job summary) without failing, so a link that rots upstream never blocks a deploy. Broken links are cleaned up during `/discover` runs. Workshop Computer cards are fetched at build time (see above) and take their video from the upstream `info.yaml` `demo-link`, so there is no `video` to write for them.

## One project, several devices

Write a single file when the same build and the same text apply to every device, such as a browser editor for both Model:Cycles and Model:Samples, or an OS that ships unchanged on two sizes of one controller. Put the file under the device it was written for first, or the original model, and list the others in `also_devices`. The entry keeps one page under that primary device. Each device in `also_devices` lists it, links to that page and may name it in `pinned`. Site totals, the feed and the recent page count it once.

Write a separate file per device when the entries differ: different builds or release lines, a different `requires_stock`, different install steps or wiring, or a summary that says something device-specific. Parasites for Clouds and for Warps, ChoralRoot for FM-1 and for SMK-37, and the DS and 3DS NitrousTracker entries are examples. `pnpm validate` warns when two files share a `source` and a `summary`, because that usually means one entry was copied instead of shared.

When an existing copy is merged away, delete its file and add a `301` line to `public/_redirects` from its old URL to the remaining entry. When a removed project comes back under its old slug, take its line out again: a redirect wins over the page, so `pnpm validate` fails on a line that starts from an existing entry or device.

## Rebranded devices

When one product is sold under several brands, pick the main device (the name most projects use) and list the other names in its `sold_as`. The device page shows them and site search finds them. Set it on the main device only; the site adds the link back.

- Give evidence in `source_url`: a project that supports both names, or a manufacturer. A forum guess is not enough, so leave an unconfirmed name out.
- `sold_as` does not say that firmware runs on every version. A rebrand may report another model name, which installers check, or lay out its memory differently. What a project supports goes in its own entry: `also_devices` for a rebrand with a page, otherwise `requires_stock` and `install_notes`.
- A rebrand gets its own device file only when projects build or test for that name separately, like the EROK MKE-P37. Set `device` to its slug, and add it to `also_devices` only on entries whose project supports that name.
- Products that share a chip or firmware but differ in hardware or packages are not rebrands. Link them with `related`, like the Donner Pocket X and M-VAVE Blackbox.

`pnpm validate` fails when a name is listed twice, or when `device` does not match that file's manufacturer (the `brand`) and name.

## Tools that run as firmware on another device

Some tools are firmware for one board that does a job for another device: a Cardputer firmware that flashes an FM-1, or one that writes Workshop Computer program cards. File it under the device it serves, with `kind: tool`, and list the boards it runs on in `runs_on`, not in `also_devices`:

```yaml
device: music-thing-workshop-computer
runs_on: [m5stack-cardputer]
kind: tool
```

The served device lists it under Tools, and each `runs_on` device lists it under Firmware. Its page reads "Tool for Workshop Computer, running as firmware on M5Stack Cardputer". Site totals count it once, as a tool. List a board in `runs_on` only when it has a device file; a generic ESP32 or Pico board stays in the prose. `pnpm validate` fails when `runs_on` is set on a firmware, or names a device that `device` or `also_devices` already lists.

## Field values

### status

| Value        | Meaning                                                  |
|--------------|----------------------------------------------------------|
| `active`     | commits or releases within roughly the last year         |
| `maintained` | stable, infrequent updates, author still responsive      |
| `dormant`    | no activity for a long time, still usable                |
| `archived`   | explicitly archived or abandoned by the author           |
| `announced`  | publicly announced, nothing downloadable yet             |
| `unknown`    | default; use when the status cannot be determined        |

### source_status

| Value          | Meaning                                                                 |
|----------------|-------------------------------------------------------------------------|
| `open`         | full source published. Requires `source`.                               |
| `patcher-only` | patch tooling is public, the firmware changes themselves are not        |
| `binary-only`  | only compiled images are distributed                                    |
| `closed`       | nothing public. Must not have `source`.                                 |

### distribution

| Value               | Meaning                                                         |
|---------------------|-----------------------------------------------------------------|
| `download`          | prebuilt image you flash yourself                               |
| `browser-installer` | WebMIDI / WebUSB installer page                                 |
| `file-export`       | browser tool that saves files you load onto the device yourself |
| `patch-your-own`    | tool patches a stock firmware file you supply                   |
| `commercial`        | paid                                                            |
| `source-only`       | you must build it yourself                                      |

### kind

| Value      | Meaning                                                                    |
|------------|----------------------------------------------------------------------------|
| `firmware` | replaces or modifies what runs on the device (default)                     |
| `tool`     | host-side tool that supports the scene (editor, flasher, emulator, SDK)    |

## Choosing a license

1. Use the license in the source repository's `LICENSE` file (or the license statement on the homepage). Use the SPDX identifier that matches it exactly, for example `GPL-3.0-or-later`, not `GPL-3.0`.
2. If the license has a carve-out or exception (a directory excluded, a linking exception), record it in `license_notes`.
3. Use `proprietary` when the author reserves all rights or states custom non-open terms.
4. Use `unspecified` when there is no license file and no license statement.
5. A vague statement such as "free for personal use" is not a license. Use `proprietary` if it describes custom non-open terms, or `unspecified` if you cannot tell, and quote the statement in `license_notes`.
6. If the SPDX id you need is missing from the list, open a PR that adds it to `LICENSES` in `src/content/schema.ts`. Do not use free text.

The validator warns when `source_status` is `open` and `license` is `unspecified`.

Accepted values: `MIT`, `MIT-0`, `BSD-2-Clause`, `BSD-3-Clause`, `BSL-1.0`, `ISC`, `Apache-2.0`, `GPL-2.0-only`, `GPL-2.0-or-later`, `GPL-3.0-only`, `GPL-3.0-or-later`, `LGPL-2.1-only`, `LGPL-2.1-or-later`, `LGPL-3.0-only`, `LGPL-3.0-or-later`, `AGPL-3.0-only`, `AGPL-3.0-or-later`, `MPL-2.0`, `Unlicense`, `WTFPL`, `CC0-1.0`, `CC-BY-2.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `CC-BY-NC-4.0`, `CC-BY-NC-SA-4.0`, `CC-BY-SA-3.0`, `CC-BY-NC-SA-3.0`, `CERN-OHL-S-2.0`, `PolyForm-Noncommercial-1.0.0`, `Elastic-2.0`, `proprietary`, `unspecified`.

## Setting brick_risk

`brick_risk` means installing the entry can leave the device unable to start in a way that no documented recovery fixes without a hardware programmer, opening the case or a factory repair. A device that fails to boot but comes back through a documented recovery path is not bricked.

Set `brick_risk: true` when any of these holds:

1. The project, the manufacturer or a linked user report documents a unit that installing it left unrecoverable, or warns that it can.
2. The install writes or replaces the bootloader, recovery partition or another region the documented recovery depends on, or per-device data (calibration, keys, serial) that cannot be restored without a backup.
3. The install needs an SWD/JTAG programmer, soldering or opening the case.
4. There is no documented way back for an interrupted or failed write, and the project, the manufacturer or the device's own documentation warns about bricking.

Leave it `false` when:

- the entry writes nothing to the device's firmware: editors, librarians, SysEx, pattern and sample tools, emulators, research notes, apps and plugins that run on the stock OS, and content loaded from a card or USB drive;
- the project or manufacturer documents a recovery that survives a bad install, such as a bootloader the update does not touch, a ROM boot mode, a SysEx or audio recovery mode, reinstalling stock firmware from the normal update menu, or restoring a backup image the install guide tells you to make first, and nothing documents a unit that recovery could not bring back;
- the only warning is a generic "at your own risk" or "may void your warranty" disclaimer.

Say which recovery applies in `install_notes` either way, or in the device's `notes` when it is the same for every entry on that device. A fork or derivative of an entry on the same device inherits that entry's `brick_risk` unless it documents otherwise. When the author documents a recovery that the flag ignores, the documented recovery wins.

## Rules of evidence

- Every link must be live when you submit. Open each one.
- Dates only when confirmed by a release page, changelog or commit. Otherwise omit the `date`.
- Versions newest first. Version strings must be unique within an entry.
- Write summaries and descriptions as plain, factual prose: what the firmware does. No marketing language or superlatives.
- Write your own summaries. Do not copy text from other catalogs or sites.

## What we do not accept

- Links to redistributed manufacturer firmware, including third-party mirrors of official OS images. The hardware manufacturer's own repository or tool may bundle or serve its own firmware; that is not redistribution. The exception is a file the manufacturer itself licenses for redistribution, such as M-VAVE's FM-1 V15 image (`FM-1_015.fwsc`, Apache-2.0 in `m-vave/fm1_open`) or its SMK-37 Pro and Elite V16 images (`sdk/firmware/` in `m-vave/smk37_open`, whose THIRD_PARTY.md permits redistribution for those devices). The copy must match the licensed file exactly; check its hash, and say in `license_notes` which licensed file it is.
- Binary files of any kind in the repository (`.bin`, `.syx`, `.hex`, firmware archives).
- Affiliate or referral links.
- Entries without a working `source` or `homepage`.
- Links that the hardware platform forbids sharing. The `notes` field on `elektron-octatrack` shows an example of a platform policy.

## Pull request checklist

- [ ] `pnpm validate` passes
- [ ] `pnpm check` passes
- [ ] `pnpm build` passes
- [ ] Every link opens
- [ ] `license` matches the source repository's license file
- [ ] Versions are newest first, with no duplicates, and dates appear only where confirmed
- [ ] No binary files are added
- [ ] A project that targets several devices with the same build is one entry with `also_devices`, not a copy per device
- [ ] One device or one firmware per PR when possible

## Quality ratings

Entries get a public quality rating (Foundational, Established, Rising or Notable) worked out from an internal 0 to 100 score. The score is computed at build time from the GitHub metrics snapshot and the catalog, sorts lists, and is never shown. Entries under `MIN_RATED_SCORE`, or without GitHub data, get no rating. The device maker's own open-source firmware, and its SDKs and libraries (tools tagged `sdk` or `library`), are always Foundational; tag them `official` or list the manufacturer as an author. The weights and rating rules are in `src/lib/quality.ts`. The method is explained at `/about/quality`.

### The metrics snapshot

The snapshot (about 2 MB of JSON) is not in the repository. Each version is an asset named `repo-metrics-<sha12>.json` on the `metrics` GitHub release, and assets are never overwritten. The committed `src/data/repo-metrics.lock.json` names the asset a commit builds with, with its sha256, its date and its repo count. The build downloads that asset (no token needed), checks the sha256 and caches it in `node_modules/.cache/metrics/`. A file already in the cache is used without a download, and with `ALTSTRUMENT_SKIP_REMOTE=1` or no network the build falls back to the newest cached snapshot.

`pnpm metrics:fetch` always starts from the asset the lock names, merges in what it fetches, writes the result to the cache and points the lock at it. Pick one mode:

- `--missing`: only repos and paths that entries use but the snapshot lacks. On an unchanged catalog it fetches nothing.
- `--only <device-slug>`: everything for one device (repeatable).
- `--full`: every repo. A light query checks each one first, and only repos pushed since their last fetch get their commit history, forks and contributors again. Contributor requests send the stored ETag, so unchanged ones answer 304, which is free. Add `--prune` to drop repos no entry uses.

Add `--publish` to upload the new asset to the release, or run `pnpm metrics:publish` later. Commit the lock change with the entries it is for. A lock that names an unpublished asset builds locally from the cache, but `pnpm validate` fails in CI until it is published. If two branches change the lock and conflict, take main's lock and run `pnpm metrics:fetch --missing --publish` again.

Each repo record has its own `fetchedAt`, and time-based signals (age, recency) are measured from it, falling back to the snapshot's `fetchedAt` (the last full refresh).

Automation, in `.github/workflows/`:

- `metrics-topup.yml`: on a PR from a branch in this repo that changes entries, it runs `--missing --publish` and commits the lock to the PR branch as "Update metrics lock". On a PR from a fork it only comments which entries are unrated, without running the fork's code. On pushes to `main` it tops up anything still missing.
- `metrics-weekly.yml`: every Monday at 06:00 UTC, and on demand, it runs `--full --prune --publish` and opens the "Refresh quality metrics (date)" PR, listing the entries whose public rating changes (`pnpm metrics:report --diff origin/main`). It then deletes release assets older than 60 days that no lock on `main` named in the last 60 days (`pnpm metrics:prune-assets`).
- Both use a one-hour token from the metrics GitHub App when the `METRICS_APP_ID` repository variable and `METRICS_APP_PRIVATE_KEY` secret are set, else `GITHUB_TOKEN`. The app has contents and pull requests write on this repo only and is not on `main`'s bypass list, so its lock updates and refresh PRs run CI and wait for your approval. Commits and PRs made with `GITHUB_TOKEN` don't start CI. If the key leaks, revoke it on the app's settings page and generate a new one.

`pnpm metrics:report` prints threshold percentiles. `pnpm metrics:report --device <slug>` prints a device's top and bottom entries. `pnpm metrics:report --entry <device>/<slug>` explains one entry.

`pnpm validate` warns when the snapshot is over 30 days old or is missing a GitHub source, and fails when the lock's asset cannot be loaded (or, in CI, is not on the release).

First-party entries get a bonus: tag the entry `official`, or list the manufacturer as an author. Lists sort by quality, and ties fall back to recently updated.

When one repository holds a device's whole program library, as with the Workshop Computer, set `quality.shared_repo` on the device. Those entries then share one rating, shown once on the device page. To correct a misleading rating, set `quality.rating` (or `quality.score` with a `reason`), on the entry or on the device. An entry's own setting wins over the device's. To show no rating at all, set `quality.hide: true` on the entry, or on the device for all its entries; they still sort by their score. Device `notes` are no longer shown on device pages.

`scripts/metrics/propose-based-on.ts` proposes `based_on` values from prose. With `--apply`, it writes only the rows classed confident.

## Licensing of contributions

By opening a pull request, you agree that your code contributions are licensed under MIT (see [LICENSE](LICENSE)) and that your data contributions under `src/content` are licensed under CC-BY-4.0 (see [LICENSE-DATA](LICENSE-DATA)).
