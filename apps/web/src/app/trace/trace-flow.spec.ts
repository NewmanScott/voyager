import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { render, screen, within } from '@testing-library/angular';
import { CountryCode, type CountryShape, type DnsResult, type Hop, type HttpCheck, type Origin, type Trace, type TraceSummary } from '@voyager/contracts';
import { App } from '../app';
import { EVENT_SOURCE_FACTORY, type EventSourceLike } from '../core/trace-stream';
import { HEALTH_RETRY_DELAY_MS } from '../core/health-warmup';
import { RUNTIME_CONFIG } from '../core/runtime-config';
import { GLOBE_LIBRARY, type GlobeLibrary } from '../globe/globe-view';
import { PREFERS_REDUCED_MOTION } from '../core/reduced-motion';
import { ANIMATION_FRAMES } from '../globe/replay-player';
import { WEBGL_AVAILABLE } from '../globe/webgl';
import { TraceStore } from './trace-store';

const API = 'https://api.test';
const TRACE_ID = '6f1c2c1e-8a8c-4a4b-9b1a-0d0c1b2a3f4e';
const AT = '2026-12-13T10:00:00.000Z';

/** Stands in for the browser's EventSource, which jsdom lacks. */
class FakeEventSource implements EventSourceLike {
  static readonly instances: FakeEventSource[] = [];
  readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();
  closed = false;
  onerror: (() => void) | null = null;
  readyState = 1;

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  /** Delivers an SSE message the way the browser would. */
  emit(type: string, data: unknown): void {
    const event = new MessageEvent<string>(type, { data: typeof data === 'string' ? data : JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const DNS: DnsResult = {
  resolver: 'Voyager API (us-east)',
  destinationIp: '93.184.215.14',
  durationMs: 14,
  records: [
    { type: 'CNAME', value: 'example.edgesuite.net', ttl: null },
    { type: 'A', value: '93.184.215.14', ttl: 300 },
    { type: 'A', value: '93.184.215.15', ttl: 300 },
    { type: 'AAAA', value: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', ttl: 120 },
  ],
};

function readyTrace(overrides: Partial<Trace> = {}): Trace {
  return {
    id: TRACE_ID,
    target: { url: 'https://example.com/', hostname: 'example.com', scheme: 'https' },
    phase: 'ready',
    createdAt: AT,
    finishedAt: AT,
    expiresAt: '2026-12-13T10:10:00.000Z',
    source: null,
    dns: DNS,
    delegationPath: null,
    destination: {
      ip: '93.184.215.14',
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      anycast: false,
    },
    origin: null,
    hops: [],
    httpCheck: null,
    summary: null,
    warnings: [],
    failure: null,
    ...overrides,
  };
}

/** Renders the page. jsdom has no WebGL, so by default the globe's text fallback is shown (FR-27). */
async function renderApp({
  webGl = false,
  globe = () => new Promise<never>(() => undefined),
  reducedMotion = false,
}: { webGl?: boolean; globe?: () => Promise<GlobeLibrary>; reducedMotion?: boolean } = {}) {
  FakeEventSource.instances.length = 0;
  const view = await render(App, {
    providers: [
      { provide: WEBGL_AVAILABLE, useValue: webGl },
      // globe.gl needs WebGL; the page tests only check that the globe is mounted.
      { provide: GLOBE_LIBRARY, useValue: globe },
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: RUNTIME_CONFIG, useValue: { apiBaseUrl: API } },
      { provide: HEALTH_RETRY_DELAY_MS, useValue: 0 },
      { provide: EVENT_SOURCE_FACTORY, useValue: (url: string) => new FakeEventSource(url) },
      // The Replay's frames never fire here: the page tests check its controls, not its motion.
      { provide: ANIMATION_FRAMES, useValue: { request: () => 1, cancel: () => undefined } },
      { provide: PREFERS_REDUCED_MOTION, useValue: () => reducedMotion },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  http.expectOne(`${API}/api/v1/health`).flush({ status: 'ok', version: 'abc1234' });
  view.detectChanges();
  detectChanges = () => {
    view.detectChanges();
  };
  return { ...view, http };
}

/** Types `url` into the form and submits it. */
function typeUrl(url: string, { byEnter = false } = {}) {
  const input = screen.getByLabelText('Website URL');
  (input as HTMLInputElement).value = url;
  input.dispatchEvent(new Event('input'));
  // Enter in the field submits the form without a click anywhere on the page.
  if (byEnter) input.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  else screen.getByRole('button', { name: 'Trace route' }).click();
}

/** Submits `url` and answers the POST with 202; returns the opened event stream. */
async function submit(view: Awaited<ReturnType<typeof renderApp>>, url = 'https://example.com/', { byEnter = false } = {}) {
  typeUrl(url, { byEnter });

  const post = view.http.expectOne(`${API}/api/v1/traces`);
  expect(post.request.method).toBe('POST');
  expect(post.request.body).toEqual({ url });
  post.flush({
    traceId: TRACE_ID,
    phase: 'resolving',
    links: { self: `/api/v1/traces/${TRACE_ID}`, events: `/api/v1/traces/${TRACE_ID}/events` },
  });
  view.detectChanges();
  const stream = FakeEventSource.instances.at(-1);
  if (!stream) throw new Error('no event stream was opened');
  return stream;
}

function send(view: Awaited<ReturnType<typeof renderApp>>, stream: FakeEventSource, type: string, data: unknown) {
  stream.emit(type, data);
  view.detectChanges();
}

/** The page's change detection, so the tab helpers can open a tab as the Viewer would. */
let detectChanges: () => void = () => undefined;

/** The tab of the panel each region lives on (#69). */
const TAB_OF: Partial<Record<string, string | RegExp>> = {
  Summary: 'Trace',
  Destination: 'Trace',
  Origin: 'Trace',
  Walkthrough: 'Walkthrough',
  Hops: /^Hops/,
  'HTTP Check': 'HTTP & DNS',
  DNS: 'HTTP & DNS',
};

/** Opens a tab of the panel by clicking it, as the Viewer would (#69). */
function openTab(name: string | RegExp): void {
  const tab = screen.getByRole('tab', { name });
  if (tab.getAttribute('aria-selected') === 'true') return;
  tab.click();
  detectChanges();
}

/** A region of the panel, found on its tab, which is opened first. */
function region(name: string): HTMLElement {
  const tab = TAB_OF[name];
  if (tab !== undefined) openTab(tab);
  return screen.getByRole('region', { name });
}

function queryRegion(name: string): HTMLElement | null {
  const tab = TAB_OF[name];
  if (tab !== undefined) openTab(tab);
  return screen.queryByRole('region', { name });
}

const phaseAnnouncement = () => screen.getByTestId('phase-announcement');

describe('Submitting a Target and following its Trace (FR-5, FR-7)', () => {
  it('opens the Trace event stream and announces each Phase as it changes', async () => {
    const view = await renderApp();
    const stream = await submit(view);

    expect(stream.url).toBe(`${API}/api/v1/traces/${TRACE_ID}/events`);
    expect(phaseAnnouncement().getAttribute('aria-live')).toBe('polite');

    send(view, stream, 'phase', { phase: 'resolving', at: AT });
    expect(phaseAnnouncement().textContent).toContain('Resolving');

    send(view, stream, 'dns', DNS);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    expect(phaseAnnouncement().textContent).toContain('Ready');
  });

  it('fills the DNS panel, labelled as resolved by Voyager API (us-east), and marks the traced IP', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'resolving', at: AT });
    send(view, stream, 'dns', DNS);

    const panel = region('DNS');
    expect(within(panel).getByText('Resolved by Voyager API (us-east)')).toBeTruthy();
    expect(within(panel).getByText('example.edgesuite.net')).toBeTruthy();
    expect(within(panel).getByText('2606:2800:21f:cb07:6820:80da:af6b:8b2c')).toBeTruthy();
    expect(within(panel).getAllByRole('row')).toHaveLength(1 + DNS.records.length);

    // The traced IP is known from the dns event, before the Trace completes.
    const tracedEarly = within(panel).getByText('93.184.215.14').closest('tr');
    expect(tracedEarly?.textContent).toContain('Destination');

    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace());

    const traced = within(panel).getByText('93.184.215.14').closest('tr');
    expect(traced?.textContent).toContain('Destination');
    expect(within(panel).getByText('93.184.215.15').closest('tr')?.textContent).not.toContain('Destination');
    expect(stream.closed).toBe(true);
  });

  it('shows a MULTIPLE_DESTINATIONS Warning as a notice once the Trace is ready (FR-9)', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'resolving', at: AT });
    send(view, stream, 'warning', {
      code: 'MULTIPLE_DESTINATIONS',
      message: 'DNS returned 2 usable IPv4 addresses; only 93.184.215.14 is traced.',
      at: AT,
    });
    expect(screen.queryByText(/only 93\.184\.215\.14 is traced/)).toBeNull();

    send(view, stream, 'phase', { phase: 'ready', at: AT });
    expect(screen.getByText(/only 93\.184\.215\.14 is traced/)).toBeTruthy();
  });

  it('shows the Destination IP of an IP-literal Target, typed by the Viewer, with no DNS lookup', async () => {
    const view = await renderApp();
    const stream = await submit(view, 'http://1.1.1.1/');
    send(view, stream, 'phase', { phase: 'resolving', at: AT });

    // No dns event comes for an IP literal (security.md §4), yet the Destination is known.
    const destination = region('Destination');
    expect(within(destination).getByText('1.1.1.1')).toBeTruthy();
    expect(destination.textContent).toMatch(/you typed an IP address, so there was no DNS lookup/i);
    expect(queryRegion('DNS')).toBeNull();

    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({
      target: { url: 'http://1.1.1.1/', hostname: '1.1.1.1', scheme: 'http' },
      dns: null,
      destination: {
        ip: '1.1.1.1',
        network: { asn: null, organisation: null },
        location: { city: null, country: null, point: null, accuracyRadiusKm: null },
        anycast: false,
      },
    }));
    expect(phaseAnnouncement().textContent).toContain('Ready');
    expect(within(region('Destination')).getByText('1.1.1.1')).toBeTruthy();
  });

