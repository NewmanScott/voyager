import type { ProblemCode } from '@voyager/contracts';

/** The abuse limits (security.md §7), read from config. */
export interface LimitSettings {
  /** Running Traces one IP may have at once. */
  runningPerIp: number;
  /** Traces one IP may start in any minute. */
  perIpPerMinute: number;
  /** Traces one IP may start in any hour. */
  perIpPerHour: number;
  /** Traces everyone together may start in any hour. */
  perHour: number;
  /** Open event streams one IP may hold. */
  streamsPerIp: number;
  /** How long a Trace may run; a running slot is free by then at the latest. */
  traceTimeoutMs: number;
}

/** Why a Trace may not start now, and how many seconds until it may. */
export interface Refusal {
  code: Extract<ProblemCode, 'CONCURRENT_TRACE' | 'RATE_LIMITED' | 'CAPACITY_EXCEEDED'>;
  retryAfterSeconds: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/**
 * Counts what each IP is doing: running Traces, Traces started in sliding windows, and open event
 * streams. Only Traces that were accepted count (`acquire`); a refused request leaves no trace here.
 * Time comes from the `now` it is given. IPs are held only in memory and never logged.
 */
export class Limits {
  /** Start times (epoch ms) of each IP's running Traces. */
  private readonly running = new Map<string, Set<{ startedAtMs: number }>>();
  /** Start times (epoch ms) of each IP's Traces in the last hour, oldest first. */
  private readonly startedByIp = new Map<string, number[]>();
  /** Start times (epoch ms) of everyone's Traces in the last hour, oldest first. */
  private startedByAll: number[] = [];
  private readonly streams = new Map<string, number>();

  constructor(
    private readonly settings: LimitSettings,
    private readonly now: () => Date,
  ) {}

  /**
   * Why `ip` may not start a Trace now, or `null` if it may. Checked in order: the IP's running
   * Trace, then its per-minute and per-hour windows, then the app-wide hour.
   */
  refusal(ip: string): Refusal | null {
    const nowMs = this.now().getTime();
    this.prune(nowMs);

    const running = this.running.get(ip);
    if (running && running.size >= this.settings.runningPerIp) {
      const firstFreeMs = Math.min(...[...running].map((slot) => slot.startedAtMs + this.settings.traceTimeoutMs));
      return { code: 'CONCURRENT_TRACE', retryAfterSeconds: seconds(firstFreeMs - nowMs) };
    }

    const started = this.startedByIp.get(ip) ?? [];
    const waits = [
      windowWait(started, MINUTE_MS, this.settings.perIpPerMinute, nowMs),
      windowWait(started, HOUR_MS, this.settings.perIpPerHour, nowMs),
    ].filter((wait) => wait !== null);
    if (waits.length > 0) return { code: 'RATE_LIMITED', retryAfterSeconds: seconds(Math.max(...waits)) };

    const everyone = windowWait(this.startedByAll, HOUR_MS, this.settings.perHour, nowMs);
    if (everyone !== null) return { code: 'CAPACITY_EXCEEDED', retryAfterSeconds: seconds(everyone) };

    return null;
  }

  /** Counts an accepted Trace from `ip`. Returns the function that frees its running slot (safe to call twice). */
  acquire(ip: string): () => void {
    const nowMs = this.now().getTime();
    this.startedByIp.set(ip, [...(this.startedByIp.get(ip) ?? []), nowMs]);
    this.startedByAll.push(nowMs);

    const slot = { startedAtMs: nowMs };
    const running = this.running.get(ip) ?? new Set();
    running.add(slot);
    this.running.set(ip, running);

    return () => {
      running.delete(slot);
      if (running.size === 0 && this.running.get(ip) === running) this.running.delete(ip);
    };
  }

  /** Opens an event stream for `ip`: the function that closes it (safe to call twice), or `null` if it holds too many. */
  openStream(ip: string): (() => void) | null {
    const open = this.streams.get(ip) ?? 0;
    if (open >= this.settings.streamsPerIp) return null;
    this.streams.set(ip, open + 1);
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      const left = (this.streams.get(ip) ?? 1) - 1;
      if (left > 0) this.streams.set(ip, left);
      else this.streams.delete(ip);
    };
  }

  /** Forgets starts older than an hour, so memory stays bounded by the limits themselves. */
  private prune(nowMs: number): void {
    const since = nowMs - HOUR_MS;
    for (const [ip, started] of this.startedByIp) {
      const kept = started.filter((at) => at > since);
      if (kept.length > 0) this.startedByIp.set(ip, kept);
      else this.startedByIp.delete(ip);
    }
    this.startedByAll = this.startedByAll.filter((at) => at > since);
  }
}

/** Milliseconds until the window has room again, or `null` if it has room now. */
function windowWait(startedMs: readonly number[], windowMs: number, limit: number, nowMs: number): number | null {
  const inWindow = startedMs.filter((at) => at > nowMs - windowMs);
  if (inWindow.length < limit) return null;
  // The window has room once enough of its oldest starts have left it.
  const leaving = inWindow[inWindow.length - limit];
  return leaving === undefined ? null : leaving + windowMs - nowMs;
}

/** Whole seconds to wait, never under one. */
function seconds(ms: number): number {
  return Math.max(1, Math.ceil(ms / 1000));
}
