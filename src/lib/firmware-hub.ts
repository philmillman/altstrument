import type { FirmwareData } from '../content/schema';
import { listNames } from './catalog';

/** How a page names the fields that The Firmware Hub filled; the others go by their own name. */
const FIELD_NAMES: Record<string, string> = {
  hub_play: 'browser player',
  hub_editor: 'web editor',
  hub_cheat_sheet: 'cheat sheet',
  image: 'picture',
  versions: 'newest version',
};

/** Player, editor and cheat sheet: the maker's own from info.yaml, or else those inherited from The Firmware Hub. */
export function toolLinks(d: Pick<FirmwareData, 'ifw' | 'hub_play' | 'hub_editor' | 'hub_cheat_sheet'>): { label: string; url: string }[] {
  const own = d.ifw?.links;
  return [
    { label: 'Play in browser', url: own?.play ?? d.hub_play },
    { label: 'Web editor', url: own?.editor ?? d.hub_editor },
    { label: 'Cheat sheet', url: own?.cheat_sheet ?? d.hub_cheat_sheet },
  ].filter((l): l is { label: string; url: string } => !!l.url);
}

/** What to credit The Firmware Hub with on an entry's page, or undefined when nothing on it is from there. */
export function hubCredit(d: Pick<FirmwareData, 'hub'>): { what: string; page: string; file?: string } | undefined {
  if (!d.hub?.fields.length) return undefined;
  const names = d.hub.fields.map((k) => FIELD_NAMES[k] ?? k);
  return {
    what: `The ${listNames(names)} on this page ${names.length === 1 && !names[0].endsWith('s') ? 'comes' : 'come'} from`,
    page: d.hub.page,
    // The maker's file is where the text is from, so it is only named with the text.
    file: d.hub.fields.includes('summary') ? d.hub.file : undefined,
  };
}