  it('shows the Destination IP picked by DNS once the dns event arrives', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'resolving', at: AT });
    expect(queryRegion('Destination')).toBeNull();

    send(view, stream, 'dns', DNS);
    const destination = region('Destination');
    expect(within(destination).getByText('93.184.215.14')).toBeTruthy();
    expect(destination.textContent).toMatch(/picked from DNS/i);
  });

  it('rejects an event that does not match the contracts and stops listening', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'dns', { resolver: 'Voyager API', records: 'lots' });

    expect(queryRegion('DNS')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('unexpected');
    expect(stream.closed).toBe(true);
  });
});

describe('A failed Trace (FR-8)', () => {
  it.each([
    ['DNS_NO_RESULT', /couldn.t find any DNS records/i, 'Try another URL'],
    ['DNS_FAILURE', /DNS lookup failed/i, 'Try again'],
    ['NO_IPV4', /only IPv6/i, 'Try another URL'],
    ['BLOCKED_DESTINATION', /private or reserved/i, 'Try another URL'],
    ['INTERNAL', /went wrong on the measurement server/i, 'Try again'],
  ])('explains %s, adds the server message as detail, and offers an action', async (code, explanation, action) => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'failed', at: AT });
    send(view, stream, 'failed', { code, message: 'server message', at: AT });

    expect(phaseAnnouncement().textContent).toContain('Failed');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(explanation);
    expect(within(alert).getByText('server message')).toBeTruthy();
    expect(within(alert).getByRole('button', { name: action })).toBeTruthy();
    expect(stream.closed).toBe(true);
  });

  it('starts the same Target again from "Try again"', async () => {
    const view = await renderApp();
    const stream = await submit(view, 'https://example.com/a');
    send(view, stream, 'failed', { code: 'DNS_FAILURE', message: 'server message', at: AT });

    screen.getByRole('button', { name: 'Try again' }).click();

    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://example.com/a' });
  });

  it('explains a Target the API refuses, with the problem detail under it', async () => {
    const view = await renderApp();
    typeUrl('http://10.0.0.1/');

    view.http.expectOne(`${API}/api/v1/traces`).flush(
      {
        type: 'https://voyager/errors/blocked-destination',
        title: 'Blocked destination',
        status: 422,
        code: 'BLOCKED_DESTINATION',
        detail: '10.0.0.1 is a private or reserved address, which Voyager does not trace.',
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    view.detectChanges();

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('This address is private or reserved, so Voyager does not trace it.');
    expect(within(alert).getByText('10.0.0.1 is a private or reserved address, which Voyager does not trace.')).toBeTruthy();
    expect(within(alert).getByRole('button', { name: 'Try another URL' })).toBeTruthy();
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});

describe('A Trace the API refuses with 429 (#22)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function refuse(view: Awaited<ReturnType<typeof renderApp>>, code: string, retryAfter: string | null) {
    view.http.expectOne(`${API}/api/v1/traces`).flush(
      { type: 'about:blank', title: 'Too many requests', status: 429, code, detail: 'problem detail' },
      {
        status: 429,
        statusText: 'Too Many Requests',
        headers: retryAfter === null ? {} : { 'Retry-After': retryAfter },
      },
    );
    view.detectChanges();
  }

  it.each([
    ['CONCURRENT_TRACE', /still running/i],
    ['RATE_LIMITED', /limits how often/i],
    ['CAPACITY_EXCEEDED', /each hour across all Viewers/i],
  ])('explains %s and counts down from Retry-After before it can try again', async (code, explanation) => {
    vi.useFakeTimers();
    const view = await renderApp();
    typeUrl('https://example.com/');
    refuse(view, code, '3');

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(explanation);
    expect(within(alert).getByText('problem detail')).toBeTruthy();
    expect(within(alert).getByRole('button', { name: 'Try again in 3 s' })).toHaveProperty('disabled', true);

    vi.advanceTimersByTime(1000);
    view.detectChanges();
    expect(within(alert).getByRole('button', { name: 'Try again in 2 s' })).toHaveProperty('disabled', true);

    vi.advanceTimersByTime(2000);
    view.detectChanges();
    const again = within(alert).getByRole('button', { name: 'Try again' });
    expect(again).toHaveProperty('disabled', false);

    again.click();
    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://example.com/' });
  });

  it('offers "Try again" at once when the refusal says nothing about when', async () => {
    const view = await renderApp();
    typeUrl('https://example.com/');
    refuse(view, 'RATE_LIMITED', null);

    expect(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('keeps the countdown out of what assistive technology announces each second', async () => {
    const view = await renderApp();
    typeUrl('https://example.com/');
    refuse(view, 'CONCURRENT_TRACE', '5');

    const button = within(screen.getByRole('alert')).getByRole('button', { name: 'Try again in 5 s' });
    expect(button.getAttribute('aria-live')).toBe('off');
  });
});

describe('Submitting while a Trace is running (FR-3, #22)', () => {
  const CANCEL = `${API}/api/v1/traces/${TRACE_ID}`;

  it('lets the Viewer submit while the Trace is running', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });

    expect(screen.getByRole('button', { name: 'Trace route' })).toHaveProperty('disabled', false);
  });

  it('cancels the running Trace first, and starts the new one once the API has answered', async () => {
    const view = await renderApp();
    const first = await submit(view);
    send(view, first, 'phase', { phase: 'tracing', at: AT });

    typeUrl('https://example.org/');
    const cancel = view.http.expectOne(CANCEL);
    expect(cancel.request.method).toBe('DELETE');
    expect(first.closed).toBe(true);
    view.http.expectNone(`${API}/api/v1/traces`);

    cancel.flush(null, { status: 204, statusText: 'No Content' });
    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://example.org/' });
  });

  it('starts the new Trace even when the cancel fails', async () => {
    const view = await renderApp();
    const first = await submit(view);
    send(view, first, 'phase', { phase: 'tracing', at: AT });

    typeUrl('https://example.org/');
    view.http.expectOne(CANCEL).flush(null, { status: 404, statusText: 'Not Found' });

    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://example.org/' });
  });

  it('cancels a Trace whose stream was lost before trying again, as it may still be running', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    stream.readyState = 2;
    stream.onerror?.();
    view.detectChanges();

    screen.getByRole('button', { name: 'Try again' }).click();

    expect(view.http.expectOne(CANCEL).request.method).toBe('DELETE');
  });

  it('waits for a submission still pending, cancels the Trace it started, and ignores its late answer', async () => {
    const view = await renderApp();
    const store = TestBed.inject(TraceStore);
    store.submit('https://first.example/');
    store.submit('https://second.example/');

    // Aborting the pending POST would not stop a Trace the API had already accepted.
    const first = view.http.expectOne(`${API}/api/v1/traces`);
    expect(first.request.body).toEqual({ url: 'https://first.example/' });
    first.flush({
      traceId: TRACE_ID,
      phase: 'resolving',
      links: { self: `/api/v1/traces/${TRACE_ID}`, events: `/api/v1/traces/${TRACE_ID}/events` },
    });

    expect(FakeEventSource.instances).toHaveLength(0);
    const cancel = view.http.expectOne(CANCEL);
    expect(cancel.request.method).toBe('DELETE');
    view.http.expectNone(`${API}/api/v1/traces`);
    cancel.flush(null, { status: 204, statusText: 'No Content' });
    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://second.example/' });
  });

  it('sends the new Trace straight away when the pending submission is refused', async () => {
    const view = await renderApp();
    const store = TestBed.inject(TraceStore);
    store.submit('https://first.example/');
    store.submit('https://second.example/');

    view.http
      .expectOne(`${API}/api/v1/traces`)
      .flush(
        { type: 'about:blank', title: 'Too many', status: 429, code: 'RATE_LIMITED' },
        { status: 429, statusText: 'Too Many Requests' },
      );

    view.http.expectNone(CANCEL);
    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://second.example/' });
    expect(store.failure()).toBeNull();
  });

  it('cancels nothing once the Trace has finished', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace());

    typeUrl('https://example.org/');

    view.http.expectNone(CANCEL);
    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://example.org/' });
  });
});

