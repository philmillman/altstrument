/**
 * Publishing is asking to be found, not sending the listing. Sites read the
 * metadata file from the repository themselves and review it on their side
 * (spec sections 4.3 and 6.3), so what leaves this machine is a pointer: the
 * repository, the path of the file, and the entry id.
 *
 * `ifw publish` alone adds the discovery topic to the repository, so every
 * crawler finds it. `ifw publish <site>` asks one site directly; how is
 * decided by `publish.type` in that site's plugin manifest, so a new delivery
 * method is a new file here plus an entry in PUBLISHERS.
 */
import type { InfoDocument } from '../lib/document.js';
import type { FileState } from '../lib/git.js';
import type { Forge } from '../lib/identity.js';
import type { Plugin } from '../lib/plugins.js';
import { coreSchemaUrl } from '../lib/schema.js';
import { githubIssuePublisher } from './github-issue.js';
import { mockPublisher } from './mock.js';

/** Where the metadata file lives, so a site can fetch it for itself. */
export interface Provenance {
  /** https URL of the `origin` remote. */
  repo?: string;
  forge?: Forge;
  /** Commit the file was read at. */
  ref?: string;
  branch?: string;
  /** Path of the file inside the repository. */
  path: string;
  state: FileState;
  pushed?: boolean;
}

export interface PublishContext {
  /** The site being asked. Undefined for the discovery topic. */
  plugin?: Plugin;
  doc: InfoDocument;
  data: Record<string, unknown>;
  provenance: Provenance;
  /** Show what would be sent. Must not touch the network. */
  dryRun: boolean;
  /** Skip the confirmation prompt. */
  yes: boolean;
}

export interface PublishOutcome {
  status: 'published' | 'unchanged' | 'dry-run' | 'not-sent' | 'duplicate' | 'cancelled' | 'manual' | 'failed';
  message: string;
  url?: string;
}

export interface Publisher {
  type: string;
  publish(context: PublishContext): Promise<PublishOutcome>;
}

/** What a site is sent: enough to find the file, and nothing from inside it but the id. */
export interface Pointer {
  schema: string;
  repo: string;
  path: string;
  ref: string | null;
  id: string | null;
}

export function buildPointer(context: PublishContext): Pointer {
  const { provenance, data } = context;
  return {
    schema: coreSchemaUrl(),
    repo: provenance.repo ?? '',
    path: provenance.path,
    ref: provenance.ref ?? null,
    id: typeof data.id === 'string' ? data.id : null,
  };
}

export const PUBLISHERS: Record<string, Publisher> = {
  [githubIssuePublisher.type]: githubIssuePublisher,
  [mockPublisher.type]: mockPublisher,
};
