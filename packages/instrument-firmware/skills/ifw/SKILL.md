---
name: ifw
description: Create, edit and check the info.yaml metadata file for a music-gear firmware or tool repo, using the ifw CLI. Load it when the user wants to add or fix that file, asks about ifw, instrument-firmware, info.yaml or an x-<site> block such as x-altstrument, or wants the project listed on a firmware catalog site.
---

# ifw: info.yaml for music-gear firmware and tools

`info.yaml` is a metadata file at the root of a firmware or tool repo. Sites that list music-gear firmware read it from the repo. The `ifw` CLI creates, checks, fixes and publishes it.

This skill is a pointer. The author guide is the source of truth, and it wins over anything written here:

- `ifw guide` prints the author guide. Read it before writing or editing the file.
- `ifw schema` prints the core JSON Schema; `ifw schema <site>` prints a site's extension schema.
- `ifw vocabulary` lists the `features` terms.

`ifw` is not on npm yet. Use it if it is on PATH; if it is not, ask the user how they run it. Do not guess an `npx` command.

## Rules

- Never run `ifw publish` unless the user explicitly asks for it in this conversation. It changes public things under their GitHub account: a topic on their repository, or an issue on a site's repository. `ifw publish --dry-run` and `ifw publish <site> --dry-run` are safe and show what would happen.
- Never guess field names, allowed values or shapes. Read them from `ifw schema` and `ifw vocabulary`. Do not copy them into notes, comments or other files; they change.
- Facts only. Top-level fields hold what anyone reading the repo would write the same way. No "best", "stable", "easy" in `summary`, `description` or `tags`.
- Do not invent versions, URLs, licences, authors, device slugs or test results. If the repo does not say, ask the user or leave a `TODO`.
- Never edit an existing `id`.

## The loop

1. No file yet: `ifw init --yes` (add `--for <site>` for a commented site block), then fill in every `TODO` from the repo's README, LICENSE, tags and releases.
2. Run `ifw fix`. It makes the changes with one right answer: pins the `id`, quotes versions, respells keys, sorts `features` and `tags`.
3. Run `ifw check --format json`. Each diagnostic has `severity` (`error`, `warning` or `info`), `path`, `line`, `col`, `message`, `source` and, when `ifw fix` can do it, `fixable`.
4. Fix every `error`. Act on each `warning` unless the user says otherwise. An `info` is a suggestion; do not delete a block or invent data to silence one.
5. Repeat until `valid` is `true`.

## Publishing

Only when the user asks. Show them the `--dry-run` output first. The file must be committed and pushed, because sites read it from the repository; what gets sent is a pointer, not the file.
