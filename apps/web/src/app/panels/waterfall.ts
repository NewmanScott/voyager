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
  /** What this Hop adds over the last Hop with an RTT (the Origin counts as 0 ms), such as "+8 ms". */
  added: string | null;
  /**
   * The bar, as fractions of the shared scale, the largest average RTT: the track runs from 0 to
   * `end`, and the part this Hop adds from `addedFrom` to `end`. `null` for a Hop with no RTT.
   */
  bar: { end: number; addedFrom: number } | null;
}

/** A Hop's average RTT, or `null` when it has none. */
function averageMs(hop: Hop): number | null {
  return hop.kind === 'silent' || hop.rtt === null ? null : hop.rtt.avgMs;
}

/** A difference in ms, signed, to the tenth of a ms the RTTs are measured to: "+8 ms", "−2.5 ms". */
function addedText(ms: number): string {
  const tenths = Math.round(ms * 10) / 10;
  return tenths < 0 ? `−${-tenths} ms` : `+${tenths} ms`;
}

/** The Hops tab's rows (#107): each Hop's RTT and what it adds, drawn to one scale. */
export function waterfallRows(hops: readonly Hop[]): WaterfallRow[] {
  const scale = Math.max(0, ...hops.map((hop) => averageMs(hop) ?? 0));
  const toScale = (ms: number) => (scale > 0 ? ms / scale : 0);
  let previousMs = 0;
  return hops.map((hop) => {
    const ms = averageMs(hop);
    const before = previousMs;
    if (ms !== null) previousMs = ms;
    return {
      index: hop.index,
      kind: hop.kind,
      what: hopWhatText(hop),
      rtt: ms === null ? null : `${ms} ms`,
      added: ms === null ? null : addedText(ms - before),
      // A Hop that answered faster than the one before adds nothing to the bar.
      bar: ms === null ? null : { end: toScale(ms), addedFrom: toScale(Math.min(before, ms)) },
    };
  });
}