describe('Checking a Target in the browser before sending it (FR-2)', () => {
  it.each([
    ['https://exa mple.com', /isn.t a website address Voyager can trace/i, 'The URL could not be read. Check it and try again.'],
    ['ftp://example.com', /http:\/\/ or https:\/\//i, 'Only http:// and https:// URLs can be traced.'],
    ['https://example.com:8443', /standard port/i, 'Only the default port for http or https can be traced.'],
    ['http://user:pw@example.com', /user name or password/i, 'Remove the user name and password from the URL.'],
    ['http://intranet', /isn.t a website address Voyager can trace/i, 'intranet is a local name. Enter a full public hostname such as example.com.'],
    ['http://foo.internal', /isn.t a website address Voyager can trace/i, 'foo.internal is a local, internal or hosting-platform name, which Voyager does not trace.'],
  ])('rejects %s with a specific message and never sends it', async (url, explanation, detail) => {
    const view = await renderApp();
    typeUrl(url);
    view.detectChanges();

    view.http.expectNone(`${API}/api/v1/traces`);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(explanation);
    expect(within(alert).getByText(detail)).toBeTruthy();
    expect(within(alert).getByRole('button', { name: 'Try another URL' })).toBeTruthy();
    expect(phaseAnnouncement().textContent).toContain('Failed');
  });

  it("rejects the API's own hostname, taken from the runtime config", async () => {
    const view = await renderApp();
    typeUrl('https://api.test/api/v1/health');
    view.detectChanges();

    view.http.expectNone(`${API}/api/v1/traces`);
    expect(screen.getByRole('alert').textContent).toContain('api.test');
  });

  it('adds https:// to a bare hostname and sends the normalised URL', async () => {
    const view = await renderApp();
    typeUrl('example.com/a#top');

    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'https://example.com/a' });
  });

  it('leaves the IP policy to the server: an IP literal is sent as it is', async () => {
    const view = await renderApp();
    typeUrl('http://1.1.1.1');

    expect(view.http.expectOne(`${API}/api/v1/traces`).request.body).toEqual({ url: 'http://1.1.1.1/' });
  });
});

