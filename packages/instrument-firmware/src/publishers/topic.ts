/**
 * Makes a repository discoverable by adding the shared GitHub topic to it.
 * Crawlers search for the topic, find the metadata file and check its `schema`
 * URL (spec section 6.3). This is `ifw publish` with no site named.
 *
 * It changes the repository's public topics, under the author's own GitHub
 * account, so it asks first; without a terminal it refuses unless `--yes` was
 * passed. `--dry-run` makes no network request.
 */
import { confirm, isCancel } from '@clack/prompts';
import { DISCOVERY_TOPIC } from '../lib/paths.js';
import { canAsk, gh, ghError, ghProblem, ghReady } from './gh.js';
import type { PublishContext, PublishOutcome, Publisher } from './index.js';

export const topicPublisher: Publisher = {
  type: 'topic',
  async publish(context: PublishContext): Promise<PublishOutcome> {
    const { forge, repo } = context.provenance;
    if (forge?.kind !== 'github') {
      return {
        status: 'manual',
        message: `Not published: crawlers only search GitHub for now${repo ? `, and this repository is on ${new URL(repo).hostname}` : ''}. Ask a site to list it by URL with \`ifw publish <site>\` (see \`ifw plugins\`).`,
      };
    }
    const slug = forge.path;
    console.log(`Topic \`${DISCOVERY_TOPIC}\` on github.com/${slug}: crawlers that search for it will find \`${context.provenance.path}\`.`);

    if (context.dryRun) {
      return { status: 'dry-run', message: `Dry run: nothing was changed. Without --dry-run this adds the public topic \`${DISCOVERY_TOPIC}\` to ${slug}.` };
    }
    // Decided before anything touches `gh` or the network.
    if (!context.yes && !canAsk()) {
      return {
        status: 'cancelled',
        message: `Not published: this changes the public topics of ${slug} and there is no terminal to confirm on. Pass --yes to do it.`,
      };
    }

    const ready = ghReady();
    if (ready !== 'ok') {
      return {
        status: 'manual',
        url: `https://github.com/${slug}`,
        message: `Not published: ${ghProblem(ready)}. Add the topic \`${DISCOVERY_TOPIC}\` on the repository page (About, the gear icon), or fix \`gh\` and run this again.`,
      };
    }

    try {
      const topics = JSON.parse(gh(['api', `repos/${slug}/topics`, '--jq', '.names'])) as string[];
      if (topics.includes(DISCOVERY_TOPIC)) {
        return { status: 'unchanged', url: `https://github.com/${slug}`, message: `${slug} already has the topic \`${DISCOVERY_TOPIC}\`. Crawlers pick up changes to the file on their next run.` };
      }
    } catch (error) {
      return { status: 'failed', message: `Could not read the topics of ${slug}: ${ghError(error)}` };
    }

    if (!context.yes) {
      const answer = await confirm({ message: `Add the public topic \`${DISCOVERY_TOPIC}\` to ${slug}?`, initialValue: false });
      if (isCancel(answer) || !answer) return { status: 'cancelled', message: 'Not published.' };
    }

    try {
      gh(['repo', 'edit', slug, '--add-topic', DISCOVERY_TOPIC]);
      return { status: 'published', url: `https://github.com/${slug}`, message: `Added the topic \`${DISCOVERY_TOPIC}\` to ${slug}.` };
    } catch (error) {
      return { status: 'failed', message: `\`gh repo edit\` failed: ${ghError(error)}` };
    }
  },
};
