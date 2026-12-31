---
name: discover
description: Find custom firmware projects and devices missing from the altstrument catalog, research them, and draft device and firmware YAML for the maintainer to review. Use when asked to look for new firmware, new devices, or what the catalog is missing.
argument-hint: "[device slug, project URL, or topic to focus on]"
---

# /discover

You are adding entries to a hand-maintained catalog. The rules of the catalog live in `README.md` (Scope, Policy) and `CONTRIBUTING.md` (templates, field values, licenses, rules of evidence, what is not accepted). Read both before writing anything. They win over anything in this file.

You write files and run the validator. You never commit, push, open PRs, or stage changes. The maintainer reviews the working tree.

## Respecting sites

Authors and site owners asked for this (philmillman/altstrument#32), and the About page promises it (`/about#crawling`). These rules apply to every page, feed and file you open, and they win over anything below.

- **The exclusion list is final.** `src/data/exclusions.yaml` lists projects, authors and sites that asked not to be listed. Never research, draft or suggest anything under an entry there, and don't fetch its pages. `pnpm validate` fails on any link to one.
- **robots.txt and Content-Signal are honoured.** A project hook (`.claude/settings.json`) runs `scripts/robots-check.ts` before every WebFetch and denies URLs the site's robots.txt disallows for AI agents (ClaudeBot, Claude-User, anthropic-ai, or `*`), or whose robots.txt says `Content-Signal: ai-input=no`. The gather script and the validator apply the same rules. Check a URL by hand with `pnpm robots:check <url>`.
- **A refusal is an answer.** When a fetch is denied, or a site answers 401/403 or drops the connection, don't try another tool, a different user agent, a cache, a mirror or the Wayback Machine to get the same content. Use the project's other first-party sources if they allow it, or record the candidate in the report as "not researched: site refuses automated access" and move on.
- **GitHub:** repo pages, READMEs (`/blob/`) and release pages are open to agents. `/tree/` and `/commits/` pages are disallowed by github.com's robots.txt, so read directory listings and commit history through `gh api` instead.
- **Link, never mirror.** Hotlink what a project itself publishes. The only files saved into the repo are device photos under the image rules in section 4.

## 1. Gather candidates

First make sure the branch is up to date with `main` (in a worktree, use the app's sync; otherwise `git fetch` and merge). The dedupe reads the catalog on disk, so a stale branch re-creates entries that already landed upstream.

Then run the gather script from the repository root:

```sh
pnpm discover:candidates --since-days 14
```

- First run in a while, or the catalog looks stale: use `--since-days 30`.
- `$ARGUMENTS` is a URL: skip the script. That URL is the only candidate. If it is already in the catalog (grep `src/content` for the repository and the project name), treat it as an update check on that entry rather than a new one.
- `$ARGUMENTS` is a device slug or a topic word: run the script with `--filter "<argument>"`, and also treat the argument itself as a research lead (search the web for `"<device name>" custom firmware`).
- A full run takes a few minutes: feeds are spaced out per host (and by any `Crawl-delay`), and the per-device GitHub searches take about three minutes, batched into a few GraphQL requests (consoles and handhelds run several music-term searches each; see `category_query_templates` and `device_search_names` in config.yaml). Pass `--no-device-queries` for a quicker pass; the generic searches catch most new projects. The release sweep (below) adds about a minute, most of it the other forges and release pages, which are fetched politely one host at a time; `--no-release-sweep` skips it.

The script prints a markdown report and writes `discover-candidates.json`. It already drops repositories that the catalog links to, anything under `ignore` in `.claude/skills/discover/config.yaml`, and anything on the exclusion list (`src/data/exclusions.yaml`). A feed whose site refuses it shows up under "Problems" as `skipped`; that is expected, not something to fix. News items are not dropped when they mention a catalog entry; the "Mentions catalog" column tells you which one.

The report also has a "Catalogued entries with newer releases" section, the release sweep. It covers every entry except archived ones whose repo it can read:
- a GitHub `source`;
- with no `source`, a GitHub `homepage` (binary-only release repos), when the entry lists versions; these rows say `(homepage)` in the Repo column;
- a `source` on a Gitea or Forgejo host, read through its API, or on GitLab, read through its tags feed (GitLab's API and commits feed are closed to agents, so GitLab rows cover tags only).

For each one it lists:
- releases newer than the last one in the entry's `versions[]`, marked `named in prose` when the file names that version elsewhere, which may mean it was left out on purpose;
- a newer head commit, for entries that track `<branch> @ <sha>`;
- tags newer than the last one listed, for repos without releases.

Its "Problems" lines also name entries whose `<branch> @` label is not a branch the repo has, and repos that have gone (404). Fix those too.

Every request goes through the same robots.txt and exclusion checks as the feeds. A forge that refuses agents gets one Problems line naming the entries it leaves unchecked: Codeberg disallows its API, feeds and release pages, and forge.glyphic.com sends agents to a human check. Those entries are checked by hand or wait for news; a refusal is not something to work around.

Entries with no readable repo (closed or self-hosted projects such as Groove OS) can still be swept when they publish a release-notes page, changelog or release JSON. List it under `release_pages` in `config.yaml`: the gather fetches the page and adds a sweep row, with the page's host in the Repo column, for every version newer than the top row of the entry's `versions[]`. A "pattern matched no versions" problem means the page changed: fix the pattern. When a run adds an entry whose versions come from such a page, add a `release_pages` line for it in the same run.

The gather does not read The Firmware Hub's FM-1 list. Take it from our daily snapshot, never from thefirmwarehub.com, which asks for at most one read a day: `pnpm hub:snapshot` downloads the newest one if needed and prints its path. The list is under `catalog` (`catalog.firmwares[].repo` is `owner/repo`), and `repos` gives each repo's current name and GitHub id, so renamed ones can be matched. Compare it with the catalog and the `ignore` list for new leads. An FM-1 firmware that has no file here is already on the site from that list, but still gets a researched file.

## 2. Triage

Go through every row. For each one decide: new firmware, new device, update to an existing entry, or reject.

In scope (README "Scope"): firmware that replaces or modifies what runs on a music device, and host-side tools that support it (editors, flashers, emulators, SDKs). A device is listed even when no custom firmware exists, with a note saying why.

Reject when any of these hold. Record the reason.
- Closed official manufacturer firmware (stock OS releases). Open-source firmware published by the manufacturer itself IS in scope: list it with the `official` tag (e.g. MatrixOS, FM1 Open, Poly Effects digit_ui, Glitch Boy). Closed official firmware only where the device's existing entries already catalog it the same way (Noise Engineering Legio and Versio do this; follow the device directory's precedent).
- Redistributed or mirrored stock firmware, or anything that links to it. The hardware manufacturer's own repository or tool that bundles or serves its own firmware is not redistribution: keep it, tagged `official`, as a `tool`. The rule still applies to everyone else's repos, including ones made with the manufacturer's cooperation. Exception: a file the manufacturer itself publishes with an explicit licence to redistribute it, matched by hash, as long as the entry says so in `license_notes`. Today that covers:
  - M-VAVE's FM-1 V15 image: `sdk/firmware/FM-1_015.fwsc` in `m-vave/fm1_open`, Apache-2.0, git blob `ce49cc1595b67347c68a3ac7463017f9fa8c19dd`, 699,956 bytes.
  - M-VAVE's SMK-37 Pro and Elite V16 images: `sdk/firmware/SMK37-Pro-V16.fwsc` (blob `ad5ff6aa3888fa07408304e9af026e5e1eb85fe7`, 705,252 bytes) and `sdk/firmware/SMK37-Elite-V16.fwsc` (blob `821236a1292a8be5fc7aabfc6b4505b178e1d250`, 705,236 bytes) in `m-vave/smk37_open`. Its THIRD_PARTY.md permits binary redistribution for SMK-37 Pro and Elite devices.
  - Stock firmware a manufacturer releases as open source, such as Super Synthesis' CC0 2OPFM images.

  Compare a bundled or linked copy's blob SHA from the repo tree API, or its byte size and hash for a download. Any other stock file, including FM-1 V16 and older SMK-37 packages, is not covered.
- No working source repository and no working homepage.
- Not music hardware: desktop software, plugins, single-board computers, general MCU projects, keyboards in the computer sense, lighting. Game consoles and similar handhelds ARE in scope when the project is music software for them (trackers, sequencers, synths, MIDI tools): list them under category `handheld`.
- Pure news about a stock OS update with no third-party code.
- A GitHub search hit that is a fork, a template, an archived toy, or clearly unrelated to the device named in the query.

A news item that mentions a catalog entry is usually a new version of that entry. Open the firmware file, check `versions[]`, and if the release is real and confirmed, add the version at the top of the list following the existing style. That counts as an update, not a new entry.

Every row of the release sweep is also an update candidate. Work through each one before researching new entries:
- Confirm the release belongs to this entry. Monorepos publish releases for several components. The sweep marks a tag prefix that no existing version uses as `other component?`, for example `smk-` builds in an FM-1 repo, or `desktop-` and `plugin-` builds. Add only the ones for this entry's build.
- Skip data, model, CI and test releases, and pre-releases or dated snapshots the entry deliberately leaves out. Follow what the existing `versions[]` already include.
- When you leave out a release that would otherwise be offered again on every run (one with no file for this device in a shared repo, a sibling's tag the prefix check misses), add its tag to the entry's `skip_releases` with a comment saying why. The sweep and `releases:sync` then stop offering it. Don't use it for a release that is merely waiting for a check.
- When the release notes or README link a new first-party video for the release, put it in `video` with `version` set and move the old `video` to the top of `videos` (see `m-vave-fm-1/mutable-dreams.yaml`). Drop the old one instead if it no longer matches the firmware, or if it was a third-party video.
- Add each confirmed release at the top of `versions[]`, newest first, in the entry's existing style. Use the release date and URL, and a short `notes:` line in your own words when the release notes say something concrete.
- For a moved branch, replace the `<branch> @ <sha>` version's sha, URL and date. Once real releases exist, replace the commit version with them.
- Fix prose the release makes untrue: a new device build, a feature the summary denies, or a `distribution` that is no longer `source-only`.
- When the project was renamed, rename the file to the new slug and add a 301 line to `public/_redirects`.

With many rows, batch them about 20 entries at a time by device directory to parallel agents. Each agent owns its own files.

## 3. Research each kept candidate

Collect evidence before writing. Keep the URLs; they go into the file and the report.

- Project page and README: what it does, which device, which stock firmware it needs, how it installs, brick risk.
- License: open the `LICENSE` file or the license statement and map it to the exact SPDX id in the `LICENSES` list in `src/content/schema.ts`. Follow CONTRIBUTING "Choosing a license" to the letter, including `proprietary` and `unspecified`, and quote vague statements in `license_notes`.
- Versions: GitHub releases with their dates and release URLs. Tags without a release page: the tag as `version`, `https://github.com/<owner>/<repo>/tree/<tag>` as `url`, the tagged commit's date as `date`, and `notes: Git tag; no GitHub release page.` (see `m-vave-fm-1/modular-1.yaml`). No tags at all: the latest commit as `main @ <sha7>` (or `master @ ...`, matching the default branch) with `notes: No tagged releases; this is the latest commit.` and the commit URL. A release page, changelog or commit confirms a date; nothing else does. Omit `date` otherwise.
- Authors with profile links. When the same person already appears elsewhere in `src/content`, reuse that name form. Status per CONTRIBUTING's table, judged from commit and release dates.
- Demo video: only a YouTube link that the project's own README, homepage or release notes link to, with `first_party: true` and `found_via`. A channel link is not a video. Otherwise no video. When the video belongs to one release, set `version` to that release's `versions[].version`. If the project links one video per release, the newest goes in `video` and the earlier ones in `videos`, newest first. An `image` only when there is no video: prefer one the README or homepage itself displays, use the direct https file URL, and open it so the alt text describes what is actually shown.
- Device: does `src/content/devices/<manufacturer>-<device>.yaml` exist? Grep the `sold_as` names too: a rebrand of a catalogued device goes in that device's `sold_as`, with evidence, not in a new file, unless projects build or test for it separately (then ask the maintainer). See CONTRIBUTING "Rebranded devices". Look at `related` devices too; some firmware targets a family. Check `src/content/manufacturers/` for the manufacturer's exact display name and reuse it.
- Install and risk: `distribution`, `requires_stock`, `install_notes` and `brick_risk` from the project's own install docs, applying CONTRIBUTING "Setting brick_risk" to the letter: a documented recovery path or a tool that writes nothing to the device means `false`, and a generic "at your own risk" line is not evidence of risk. A fork or derivative of a firmware already on the same device inherits that entry's `brick_risk` unless the project documents otherwise.
- Long READMEs get truncated in tool output. Save them to a file and read in pieces rather than skimming the first screen.

Dedupe once more by hand: grep `src/content` for the repository owner, the project name and the homepage host. The script catches repositories, not renamed projects.

## 4. Write the entries

- Device first when it does not exist: `src/content/devices/<slug>.yaml` from the CONTRIBUTING device template. Slug is `manufacturer-device` in kebab-case. Set `added` to today's date. Fill `description` with two to four factual sentences, `platform` and `stock_firmware` when known, `links.manufacturer` and a community link or two.
- A new device slug that isn't an ifw hardware registry id needs a row in `src/data/registry-map.yaml`, or `pnpm validate` fails. Search with `pnpm exec ifw hardware <name>`: add the slug under `mapped` with the registry ids it stands for, or under `unmapped` when the registry has no record.
- Every new device gets an `image` whenever one can be sourced. The only exceptions are pseudo-devices that are not one product (the `*-tools` entries, `portmaster-compatible-handhelds`, `spin-fv-1`), which fall back to the manufacturer logo. Use the first source that works:
  1. the manufacturer's product page (`license: manufacturer product image`, `credit` the manufacturer's display name);
  2. the manufacturer's press kit (`manufacturer press kit`);
  3. for discontinued gear, the manufacturer's own page archived on web.archive.org, with an `im_` Wayback URL as `original_url` (`manufacturer archive image`; see `akai-mpc1000.yaml`), or the manufacturer's heritage pages (`manufacturer heritage image`). Only when the manufacturer's live site does not refuse automated access: the archive is a fallback for pages that are gone, not a way around a refusal;
  4. for open or DIY hardware, a photo in the project's official repository or site (`project photo, published in the official <name> repository`);
  5. only after 1–4 fail, a Wikimedia Commons file with a free license, with `credit: "Photo: <author>, via Wikimedia Commons"` and the exact license from the File: page.

  Never use a retailer, a review, a forum post or another catalog. Do not use a pre-production or concept render (a manufacturer's own product render is fine), a bare circuit board or a photo of a different model or revision. Run `pnpm robots:check <image url> <page url>` first, because `curl` is not covered by the WebFetch hook, and if it refuses either, move on to the next source. Download with `curl -A 'altstrument-bot/1.0 (+https://altstrument.org/about#crawling)'` into a fresh empty directory under the scratchpad and open the file to confirm it shows the exact device, then write the alt text from what is visible. Save it as `public/images/devices/<slug>.webp`, no wider than 1200 px, with `cwebp -q 82` (adding `-resize 1200 0` when the source is wider). Read `width` and `height` from the final file with `sips -g pixelWidth -g pixelHeight`. Append the `image:` block at the end of the device file. If nothing acceptable exists, leave `image` out and say why in the report.
- Then `src/content/firmwares/<device-slug>/<firmware-slug>.yaml` from the firmware template. Keep the field order of the template and of neighbouring files in the same directory.
- Fork, port or derivative: when the summary says the entry derives from another catalog entry and the repo is not a GitHub fork of it, set `based_on` to that entry (`<device>/<slug>`) or the parent's repo URL. Set `community` when the project has its own Discord, subreddit or forum.
- One project for several devices: when the build and text are the same, write one file under the primary device and list the others in `also_devices`, with no copy per device. Write separate files only for real per-device ports (a different build, `requires_stock`, install steps or summary). See CONTRIBUTING.md, "One project, several devices".
- Firmware for one board that does a job for another device (a Cardputer firmware that flashes an FM-1): `kind: tool` under the device it serves, and the board in `runs_on` when it has a device file. See CONTRIBUTING.md, "Tools that run as firmware on another device".
- Prose is yours. Never paste text from the README, release notes, forum posts or other catalogs. Plain factual sentences, no marketing language.
- Tags: lowercase kebab-case words that neighbouring entries already use where possible (`grep -rh '^tags:' src/content/firmwares | sort | uniq -c | sort -rn | head -40`).
- Run the validator after each file, fix every error and look at every warning:

```sh
ALTSTRUMENT_SKIP_REMOTE=1 pnpm validate
```

Once every file is written, run it once more without `ALTSTRUMENT_SKIP_REMOTE`, so the remote media checks run over the whole catalog. A plain `pnpm validate` is strict on purpose: deploy builds and the daily CI run only warn about broken links, so this run is where they get fixed.

Link rot: an error, or a "host refused the checker" warning, on a `video`, `videos` entry or `image` in a file this run did not write means the link has rotted upstream, or the host no longer wants automated requests. Fix it in the same run:
- A 401 or 403, a dropped connection or a `not checked` warning (the site's robots.txt or the exclusion list) is the host saying no. Don't work around it to confirm the image still loads. Prefer an image the project serves from a host that allows it (its repository, for example); otherwise leave the link and list it in the report for the maintainer to check in a browser.
- Look for a replacement under the rules in section 3: a first-party video linked from the project's README, homepage or release notes, or an image the README or homepage displays. Update `alt` to match what the new image shows.
- With no replacement, remove the dead `video`, `videos` entry or `image`. When the old `video` goes and `videos` is not empty, move the newest of `videos` up into `video`.
- Read the repo's recent commits and releases too. Dead media is often the first sign of a release, rename or move that the sweep missed.

## 5. Garden what the run changed

Every run ends with a gardening pass over the files it touched. It catches wrong kinds, duplicates and missing crosslinks while the run's research is still fresh. Run it once every entry is written, the sweep rows are done and any removals are made:

```sh
pnpm garden:scan --changed
```

`--changed` compares the working tree with `HEAD`, so run it before anything is committed. In headless mode, run it before the first commit, or pass `--base origin/main`. It limits the scan to the devices whose catalog files changed, and it keeps only findings that involve a changed file. It writes `garden-findings.json` and never moves the `/garden` cursor. The rotating slice review stays with `/garden`, which runs only when the maintainer asks for it.

Work through the findings with `.claude/skills/garden/SKILL.md` sections 2 and 3 (the kind rules, duplicates and ports, crosslinks), limited to this list:
- Apply the clear fixes after glancing at each pair:
  - `related-asymmetric`;
  - `related-from-also-devices` (clear rows);
  - `kind-pseudo-device`;
  - `based-on-proposal` (clear rows), only when the entry's prose supports it and the repo is not a GitHub fork of the parent.
- Some `related-asymmetric` rows come from older links that an edited device file only brought to the surface. Mirror those only when the two devices share firmware or hardware. Leave a link that only says "same maker" or "similar product", and list it in the report.
- Treat suspects as hints. Fix only what is plainly wrong in an entry this run wrote or updated:
  - a kind that breaks the kind rules;
  - a `based_on` that the prose states;
  - an `also_devices` the project itself claims for the same build.

  Leave the rest. Most suspects are known noise: `kind-suspect` on firmware that ships a flasher, and "built on fm1-base" where precedent is split.
- A duplicate group that includes a new entry gets resolved now: merge it, or keep the files separate under CONTRIBUTING's "One project, several devices". Never merge two entries that existed before the run; list them for `/garden`.
- Edit YAML as text, the way `/garden` does: change only the lines involved. Then run `ALTSTRUMENT_SKIP_REMOTE=1 pnpm validate` again.

## 6. Record rejections

Append each rejected candidate to `ignore` in `.claude/skills/discover/config.yaml`:

```yaml
  - url: https://github.com/owner/repo
    reason: fork of a catalogued project with no changes
    date: 2026-10-14
```

Use the repository URL for GitHub candidates and the article or project URL otherwise. When most of a GitHub owner's repositories are noise (plugin forks, data, site code), ignore the owner as `https://github.com/<owner>` and list the repositories worth seeing again under `except:`. Do not record news items that were merely uninteresting this week; only things that should never come back. Keep `ignore: []` syntax valid when adding the first item (replace `[]` with a list).

## 7. Report and stop

Before the report, sync releases one last time. Projects keep publishing while a run is under way (#45 and #48 were both releases published between a run's last check and its push), and the Release sync workflow does not check direct pushes to `main`, only PRs and merged fork PRs. So this is the last check the run's files get until the next sweep:

```sh
git fetch origin main
pnpm releases:sync --base origin/main          # report
pnpm releases:sync --base origin/main --write  # add the rows it reported
```

`--base origin/main` covers every file the run added or changed, which is what the workflow compares after the push. Review each inserted row the way the sweep does (section 2): spelling that matches the entry, no pre-release or burst the file leaves out, a short `notes:` line in your own words, and any prose the release makes untrue. Entries it leaves alone (a commit top row, too many missing releases, another component) don't produce a bot PR; act only on ones this run hasn't already settled. Then run `ALTSTRUMENT_SKIP_REMOTE=1 pnpm validate` again.

Run `pnpm metrics:fetch --missing --publish` once, so the new entries get quality scores. It fetches only the repos the snapshot lacks, uploads the new snapshot to the `metrics` release and changes `src/data/repo-metrics.lock.json`. The lock change belongs with the new entries: leave it in the working tree for the maintainer, or in headless mode commit it with them.

End with a short report:

- Files written, each as a clickable path, one line each saying what the entry is and the evidence link for its version.
- Updates to existing entries, with the file path and the version added (from news items and the release sweep), plus sweep rows skipped and why.
- Link rot fixed: each file path with the dead URL and what replaced it (or that it was removed), plus refused links you checked by hand and left in place.
- For each new device, the image source used (and which tier from section 4), or why it has no image.
- Garden fixes from section 5, each with the file and the check, plus the findings left for the maintainer or `/garden`.
- Rejected candidates with their one-line reasons.
- Open questions the maintainer must settle, for example an unclear license, a device that might belong to an existing family, or a video whose first-party status is uncertain.
- The validator's final summary line.

Leave the working tree uncommitted. Do not run `git add`, `git commit`, `git push`, `gh pr create`, or `git stash`.

If the maintainer then asks you to commit or push, run the two `releases:sync` commands above again first and finish any rows they add: the review can take hours, and releases land in the meantime.

## Running elsewhere

Headless (`claude -p "/discover"` from a launchd or cron job) or as a scheduled cloud routine, nobody is at the keyboard to review the working tree. In those modes, and only those modes, create a branch named `discover/<YYYY-MM-DD>` from `main` before writing, commit the files with a message per entry, run the section 7 release sync once more right before pushing (committing its rows), push the branch and open a draft pull request whose body is the report above. Everything else in this skill is unchanged. An interactive session never does this.
