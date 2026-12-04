/**
 * Asks a site for a listing by opening an issue on its GitHub repository
 * through the `gh` CLI, under the author's own GitHub account.
 *
 * The issue is a pointer: the repository, the path of the metadata file and
 * the entry id. The site reads the file from the repository, which is what
 * shows the listing comes from the project. The name, kind and targets are
 * repeated only so a person triaging can see what it is.
 *
 * This creates public content, so it shows the issue first and asks before
 * sending; without a terminal it refuses unless `--yes` was passed. `--dry-run`
 * prints the issue and makes no network request.
 */
import { confirm, isCancel } from '@clack/prompts';
import { paint } from '../lib/report.js';
import { canAsk, gh, ghError, ghProblem, ghReady } from './gh.js';
import { buildPointer, type PublishContext, type PublishOutcome, type Publisher } from './index.js';

export interface GithubIssueConfig {
  repo: string;
  labels?: string[];
  title_prefix?: string;
}

export interface Issue {
  repo: string;
  title: string;
  body: string;
  labels: string[];
}

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

function targetNames(targets: unknown): string[] {
  if (!Array.isArray(targets)) return [];
  return targets
    .map((target) => (typeof target === 'string' ? target : asString((target as { device?: unknown } | null)?.device)))
    .filter((name): name is string => Boolean(name));
}

export function buildIssue(context: PublishContext, config: GithubIssueConfig): Issue {
  const { data, provenance } = context;
  const pointer = buildPointer(context);
  const name = asString(data.name) ?? 'Untitled';

  const blob =
    provenance.forge?.kind === 'github' && pointer.ref
      ? `${pointer.repo}/blob/${pointer.ref}/${pointer.path}`
      : undefined;
  const file = [`\`${pointer.path}\``, pointer.ref && `at commit \`${pointer.ref}\``, blob].filter(Boolean).join(' ');
  const targets = targetNames(data.targets);
  const triage = `${name} (${asString(data.kind) ?? 'kind not set'})${targets.length ? `, for ${targets.join(', ')}` : ''}`;

  const sections: [heading: string, value: string][] = [
    // The heading altstrument's "new entry" form uses for the same thing.
    ['Source repository or release page', pointer.repo],
    ['Metadata file', `${file}\n\nSchema: ${pointer.schema}`],
    ['Entry id', pointer.id ? `\`${pointer.id}\`` : 'Not pinned in the file. It is the fallback computed from the repository.'],
    ['For triage', triage],
  ];

  const body = [
    '_Requested with `ifw publish`. This is a pointer, not the listing: please read the metadata file from the repository, which is what the project itself states._',
    ...sections.map(([heading, value]) => `### ${heading}\n\n${value}`),
  ].join('\n\n');

  return { repo: config.repo, title: `${config.title_prefix ?? ''}${name}`, body, labels: config.labels ?? [] };
}

function preview(issue: Issue): void {
  console.log(paint('dim', `─── issue for ${issue.repo} ───`));
  console.log(`${paint('bold', 'Title:')}  ${issue.title}`);
  if (issue.labels.length) console.log(`${paint('bold', 'Labels:')} ${issue.labels.join(', ')}`);
  console.log(`\n${issue.body}`);
  console.log(paint('dim', '─── end ───'));
}

function newIssueUrl(issue: Issue): string {
  const url = new URL(`https://github.com/${issue.repo}/issues/new`);
  url.searchParams.set('title', issue.title);
  if (issue.labels.length) url.searchParams.set('labels', issue.labels.join(','));
  return url.toString();
}

export const githubIssuePublisher: Publisher = {
  type: 'github-issue',
  async publish(context: PublishContext): Promise<PublishOutcome> {
    const plugin = context.plugin!;
    const config = { ...(plugin.publish as unknown as GithubIssueConfig) };
    // For trying the real path against a repository of your own.
    if (process.env.IFW_GITHUB_REPO) config.repo = process.env.IFW_GITHUB_REPO;
    if (!config.repo) return { status: 'failed', message: `${plugin.name}'s plugin has no \`publish.repo\`.` };

    const issue = buildIssue(context, config);
    preview(issue);

    if (context.dryRun) {
      return { status: 'dry-run', message: `Dry run: nothing was sent. Without --dry-run this opens a public issue on ${issue.repo}.` };
    }

    // Decided before anything touches `gh` or the network.
    if (!context.yes && !canAsk()) {
      return {
        status: 'cancelled',
        message: `Not sent: this opens a public issue on ${issue.repo} and there is no terminal to confirm on. Pass --yes to send it.`,
      };
    }

    const ready = ghReady();
    if (ready !== 'ok') {
      return {
        status: 'manual',
        url: newIssueUrl(issue),
        message: `Not sent: ${ghProblem(ready)}. Open the link and paste the body above, or fix \`gh\` and run this again.`,
      };
    }

    // One request per project: look for an open issue that already names the repository.
    const key = context.provenance.repo;
    if (key) {
      try {
        const found = JSON.parse(
          gh(['issue', 'list', '--repo', issue.repo, '--state', 'open', '--search', `"${key}" in:body`, '--json', 'url,title', '--limit', '1']),
        ) as { url: string; title: string }[];
        if (found[0]) {
          return {
            status: 'duplicate',
            url: found[0].url,
            message: `Not sent: an open issue on ${issue.repo} already mentions ${key} ("${found[0].title}"). Comment there instead.`,
          };
        }
      } catch (error) {
        return { status: 'failed', message: `Could not search ${issue.repo} for an existing issue: ${ghError(error)}` };
      }
    }

    if (!context.yes) {
      const answer = await confirm({
        message: `Open this as a public issue on ${issue.repo}, from your GitHub account?`,
        initialValue: false,
      });
      if (isCancel(answer) || !answer) return { status: 'cancelled', message: 'Not sent.' };
    }

    try {
      const args = ['issue', 'create', '--repo', issue.repo, '--title', issue.title, '--body-file', '-'];
      for (const label of issue.labels) args.push('--label', label);
      const url = gh(args, issue.body).split('\n').pop()!;
      return { status: 'published', url, message: `Opened an issue on ${issue.repo}.` };
    } catch (error) {
      return { status: 'failed', message: `\`gh issue create\` failed: ${ghError(error)}` };
    }
  },
};
