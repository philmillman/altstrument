import { defineCollection, reference } from 'astro:content';
import { glob } from 'astro/loaders';
import { deviceSchema, firmwareBaseSchema, manufacturerSchema, refineFirmware } from './content/schema';
import { withFirmwareHub } from './loaders/firmware-hub';
import { withInfoYaml } from './loaders/info-yaml';
import { withWorkshopComputerCards } from './loaders/workshop-computer';

/**
 * devices/<device-slug>.yaml           -> id "<device-slug>"
 * firmwares/<device-slug>/<fw>.yaml    -> id "<device-slug>/<fw>"
 *
 * The firmwares collection also pulls the Music Thing Workshop Computer
 * program cards from the upstream repo and the FM-1 firmware The Firmware Hub
 * lists that has no file here, both at build time, and with IFW_INFO_YAML=1
 * overlays authors' info.yaml facts on the entries they claim (see src/loaders).
 */
const devices = defineCollection({
  loader: glob({ pattern: '*.yaml', base: './src/content/devices' }),
  schema: deviceSchema,
});

const firmwares = defineCollection({
  // Hand-written entries, then the Workshop Computer cards, then The Firmware Hub's
  // firmware with no file here, then authors' info.yaml facts over the entries they
  // claim (off unless IFW_INFO_YAML=1, see src/loaders).
  loader: withInfoYaml(
    withFirmwareHub(withWorkshopComputerCards(glob({ pattern: '*/*.yaml', base: './src/content/firmwares' }))),
  ),
  schema: refineFirmware(
    firmwareBaseSchema.extend({
      device: reference('devices'),
    }),
  ),
});

/** manufacturers/<slug>.yaml -> id "<slug>" (slug = slugify(name), see src/lib/slug.ts) */
const manufacturers = defineCollection({
  loader: glob({ pattern: '*.yaml', base: './src/content/manufacturers' }),
  schema: manufacturerSchema,
});

export const collections = { devices, firmwares, manufacturers };
