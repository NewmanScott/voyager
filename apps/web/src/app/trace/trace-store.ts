import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { type Observable, type Subscription, catchError, map, of, shareReplay, switchMap } from 'rxjs';
import {
  API_PREFIX,
  CreateTraceResponse,
  Problem,
  TRACES_ROUTE,
  checkTargetUrl,
  type Destination,
  type DelegationPath,
  type DnsResult,
  type Hop,
  type HttpCheck,
  type Origin,
  type ProblemCode,
  type Target,
  type TraceEvent,
  type TraceSummary,
  type Warning,
} from '@voyager/contracts';
import { RUNTIME_CONFIG } from '../core/runtime-config';
import { type ClientPhase, isRunning } from './client-phase';
import { EVENT_SOURCE_FACTORY, listenToTraceStream } from '../core/trace-stream';
import {
  CONNECTION_LOST,
  FAILURE_EXPLANATIONS,
  INVALID_RESPONSE,
  REFUSAL_EXPLANATIONS,
  SERVER_UNREACHABLE,
  type FailureExplanation,
} from './failure-messages';

export type { ClientPhase } from './client-phase';

/**
 * The IP being traced and how it was found: picked from DNS, or typed by the Viewer as an IPv4
 * literal, which is its own Destination with no DNS lookup (security.md §4).
 */
export interface DestinationView {
  ip: string;
  foundBy: 'dns' | 'ipLiteral';
}

/** `hops` with `hop` added in TTL order, replacing a Hop with the same index (an enriched update). */
function withHop(hops: readonly Hop[], hop: Hop): readonly Hop[] {
  return [...hops.filter((known) => known.index !== hop.index), hop].sort((a, b) => a.index - b.index);
}

/** The whole seconds a `Retry-After` header asks for; null when it is missing or not a number of seconds. */
function secondsToWait(header: string | null): number | null {
  if (header === null || !/^\d+$/.test(header.trim())) return null;
  const seconds = Number(header.trim());
  return seconds > 0 ? seconds : null;
}

/** The current Trace as signals. The only part of the app that talks to the Trace endpoints. */
@Injectable({ providedIn: 'root' })
export class TraceStore {
  private readonly http = inject(HttpClient);
  private readonly config = inject(RUNTIME_CONFIG);
  private readonly openEventSource = inject(EVENT_SOURCE_FACTORY);
  /** The API's own hostname, which the URL rules refuse as a Target. */
  private readonly apiHostname = new URL(this.config.apiBaseUrl).hostname;

  private readonly phaseSignal = signal<ClientPhase>('idle');
  private readonly targetSignal = signal<Target | null>(null);
  private readonly dnsSignal = signal<DnsResult | null>(null);
  private readonly delegationPathSignal = signal<DelegationPath | null>(null);
  /** The IPv4-literal Target of the followed Trace: its Destination, as no `dns` event will come. */
  private readonly literalDestinationSignal = signal<string | null>(null);
  private readonly originSignal = signal<Origin | null>(null);
  private readonly warningsSignal = signal<readonly Warning[]>([]);
  /** The Route so far, in TTL order. */
  private readonly hopsSignal = signal<readonly Hop[]>([]);
  private readonly summarySignal = signal<TraceSummary | null>(null);
  private readonly enrichedDestinationSignal = signal<Destination | null>(null);
  private readonly httpCheckSignal = signal<HttpCheck | null>(null);
  private readonly failureSignal = signal<FailureExplanation | null>(null);

