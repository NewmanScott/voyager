import type { Hop, TraceSummary } from '@voyager/contracts';

/** One row of the hop list, as text. */
export interface HopRow {
  index: number;
  kind: Hop['kind'];
  address: string;
  hostname: string;
  rtt: string;
  loss: string;
}

const NONE = '—';

function formatMs(value: number): string {
  return `${value} ms`;
}

function formatPercent(value: number | null): string {
  return value === null ? NONE : `${value} %`;
}

/** FR-12: an Internal Hop shows only its latency; a Silent Hop has no address and no RTT. */
export function toHopRow(hop: Hop): HopRow {
  switch (hop.kind) {
    case 'responding':
      return {
        index: hop.index,
        kind: hop.kind,
        address: hop.ip,
        hostname: hop.hostname ?? NONE,
        rtt: formatMs(hop.rtt.avgMs),
        loss: formatPercent(hop.lossPercent),
      };
    case 'silent':
      return {
        index: hop.index,
        kind: hop.kind,
        address: 'No response',
        hostname: NONE,
        rtt: NONE,
        loss: formatPercent(hop.lossPercent),
      };
    case 'internal':
      return {
        index: hop.index,
        kind: hop.kind,
        address: 'Internal hop',
        hostname: NONE,
        rtt: hop.rtt === null ? NONE : formatMs(hop.rtt.avgMs),
        loss: NONE,
      };
  }
}

/** The Trace Summary's Hop counts by kind (FR-10). */
export function hopCountText({ hopCount }: TraceSummary): string {
  const { total, responding, silent, internal } = hopCount;
  return `${total} ${total === 1 ? 'Hop' : 'Hops'}: ${responding} responding, ${silent} silent, ${internal} internal`;
}

/**
 * The Trace Summary's total RTT, or `null` if no Hop responded. "To destination" only when the
 * Destination answered: otherwise it's the RTT at the last Responding Hop.
 */
export function totalRttText({ totalRttMs, destinationReached }: TraceSummary): string | null {
  if (totalRttMs === null) return null;
  return destinationReached
    ? `Total RTT to destination: ${formatMs(totalRttMs)}`
    : `Total RTT at the last responding Hop: ${formatMs(totalRttMs)}`;
}
