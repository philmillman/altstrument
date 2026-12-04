/**
 * Stands in for sites that have no way to receive a request yet. It shows the
 * pointer a real HTTP publisher would send and sends nothing.
 */
import { buildPointer, type Publisher } from './index.js';

export const mockPublisher: Publisher = {
  type: 'mock',
  async publish(context) {
    const name = context.plugin?.title ?? context.plugin?.name ?? 'This site';
    console.log(JSON.stringify({ site: context.plugin?.name, ...buildPointer(context) }, null, 2));
    return {
      status: 'not-sent',
      message: `Nothing was sent: ${name} has no request endpoint yet. The pointer above is what ifw would send; the site reads the file from the repository.`,
    };
  },
};