const RTT = (avgMs: number) => ({ minMs: avgMs - 0.2, avgMs, maxMs: avgMs + 0.3, samples: 3 });
const NO_NETWORK = { asn: null, organisation: null };
const NO_LOCATION = { city: null, country: null, point: null, accuracyRadiusKm: null };
const HOPS: Hop[] = [
  { index: 1, kind: 'internal', enriched: false, rtt: RTT(0.5) },
  {
    index: 2, kind: 'responding', enriched: false, ip: '52.93.28.155', hostname: null, rtt: RTT(2.1),
    lossPercent: 0, network: NO_NETWORK, location: NO_LOCATION, placement: { placed: false, reason: 'pending' },
  },
  { index: 3, kind: 'silent', enriched: false, lossPercent: 100 },
  {
    index: 4, kind: 'responding', enriched: false, ip: '93.184.215.14', hostname: 'edge.example.net', rtt: RTT(3.6),
    lossPercent: 33.3, network: NO_NETWORK, location: NO_LOCATION, placement: { placed: false, reason: 'pending' },
  },
];

/** The text of each cell, row by row, in the hop list. */
function hopRows(): string[][] {
  const list = region('Hops');
  return within(list)
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent.trim()));
}

describe('The hop list (FR-6, FR-11, FR-12, FR-13, FR-18)', () => {
  it('lists each Hop as it arrives during tracing, in TTL order', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'hop', HOPS[2]);
    send(view, stream, 'hop', HOPS[0]);

    expect(hopRows().map((cells) => cells[0])).toEqual(['Hop 1', 'Hop 3']);
    send(view, stream, 'hop', HOPS[1]);
    expect(hopRows().map((cells) => cells[0])).toEqual(['Hop 1', 'Hop 2', 'Hop 3']);
  });

  it('shows Responding Hops with IP, hostname, RTT and loss, not yet located; Silent as "No response"; Internal as "Internal hop" with latency only', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    for (const hop of HOPS) send(view, stream, 'hop', hop);

    // Silent and Internal rows carry a link to the Walkthrough's Silent hops Lesson (#63).
    expect(hopRows()).toEqual([
      ['Hop 1', 'Internal hop Explain Internal Hops', '—', '—', '—', '0.5 ms', '—'],
      ['Hop 2', '52.93.28.155', '—', '—', 'Not located yet', '2.1 ms', '0 %'],
      ['Hop 3', 'No response Explain Silent Hops', '—', '—', '—', '—', '100 %'],
      ['Hop 4', '93.184.215.14', 'edge.example.net', '—', 'Not located yet', '3.6 ms', '33.3 %'],
    ]);
  });

  it('replaces a Hop sent again with the same index', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'hop', HOPS[1]);
    send(view, stream, 'hop', { ...HOPS[1], enriched: true, hostname: 'renamed.example.net' });

    expect(hopRows()).toEqual([['Hop 2', '52.93.28.155', 'renamed.example.net', '—', '—', '2.1 ms', '0 %']]);
  });

  it("shows an enriched Hop's network and approximate location, and why it is not placed", async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'hop', HOPS[1]);
    send(view, stream, 'hop', {
      ...HOPS[1],
      enriched: true,
      network: { asn: 16509, organisation: 'Amazon.com, Inc.' },
      location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
      placement: { placed: false, reason: 'implausible' },
    });

    expect(hopRows()).toEqual([
      ['Hop 2', '52.93.28.155', '—', 'AS16509 Amazon.com, Inc.', 'Ashburn, US (approximate) Not placed: implausible location for its round-trip time', '2.1 ms', '0 %'],
    ]);
  });

  it('says where a Placed Hop\'s location came from (#41)', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'hop', {
      ...HOPS[1],
      enriched: true,
      network: { asn: 16509, organisation: 'Amazon.com, Inc.' },
      location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 8 },
      placement: { placed: true, source: 'ipmap' },
    });

    expect(hopRows()).toEqual([
      ['Hop 2', '52.93.28.155', '—', 'AS16509 Amazon.com, Inc.', 'Ashburn, US (approximate) Location: RIPE IPmap', '2.1 ms', '0 %'],
    ]);
  });

  it('keeps the Route of the completed Trace', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({ hops: HOPS }));

    expect(hopRows().map((cells) => cells[1])).toEqual([
      'Internal hop Explain Internal Hops',
      '52.93.28.155',
      'No response Explain Silent Hops',
      '93.184.215.14',
    ]);
  });
});

