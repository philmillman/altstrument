<p align="center">
  <a href="https://altstrument.org">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
      <img src=".github/assets/logo-light.svg" alt="altstrument logo: a chip with ALT on it" width="130" height="110">
    </picture>
  </a>
</p>

<h1 align="center">altstrument</h1>

<p align="center">Alternative firmware and tools for music hardware. <a href="https://altstrument.org"><strong>altstrument.org</strong></a></p>

<p align="center">
  <a href="https://github.com/philmillman/altstrument/actions/workflows/ci.yml"><img src="https://github.com/philmillman/altstrument/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://altstrument.org"><img src="https://img.shields.io/website?url=https%3A%2F%2Faltstrument.org&label=altstrument.org" alt="Site status"></a>
  <a href="https://github.com/philmillman/altstrument/commits/main"><img src="https://img.shields.io/github/last-commit/philmillman/altstrument" alt="Last commit"></a>
  <a href="https://github.com/philmillman/altstrument/issues"><img src="https://img.shields.io/github/issues/philmillman/altstrument" alt="Open issues"></a>
  <br>
  <a href="https://altstrument.org"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Faltstrument.org%2Fapi%2Fstats.json&query=%24.devices&label=devices&color=0a6262" alt="Devices in the catalog"></a>
  <a href="https://altstrument.org/recent"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Faltstrument.org%2Fapi%2Fstats.json&query=%24.firmwares&label=firmwares&color=0a6262" alt="Firmwares in the catalog"></a>
  <a href="https://altstrument.org"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Faltstrument.org%2Fapi%2Fstats.json&query=%24.tools&label=tools&color=0a6262" alt="Tools in the catalog"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-blue" alt="Code license: MIT"></a>
  <a href="LICENSE-DATA"><img src="https://img.shields.io/badge/data-CC--BY--4.0-blue" alt="Data license: CC-BY-4.0"></a>
</p>

altstrument is a read-only directory of custom firmware and tools for music hardware, including grooveboxes, synths, samplers, controllers, pedals, Eurorack modules and vintage gear. Each device has a page listing the firmware built for it, and each firmware entry records its authors, a source or homepage link, its license, version history and status. The site links to where firmware lives. It does not host firmware files.

## For firmware authors