  readonly phase = this.phaseSignal.asReadonly();
  /** The normalised Target of the followed Trace: set once the API has accepted it, never for a refused one. */
  readonly target = this.targetSignal.asReadonly();
  readonly dns = this.dnsSignal.asReadonly();
  /** The name servers the Probe asked in turn for the Target's hostname; set when it was measured. */
  readonly delegationPath = this.delegationPathSignal.asReadonly();
  /**
   * The Origin: the network location the Trace is measured from, a Globalping Probe or the API
   * server when it traces locally. Set once the Trace Source has said.
   */
  readonly origin = this.originSignal.asReadonly();
  readonly warnings = this.warningsSignal.asReadonly();
  readonly hops = this.hopsSignal.asReadonly();
  /** Set once the Trace is `ready`. */
  readonly summary = this.summarySignal.asReadonly();
  /** The Destination with its network and location from Enrichment. Set once the Trace is `ready`. */
  readonly enrichedDestination = this.enrichedDestinationSignal.asReadonly();
  /** Set once the HTTP Check settles. */
  readonly httpCheck = this.httpCheckSignal.asReadonly();
  /** Why the Trace failed; its `code` is set only for a `failed` event's code. */
  readonly failure = this.failureSignal.asReadonly();
  readonly destination = computed((): DestinationView | null => {
    const dns = this.dnsSignal();
    if (dns !== null) return { ip: dns.destinationIp, foundBy: 'dns' };
    const literal = this.literalDestinationSignal();
    return literal === null ? null : { ip: literal, foundBy: 'ipLiteral' };
  });
  readonly running = computed(() => isRunning(this.phaseSignal()));