describe('The Trace summary (FR-10)', () => {
  const SUMMARY: TraceSummary = {
    hopCount: { total: 4, responding: 2, silent: 1, internal: 1, placed: 0 },
    destinationReached: true,
    totalRttMs: 3.6,
  };

  it('shows the Hop counts, that the Destination was reached, and the total RTT to destination', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({ hops: HOPS, summary: SUMMARY }));

    const summary = region('Summary');
    expect(within(summary).getByText('4 Hops: 2 responding, 1 silent, 1 internal')).toBeTruthy();
    expect(within(summary).getByText('Destination reached')).toBeTruthy();
    expect(within(summary).getByText('Total RTT to destination: 3.6 ms')).toBeTruthy();
  });

  it("shows the Destination's network and approximate location", async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    const destination = {
      ip: '93.184.215.14',
      network: { asn: 15133, organisation: 'Edgecast Inc.' },
      location: { city: 'Los Angeles', country: 'US', point: { lat: 34.05, lng: -118.24 }, accuracyRadiusKm: 20 },
      anycast: false,
    };
    send(view, stream, 'completed', readyTrace({ hops: HOPS, summary: SUMMARY, destination }));

    const summary = region('Summary');
    expect(within(summary).getByText('Destination network: AS15133 Edgecast Inc.')).toBeTruthy();
    expect(within(summary).getByText('Destination location: Los Angeles, US (approximate)')).toBeTruthy();
  });

  it('labels an anycast Destination as served from many locations, with no city (#41)', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    const destination = {
      ip: '93.184.215.14',
      network: { asn: 13335, organisation: 'Cloudflare, Inc.' },
      location: { city: 'Delhi', country: 'IN', point: { lat: 28.65, lng: 77.23 }, accuracyRadiusKm: 20 },
      anycast: true,
    };
    send(view, stream, 'completed', readyTrace({ hops: HOPS, summary: SUMMARY, destination }));

    const summary = region('Summary');
    expect(within(summary).getByText('Destination location: Anycast: served from many locations')).toBeTruthy();
    expect(summary.textContent).not.toContain('Delhi');
  });

  it('does not label the total RTT "to destination" when the Destination was not reached', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({ hops: HOPS, summary: { ...SUMMARY, destinationReached: false } }));

    const summary = region('Summary');
    expect(within(summary).getByText('Destination not reached')).toBeTruthy();
    expect(within(summary).getByText('Total RTT at the last responding Hop: 3.6 ms')).toBeTruthy();
    expect(summary.textContent).not.toContain('to destination');
  });

  it('is not shown before the Trace is ready', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'hop', HOPS[0]);

    expect(queryRegion('Summary')).toBeNull();
  });
});

describe("The Trace summary's numbers count up once (FR-45, #76)", () => {
  const SUMMARY: TraceSummary = {
    hopCount: { total: 4, responding: 2, silent: 1, internal: 1, placed: 0 },
    destinationReached: true,
    totalRttMs: 3.6,
  };

  /** The lines that are drawn counting up: hidden from assistive technology, which reads the measured line. */
  const counting = (summary: HTMLElement) => summary.querySelectorAll('[aria-hidden="true"]');

  afterEach(() => {
    vi.useRealTimers();
  });

  async function readySummary({ reducedMotion = false } = {}) {
    const view = await renderApp({ reducedMotion });
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({ hops: HOPS, summary: SUMMARY }));
    return view;
  }

  it('counts the Hop total and the total RTT up as the summary arrives, while assistive technology reads the measured lines', async () => {
    await readySummary();

    const summary = region('Summary');
    expect(counting(summary)).toHaveLength(2);
    expect(within(summary).getByText('4 Hops: 2 responding, 1 silent, 1 internal')).toBeTruthy();
    expect(within(summary).getByText('Total RTT to destination: 3.6 ms')).toBeTruthy();
  });

  it('settles into the plain measured lines, and never counts again when the Viewer comes back to the Trace tab', async () => {
    vi.useFakeTimers();
    const view = await readySummary();

    vi.advanceTimersByTime(2000);
    view.detectChanges();
    expect(counting(region('Summary'))).toHaveLength(0);

    openTab(/^Hops/);
    const summary = region('Summary');
    expect(counting(summary)).toHaveLength(0);
    expect(within(summary).getByText('Total RTT to destination: 3.6 ms')).toBeTruthy();
  });

  it('does not count again when the Viewer leaves the Trace tab while it counts', async () => {
    await readySummary();
    openTab(/^Hops/);

    expect(counting(region('Summary'))).toHaveLength(0);
  });

  it('shows the numbers at once when the Viewer prefers reduced motion', async () => {
    await readySummary({ reducedMotion: true });

    const summary = region('Summary');
    expect(counting(summary)).toHaveLength(0);
    expect(within(summary).getByText('4 Hops: 2 responding, 1 silent, 1 internal')).toBeTruthy();
    expect(within(summary).getByText('Total RTT to destination: 3.6 ms')).toBeTruthy();
  });
});

