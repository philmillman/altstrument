# Writing an info.yaml

`info.yaml` sits at the root of a firmware or tool repo and says what the project is. Sites that list music-gear firmware read it, so you describe the project once instead of once per site.

This guide is the reference for authors and for coding agents. It follows the `info.yaml` v1 draft spec, which is still changing. Field names and allowed values are not repeated here: read them from `ifw schema`, and the `features` terms from `ifw vocabulary`.

## The steps

1. `ifw init` writes the file from what the repo already says (name, licence, author) and pins an entry `id`.
2. Fill in the `TODO` lines.
3. `ifw check` reports problems with the line they are on. `ifw fix` makes the changes that have one right answer.
4. Repeat 3 until there are no errors. Read the warnings; most are worth acting on.
5. Commit and push the file.
6. `ifw publish` makes the repo findable by adding the `instrument-firmware` topic. `ifw publish <site>` asks one site directly.

## Facts only

Top-level fields hold facts: things anyone reading the repo would write the same way, checkable against the code, the releases or the hardware. Opinions and self-assessments go in a site's `x-<site>` block, or nowhere.

| Write this (a fact) | Not this (a judgment) |
| --- | --- |
| "Replaces the stock OS with a four-voice wavetable engine." | "The best wavetable engine for the NTS-1." |
| `install.writes: bootloader` | "can brick your device" |
| `tested: [{ version: "1.3.0", result: works, on: hardware }]` | "stable", "works great" |
| `features: [midi-clock]` | `tags: [essential]` |
| `deprecated: true` | "abandoned" |

`summary`, `description` and `tags` describe what the project does or has. They do not say how good it is, who it is for, or how finished it is. If you want to say how finished it is, that is `x-altstrument.maturity`.

## What you do not write

Sites read these from the repository, so writing them by hand only lets them go stale:

- the source URL, when the code is in the repo that holds the file (`source` is for code that lives somewhere else)
- release dates, release history and "last updated"
- whether the project is active, dormant or archived
- a risk level: write the `install` facts, and each site works out its own level
- who the project is for

## Fields people get wrong

- `kind`: `firmware` runs on the device. `tool` runs somewhere else (a computer, a phone, a web page) and works with the device.
- `targets`: shared device slugs. Do not invent one. List the device you first wrote for first.
- `features` and `tags`: `features` only takes terms from the vocabulary. Everything else is a tag. `ifw fix` sorts them.
- `version`: a string, in quotes. Leave it out to follow the newest tag.
- `id`: written by `ifw init` or `ifw fix`. Never edit it, and do not copy it into a fork.
- `install`: only what the project's own documentation supports. If the docs do not say how a bad install is recovered, use `unknown` or leave the field out.
- `artifacts`: a `file` in the repo, a `release_asset` pattern, or a `url` with a `sha256`. A `url` download with no hash is dropped by every site.
- `targets[].tested`: only what you ran yourself. Reports from other people are not yours to state.

## Site blocks

A site can read extra fields from its own `x-<site>` block. A block that carries a `schema` URL is a public extension and is checked against that schema. A block without one is unsupported: nothing checks it, and its owner can change what it means at any time. `ifw plugins` lists the sites this version knows, and `ifw init --for <site>` adds a commented stub of a site's block.

## Monorepos

Put one `info.yaml` in each project folder. The root may hold an index with only `schema` and `projects`, a list of paths such as `releases/*/info.yaml`. `ifw check` on the index checks every file it names.
