import { defineCommand } from 'citty';
import { paint } from '../lib/report.js';
import { featureTerms, featuresAreProvisional } from '../lib/vocabulary.js';

export default defineCommand({
  meta: { name: 'vocabulary', description: 'List the `features` vocabulary: each term, its definition and its aliases.' },
  args: { json: { type: 'boolean', description: 'Print the terms as JSON.' } },
  run({ args }) {
    const terms = featureTerms();
    if (args.json) {
      console.log(JSON.stringify({ provisional: featuresAreProvisional(), terms }, null, 2));
      return;
    }
    const width = Math.max(...terms.map((entry) => entry.term.length));
    for (const entry of terms) {
      const aliases = entry.aliases.length ? paint('dim', `  (also: ${entry.aliases.join(', ')})`) : '';
      console.log(`${paint('bold', entry.term.padEnd(width))}  ${entry.definition}${aliases}`);
    }
    if (featuresAreProvisional()) {
      console.log(paint('dim', '\nThis list is a placeholder. The real vocabulary is set by the Schema Working Group.'));
    }
    console.log(paint('dim', 'Anything that is not a term here goes in `tags`.'));
  },
});