describe('The HTTP Check panel (FR-10, #20)', () => {
  const CHECK: HttpCheck = {
    outcome: 'ok',
    statusCode: 301,
    redirectLocation: 'https://www.example.com/',
    timings: { totalMs: 41, dnsMs: null, tcpMs: 4, tlsMs: 12, firstByteMs: 21, downloadMs: null },
    protocol: 'HTTP/2',
  };

  it('fills in when the httpCheck event arrives: status, protocol, redirect and timings', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'enriching', at: AT });
    expect(queryRegion('HTTP Check')).toBeNull();
    send(view, stream, 'httpCheck', CHECK);

    const panel = region('HTTP Check');
    expect(within(panel).getByText('HTTP 301 over HTTP/2')).toBeTruthy();
    expect(within(panel).getByText('Redirects to https://www.example.com/ (not followed)')).toBeTruthy();
    expect(within(panel).getByText('Total')).toBeTruthy();
    expect(within(panel).getByText('41 ms')).toBeTruthy();
    expect(within(panel).getByText('TLS handshake')).toBeTruthy();
    expect(within(panel).queryByText('DNS')).toBeNull();
    expect(within(panel).queryByRole('link')).toBeNull();
  });

  it('keeps the HTTP Check of the completed Trace and clears it for the next submission', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({ httpCheck: CHECK }));
    expect(region('HTTP Check')).toBeTruthy();

    await submit(view, 'https://example.org/');
    expect(queryRegion('HTTP Check')).toBeNull();
  });
});

const ORIGIN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Ashburn, US (AS14618)',
  network: { asn: 14618, organisation: 'Amazon.com, Inc.' },
  location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
};
const PLACED: Hop = {
  index: 3,
  kind: 'responding',
  enriched: true,
  ip: '52.93.28.155',
  hostname: null,
  rtt: { minMs: 1.8, avgMs: 2.1, maxMs: 2.6, samples: 3 },
  lossPercent: 0,
  network: { asn: null, organisation: null },
  location: { city: 'Washington', country: 'US', point: { lat: 38.9, lng: -77.04 }, accuracyRadiusKm: 20 },
  placement: { placed: true, source: 'geolite2' },
};

describe('The Route on the globe (FR-15, FR-27)', () => {
  it('shows the globe, labelled approximate, when the browser has WebGL', async () => {
    await renderApp({ webGl: true });

    expect(within(screen.getByRole('region', { name: 'Route map' })).getByText('Locations are approximate.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Route' })).toBeNull();
  });

  it('without WebGL, lists the Route as text from the Origin, with the Hops not shown, beside the hop list', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'origin', ORIGIN);
    send(view, stream, 'hop', { index: 1, kind: 'silent', enriched: false, lossPercent: 100 });
    send(view, stream, 'hop', { index: 2, kind: 'silent', enriched: false, lossPercent: 100 });
    send(view, stream, 'hop', PLACED);

    const route = screen.getByRole('region', { name: 'Route' });
    expect(within(route).getAllByRole('listitem').map((item) => item.textContent.trim())).toEqual([
      'Origin: Ashburn, US (approximate)',
      '2 hops not shown (silent)',
      'Hop 3: Washington, US (approximate)',
    ]);
    expect(within(region('Hops')).getAllByRole('row')).toHaveLength(1 + 3);
  });

  it('takes the Origin from the completed Trace too, and forgets it on a new submission', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({ origin: ORIGIN, hops: [PLACED] }));
    const route = () => screen.getByRole('region', { name: 'Route' });
    expect(route().textContent).toContain('Origin: Ashburn, US (approximate)');

    await submit(view);
    expect(route().textContent).not.toContain('Origin');
  });
});

