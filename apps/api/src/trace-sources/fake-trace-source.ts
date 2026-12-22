import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { TraceRecording, type HttpCheck, type RawDelegationPath, type RawHop } from '@voyager/contracts';
import { RECORDINGS_DIR } from '@voyager/contracts/recordings';
import {
  TraceSourceUnavailable,
  UnusableDelegationPath,
  type TraceRun,
  type TraceSource,
  type TraceSourceRequest,
  type UnusableDelegationPathReason,
} from './trace-source.js';

/** The longest a timer may wait (2^31 − 1 ms): a stall lasts until the Trace is aborted. */
const FOREVER_MS = 2 ** 31 - 1;

/** Reads a recording from `packages/contracts/fixtures/recordings/<name>.json` and checks it. */
export async function loadRecording(name: string): Promise<TraceRecording> {
  const text = await readFile(new URL(`${name}.json`, RECORDINGS_DIR), 'utf8');
  return TraceRecording.parse(JSON.parse(text));
}

export interface FakeTraceSourceOptions {
  recording: TraceRecording;
  /** The pause before each Hop, so the hop list fills in live. */
  hopDelayMs: number;
  /** Tests: after this many Hops, wait until the Trace is aborted. */
  stallAfterHops?: number;
  /** Tests: after this many Hops, the run becomes unavailable, as a Globalping failure would. */
  failAfterHops?: number;
  /** Tests: the HTTP Check never settles, until its signal aborts. */
  stallHttpCheck?: boolean;
  /** Tests: the HTTP Check settles this long after the run starts, unless its signal aborts first. */
  delayHttpCheckMs?: number;
  /** Tests: the HTTP Check can't be run, as when Globalping refuses it. */
  failHttpCheck?: boolean;
  /** Tests: the Delegation Path never settles, until its own signal aborts. */
  stallDelegationPath?: boolean;
  /** Tests: the Delegation Path settles this long after the run starts, as a slow resolution would, unless its signal aborts first. */
  delayDelegationPathMs?: number;
  /** Tests: the Delegation Path can't be measured. */
  failDelegationPath?: boolean;
  /** Tests: the Delegation Path measurement finishes but is not one, for this reason. */
  unusableDelegationPath?: UnusableDelegationPathReason;
}

/**
 * Plays back a recorded run with no network access, for tests and offline work. Selected only by
 * `TRACE_SOURCE=fake`, never as a fallback (ADR-0002). The recorded Destination is swapped for
 * the Destination being traced, so a reached recording reaches it.
 */
export class FakeTraceSource implements TraceSource {
  readonly kind = 'fake';

  constructor(private readonly options: FakeTraceSourceOptions) {}

  start(request: TraceSourceRequest): TraceRun {
    const { recording } = this.options;
    const hops = recording.hops.map((hop) =>
      hop.kind === 'responding' && hop.ip === recording.destinationIp ? { ...hop, ip: request.destinationIp } : hop,
    );
    return {
      origin: Promise.resolve({ origin: recording.origin, warnings: [] }),
      hops: this.play(hops, request.signal),
      httpCheck: this.check(request.httpCheckSignal),
      httpCheckWarnings: [],
      delegationPath: this.delegationPath(request),
    };
  }

  private async check(signal: AbortSignal): Promise<HttpCheck> {
    if (this.options.stallHttpCheck) await delay(FOREVER_MS, undefined, { signal });
    if (this.options.delayHttpCheckMs) await delay(this.options.delayHttpCheckMs, undefined, { signal });
    if (this.options.failHttpCheck) throw new TraceSourceUnavailable('The recording was told to fail the HTTP Check.');
    return this.options.recording.httpCheck;
  }

  private async delegationPath({ delegationHostname, delegationPathSignal: signal }: TraceSourceRequest): Promise<RawDelegationPath | null> {
    if (delegationHostname === null) return null;
    if (this.options.stallDelegationPath) await delay(FOREVER_MS, undefined, { signal });
    if (this.options.delayDelegationPathMs) await delay(this.options.delayDelegationPathMs, undefined, { signal });
    if (this.options.failDelegationPath) throw new TraceSourceUnavailable('The recording was told to fail the Delegation Path.');
    if (this.options.unusableDelegationPath) throw new UnusableDelegationPath(this.options.unusableDelegationPath);
    return this.options.recording.delegationPath ?? null;
  }

  private async *play(hops: RawHop[], signal: AbortSignal): AsyncGenerator<RawHop> {
    for (const [played, hop] of hops.entries()) {
      if (played === this.options.stallAfterHops) await delay(FOREVER_MS, undefined, { signal });
      if (played === this.options.failAfterHops) throw new TraceSourceUnavailable('The recording was told to fail here.');
      await delay(this.options.hopDelayMs, undefined, { signal });
      yield hop;
    }
  }
}