Did you write something that is listed here, or should be? Keep an [`info.yaml`](https://ifw-wg.org/) in your own GitHub repository and altstrument takes the project's facts from it. With Node 22 or later, in your project's folder:

```sh
npm install -g instrument-firmware   # installs the ifw command
ifw plugins add altstrument
ifw init --for altstrument           # writes info.yaml, starting from your altstrument entry if there is one
ifw check
# commit and push info.yaml, then ask altstrument to read it:
ifw publish altstrument
```

To skip the install, write `npx instrument-firmware` in place of `ifw` (not `npx ifw`, which is an unrelated package).

`ifw publish` opens an issue here through the GitHub CLI. A maintainer then adds your repository to the ones the site reads, or creates the entry first if the project is new. [Add a listing](https://altstrument.org/about/add-a-listing) has the full instructions, and the ways that need no file or GitHub account.

## What is recorded

For each firmware:

- name, kind (firmware or host-side tool), and a one-sentence summary
- authors, with optional profile links
- source repository and/or homepage
- source status (open, patcher-only, binary-only, closed) and license, with license notes where needed
- distribution method and any stock firmware it requires
- install notes and a brick-risk flag
- version history, newest first
- maintenance status (active, maintained, dormant, archived, announced, unknown)

## Scope

Firmware that replaces or modifies what runs on a device, and host-side tools that support it (editors, flashers, emulators, SDKs). Devices are listed even when no custom firmware exists, with a note saying why.

Game consoles and similar handhelds count as music hardware when music software runs on them: trackers, sequencers and synths such as LSDJ on the Game Boy or LittleGPTracker on the PSP and retro Linux handhelds. Desktop computers and single-board computers are not in scope.

## Policy

- Entries link to sources. Binaries are never hosted in this repository or on this site.
- Links to redistributed manufacturer firmware are not accepted, unless the manufacturer licenses that exact file for redistribution (for example, M-VAVE's FM-1 V15 image, which `m-vave/fm1_open` publishes under Apache-2.0). Firmware bundled in the hardware manufacturer's own repository or tool is fine; anyone else's copy of it is not.
- Flashing firmware is at your own risk and may void your warranty. Entries flagged `brick_risk` carry a documented risk of bricking the device; read their install notes before flashing.

## Repository layout

```
src/
  content/
    devices/                  one YAML file per device
    firmwares/
      <device-slug>/          one directory per device
        <firmware-slug>.yaml  one YAML file per firmware
    schema.ts                 Zod schemas and allowed values (the field reference)
  content.config.ts           Astro content collections
  data/repo-metrics.lock.json which GitHub metrics snapshot (a `metrics` release asset) the quality scores use
  data/exclusions.yaml        projects and sites that opted out; enforced by the validator and every fetcher
  lib/polite-fetch.ts         the only way the project requests other sites (robots.txt, Crawl-delay, exclusions)
  data/info-yaml-repos.json   repos whose authors' `info.yaml` the build reads (`pnpm ifw:sync`)
  loaders/                    content loaders for entries and author facts fetched at build time
  pages/                      Astro pages and endpoints (/api/*.json, /feed.xml, /robots.txt, /.well-known/*, /request, and <page>.md for agents)
worker/index.ts               Worker for POST /api/request: Turnstile check, then a GitHub issue
worker/catalog.ts             Worker for GET /api/catalog.json: joins the parts the build writes
worker/markdown.ts            Worker for pages: Markdown for requests that prefer text/markdown, else HTML
public/                       favicons, device images, the agent skill (.well-known/agent-skills), and Cloudflare _headers (Link headers) and _redirects
scripts/
  validate.ts                 catalog validator (runs before build and in CI)
  robots-check.ts             `pnpm robots:check <url>`, and the WebFetch hook in .claude/settings.json
  build-icons.ts              rasterizes the favicon (`pnpm icons`)
  metrics/                    GitHub metrics fetch, publish, report and based_on proposals
  ifw/sync.ts                 `pnpm ifw:sync`: finds repos with an ifw `info.yaml`
  ifw/hardware.ts             gets the newest ifw hardware lists; run by validate.ts
  releases/sync.ts            `pnpm releases:sync`: adds new GitHub releases to the entries a branch changes
plugin/                       schema of the `x-altstrument` block, and notes on the ifw plugin and seeds
.github/
  ISSUE_TEMPLATE/             issue forms: bug report, new entry, entry update, removal request
  workflows/ci.yml            validate, type check and build on every push and PR
  workflows/metrics-*.yml     metrics top-up for new entries, and the weekly metrics refresh PR
  workflows/releases-sync.yml adds new releases to the entries a PR or merge changes
  workflows/ifw-sync.yml      daily PR with newly found repos that hold an author's `info.yaml`
.claude/skills/discover/      /discover skill: gather script, config and prompt
```

## Local development

Requires Node 22 (the version CI uses) and the pnpm version pinned in `package.json`.

```sh
pnpm install
pnpm dev        # local dev server
pnpm validate   # check every catalog YAML file against the schema
pnpm check      # Astro type check
pnpm build      # validates, then builds the static site
pnpm preview    # serve the built site
```

Building fetches the Music Thing Workshop Computer card entries from the upstream repository, M-VAVE FM-1 firmware and fields from our daily snapshot of The Firmware Hub's list, on the `firmware-hub` release (see CONTRIBUTING.md, "Entries fetched at build time"), and the `info.yaml` files of the repositories in `src/data/info-yaml-repos.json`; set `IFW_INFO_YAML=0` to leave those files out. `pnpm validate` and `pnpm build` get the newest ifw hardware lists with `ifw hardware update`, into `node_modules/.cache/ifw/`. Building also downloads the GitHub metrics snapshot that `src/data/repo-metrics.lock.json` names from the `metrics` release (see CONTRIBUTING.md, "Quality ratings") into `node_modules/.cache/metrics/`. Set `ALTSTRUMENT_SKIP_REMOTE=1` to build offline from the cached data store, metrics and hardware lists.

Builds need `SITE_URL` set to the public base URL the site is deployed to (for example `SITE_URL=https://altstrument.org pnpm build`). It makes canonical, social-image and RSS feed links absolute; the RSS feed refuses to build without it. `pnpm dev` doesn't need it and uses the local server's address.

## Deployment

The site is a static build served by Cloudflare Workers at [altstrument.org](https://altstrument.org). Workers Builds runs `pnpm run build` on every push to `main`, then `wrangler deploy` uploads `dist/` as static assets and bundles one small Worker (see `wrangler.jsonc`). `SITE_URL` and `PUBLIC_TURNSTILE_SITEKEY` are set in the Workers Builds environment.

The Worker (`worker/index.ts`) does three things. `GET /api/catalog.json` is streamed from parts in `dist/api/catalog/`, because Cloudflare refuses static files over 25 MiB, so it does not exist under `pnpm dev`; use `/api/devices.json` and `/api/devices/<id>.json` there. `POST /api/request` is the [request form](https://altstrument.org/request): it checks Cloudflare Turnstile, then opens a GitHub issue ("Open public request") or emails the request privately to the maintainer through Cloudflare Email Service ("Email private request", sent from `requests@altstrument.org`). People without a GitHub account can ask for changes either way. The home, recent, device, firmware and manufacturer pages also go through it, so that a request with `Accept: text/markdown` gets the page's Markdown version. Every other path is served from `dist/` without running it. The form needs three secrets, set with `wrangler secret put`: `GITHUB_ISSUES_TOKEN` (a fine-grained token for this repository with Issues read/write), `TURNSTILE_SECRET`, and `PRIVATE_REQUEST_TO` (the inbox private requests go to; a verified Email Routing destination, kept out of the repository). To try it locally, copy `.dev.vars.example` to `.dev.vars` (Turnstile testing keys, dry run), then `pnpm build && npx wrangler dev`.

### For agents

- **Markdown pages.** The build writes a Markdown version next to each of those pages (`/devices/<id>.md`, and `/index.md` for the home page) from the catalog data in `src/lib/markdown-pages.ts`. When you add a fact to one of these pages, add it there too. Entries hidden as stale, `/about` and `/request` have none and stay HTML.
- **Skill.** `public/.well-known/agent-skills/altstrument-catalog/SKILL.md` explains the catalog's URLs, fields and safety notes to agents. Update it when the API or the schema enums change. `/.well-known/agent-skills/index.json` is built from it, digest included.
- **AI catalog.** `/.well-known/ai-catalog.json` lists the skill and the JSON API.

[isitagentready.com](https://isitagentready.com/) checks all three on the live site.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to add a device or firmware, the field reference, and the pull request checklist.

Firmware authors can keep their entry up to date from their own repository: see [For firmware authors](#for-firmware-authors).

Not writing YAML? Use the [request form](https://altstrument.org/request) (no GitHub account needed), email [hello@altstrument.org](mailto:hello@altstrument.org), or [open an issue](https://github.com/philmillman/altstrument/issues/new/choose) to suggest a new device or firmware, request an update or removal, or report a bug on the site.

To look for firmware and devices not yet in the catalog, run the `/discover` skill in Claude Code (see CONTRIBUTING.md, "Finding new entries").

## Licensing

- Code (including `src/` and `scripts/`) is MIT. See [LICENSE](LICENSE).
- Catalog data (the YAML files under `src/content/devices` and `src/content/firmwares`) is CC-BY-4.0. See [LICENSE-DATA](LICENSE-DATA).

Each firmware's own code is governed by the license recorded in its entry, not by this repository's licenses.

## Prior art and thanks

- [Lapin/awesome-music-gear-firmware](https://github.com/Lapin/awesome-music-gear-firmware): a long-running list across many devices
- [Mutable Instruments third-party firmware](https://pichenettes.github.io/mutable-instruments-documentation/third_party_firmware/)
- [Maxhodges/noise-engineering-firmware-index](https://github.com/Maxhodges/noise-engineering-firmware-index): Noise Engineering alternate firmware
- [KORG logue SDK unit index](https://korginc.github.io/logue-sdk/unit-index/) and the logue-sdk community: prologue, minilogue xd, NTS-1 and drumlogue units
- [The Firmware Hub](https://thefirmwarehub.com/) and [aroum/fm1-custom-fw](https://github.com/aroum/fm1-custom-fw): M-VAVE FM-1 and SMK-37 firmware. FM-1 entries take its fields where it has them, and firmware with no file here is added from its list ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), fields adapted) at build time
- [Schwung module catalog](https://github.com/charlesvestal/schwung): Ableton Move modules
- [Music Thing Modular Workshop Computer](https://github.com/TomWhitwell/Workshop_Computer): program cards, synced at build time (see CONTRIBUTING.md)
- [themanro/ZoomMultistompZDL](https://github.com/themanro/ZoomMultistompZDL): Zoom MultiStomp tools
- [M5Stack M5Burner firmware catalog](https://m5burner-api.m5stack.com/api/firmware) (JSON): Cardputer music apps