describe('Replaying the Route (FR-19 to FR-23, FR-27)', () => {
  const replay = () => screen.queryByRole('region', { name: 'Replay' });

  /** Traces a Route from the Origin to one Placed Hop, up to `ready` unless told to stop sooner. */
  async function tracedRoute(view: Awaited<ReturnType<typeof renderApp>>, { ready = true, hops = [PLACED] } = {}) {
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'origin', ORIGIN);
    for (const hop of hops) send(view, stream, 'hop', hop);
    send(view, stream, 'phase', { phase: 'enriching', at: AT });
    if (ready) {
      send(view, stream, 'phase', { phase: 'ready', at: AT });
      send(view, stream, 'completed', readyTrace({ origin: ORIGIN, hops }));
    }
    return stream;
  }

  it('starts playing once the Trace is ready, labelled a replay of measured round-trip times', async () => {
    const view = await renderApp({ webGl: true });
    await tracedRoute(view);

    const controls = replay();
    expect(controls?.textContent).toContain('A replay of measured round-trip times, not live packets.');
    expect(within(controls as HTMLElement).getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('does not start while the Trace is tracing or enriching', async () => {
    const view = await renderApp({ webGl: true });
    await tracedRoute(view, { ready: false });

    expect(replay()).toBeNull();
  });

  it('starts paused when reduced motion is preferred (FR-23)', async () => {
    const view = await renderApp({ webGl: true, reducedMotion: true });
    await tracedRoute(view);

    expect(within(replay() as HTMLElement).getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('pauses and plays again from its controls', async () => {
    const view = await renderApp({ webGl: true });
    await tracedRoute(view);

    within(replay() as HTMLElement).getByRole('button', { name: 'Pause' }).click();
    view.detectChanges();

    expect(within(replay() as HTMLElement).getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('stops when a new Trace starts', async () => {
    const view = await renderApp({ webGl: true });
    await tracedRoute(view);

    await submit(view);

    expect(replay()).toBeNull();
  });

  it('has nothing to replay with fewer than two markers on the globe', async () => {
    const view = await renderApp({ webGl: true });
    await tracedRoute(view, { hops: [{ index: 1, kind: 'silent', enriched: false, lossPercent: 100 }] });

    expect(replay()).toBeNull();
  });

  it('is hidden without WebGL (FR-27)', async () => {
    const view = await renderApp({ webGl: false });
    await tracedRoute(view);

    expect(replay()).toBeNull();
  });

  it('is hidden when the globe could not be loaded', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await renderApp({ webGl: true, globe: () => Promise.reject(new Error('chunk failed')) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await tracedRoute(view);

    expect(replay()).toBeNull();
    quiet.mockRestore();
  });
});

describe('Inspecting a Hop (FR-14, FR-17)', () => {
  const UNPLACED: Hop = {
    index: 2,
    kind: 'responding',
    enriched: true,
    ip: '52.93.28.155',
    hostname: null,
    rtt: { minMs: 1.8, avgMs: 2.1, maxMs: 2.6, samples: 3 },
    lossPercent: 0,
    network: { asn: 16509, organisation: 'Amazon.com, Inc.' },
    location: { city: null, country: 'US', point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'country-only' },
  };

  async function tracedRoute(webGl: boolean) {
    const view = await renderApp({ webGl });
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'hop', { index: 1, kind: 'silent', enriched: false, lossPercent: 100 });
    send(view, stream, 'hop', UNPLACED);
    return view;
  }

  const hopButton = (name: string) =>
    within(region('Hops')).getByRole('button', { name });
  /** Whether a popup is at its chip in the Hop strip (#72), rather than on the globe or in the hop list. */
  const atChip = (dialog: HTMLElement) => dialog.closest('app-hop-strip') !== null && !region('Hops').contains(dialog);

  it('opens an Unplaced Hop at its chip in the Hop strip, never on the globe, saying why it is not there (#72)', async () => {
    const view = await tracedRoute(true);

    hopButton('Hop 2').click();
    view.detectChanges();

    const dialog = screen.getByRole('dialog', { name: 'Hop 2' });
    expect(dialog.textContent).toContain('1.8 / 2.1 / 2.6 ms');
    expect(dialog.textContent).toContain('Not placed: country only');
    expect(dialog.closest('.globe-view')).toBeNull();
    expect(atChip(dialog)).toBe(true);
  });

  it("opens a Placed Hop's popup on the globe, at its marker", async () => {
    const view = await tracedRoute(true);
    const stream = FakeEventSource.instances.at(-1);
    if (!stream) throw new Error('no event stream');
    send(view, stream, 'origin', ORIGIN);
    send(view, stream, 'hop', PLACED);

    hopButton('Hop 3').click();
    view.detectChanges();

    // globe.gl never loads here, so the popup waits, hidden, for the anchor at its marker.
    const dialog = screen.getByRole('dialog', { name: 'Hop 3', hidden: true });
    expect(dialog.closest('.globe-view')).not.toBeNull();
    expect(within(region('Hops')).queryByRole('dialog')).toBeNull();
  });

  it('keeps one popup open: picking another Hop switches to it', async () => {
    const view = await tracedRoute(true);

    hopButton('Hop 2').click();
    view.detectChanges();
    hopButton('Hop 1').click();
    view.detectChanges();

    expect(screen.getAllByRole('dialog').map((dialog) => dialog.getAttribute('aria-label'))).toEqual(['Hop 1']);
    expect(screen.getByRole('dialog').textContent).toContain('Silent: did not answer');
  });

  it('closes the popup on Escape and keeps focus on the Hop button (NFR-4)', async () => {
    const view = await tracedRoute(true);
    const button = hopButton('Hop 2');
    button.focus();
    button.click();
    view.detectChanges();

    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    view.detectChanges();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes the popup on a click outside it and outside the list', async () => {
    const view = await tracedRoute(true);
    hopButton('Hop 2').click();
    view.detectChanges();

    screen.getByRole('heading', { name: 'Hops' }).click();
    view.detectChanges();
    expect(screen.getByRole('dialog')).toBeTruthy();

    document.body.click();
    view.detectChanges();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens every popup at its chip when the globe could not be loaded (FR-27, #72)', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await renderApp({ webGl: true, globe: () => Promise.reject(new Error('chunk failed')) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'origin', ORIGIN);
    send(view, stream, 'hop', PLACED);

    hopButton('Hop 3').click();
    view.detectChanges();

    const dialog = screen.getByRole('dialog', { name: 'Hop 3' });
    expect(dialog.closest('.globe-view')).toBeNull();
    expect(atChip(dialog)).toBe(true);
    quiet.mockRestore();
  });

  it('forgets the selected and the highlighted Hop when a new Trace starts', async () => {
    const view = await tracedRoute(true);
    hopButton('Hop 2').click();
    hopButton('Hop 1').closest('tr')?.dispatchEvent(new MouseEvent('mouseenter'));
    const first = FakeEventSource.instances.at(-1);
    if (!first) throw new Error('no event stream');
    send(view, first, 'phase', { phase: 'ready', at: AT });
    send(view, first, 'completed', readyTrace({ hops: [{ index: 1, kind: 'silent', enriched: false, lossPercent: 100 }, UNPLACED] }));
    expect(screen.getByRole('dialog', { name: 'Hop 2' })).toBeTruthy();

    const stream = await submit(view, 'https://example.com/', { byEnter: true });
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'hop', { index: 1, kind: 'silent', enriched: false, lossPercent: 100 });
    send(view, stream, 'hop', UNPLACED);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hopButton('Hop 1').closest('tr')?.classList).not.toContain('highlighted');
  });

  it('forgets the selected and the highlighted Hop when "Try again" starts a new Trace', async () => {
    const view = await tracedRoute(true);
    hopButton('Hop 2').click();
    hopButton('Hop 1').closest('tr')?.dispatchEvent(new MouseEvent('mouseenter'));
    const first = FakeEventSource.instances.at(-1);
    if (!first) throw new Error('no event stream');
    send(view, first, 'failed', { code: 'DNS_FAILURE', message: 'server message', at: AT });
    expect(screen.getByRole('dialog', { name: 'Hop 2' })).toBeTruthy();

    // Not bubbling, so the popup's close-on-click-outside can't be what closes it.
    screen.getByRole('button', { name: 'Try again' }).dispatchEvent(new MouseEvent('click', { bubbles: false }));
    view.http.expectOne(`${API}/api/v1/traces`).flush({
      traceId: TRACE_ID,
      phase: 'resolving',
      links: { self: `/api/v1/traces/${TRACE_ID}`, events: `/api/v1/traces/${TRACE_ID}/events` },
    });
    view.detectChanges();
    const stream = FakeEventSource.instances.at(-1);
    if (!stream) throw new Error('no event stream');
    send(view, stream, 'phase', { phase: 'tracing', at: AT });
    send(view, stream, 'hop', { index: 1, kind: 'silent', enriched: false, lossPercent: 100 });
    send(view, stream, 'hop', UNPLACED);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hopButton('Hop 1').closest('tr')?.classList).not.toContain('highlighted');
  });

  describe('the globe stays in view, so a pick never scrolls the page (#43, #69, #73)', () => {
    /**
     * Stands in for globe.gl, which needs WebGL: it puts the HTML elements it is given (the markers)
     * in its container, where the Viewer can click them.
     */
    /** Where globe.gl would report a click on a polygon: the land or a shaded country. */
    let clickPolygon: (polygon: object, event: MouseEvent, at: { lat: number; lng: number }) => void = () => undefined;
    /** The polygons last given to the globe. */
    let polygons: object[] = [];

    function fakeGlobeLibrary(countries: CountryShape[] = []): GlobeLibrary {
      function Globe(container: HTMLElement): object {
        let toElement: (datum: object) => HTMLElement = () => document.createElement('span');
        const globe: object = new Proxy(
          {},
          {
            get: (_target, method) => {
              if (typeof method !== 'string' || method === 'then') return undefined;
              return (...args: unknown[]) => {
                const [arg] = args;
                if (method === 'htmlElement' && typeof arg === 'function') toElement = arg as typeof toElement;
                if (method === 'htmlElementsData' && Array.isArray(arg)) container.replaceChildren(...arg.map(toElement));
                if (method === 'onPolygonClick' && typeof arg === 'function') clickPolygon = arg as typeof clickPolygon;
                if (method === 'polygonsData' && Array.isArray(arg)) polygons = arg as object[];
                if (method === 'pointOfView' && args.length === 0) return { lat: 0, lng: 0, altitude: 2 };
                if (method === 'globeMaterial' && args.length === 0) return { color: { set: () => undefined }, specular: { set: () => undefined } };
                return globe;
              };
            },
          },
        );
        return globe;
      }
      return { Globe: Globe as unknown as GlobeLibrary['Globe'], land: [], countries: () => Promise.resolve(countries) };
    }

    /** Spies on the test setup's stub: jsdom has no scrollIntoView. */
    const scrolled = () => vi.spyOn(Element.prototype, 'scrollIntoView');
    const globeView = () => document.querySelector('app-globe-view');
    const globeScrolls = () => scrolled().mock.contexts.filter((element) => element === globeView()).length;

    async function placedRoute(countries: CountryShape[] = []) {
      const view = await renderApp({ webGl: true, globe: () => Promise.resolve(fakeGlobeLibrary(countries)) });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const stream = await submit(view);
      send(view, stream, 'phase', { phase: 'tracing', at: AT });
      send(view, stream, 'origin', ORIGIN);
      send(view, stream, 'hop', { index: 1, kind: 'silent', enriched: false, lossPercent: 100 });
      send(view, stream, 'hop', UNPLACED);
      send(view, stream, 'hop', PLACED);
      // The country shapes load once a country-only Hop arrives.
      await new Promise((resolve) => setTimeout(resolve, 0));
      view.detectChanges();
      return view;
    }

    /** The United States, where Hop 2 is located only to its country (#45). */
    const UNITED_STATES: CountryShape = {
      country: CountryCode.parse('US'),
      interiorPoint: { lat: 39.5, lng: -98.5 },
      geometry: { type: 'Polygon', coordinates: [] },
    };

    it("opens the popup of a country-only Hop picked in the hop list at its shaded country, the globe already in view (#45)", async () => {
      const view = await placedRoute([UNITED_STATES]);

      hopButton('Hop 2').click();
      view.detectChanges();

      expect(screen.getByRole('dialog', { name: 'Hop 2' }).closest('.globe-view')).not.toBeNull();
      expect(globeScrolls()).toBe(0);
    });

    it("opens a Hop's popup on the globe when it is picked from its shaded country's list (#45)", async () => {
      const view = await placedRoute([UNITED_STATES]);
      const [unitedStates] = polygons;
      if (unitedStates === undefined) throw new Error('No shaded country');

      clickPolygon(unitedStates, new MouseEvent('click'), { lat: 40, lng: -100 });
      view.detectChanges();
      screen.getByRole('button', { name: 'Hop 2: 52.93.28.155' }).click();
      view.detectChanges();

      expect(screen.getByRole('dialog', { name: 'Hop 2' }).closest('.globe-view')).not.toBeNull();
      expect(screen.queryByRole('dialog', { name: /somewhere in United States/ })).toBeNull();
      expect(globeScrolls()).toBe(0);
    });

    it('opens the popup of a Placed Hop picked from the hop list on the globe, on each pick, without scrolling, leaving focus on its button', async () => {
      const view = await placedRoute();
      const button = hopButton('Hop 3');
      button.focus();

      button.click();
      view.detectChanges();

      expect(globeScrolls()).toBe(0);
      expect(screen.getByRole('dialog', { name: 'Hop 3' }).closest('.globe-view')).not.toBeNull();
      expect(document.activeElement).toBe(button);

      button.click();
      view.detectChanges();
      expect(globeScrolls()).toBe(0);
    });

    it('does not scroll the page when a marker on the globe is clicked', async () => {
      const view = await placedRoute();
      const marker = screen.getByRole('button', { name: 'Hop 3: Washington, US (approximate)' });

      marker.click();
      view.detectChanges();

      expect(screen.getByRole('dialog', { name: 'Hop 3' }).closest('.globe-view')).not.toBeNull();
      expect(globeScrolls()).toBe(0);
    });

    it('leaves the globe where it is for a Hop with no marker, whose popup opens at its chip (#72)', async () => {
      const view = await placedRoute();

      hopButton('Hop 2').click();
      view.detectChanges();

      expect(atChip(screen.getByRole('dialog', { name: 'Hop 2' }))).toBe(true);
      expect(globeScrolls()).toBe(0);
    });
  });

  it('without WebGL, opens the popup at its chip (#72)', async () => {
    const view = await tracedRoute(false);

    hopButton('Hop 2').click();
    view.detectChanges();

    const dialog = screen.getByRole('dialog', { name: 'Hop 2' });
    expect(atChip(dialog)).toBe(true);
    expect(dialog.textContent).toContain('Not placed: country only');
  });
});
