import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { TraceRecording } from '@voyager/contracts';
import type { RawHop, TraceRun, TraceSource, TraceSourceRequest } from './trace-source.js';

/** The shared recordings (testing.md §3), from both `src/` and `dist/`. */
const RECORDINGS_DIR = new URL('../../../../packages/contracts/fixtures/recordings/', import.meta.url);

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
      origin: Promise.resolve(recording.origin),
      hops: this.play(hops, request.signal),
      httpCheck: Promise.resolve(recording.httpCheck),
    };
  }

  private async *play(hops: RawHop[], signal: AbortSignal): AsyncGenerator<RawHop> {
    for (const [played, hop] of hops.entries()) {
      if (played === this.options.stallAfterHops) await delay(FOREVER_MS, undefined, { signal });
      await delay(this.options.hopDelayMs, undefined, { signal });
      yield hop;
    }
  }
}
