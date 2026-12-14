import type { Hop, TraceSummary } from '@voyager/contracts';
import type { AllowedIp } from '../target/target.js';

/**
 * The Hop counts, whether the Destination answered, and the total RTT: the average RTT of the
 * last Responding Hop (api.md §3, FR-10). `placed` counts the Hops Enrichment placed.
 */
export function summarise(hops: readonly Hop[], destinationIp: AllowedIp): TraceSummary {
  const responding = hops.filter((hop) => hop.kind === 'responding');
  const last = responding.at(-1);
  return {
    hopCount: {
      total: hops.length,
      responding: responding.length,
      silent: hops.filter((hop) => hop.kind === 'silent').length,
      internal: hops.filter((hop) => hop.kind === 'internal').length,
      placed: responding.filter((hop) => hop.placement.placed).length,
    },
    destinationReached: last?.ip === destinationIp,
    totalRttMs: last?.rtt.avgMs ?? null,
  };
}