  private lastUrl: string | null = null;
  /** Following the pending `POST /traces`; a new submission stops it so a stale answer can't take over. */
  private submission: Subscription | null = null;
  /**
   * The ID of the Trace the pending `POST /traces` started, once the API answers (`null` if it
   * started none). The request itself runs on when a new submission takes over: the API may already
   * have accepted it, so its Trace must be cancelled, not forgotten.
   */
  private pendingTraceId: Observable<string | null> | null = null;
  private closeStream: (() => void) | null = null;
  /**
   * The Trace the API accepted and has not yet said is finished. It may still be running on the
   * server even after its stream is lost, so a new submission cancels it first (FR-3).
   */
  private runningTraceId: string | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stopListening();
    });
  }

  /**
   * Starts a Trace of `url` and follows it live. The URL rules run here first, so a Target they
   * refuse is explained without a request; the API checks every Target again (FR-2). A Trace
   * still running is cancelled first, and the new one is sent once the API has answered (FR-3):
   * the API runs one Trace at a time for each Viewer.
   */
  submit(url: string): void {
    this.stopListening();
    this.lastUrl = url;
    this.phaseSignal.set('submitting');
    this.targetSignal.set(null);
    this.dnsSignal.set(null);
    this.delegationPathSignal.set(null);
    this.literalDestinationSignal.set(null);
    this.originSignal.set(null);
    this.warningsSignal.set([]);
    this.hopsSignal.set([]);
    this.summarySignal.set(null);
    this.enrichedDestinationSignal.set(null);
    this.httpCheckSignal.set(null);
    this.failureSignal.set(null);

    const cancelled = this.cancelRunning();
    const checked = checkTargetUrl(url, { apiHostname: this.apiHostname });
    if (!checked.ok) {
      cancelled.subscribe();
      this.fail(this.explainCode(checked.code, checked.message));
      return;
    }
    const answer = cancelled.pipe(
      switchMap(() =>
        this.http.post<unknown>(`${this.config.apiBaseUrl}${API_PREFIX}${TRACES_ROUTE}`, {
          url: checked.url.href,
        }),
      ),
      shareReplay(1),
    );
    this.pendingTraceId = answer.pipe(
      map((body) => CreateTraceResponse.safeParse(body).data?.traceId ?? null),
      catchError(() => of(null)),
    );
    this.submission = answer.subscribe({
      next: (body) => {
        this.pendingTraceId = null;
        const created = CreateTraceResponse.safeParse(body);
        if (!created.success) {
          this.fail(INVALID_RESPONSE);
          return;
        }
        this.runningTraceId = created.data.traceId;
        this.targetSignal.set({ url: checked.url.href, hostname: checked.hostname, scheme: checked.scheme });
        this.follow(created.data.links.events, checked.ipv4Literal ? checked.hostname : null);
      },
      error: (error: unknown) => {
        this.pendingTraceId = null;
        this.fail(this.explainRefusal(error));
      },
    });
  }

  /** Starts the last Target again. */
  retry(): void {
    if (this.lastUrl !== null) this.submit(this.lastUrl);
  }

  /**
   * Cancels the Trace still running, if any, and completes once the API has answered: a Trace
   * whose submission is still pending is cancelled once the API says which Trace it started. A
   * failed cancel is ignored: the Trace ends on its own, and the API explains if it still blocks
   * the next.
   */
  private cancelRunning(): Observable<unknown> {
    const traceId = this.runningTraceId === null ? (this.pendingTraceId ?? of(null)) : of(this.runningTraceId);
    this.runningTraceId = null;
    this.pendingTraceId = null;
    return traceId.pipe(
      switchMap((id) =>
        id === null
          ? of(null)
          : this.http
              .delete(`${this.config.apiBaseUrl}${API_PREFIX}${TRACES_ROUTE}/${id}`)
              .pipe(catchError(() => of(null))),
      ),
    );
  }

  /** `literalDestination` is the Target's hostname when it is an IPv4 literal. */
  private follow(eventsPath: string, literalDestination: string | null): void {
    this.literalDestinationSignal.set(literalDestination);
    const source = this.openEventSource(`${this.config.apiBaseUrl}${eventsPath}`);
    this.closeStream = listenToTraceStream(source, {
      event: (event) => {
        this.apply(event);
      },
      invalid: () => {
        this.fail(INVALID_RESPONSE);
      },
      lost: () => {
        this.fail(CONNECTION_LOST);
      },
    });
  }

  private apply(event: TraceEvent): void {
    switch (event.event) {
      case 'phase':
        this.phaseSignal.set(event.data.phase);
        return;
      case 'dns':
        this.dnsSignal.set(event.data);
        return;
      case 'delegationPath':
        this.delegationPathSignal.set(event.data);
        return;
      case 'warning':
        this.warningsSignal.update((warnings) => [...warnings, event.data]);
        return;
      case 'hop':
        this.hopsSignal.update((hops) => withHop(hops, event.data));
        return;
      case 'httpCheck':
        this.httpCheckSignal.set(event.data);
        return;
      case 'origin':
        this.originSignal.set(event.data);
        return;
      case 'completed':
        this.runningTraceId = null;
        this.stopListening();
        this.phaseSignal.set(event.data.phase);
        this.targetSignal.set(event.data.target);
        this.dnsSignal.set(event.data.dns);
        this.delegationPathSignal.set(event.data.delegationPath);
        this.originSignal.set(event.data.origin);
        this.warningsSignal.set(event.data.warnings);
        this.hopsSignal.set(event.data.hops);
        this.summarySignal.set(event.data.summary);
        this.enrichedDestinationSignal.set(event.data.destination);
        this.httpCheckSignal.set(event.data.httpCheck);
        return;
      case 'failed':
        this.runningTraceId = null;
        this.fail({ ...FAILURE_EXPLANATIONS[event.data.code], detail: event.data.message, code: event.data.code });
        return;
    }
  }

  private fail(explanation: FailureExplanation): void {
    this.stopListening();
    this.phaseSignal.set('failed');
    this.failureSignal.set(explanation);
  }

  private explainRefusal(error: unknown): FailureExplanation {
    if (!(error instanceof HttpErrorResponse)) return SERVER_UNREACHABLE;
    const problem = Problem.safeParse(error.error);
    if (!problem.success) return SERVER_UNREACHABLE;
    const explanation = this.explainCode(problem.data.code, problem.data.detail ?? problem.data.title);
    const retryAfterSeconds = error.status === 429 ? secondsToWait(error.headers.get('retry-after')) : null;
    return retryAfterSeconds === null ? explanation : { ...explanation, retryAfterSeconds };
  }

  /** The explanation for a refused Target, with what exactly was wrong as its detail. */
  private explainCode(code: ProblemCode, detail: string): FailureExplanation {
    const explanation = REFUSAL_EXPLANATIONS[code];
    return explanation ? { ...explanation, detail } : { message: detail, action: 'edit' };
  }

  private stopListening(): void {
    this.submission?.unsubscribe();
    this.submission = null;
    this.closeStream?.();
    this.closeStream = null;
  }
}
