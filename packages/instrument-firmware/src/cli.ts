import { defineCommand, runMain } from 'citty';
import { VERSION } from './lib/paths.js';

const check = () => import('./commands/check.js').then((module) => module.default);

const main = defineCommand({
  meta: {
    name: 'ifw',
    version: VERSION,
    description: 'Scaffold, check, fix and publish info.yaml metadata for music-gear firmware and tools.',
  },
  subCommands: {
    init: () => import('./commands/init.js').then((module) => module.default),
    check,
    // The name this command had before the spec called it `check`.
    validate: check,
    fix: () => import('./commands/fix.js').then((module) => module.default),
    publish: () => import('./commands/publish.js').then((module) => module.default),
    schema: () => import('./commands/schema.js').then((module) => module.default),
    vocabulary: () => import('./commands/vocabulary.js').then((module) => module.default),
    plugins: () => import('./commands/plugins.js').then((module) => module.default),
    guide: () => import('./commands/guide.js').then((module) => module.default),
    skills: () => import('./commands/skills.js').then((module) => module.default),
  },
});

// A reader that stops early (`ifw schema | head`) is not an error.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(0);
    throw error;
  });
}

runMain(main);
