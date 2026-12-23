/**
 * The pure half of the live browser check (#51, docs/agents/workflow.md step 8): what the
 * Playwright driver (live-trace.spec.ts) saw, summarised and judged. No I/O here.
 */
import { Trace, type Hop, type Phase, type Placement, type PlacementSource, type Warning } from '@voyager/contracts';

type UnplacedReason = Extract<Placement, { placed: false }>['reason'];

/** The finished Route in numbers: Placed Hops by Placement Source, Unplaced Hops by reason. */
export interface HopSummary {
  total: number;
  placed: { total: number; bySource: Partial<Record<PlacementSource, number>> };
  unplaced: { total: number; byReason: Partial<Record<UnplacedReason, number>> };
  silent: number;
  internal: number;
}

/** Only a Responding Hop has a placement; Silent and Internal Hops are counted beside them. */
export function summariseHops(hops: readonly Hop[]): HopSummary {
  const summary: HopSummary = {
    total: hops.length,
    placed: { total: 0, bySource: {} },
    unplaced: { total: 0, byReason: {} },
    silent: 0,
    internal: 0,
  };
  for (const hop of hops) {
    if (hop.kind === 'silent') summary.silent += 1;
    else if (hop.kind === 'internal') summary.internal += 1;
    else if (hop.placement.placed) {
      const { source } = hop.placement;
      summary.placed.total += 1;
      summary.placed.bySource[source] = (summary.placed.bySource[source] ?? 0) + 1;
    } else {
      const { reason } = hop.placement;
      summary.unplaced.total += 1;
      summary.unplaced.byReason[reason] = (summary.unplaced.byReason[reason] ?? 0) + 1;
    }
  }
  return summary;
}

/** The hosts a page contacted, split into ours (the web app and its API) and any other. */
export interface ContactedHosts {
  ours: string[];
  thirdParty: string[];
}

/**
 * Sorts the URLs a page requested by host (`hostname[:port]`), each listed once. `ourOrigins` are
 * the web app's and the API's. Any URL with a host counts, a WebSocket's too; a data or blob URL has
 * none, so it is passed over.
 */
export function classifyHosts(requestedUrls: readonly string[], ourOrigins: readonly string[]): ContactedHosts {
  const ourHosts = new Set(ourOrigins.map((origin) => new URL(origin).host));
  const hosts = new Set<string>();
  for (const url of requestedUrls) {
    const parsed = URL.parse(url);
    if (parsed !== null && parsed.host !== '') hosts.add(parsed.host);
  }
  const sorted = [...hosts].sort();
  return {
    ours: sorted.filter((host) => ourHosts.has(host)),
    thirdParty: sorted.filter((host) => !ourHosts.has(host)),
  };
}

/** What the live run saw that decides whether it passes. */
export interface LiveObservations {
  /** Whether the API answered the page's `POST /traces` with a Trace. */
  created: boolean;
  /** The Phase the Trace finished in, or `null` when it never finished. */
  finalPhase: Phase | null;
  consoleErrors: readonly string[];
  thirdPartyHosts: readonly string[];
}

/** Why the live run fails: empty when it passes. */
export function liveFailures({ created, finalPhase, consoleErrors, thirdPartyHosts }: LiveObservations): string[] {
  const failures: string[] = [];
  if (!created) failures.push('No Trace was created.');
  else if (finalPhase === null) failures.push('The Trace never finished.');
  else if (finalPhase !== 'ready') failures.push(`The Trace ended ${finalPhase}, not ready.`);
  if (consoleErrors.length > 0) {
    failures.push(`${consoleErrors.length} console error${consoleErrors.length === 1 ? '' : 's'}.`);
  }
  if (thirdPartyHosts.length > 0) failures.push(`Contacted a third-party host: ${thirdPartyHosts.join(', ')}.`);
  return failures;
}

/** What became of the Trace, as the API holds it: the Phase it ended in, if any, its Hops and its Warnings. */
export interface TraceOutcome {
  /** `ready` or `failed`, or `null` when the Trace was still running. */
  finalPhase: Phase | null;
  /** In TTL order (api.md §3). */
  hops: Hop[];
  /** In the order the Trace raised them, so far if it never finished; empty when no Trace was created. */
  warnings: Warning[];
}

/** Reads a Trace snapshot (`GET /traces/:id`), checked against the contract. */
export function readTraceSnapshot(json: unknown): TraceOutcome {
  const parsed = Trace.safeParse(json);
  if (!parsed.success) throw new Error('The Trace snapshot does not match the contract.');
  const { phase, hops, warnings } = parsed.data;
  return { finalPhase: phase === 'ready' || phase === 'failed' ? phase : null, hops, warnings };
}

/** Everything the live run prints. */
export interface LiveReport {
  web: string;
  target: string;
  finalPhase: Phase | null;
  hops: HopSummary;
  consoleErrors: readonly string[];
  /** Information only: they never become failures (a third-party outage is not ours to fail on). */
  warnings: readonly Warning[];
  hosts: ContactedHosts;
  failures: readonly string[];
}

/** `ipmap 3, hostname 1` → `(hostname 1, ipmap 3)`, or nothing for no counts. */
function breakdown(counts: Partial<Record<string, number>>): string {
  const parts = Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, count]) => `${key} ${String(count)}`);
  return parts.length === 0 ? '' : ` (${parts.join(', ')})`;
}

/** The run's output, one fact a line, ending in PASS or one FAIL line per reason. Warnings are listed, never judged. */
export function formatLiveReport(report: LiveReport): string {
  const { hops } = report;
  return [
    `Live check of ${report.web}, tracing ${report.target}`,
    `Phase: ${report.finalPhase ?? 'did not finish'}`,
    `Hops: ${hops.total} (${hops.silent} silent, ${hops.internal} internal)`,
    `  Placed: ${hops.placed.total}${breakdown(hops.placed.bySource)}`,
    `  Unplaced: ${hops.unplaced.total}${breakdown(hops.unplaced.byReason)}`,
    `Console errors: ${report.consoleErrors.length}`,
    ...report.consoleErrors.map((error) => `  ${error}`),
    `Warnings: ${report.warnings.length}`,
    ...report.warnings.map(({ code, message }) => `  ${code}: ${message}`),
    'Hosts contacted:',
    ...report.hosts.ours.map((host) => `  ${host} (ours)`),
    ...report.hosts.thirdParty.map((host) => `  ${host} (third-party)`),
    ...(report.failures.length === 0 ? ['PASS'] : report.failures.map((failure) => `FAIL: ${failure}`)),
  ].join('\n');
}
