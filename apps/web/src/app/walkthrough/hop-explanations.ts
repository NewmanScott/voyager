import type { Hop } from '@voyager/contracts';
import type { NetworksLesson } from './route-shape';
import type { Lesson } from './walkthrough';

/** An "Explain" link on a hop row: the Lesson it opens, and its text. */
export interface HopExplanation {
  lesson: 'silent-hops' | 'networks';
  label: string;
}

/** A click on an "Explain" link: the Lesson it opens, at the Hop whose row was clicked. */
export interface HopExplain {
  lesson: HopExplanation['lesson'];
  hop: number;
}

/** "Explain Silent Hops", "Explain Internal Hops", or both, for a run of quiet rows. */
function quietLabel(run: readonly Hop[]): string {
  const silent = run.some((hop) => hop.kind === 'silent');
  const internal = run.some((hop) => hop.kind === 'internal');
  return `Explain ${silent && internal ? 'Silent and Internal' : silent ? 'Silent' : 'Internal'} Hops`;
}

/**
 * The hop rows with an "Explain" link, by Hop index: the first row of each run of Silent or Internal
 * rows opens the Silent hops Lesson, and each Hop where the ASN changes opens Networks; only when that
 * Lesson is ready. Ordinary rows have none, so the hop list stays uncluttered.
 */
export function hopExplanations(lessons: readonly Lesson[], hops: readonly Hop[]): ReadonlyMap<number, HopExplanation> {
  const links = new Map<number, HopExplanation>();
  if (lessons.some((lesson) => lesson.id === 'silent-hops' && lesson.status === 'ready')) {
    let run: Hop[] = [];
    for (const hop of [...hops, null]) {
      if (hop !== null && hop.kind !== 'responding') {
        run.push(hop);
        continue;
      }
      const [first] = run;
      if (first !== undefined) links.set(first.index, { lesson: 'silent-hops', label: quietLabel(run) });
      run = [];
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
