import type { Hop } from '@voyager/contracts';
import type { NetworksLesson } from './route-shape';
import type { Lesson } from './walkthrough';

/** An "Explain" link on a hop row: the Lesson it opens, and its text. */
export interface HopExplanation {
  lesson: 'silent-hops' | 'networks';
  label: string;
}

/**
 * The hop rows with an "Explain" link, by Hop index: Silent and Internal Hops open the Silent hops
 * Lesson, and each Hop where the ASN changes opens Networks; only when that Lesson is ready. Ordinary
 * rows have none, so the hop list stays uncluttered.
 */
export function hopExplanations(lessons: readonly Lesson[], hops: readonly Hop[]): ReadonlyMap<number, HopExplanation> {
  const links = new Map<number, HopExplanation>();
  if (lessons.some((lesson) => lesson.id === 'silent-hops' && lesson.status === 'ready')) {
    for (const hop of hops) {
      if (hop.kind === 'responding') continue;
      links.set(hop.index, { lesson: 'silent-hops', label: `Explain ${hop.kind} hops` });
    }
  }
  const networks = lessons.find((lesson): lesson is NetworksLesson => lesson.id === 'networks' && lesson.status === 'ready');
  if (networks !== undefined) {
    for (const { hop } of networks.networks.slice(1)) {
      links.set(hop, { lesson: 'networks', label: 'Explain the network change' });
    }
  }
  return new Map([...links].sort(([a], [b]) => a - b));
}
