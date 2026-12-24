import type { Hop } from '@voyager/contracts';
import { hopWhatText } from './route-text';

/** One row of the Hops tab's latency waterfall (#107), as text and bar lengths. */
export interface WaterfallRow {
  index: number;
  kind: Hop['kind'];
  /** Where it is, or why it is not on the globe: "Ashburn, US", "No response", "Not placed: country only". */
  what: string;
  /** Average RTT, such as "12 ms"; `null` for a Hop with none. */
  rtt: string | null;
  /**
   * What this Hop adds to the time so far, the longest average RTT of the Hops before it (the Origin
   * counts as 0 ms), such as "+8 ms"; "+0 ms" for a Hop that answered faster (#109).
   */
  added: string | null;
  /**
   * The bar, as fractions of the shared scale, the largest average RTT: the time so far once this
   * Hop answered, from 0 to `end`, of which the part before it runs to `addedFrom` and the part it
   * adds from `addedFrom` to `end` (#109). `null` for a Hop with no RTT.
   */
  bar: { end: number; addedFrom: number } | null;
}

/** A Hop's average RTT, or `null` when it has none. */
function averageMs(hop: Hop): number | null {
  return hop.kind === 'silent' || hop.rtt === null ? null : hop.rtt.avgMs;
}

/** Time added, to the tenth of a ms the RTTs are measured to: "+8 ms", "+0 ms". */
function addedText(ms: number): string {
  return `+${Math.round(ms * 10) / 10} ms`;
}

/**
 * The Hops tab's rows (#107): each Hop's RTT, and the bar as the time so far, what came before and
 * what this Hop adds (#109), drawn to one scale. A Hop that answered faster than one before it
 * adds nothing: its round trip took no longer than one already measured.
 */
export function waterfallRows(hops: readonly Hop[]): WaterfallRow[] {
  const scale = Math.max(0, ...hops.map((hop) => averageMs(hop) ?? 0));
  const toScale = (ms: number) => (scale > 0 ? ms / scale : 0);
  let soFarMs = 0;
  return hops.map((hop) => {
    const ms = averageMs(hop);
    const before = soFarMs;
    if (ms !== null) soFarMs = Math.max(soFarMs, ms);
    return {
      index: hop.index,
      kind: hop.kind,
      what: hopWhatText(hop),
      rtt: ms === null ? null : `${ms} ms`,
      added: ms === null ? null : addedText(soFarMs - before),
      bar: ms === null ? null : { end: toScale(soFarMs), addedFrom: toScale(before) },
    };
  });
}
