/**
 * Markdown versions of the generated pages, for agents. Each is a static file at
 * the page's path plus ".md" (the home page is /index.md); worker/markdown.ts
 * serves it at the page's own URL when a request prefers text/markdown.
 *
 * Built from the catalog, not converted from the HTML: the FM-1 page is 8 MB of
 * HTML and a few hundred KB here. Keep the facts in step with the .astro page of
 * the same name. Links use the pages' normal URLs, so an agent that cites one
 * sends people to the HTML page.
 *
 * Entries hidden as stale get no Markdown file: their HTML page is noindex, and a
 * request for Markdown falls back to it.
 */
import type { APIContext } from 'astro';
import { CATEGORY_LABELS } from '@/content/schema';
import { hubCredit, toolLinks } from '@/lib/firmware-hub';
import {
  compareFirmwaresByQuality,
  firmwareUpdated,
  groupByCategory,
  isoDate,
  latestVersion,
  listNames,
  paragraphs,
  plural,
  recentVersions,
  siteStats,
  type DeviceItem,
  type FirmwareItem,
  type Manufacturer,
  type RecentVersion,
} from '@/lib/catalog';
import { DATA_PATH } from '@/lib/contact';
import { DISTRIBUTION_LABELS, KIND_LABELS, SOURCE_INFO, STATUS_INFO } from '@/lib/labels';
import { RATING_LABELS } from '@/lib/quality';

const SKILL_PATH = '/.well-known/agent-skills/altstrument-catalog/SKILL.md';

/** Plain catalog text as inline Markdown: one line, with characters that would format it escaped. */
function inline(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*[\]<]/g, '\\$&')
    // An underscore inside a word never formats, and escaping it would break pasted URLs.
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, '\\_');
}

