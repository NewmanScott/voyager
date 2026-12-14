import type { Trace, TraceEvent } from '@voyager/contracts';

/** An event in a Trace's log, with its SSE `id` (1, 2, 3…). */
export interface StoredEvent {
  id: number;
  event: TraceEvent;
}

export type EventListener = (stored: StoredEvent) => void;

interface Entry {
  trace: Trace;
  events: StoredEvent[];
  listeners: Set<EventListener>;
  /** Epoch ms after which the Trace is gone; `null` while it runs. */
  expiresAtMs: number | null;
}

/**
 * In-memory Traces with an ordered event log each, a subscriber list, and expiry (ADR-0004,
 * architecture.md §3.5). Time comes from the `now` it is given.
 */
export class TraceStore {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => Date) {}

  create(trace: Trace): void {
    this.entries.set(trace.id, { trace, events: [], listeners: new Set(), expiresAtMs: null });
  }

  /** The current snapshot, or `undefined` if the Trace is unknown or has expired. */
  get(id: string): Trace | undefined {
    return this.live(id)?.trace;
  }

  /** Replaces the snapshot and appends `event` to the log, telling every subscriber. */
  record(id: string, trace: Trace, event: TraceEvent): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.trace = trace;
    const stored = { id: entry.events.length + 1, event };
    entry.events.push(stored);
    for (const listener of entry.listeners) listener(stored);
  }

  /** The Trace is forgotten at `at` (it stays readable until then). */
  expireAt(id: string, at: Date): void {
    const entry = this.entries.get(id);
    if (entry) entry.expiresAtMs = at.getTime();
  }

  /**
   * Delivers every logged event after `afterId` at once, then each new one as it is recorded.
   * Returns `undefined` if the Trace is unknown or expired, else the unsubscribe function.
   */
  subscribe(id: string, afterId: number, listener: EventListener): (() => void) | undefined {
    const entry = this.live(id);
    if (!entry) return undefined;
    for (const stored of entry.events) {
      if (stored.id > afterId) listener(stored);
    }
    entry.listeners.add(listener);
    return () => entry.listeners.delete(listener);
  }

  /** Drops every expired Trace, to free memory between reads. */
  sweep(): void {
    for (const id of this.entries.keys()) this.live(id);
  }

  private live(id: string): Entry | undefined {
    const entry = this.entries.get(id);
    if (entry && entry.expiresAtMs !== null && entry.expiresAtMs <= this.now().getTime()) {
      this.entries.delete(id);
      return undefined;
    }
    return entry;
  }
}
