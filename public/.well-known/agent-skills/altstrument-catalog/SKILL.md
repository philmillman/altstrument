---
name: altstrument-catalog
description: Look up custom firmware and tools for music hardware (synths, grooveboxes, samplers, controllers, pedals, Eurorack, handhelds) in the altstrument catalog. Use when someone asks what alternative firmware, editors or mods exist for a device, whether a project is open source, maintained or risky to install, or what its latest version is.
---

# altstrument catalog

[altstrument.org](https://altstrument.org) is a read-only directory of custom firmware and host-side tools for music hardware. It links to where each project lives and hosts no firmware files. Everything below is public: no key, no sign-in.

## Look something up

1. **Find the device.** Fetch `https://altstrument.org/` as Markdown for every device by category, or `https://altstrument.org/api/devices.json` (about 1 MB) to search in code. Match on `name` and `manufacturer`, and on `sold_as` for the same product under another brand.
2. **List what exists for it.** Fetch `https://altstrument.org/devices/<device-id>` as Markdown. Firmware comes first, then tools, each in quality order. For filtering or full version histories, use `https://altstrument.org/api/devices/<device-id>.json`.
3. **Open an entry.** Fetch `https://altstrument.org/firmware/<device-id>/<slug>` as Markdown for its source link, license, install notes and versions.

To get Markdown, send `Accept: text/markdown`, or add `.md` to the page's URL (`https://altstrument.org/index.md` for the home page). Without either you get HTML, which is up to 8 MB for the busiest device.

The largest device has over 1,600 entries. Search its JSON in code rather than reading the whole list.

## Other endpoints

- `https://altstrument.org/recent`: the 50 newest versions (Markdown available). `https://altstrument.org/feed.xml` is the same as RSS.
- `https://altstrument.org/manufacturers/<slug>`: one maker's devices (Markdown available).
- `https://altstrument.org/api/stats.json`: totals.
- `https://altstrument.org/api/catalog.json`: the whole catalog, about 25 MB. Prefer the per-device files.

An entry that targets several devices appears under each with the same `id`. Count by `id`.

## What the fields mean

- `kind`: `firmware` runs on the device; `tool` runs on a computer or phone and supports it (editor, flasher, emulator, SDK).
- `status`: `active`, `maintained` (stable, few updates), `dormant` (quiet but usable), `archived`, `announced` (nothing to download yet), `unknown`.
- `source_status`: `open`, `patcher-only` (the patch tool is public, the firmware changes are not), `binary-only`, `closed`.
- `license`: an SPDX identifier, or `proprietary`, or `unspecified` (no license was found, so don't assume reuse is allowed).
- `quality.rating`: `foundational`, `established`, `rising`, `notable`, or null when there is too little data. Null is not a bad rating.
- A version without a date means the date is not known.

## Before recommending an install

- If `brick_risk` is true, say so first: installing can leave the device unrecoverable. False means no such risk is recorded, not that installing is safe.
- Check `requires_stock` against the firmware the person has, and pass on `install_notes`.
- Send people to the project's own `source` or `homepage` for downloads and current instructions. Flashing is at their own risk and may void a warranty.
- If a device lists nothing, say the catalog has no entry, not that no firmware exists.

## Credit and corrections

The data is CC-BY-4.0: credit altstrument and link the page you used, without the `.md`. To report a missing or wrong entry, point the person to `https://altstrument.org/request`. The form is for people, so don't submit it for them.