/** Hand-written prose: paragraphs split on blank lines, none of which starts a heading, list or quote. */
function prose(text?: string): string {
  return paragraphs(text)
    .map((p) => inline(p).replace(/^[#>+-]/, '\\$&').replace(/^(\d+)([.)])/, '$1\\$2'))
    .join('\n\n');
}

/** An author's own Markdown (info.yaml), with its headings moved under the page's h2, as in markdown.ts. */
function demoteHeadings(text: string): string {
  let fence = '';
  return text
    .trim()
    .split('\n')
    .map((line) => {
      const mark = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
      if (mark && !fence) fence = mark;
      else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = '';
      else if (!fence) return line.replace(/^( {0,3})(#{1,6})(?=\s|$)/, (_, pad, h) => pad + '#'.repeat(Math.min(6, h.length + 2)));
      return line;
    })
    .join('\n');
}

const link = (label: string, url: string) => `[${inline(label)}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
const facts = (rows: (string | false | undefined)[]) => rows.filter(Boolean).map((r) => `- ${r}`).join('\n');
const blocks = (parts: (string | false | undefined)[]) => `${parts.filter(Boolean).join('\n\n')}\n`;

type Abs = (path: string) => string;

function page(abs: Abs, path: string, title: string, description: string, body: (string | false | undefined)[]): string {
  // JSON strings are valid YAML.
  const front = { title, description: description.replace(/\s+/g, ' ').trim(), url: abs(path), license: 'CC-BY-4.0' };
  const yaml = Object.entries(front).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n');
  return blocks([`---\n${yaml}\n---`, `# ${inline(title)}`, ...body]);
}

const counts = (d: DeviceItem) => {
  const fw = d.firmwares.filter((f) => f.kind === 'firmware').length;
  const tools = d.firmwares.length - fw;
  return [fw > 0 && plural(fw, 'custom firmware'), tools > 0 && plural(tools, 'tool')].filter(Boolean).join(' and ');
};

const deviceLine = (abs: Abs, d: DeviceItem, manufacturer = true) =>
  `- ${link(d.data.name, abs(d.url))}${manufacturer ? ` (${inline(d.data.manufacturer)})` : ''}: ${counts(d) || 'nothing listed yet'}${
    d.data.tagline ? `. ${inline(d.data.tagline)}` : ''
  }`;

/** One entry in a device's list: enough to choose from, without opening each page. */
function entryLine(abs: Abs, f: FirmwareItem): string {
  const latest = latestVersion(f);
  const updated = isoDate(firmwareUpdated(f));
  const meta = [
    `by ${f.data.authors.map((a) => inline(a.name)).join(', ')}`,
    f.data.status,
    `source ${SOURCE_INFO[f.data.source_status].label}`,
    `license ${f.data.license}`,
    latest && `latest ${inline(latest.version)}`,
    updated && `updated ${updated}`,
    !f.quality.hidden && f.quality.rating && `rated ${RATING_LABELS[f.quality.rating]}`,
    f.data.brick_risk && '**brick risk**',
  ];
  return `- ${link(f.data.name, abs(f.url))}: ${inline(f.data.summary)} (${meta.filter(Boolean).join('; ')})`;
}

function versionLine(abs: Abs, r: RecentVersion): string {
  // The boards a tool runs on (runs_on) are not what it is for.
  const targets = r.devices.filter((d) => !r.firmware.runsOn.includes(d.id));
  return `- ${isoDate(r.date)}: ${link(r.firmware.data.name, abs(r.firmware.url))} ${inline(r.version.version)}${
    r.more ? ` (and ${r.more.length} more)` : ''
  }, ${KIND_LABELS[r.firmware.data.kind].toLowerCase()} for ${listNames(targets.map((d) => inline(d.data.name)))}`;
}

export function homeMarkdown(abs: Abs, devices: DeviceItem[]): string {
  const stats = siteStats(devices);
  return page(
    abs,
    '/',
    'altstrument: alternative firmware and tools for music hardware',
    'A directory of custom firmware and tools for synths, grooveboxes, samplers, controllers, pedals and Eurorack, with sources, licenses and version history.',
    [
      `${plural(stats.devices, 'device')}, ${plural(stats.firmwares, 'firmware')} and ${plural(stats.tools, 'tool')} from ${plural(stats.manufacturers, 'manufacturer')}. The site links to where projects live and hosts no firmware.`,
      '## For agents',
      facts([
        `Device, firmware, manufacturer and recent-versions pages are also Markdown: send \`Accept: text/markdown\`, or add \`.md\` to the URL.`,
        `${link('How to use this catalog', abs(SKILL_PATH))}: a skill covering lookups, field meanings and safety.`,
        `${link('devices.json', abs('/api/devices.json'))}: every device, each with a \`data_url\` for its entries. ${link('All endpoints', abs(DATA_PATH))}.`,
        `${link('Recent versions', abs('/recent'))}, also as ${link('RSS', abs('/feed.xml'))}.`,
      ]),
      '## Latest',
      recentVersions(devices, 10, { onePerFirmware: true }).map((r) => versionLine(abs, r)).join('\n'),
      ...groupByCategory(devices).flatMap((g) => [`## ${g.label}`, g.devices.map((d) => deviceLine(abs, d)).join('\n')]),
    ],
  );
}

export function recentMarkdown(abs: Abs, devices: DeviceItem[]): string {
  return page(abs, '/recent', 'Recent versions', 'The most recent dated firmware versions across the catalog.', [
    `Newest first. Back-to-back versions of the same firmware share a line. Also available as ${link('RSS', abs('/feed.xml'))}.`,
    recentVersions(devices, 50, { collapseRuns: true }).map((r) => versionLine(abs, r)).join('\n') || 'No dated versions recorded yet.',
  ]);
}

export function manufacturerMarkdown(abs: Abs, m: Manufacturer): string {
  return page(
    abs,
    m.url,
    m.name,
    `${plural(m.devices.length, 'device')} by ${m.name} with ${plural(m.firmwareCount, 'listed custom firmware or tool', 'listed custom firmwares and tools')}.`,
    [m.website && `Website: <${m.website}>`, '## Devices', m.devices.map((d) => deviceLine(abs, d, false)).join('\n')],
  );
}

export function deviceMarkdown(abs: Abs, device: DeviceItem, devices: DeviceItem[]): string {
  const { data } = device;
  const ordered = [...device.firmwares].sort(compareFirmwaresByQuality);
  const list = (kind: FirmwareItem['kind']) => ordered.filter((f) => f.kind === kind).map((f) => entryLine(abs, f));
  const [firmwares, tools] = [list('firmware'), list('tool')];
  const hidden = device.hiddenFirmwares.length;

  const main = devices.find((o) => o.data.sold_as.some((s) => s.device === device.id));
  const mainEntry = main?.data.sold_as.find((s) => s.device === device.id);
  const listed = new Set(device.firmwares.map((f) => f.id));
  const more = main ? main.firmwares.filter((f) => !listed.has(f.id)).length : 0;
  const soldAs = data.sold_as.map((s) => {
    const url = devices.find((o) => o.id === s.device)?.url;
    const name = `${s.brand} ${s.name}`;
    return `${url ? link(name, abs(url)) : inline(name)} (${link('source', s.source_url)})`;
  });
  const shown = new Set([main?.id, ...data.sold_as.map((s) => s.device)]);
  const related = devices.filter((o) => data.related.includes(o.id) && !shown.has(o.id));

  return page(
    abs,
    device.url,
    `${data.name} (${data.manufacturer})`,
    `${data.name} by ${data.manufacturer}: ${counts(device) ? `${counts(device)} listed` : 'no custom firmware listed yet'}${data.tagline ? `. ${data.tagline}` : ''}.`,
    [
      data.description ? prose(data.description) : data.tagline && prose(data.tagline),
      facts([
        `Manufacturer: ${link(data.manufacturer, abs(`/manufacturers/${device.manufacturerSlug}`))}${data.links.manufacturer ? `, <${data.links.manufacturer}>` : ''}`,
        `Category: ${CATEGORY_LABELS[data.category]}`,
        data.platform && `Platform: ${inline(data.platform)}`,
        data.stock_firmware && `Stock firmware: ${inline(data.stock_firmware)}`,
        data.links.community.length > 0 && `Community: ${data.links.community.map((l) => link(l.label, l.url)).join(', ')}`,
        soldAs.length > 0 &&
          `Also sold as: ${soldAs.join(', ')}. The same product, but firmware may not install on every version. Check that the project supports yours.`,
        main &&
          `Same hardware as: ${link(`${main.data.manufacturer} ${main.data.name}`, abs(main.url))} (${link('source', mainEntry!.source_url)}).${
            more > 0
              ? ` That page has ${plural(more, 'more entry', 'more entries')} not listed for the ${inline(data.name)}. Check that a project supports yours before installing one.`
              : ''
          }`,
        related.length > 0 && `Related: ${related.map((r) => link(r.data.name, abs(r.url))).join(', ')}`,
        `As JSON, with every version: <${abs(`/api/devices/${device.id}.json`)}>`,
      ]),
      device.firmwares.length > 0 && 'Entries are in quality order, best first. Open an entry for its source link, install notes and versions.',
      firmwares.length > 0 && `## Firmware (${firmwares.length})`,
      firmwares.join('\n'),
      tools.length > 0 && `## Tools (${tools.length})`,
      tools.join('\n'),
      device.firmwares.length === 0 && '## Firmware\n\nNothing listed yet.',
      hidden > 0 &&
        `${plural(hidden, 'older project')} not shown: dormant or archived, with no release in the last ${plural(data.hide_stale_after_years ?? 0, 'year')}.`,
    ],
  );
}

export function firmwareMarkdown(abs: Abs, fw: FirmwareItem, targets: DeviceItem[]): string {
  const d = fw.data;
  const credit = hubCredit(d);
  const names = (ts: DeviceItem[]) => listNames(ts.map((t) => link(t.data.name, abs(t.url))));
  const served = targets.filter((t) => !fw.runsOn.includes(t.id));
  const hosts = targets.filter((t) => fw.runsOn.includes(t.id));
  return page(abs, fw.url, `${d.name} for ${listNames(served.map((t) => t.data.name))}`, d.summary, [
    prose(d.summary),
    d.brick_risk &&
      '**Brick risk.** Flashing this carries a known, documented risk of damaging the device. Read the project’s own notes first.',
    facts([
      `${KIND_LABELS[d.kind]} for ${names(served)}${hosts.length > 0 ? `, running as firmware on ${names(hosts)}` : ''}`,
      `Authors: ${d.authors.map((a) => (a.url ? link(a.name, a.url) : inline(a.name))).join(', ')}`,
      `Status: ${STATUS_INFO[d.status].label}. ${STATUS_INFO[d.status].desc}`,
      `Source: ${SOURCE_INFO[d.source_status].label}${d.source ? `, <${d.source}>` : ''}`,
      d.homepage && `Homepage: <${d.homepage}>`,
      ...toolLinks(d).map((l) => `${l.label}: <${l.url}>`),
      `License: ${d.license}${d.license_notes ? ` (${inline(d.license_notes)})` : ''}`,
      d.distribution && `Distribution: ${DISTRIBUTION_LABELS[d.distribution]}`,
      d.requires_stock && `Requires stock firmware: ${inline(d.requires_stock)}`,
      !fw.quality.hidden && fw.quality.rating && `Quality: ${RATING_LABELS[fw.quality.rating]} (${link('how ratings work', abs('/about/quality'))})`,
      d.community.length > 0 && `Community: ${d.community.map((l) => link(l.label, l.url)).join(', ')}`,
      d.video && `Video: ${link(d.video.title ?? 'demo', d.video.url)}`,
      d.tags.length > 0 && `Tags: ${d.tags.join(', ')}`,
      credit && `Sources: ${credit.what} The Firmware Hub <${credit.page}>${credit.file ? `, with the text written by the maker in <${credit.file}>` : ''}.`,
      d.generated_from && !credit && `Synced from: <${d.generated_from}>`,
    ]),
    d.description && `## Description\n\n${d.ifw?.fields.includes('description') ? demoteHeadings(d.description) : prose(d.description)}`,
    d.install_notes && `## Install notes\n\n${prose(d.install_notes)}`,
    '## Version history',
    fw.versions
      .map((v) => {
        const name = v.url ? link(v.version, v.url) : inline(v.version);
        return `- ${name}${v.date ? ` (${isoDate(v.date)})` : ''}${v.notes ? `: ${inline(v.notes)}` : ''}`;
      })
      .join('\n') || 'No versions recorded.',
  ]);
}

/** `abs` for an endpoint; a build without SITE_URL would write localhost links. */
export function absFor(context: APIContext): Abs {
  if (!import.meta.env.DEV && !context.site) {
    throw new Error('Set SITE_URL to the public base URL of the site to build the Markdown pages.');
  }
  const site = new URL(import.meta.env.BASE_URL, context.url);
  return (path) => new URL(path, site).href;
}

export const markdownResponse = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
