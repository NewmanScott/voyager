import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { render, screen, within } from '@testing-library/angular';
import type { DnsResult, Trace } from '@voyager/contracts';
import { App } from '../app';
import { EVENT_SOURCE_FACTORY, type EventSourceLike } from '../core/trace-stream';
import { HEALTH_RETRY_DELAY_MS } from '../core/health-warmup';
import { RUNTIME_CONFIG } from '../core/runtime-config';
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
    destination: {
      ip: '93.184.215.14',
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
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

async function renderApp() {
  FakeEventSource.instances.length = 0;
  const view = await render(App, {
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: RUNTIME_CONFIG, useValue: { apiBaseUrl: API } },
      { provide: HEALTH_RETRY_DELAY_MS, useValue: 0 },
      { provide: EVENT_SOURCE_FACTORY, useValue: (url: string) => new FakeEventSource(url) },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  http.expectOne(`${API}/api/v1/health`).flush({ status: 'ok', version: 'abc1234' });
  view.detectChanges();
  return { ...view, http };
}

/** Types `url` into the form and submits it. */
function typeUrl(url: string) {
  const input = screen.getByLabelText('Website URL');
  (input as HTMLInputElement).value = url;
  input.dispatchEvent(new Event('input'));
  screen.getByRole('button', { name: 'Trace route' }).click();
}

/** Submits `url` and answers the POST with 202; returns the opened event stream. */
async function submit(view: Awaited<ReturnType<typeof renderApp>>, url = 'https://example.com/') {
  typeUrl(url);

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

    const panel = screen.getByRole('region', { name: 'DNS' });
    expect(within(panel).getByText('Resolved by Voyager API (us-east)')).toBeTruthy();
    expect(within(panel).getByText('example.edgesuite.net')).toBeTruthy();
    expect(within(panel).getByText('2606:2800:21f:cb07:6820:80da:af6b:8b2c')).toBeTruthy();
    expect(within(panel).getAllByRole('row')).toHaveLength(1 + DNS.records.length);

    // The traced IP is known from the dns event, before the Trace completes.
    const tracedEarly = within(panel).getByText('93.184.215.14').closest('tr');
    expect(tracedEarly?.textContent).toContain('Traced');

    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace());

    const traced = within(panel).getByText('93.184.215.14').closest('tr');
    expect(traced?.textContent).toContain('Traced');
    expect(within(panel).getByText('93.184.215.15').closest('tr')?.textContent).not.toContain('Traced');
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
    const destination = screen.getByRole('region', { name: 'Destination' });
    expect(within(destination).getByText('1.1.1.1')).toBeTruthy();
    expect(destination.textContent).toMatch(/you typed an IP address, so there was no DNS lookup/i);
    expect(screen.queryByRole('region', { name: 'DNS' })).toBeNull();

    send(view, stream, 'phase', { phase: 'ready', at: AT });
    send(view, stream, 'completed', readyTrace({
      target: { url: 'http://1.1.1.1/', hostname: '1.1.1.1', scheme: 'http' },
      dns: null,
      destination: {
        ip: '1.1.1.1',
        network: { asn: null, organisation: null },
        location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      },
    }));
    expect(phaseAnnouncement().textContent).toContain('Ready');
    expect(within(screen.getByRole('region', { name: 'Destination' })).getByText('1.1.1.1')).toBeTruthy();
  });

  it('shows the Destination IP picked by DNS once the dns event arrives', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'phase', { phase: 'resolving', at: AT });
    expect(screen.queryByRole('region', { name: 'Destination' })).toBeNull();

    send(view, stream, 'dns', DNS);
    const destination = screen.getByRole('region', { name: 'Destination' });
    expect(within(destination).getByText('93.184.215.14')).toBeTruthy();
    expect(destination.textContent).toMatch(/picked from DNS/i);
  });

  it('cancels a pending submission when a new one starts, so its late answer is ignored', async () => {
    const view = await renderApp();
    const store = TestBed.inject(TraceStore);
    store.submit('https://first.example/');
    store.submit('https://second.example/');

    const [first, second] = view.http.match(`${API}/api/v1/traces`);
    expect(first?.request.body).toEqual({ url: 'https://first.example/' });
    expect(first?.cancelled).toBe(true);
    expect(second?.cancelled).toBe(false);
  });

  it('rejects an event that does not match the contracts and stops listening', async () => {
    const view = await renderApp();
    const stream = await submit(view);
    send(view, stream, 'dns', { resolver: 'Voyager API', records: 'lots' });

    expect(screen.queryByRole('region', { name: 'DNS' })).toBeNull();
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
