import { TraceSourceUnavailable, type TraceRun, type TraceSource } from './trace-source.js';

/**
 * The default Trace Source (ADR-0002). It is not built yet (#19), so every run is unavailable:
 * the Trace fails with `TRACE_SOURCE_UNAVAILABLE` rather than falling back to another source.
 */
export class GlobalpingTraceSource implements TraceSource {
  readonly kind = 'globalping';

  start(): TraceRun {
    const unavailable = () => new TraceSourceUnavailable('The Globalping Trace Source is not built yet (#19).');
    return {
      origin: Promise.reject(unavailable()),
      // eslint-disable-next-line require-yield -- a Route that ends before its first Hop
      hops: (async function* () {
        throw unavailable();
      })(),
      httpCheck: Promise.reject(unavailable()),
    };
  }
}
