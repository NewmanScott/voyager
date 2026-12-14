import { InjectionToken } from '@angular/core';
import { TRACE_EVENT_NAMES, TraceEvent } from '@voyager/contracts';

/** The part of the browser's `EventSource` the app uses, so tests can stand one in. */
export interface EventSourceLike {
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
  onerror: ((event: Event) => void) | null;
  readonly readyState: number;
}

export const EVENT_SOURCE_FACTORY = new InjectionToken<(url: string) => EventSourceLike>(
  'EVENT_SOURCE_FACTORY',
  { factory: () => (url: string) => new EventSource(url) },
);

/** `EventSource.CLOSED`: the browser has given up and won't reconnect. */
const CLOSED = 2;

export interface TraceStreamHandlers {
  /** A message that matched the contracts. */
  event(event: TraceEvent): void;
  /** A message that didn't: the stream can't be trusted any more. */
  invalid(): void;
  /** The browser gave up reconnecting (it retries by itself, with `Last-Event-ID`, until then). */
  lost(): void;
}

/**
 * Listens to a Trace's SSE stream and checks every message against the shared Zod schemas
 * before handing it on. Returns a function that closes the stream.
 */
export function listenToTraceStream(source: EventSourceLike, handlers: TraceStreamHandlers): () => void {
  for (const name of TRACE_EVENT_NAMES) {
    source.addEventListener(name, (message) => {
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        // Not JSON at all: reported like any other message that breaks the contract.
        handlers.invalid();
        return;
      }
      const parsed = TraceEvent.safeParse({ event: name, data });
      if (parsed.success) handlers.event(parsed.data);
      else handlers.invalid();
    });
  }
  source.onerror = () => {
    if (source.readyState === CLOSED) handlers.lost();
  };
  return () => {
    source.close();
  };
}
