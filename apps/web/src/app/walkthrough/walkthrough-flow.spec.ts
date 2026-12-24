import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { render, screen, within } from '@testing-library/angular';
import type { DelegationPath, DnsResult, Hop, HttpCheck, Origin, Trace } from '@voyager/contracts';
import { App } from '../app';
import { HEALTH_RETRY_DELAY_MS } from '../core/health-warmup';
import { RUNTIME_CONFIG } from '../core/runtime-config';
import { EVENT_SOURCE_FACTORY, type EventSourceLike } from '../core/trace-stream';
import { GLOBE_LIBRARY } from '../globe/globe-view';
import { PREFERS_REDUCED_MOTION } from '../core/reduced-motion';
import { ANIMATION_FRAMES } from '../globe/replay-player';
import { WEBGL_AVAILABLE } from '../globe/webgl';

const API = 'https://api.test';
const TRACE_ID = '6f1c2c1e-8a8c-4a4b-9b1a-0d0c1b2a3f4e';
const AT = '2026-12-13T10:00:00.000Z';

/** Stands in for the browser's EventSource, which jsdom lacks (as in trace-flow.spec.ts). */
class FakeEventSource implements EventSourceLike {
  static readonly instances: FakeEventSource[] = [];
  readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();
  onerror: (() => void) | null = null;
  readyState = 1;

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.readyState = 2;
  }

  emit(type: string, data: unknown): void {
    const event = new MessageEvent<string>(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const DNS: DnsResult = {
  resolver: 'Voyager API (us-east)',
  destinationIp: '93.184.215.14',
  durationMs: 14,
  records: [{ type: 'A', value: '93.184.215.14', ttl: 300 }],
};
/** As the API sends a reply it could not place: no location. */
const UNPLACED = {
  location: { city: null, country: null, point: null, accuracyRadiusKm: null },
  placement: { placed: false as const, reason: 'no-location' as const },
};
/** The Delegation Path for example.com, as recorded (reachable.json). */
const DELEGATION_PATH: DelegationPath = {
  referrals: [
    { zone: '.', server: 'l.root-servers.net', ip: '199.7.83.42', timeMs: 0, ...UNPLACED },
    { zone: 'com.', server: 'd.gtld-servers.net', ip: '192.31.80.30', timeMs: 11, ...UNPLACED },
  ],
  answer: { zone: 'example.com.', server: 'elliott.ns.cloudflare.com', ip: '162.159.44.228', timeMs: 3, alias: null, ...UNPLACED },
};
const ORIGIN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Ashburn, US (AS14618)',
  network: { asn: 14618, organisation: 'Amazon.com, Inc.' },
  location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
};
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
    index: 4, kind: 'responding', enriched: false, ip: '93.184.215.14', hostname: null, rtt: RTT(3.6),
    lossPercent: 0, network: NO_NETWORK, location: NO_LOCATION, placement: { placed: false, reason: 'pending' },
  },
];
/** The Destination Hop, placed in Washington, so it has a marker on the globe. */
const PLACED_DESTINATION: Hop = {
  index: 4, kind: 'responding', enriched: true, ip: '93.184.215.14', hostname: null, rtt: RTT(3.6),
  lossPercent: 0, network: NO_NETWORK,
  location: { city: 'Washington', country: 'US', point: { lat: 38.9, lng: -77.04 }, accuracyRadiusKm: 20 },
  placement: { placed: true, source: 'geolite2' },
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
    destination: { ip: '93.184.215.14', network: NO_NETWORK, location: NO_LOCATION, anycast: false },
    origin: ORIGIN,
    hops: HOPS,
    httpCheck: null,
    summary: {
      hopCount: { total: 4, responding: 2, silent: 1, internal: 1, placed: 0 },
      destinationReached: true,
      totalRttMs: 3.6,
    },
    warnings: [],
    failure: null,
    ...overrides,
  };
}

/** Renders the page. Without WebGL by default, as jsdom has none (FR-27). */
async function renderApp({ webGl = false, reducedMotion = false }: { webGl?: boolean; reducedMotion?: boolean } = {}) {
  FakeEventSource.instances.length = 0;
  const view = await render(App, {
    providers: [
      { provide: WEBGL_AVAILABLE, useValue: webGl },
      { provide: GLOBE_LIBRARY, useValue: () => new Promise<never>(() => undefined) },
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: RUNTIME_CONFIG, useValue: { apiBaseUrl: API } },
      { provide: HEALTH_RETRY_DELAY_MS, useValue: 0 },
      { provide: EVENT_SOURCE_FACTORY, useValue: (url: string) => new FakeEventSource(url) },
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

  /** Submits `url`, answers the POST with 202, and returns a sender for the Trace's events. */
  const submit = (url = 'https://example.com/') => {
    const input = screen.getByLabelText('Website URL');
    (input as HTMLInputElement).value = url;
    screen.getByRole('button', { name: 'Trace route' }).click();
    http.expectOne(`${API}/api/v1/traces`).flush({
      traceId: TRACE_ID,
      phase: 'resolving',
      links: { self: `/api/v1/traces/${TRACE_ID}`, events: `/api/v1/traces/${TRACE_ID}/events` },
    });
    view.detectChanges();
    const stream = FakeEventSource.instances.at(-1);
    if (!stream) throw new Error('no event stream was opened');
    return (type: string, data: unknown) => {
      stream.emit(type, data);
      view.detectChanges();
    };
  };
  const click = (element: HTMLElement) => {
    element.click();
    view.detectChanges();
  };
  return { ...view, http, submit, click };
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

/** The entry point, on the Walkthrough tab (#69). */
const queryEntryPoint = () => {
  openTab('Walkthrough');
  return screen.queryByRole('button', { name: 'Walk through this Trace' });
};
const entryPoint = () => {
  openTab('Walkthrough');
  return screen.getByRole('button', { name: 'Walk through this Trace' });
};
const panel = () => region('Walkthrough');
const rail = () => within(panel()).getByRole('navigation', { name: 'Lessons' });
const railButton = (name: string) => within(rail()).getByRole('button', { name: new RegExp(`^${name}`) });
const lessonHeading = () => within(panel()).getByRole('heading', { level: 3 });
/** A chip of the Hop strip, on the stage (#70). */
const stripChip = (name: RegExp) => within(screen.getByRole('list', { name: 'The Route, Hop by Hop' })).getByRole('button', { name });
/** Whether a popup is at its chip in the Hop strip (#72), rather than on the globe or in a tab. */
const atChip = (dialog: HTMLElement) => dialog.closest('app-hop-strip') !== null && dialog.closest('[role="tabpanel"]') === null;
/** Spies on the test setup's stub: jsdom has no scrollIntoView. */
const scrolled = () => vi.spyOn(Element.prototype, 'scrollIntoView');
/** Puts every element far below the fold: jsdom lays nothing out, so all sit at 0 otherwise. */
const belowTheFold = () =>
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 5000, 100, 20));

describe('Opening the Walkthrough (#60)', () => {
  it('offers "Walk through this Trace" once the API accepts the Target, and never opens it by itself', async () => {
    const { submit } = await renderApp();
    expect(queryEntryPoint()).toBeNull();

    const send = submit();
    expect(queryEntryPoint()).not.toBeNull();

    send('phase', { phase: 'tracing', at: AT });
    send('hop', HOPS[0]);
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    expect(queryRegion('Walkthrough')).toBeNull();
    expect(queryEntryPoint()).not.toBeNull();
  });

  it('says in one line what a Walkthrough is, as the entry point\'s description', async () => {
    const { submit } = await renderApp();
    submit();

    const lead = document.getElementById(entryPoint().getAttribute('aria-describedby') ?? '');
    expect(lead?.textContent.trim()).toBe('A Walkthrough explains this Trace Lesson by Lesson, with its own measured numbers.');
  });

  it('opens at the first ready Lesson, under the entry point, with focus on its heading', async () => {
    const { submit, click } = await renderApp();
    submit();

    click(entryPoint());

    expect(queryEntryPoint()).toBeNull();
    expect(lessonHeading().textContent).toBe('What the URL asks for');
    expect(document.activeElement).toBe(lessonHeading());
    expect(within(panel()).getByText('example.com')).toBeTruthy();
  });
});

describe('The rail of Lessons (#60)', () => {
  it('lists the Lessons in order, marks the current one, and dims a waiting one with its reason, not selectable', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    click(entryPoint());

    const buttons = within(rail()).getAllByRole('button');
    expect(buttons.map((button) => button.textContent.trim().replace(/\s+/g, ' '))).toEqual([
      'URL',
      'DNS waiting for the DNS lookup',
      'Path waiting for the Route',
      'Round trips waiting for locations',
      'Silent hops waiting for the Route',
      'Networks waiting for network names',
      'HTTP waiting for the HTTP Check',
      'Limits waiting for the Trace to finish',
    ]);
    expect(railButton('URL').getAttribute('aria-current')).toBe('step');
    expect(railButton('Path').getAttribute('aria-disabled')).toBe('true');
    // Titled on screen, not only for assistive technology (FR-31).
    expect(document.getElementById(rail().getAttribute('aria-labelledby') ?? '')?.textContent.trim()).toBe('Lessons');

    click(railButton('Path'));
    expect(lessonHeading().textContent).toBe('What the URL asks for');
    expect(within(panel()).getByRole('button', { name: /^Next/ })).toHaveProperty('disabled', true);
  });

  it('lets the Viewer jump to a ready Lesson, moving focus to its heading', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    click(entryPoint());
    send('hop', HOPS[0]);

    click(railButton('Path'));

    expect(lessonHeading().textContent).toBe('How traceroute finds the path');
    expect(document.activeElement).toBe(lessonHeading());
    expect(railButton('Path').getAttribute('aria-current')).toBe('step');
    expect(railButton('URL').hasAttribute('aria-current')).toBe(false);
  });
});

describe('Moving through the Walkthrough (#60)', () => {
  it('moves with Next and Back, and the Path Lesson fills in as Hops arrive', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    send('dns', DNS);
    send('origin', ORIGIN);
    send('hop', HOPS[0]);
    click(entryPoint());

    click(within(panel()).getByRole('button', { name: 'Next: DNS' }));
    click(within(panel()).getByRole('button', { name: 'Next: Path' }));
    expect(lessonHeading().textContent).toBe('How traceroute finds the path');
    expect(document.activeElement).toBe(lessonHeading());
    expect(panel().textContent).toContain('Measured by the Probe: Globalping probe, Ashburn, US (AS14618)');
    expect(panel().textContent).toContain('So far the Probe has found 1 Hop on the way to 93.184.215.14.');

    send('hop', HOPS[1]);
    expect(panel().textContent).toContain('So far the Probe has found 2 Hops on the way to 93.184.215.14.');

    click(within(panel()).getByRole('button', { name: 'Back: DNS' }));
    click(within(panel()).getByRole('button', { name: 'Back: URL' }));
    expect(lessonHeading().textContent).toBe('What the URL asks for');
  });

  it('turns Next into Done on the last Lesson, which closes the Walkthrough', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    // Every Hop answered and none has a known network, so Limits follows Round trips, and is last.
    send('completed', readyTrace({ hops: [HOPS[1], HOPS[3]].filter((hop) => hop !== undefined) }));
    click(entryPoint());
    click(railButton('Path'));
    click(within(panel()).getByRole('button', { name: 'Next: Round trips' }));
    click(within(panel()).getByRole('button', { name: 'Next: Limits' }));

    click(within(panel()).getByRole('button', { name: 'Done' }));

    expect(queryRegion('Walkthrough')).toBeNull();
    expect(document.activeElement).toBe(entryPoint());
  });

  it('moves the focus to the heading of a Lesson out of view, bringing the panel into view first', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    click(entryPoint());
    const scrolls = scrolled();
    belowTheFold();

    click(within(panel()).getByRole('button', { name: 'Next: DNS' }));

    expect(scrolls).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
    expect(scrolls.mock.contexts).toContain(panel());
    expect(document.activeElement).toBe(lessonHeading());
  });

  it('keeps "how it works" closed until the Viewer opens it', async () => {
    const { submit, click } = await renderApp();
    submit();
    click(entryPoint());

    const details = panel().querySelector('details');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toContain('How it works');
  });

  it('closes back to the entry point, which takes the focus', async () => {
    const { submit, click } = await renderApp();
    submit();
    click(entryPoint());

    click(within(panel()).getByRole('button', { name: 'Close the Walkthrough' }));

    expect(queryRegion('Walkthrough')).toBeNull();
    expect(document.activeElement).toBe(entryPoint());
  });

  it('closes and resets when a new Trace starts', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    send('hop', HOPS[0]);
    click(entryPoint());
    click(railButton('Path'));
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());

    submit('https://example.org/');

    expect(queryRegion('Walkthrough')).toBeNull();
    click(entryPoint());
    expect(lessonHeading().textContent).toBe('What the URL asks for');
    expect(panel().textContent).toContain('example.org');
  });
});

describe('The Path Lesson focuses the Destination Hop (#60)', () => {
  it('without WebGL, opens the Destination Hop at its chip in the Hop strip, marking its row, without scrolling the page (#72)', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    click(entryPoint());
    const scrolls = scrolled();

    click(railButton('Path'));
    expect(document.activeElement).toBe(lessonHeading());

    // On the stage, beside the Lesson: no tab change is needed to see it (#72).
    const dialog = screen.getByRole('dialog', { name: 'Hop 4' });
    expect(atChip(dialog)).toBe(true);
    expect(scrolls.mock.contexts.some((element) => element instanceof Element && element.contains(dialog))).toBe(false);
    expect(within(region('Hops')).getByRole('button', { name: 'Hop 4' }).closest('li')?.classList).toContain('selected');
  });

  it('says a Destination Hop with no marker is not on the globe, and takes the focus to its chip only when asked (#72)', async () => {
    const { submit, click } = await renderApp({ webGl: true });
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    click(entryPoint());

    click(railButton('Path'));
    expect(panel().textContent).toContain('Hop 4 has no marker on the globe.');
    expect(atChip(screen.getByRole('dialog', { name: 'Hop 4' }))).toBe(true);
    expect(document.activeElement).toBe(lessonHeading());

    click(within(panel()).getByRole('button', { name: 'Show Hop 4 in the Hop strip' }));

    expect(document.activeElement).toBe(stripChip(/^Hop 4/));
    expect(stripChip(/^Hop 4/).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Walkthrough' }).getAttribute('aria-selected')).toBe('true');
  });

  it('offers the Hop strip link without WebGL too, opening the popup again if it was closed (#72)', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    click(entryPoint());
    click(railButton('Path'));
    expect(panel().textContent).not.toContain('no marker on the globe');

    click(within(panel()).getByRole('button', { name: 'Show Hop 4 in the Hop strip' }));

    expect(document.activeElement).toBe(stripChip(/^Hop 4/));
    expect(atChip(screen.getByRole('dialog', { name: 'Hop 4' }))).toBe(true);
  });

  it('with a globe, opens it at its marker, and leaves the Replay as it was', async () => {
    const { submit, click } = await renderApp({ webGl: true });
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ hops: [...HOPS.slice(0, 3), PLACED_DESTINATION] }));
    const replay = screen.getByRole('region', { name: 'Replay' });
    click(within(replay).getByRole('button', { name: 'Pause' }));
    click(entryPoint());

    click(railButton('Path'));

    // globe.gl never loads here, so the popup waits, hidden, for the anchor at its marker.
    const dialog = screen.getByRole('dialog', { name: 'Hop 4', hidden: true });
    expect(dialog.closest('.globe-view')).not.toBeNull();
    expect(within(replay).getByRole('button', { name: 'Play' })).toBeTruthy();
  });
});

describe('"Explain" on the Trace summary (#60)', () => {
  it('opens the Walkthrough at the Path Lesson, bringing the panel into view before focusing its heading', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    const scrolls = scrolled();
    belowTheFold();

    const explain = within(region('Summary')).getByRole('button', { name: 'Explain the Path' });
    expect(explain.textContent.trim()).toBe('Explain the Path');
    click(explain);

    expect(lessonHeading().textContent).toBe('How traceroute finds the path');
    expect(scrolls.mock.contexts).toContain(panel());
    expect(document.activeElement).toBe(lessonHeading());
  });

  it('brings the panel into view without motion when the Viewer prefers less', async () => {
    const { submit, click } = await renderApp({ reducedMotion: true });
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    const scrolls = scrolled();
    belowTheFold();

    click(within(region('Summary')).getByRole('button', { name: 'Explain the Path' }));

    expect(scrolls).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
  });

  it('is not offered when the Trace has no Path Lesson', async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ hops: [] }));

    const summary = region('Summary');
    expect(within(summary).queryByRole('button', { name: 'Explain the Path' })).toBeNull();
  });

  it("switches an open Hop's popup to the Destination Hop's", async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    const hops = region('Hops');
    click(within(hops).getByRole('button', { name: 'Hop 2' }));

    click(within(region('Summary')).getByRole('button', { name: 'Explain the Path' }));

    expect(screen.getAllByRole('dialog').map((dialog) => dialog.getAttribute('aria-label'))).toEqual(['Hop 4']);
  });
});

describe('No Walkthrough without an accepted Target (#60)', () => {
  it('offers none for a Target refused before its Trace starts', async () => {
    const { http, detectChanges } = await renderApp();
    const input = screen.getByLabelText('Website URL');
    (input as HTMLInputElement).value = 'http://10.0.0.1/';
    screen.getByRole('button', { name: 'Trace route' }).click();
    http.expectOne(`${API}/api/v1/traces`).flush(
      { type: 'about:blank', title: 'Blocked destination', status: 422, code: 'BLOCKED_DESTINATION', detail: 'private' },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    detectChanges();

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(queryEntryPoint()).toBeNull();
  });
});

describe('The DNS Lesson (#61)', () => {
  it('waits on the rail for the DNS lookup, then shows the records, the Destination marked, looked up by the Voyager server', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    click(entryPoint());
    expect(railButton('DNS').textContent.trim().replace(/\s+/g, ' ')).toBe('DNS waiting for the DNS lookup');
    expect(railButton('DNS').getAttribute('aria-disabled')).toBe('true');

    send('dns', DNS);
    click(railButton('DNS'));

    expect(lessonHeading().textContent).toBe('How the name became an address');
    expect(document.activeElement).toBe(lessonHeading());
    expect(panel().textContent).toContain('Looked up by the Voyager server: Voyager API (us-east)');
    expect(panel().textContent).toContain('The Voyager server asked DNS for example.com and had the answer in 14\u00a0ms.');
    const records = within(panel()).getByRole('list', { name: 'DNS answer' });
    const [name, address, ...more] = within(records).getAllByRole('listitem');
    expect(more).toEqual([]);
    if (name === undefined || address === undefined) throw new Error('the DNS answer has no rows');
    for (const text of ['Name', 'example.com', 'The hostname from the URL.']) expect(within(name).getByText(text)).toBeTruthy();
    // The same mark and word as the DNS panel's (#59).
    for (const text of ['A', '93.184.215.14', 'IPv4 address, TTL 300 s.', 'Destination']) {
      expect(within(address).getByText(text)).toBeTruthy();
    }
    expect(within(panel()).queryByRole('list', { name: 'Delegation Path' })).toBeNull();
  });

  it('shows the Delegation Path as a ladder of name servers, measured by the Probe, once it arrives (#92)', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('dns', DNS);
    send('origin', ORIGIN);
    click(entryPoint());
    click(railButton('DNS'));

    send('delegationPath', DELEGATION_PATH);

    const ladder = within(panel()).getByRole('list', { name: 'Delegation Path' });
    const steps = within(ladder).getAllByRole('listitem');
    const rows = [
      ['root', 'l.root-servers.net', 'under 1 ms', 'Referred the Probe to the servers for .com.'],
      ['.com', 'd.gtld-servers.net', '11 ms', 'Referred the Probe to the servers for example.com.'],
      ['example.com', 'elliott.ns.cloudflare.com', '3 ms', 'The Answer.'],
    ];
    expect(steps).toHaveLength(rows.length);
    steps.forEach((step, i) => {
      for (const text of rows[i] ?? []) {
        expect(within(step).getByText(text)).toBeTruthy();
      }
    });
    expect(panel().textContent).toContain('Measured by the Probe: Globalping probe, Ashburn, US (AS14618)');
  });

  it('keeps the Delegation Path from the finished Trace (#92)', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ delegationPath: DELEGATION_PATH }));
    click(entryPoint());
    click(railButton('DNS'));

    expect(within(within(panel()).getByRole('list', { name: 'Delegation Path' })).getAllByRole('listitem')).toHaveLength(3);
  });
});

describe('"Explain DNS" on the DNS panel (#61)', () => {
  it('opens the Walkthrough at the DNS Lesson, bringing the panel into view before focusing its heading', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    const scrolls = scrolled();
    belowTheFold();

    click(within(region('DNS')).getByRole('button', { name: 'Explain DNS' }));

    expect(lessonHeading().textContent).toBe('How the name became an address');
    expect(scrolls.mock.contexts).toContain(panel());
    expect(document.activeElement).toBe(lessonHeading());
  });

  it('is offered as soon as the DNS result arrives, while the Trace still runs', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('dns', DNS);

    click(within(region('DNS')).getByRole('button', { name: 'Explain DNS' }));

    expect(lessonHeading().textContent).toBe('How the name became an address');
  });
});

describe('The Round trips Lesson focuses the farthest Placed Hop (#62)', () => {
  const placedRoute = () => readyTrace({ hops: [...HOPS.slice(0, 3), PLACED_DESTINATION] });

  it('waits for locations while the Trace runs, then lays out the sum for that Hop', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    click(entryPoint());
    expect(railButton('Round trips').getAttribute('aria-disabled')).toBe('true');

    send('phase', { phase: 'ready', at: AT });
    send('completed', placedRoute());
    click(railButton('Round trips'));

    expect(lessonHeading().textContent).toBe('How far a round trip can go');
    expect(document.activeElement).toBe(lessonHeading());
    const sum = within(panel()).getByRole('group', { name: 'Hop 4 in Washington, United States' });
    expect(sum.textContent.replace(/\s+/g, ' ')).toContain('About 40 km from the Origin');
    expect(sum.textContent.replace(/\s+/g, ' ')).toContain('At least 0.4 ms there and back at the speed of light in fibre');
    expect(sum.textContent.replace(/\s+/g, ' ')).toContain('3.4 ms measured by the Probe, at its fastest');
  });

  it('without WebGL, opens that Hop at its chip in the Hop strip, marking its row (#72)', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', placedRoute());
    click(entryPoint());

    click(railButton('Round trips'));
    expect(document.activeElement).toBe(lessonHeading());

    expect(atChip(screen.getByRole('dialog', { name: 'Hop 4' }))).toBe(true);
    expect(within(region('Hops')).getByRole('button', { name: 'Hop 4' }).closest('li')?.classList).toContain('selected');
  });

  it('with a globe, opens it at its marker', async () => {
    const { submit, click } = await renderApp({ webGl: true });
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', placedRoute());
    click(entryPoint());

    click(railButton('Round trips'));

    // globe.gl never loads here, so the popup waits, hidden, for the anchor at its marker.
    expect(screen.getByRole('dialog', { name: 'Hop 4', hidden: true }).closest('.globe-view')).not.toBeNull();
  });

  it('focuses no Hop and shows no sum when no Hop is placed', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    click(entryPoint());

    click(railButton('Round trips'));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(panel()).queryByRole('group', { name: /^Hop/ })).toBeNull();
    expect(panel().textContent).toContain('Hop 4, the Destination, answered the Probe 3 times');
  });
});

/** A Route over two networks: Hop 2 in Amazon's, Hop 4 (the Destination) in Edgecast's. */
const NETWORK_HOPS: Hop[] = HOPS.map((hop) => {
  if (hop.kind !== 'responding') return hop;
  const network = hop.index === 2 ? { asn: 16509, organisation: 'Amazon.com, Inc.' } : { asn: 15133, organisation: 'Edgecast Inc.' };
  return { ...hop, enriched: true, network, placement: { placed: false, reason: 'no-location' } };
});

describe('"Explain" on hop rows (#63)', () => {
  const hopRow = (hop: number) => {
    const row = within(region('Hops')).getByRole('button', { name: `Hop ${hop}` }).closest('li');
    if (row === null) throw new Error(`no row for Hop ${hop}`);
    return row;
  };
  const explainIn = (row: HTMLElement) => within(row).queryAllByRole('button', { name: /^Explain/ });

  it('appears only on Silent and Internal rows and where the ASN changes', async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ hops: NETWORK_HOPS }));

    expect(explainIn(hopRow(1)).map((button) => button.textContent.trim())).toEqual(['Explain Internal Hops']);
    expect(explainIn(hopRow(2))).toEqual([]);
    expect(explainIn(hopRow(3)).map((button) => button.textContent.trim())).toEqual(['Explain Silent Hops']);
    expect(explainIn(hopRow(4)).map((button) => button.textContent.trim())).toEqual(['Explain the network change']);
  });

  it('opens the Silent hops Lesson at the row clicked, opening that Hop', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ hops: NETWORK_HOPS }));

    const [explain] = explainIn(hopRow(3));
    if (explain === undefined) throw new Error('no Explain link on Hop 3');
    click(explain);

    expect(lessonHeading().textContent).toBe('Why some Hops stay quiet');
    expect(document.activeElement).toBe(lessonHeading());
    expect(railButton('Silent hops').getAttribute('aria-current')).toBe('step');
    expect(panel().textContent).toContain('Of the 4 Hops the Probe found, 1 was Silent and 1 was Internal.');
    // At its chip in the Hop strip, as a Silent Hop has no marker (#72).
    expect(screen.getAllByRole('dialog').map((dialog) => [dialog.getAttribute('aria-label'), atChip(dialog)])).toEqual([['Hop 3', true]]);
  });

  it('opens the Networks Lesson, listing the networks the Route crossed', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ hops: NETWORK_HOPS }));

    const [explain] = explainIn(hopRow(4));
    if (explain === undefined) throw new Error('no Explain link on Hop 4');
    click(explain);

    expect(lessonHeading().textContent).toBe('A network of networks');
    const networks = within(panel()).getByRole('list', { name: 'Networks on the Route' });
    expect(within(networks).getAllByRole('listitem').map((item) => item.textContent.trim().replace(/\s+/g, ' '))).toEqual([
      'Hop 2 Amazon.com, Inc. (AS16509)',
      'Hop 4 Edgecast Inc. (AS15133)',
    ]);
    expect(screen.getAllByRole('dialog').map((dialog) => [dialog.getAttribute('aria-label'), atChip(dialog)])).toEqual([['Hop 4', true]]);
  });

  it('offers no link to Networks while the Trace is still running', async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    for (const hop of NETWORK_HOPS) send('hop', hop);

    expect(explainIn(hopRow(3)).map((button) => button.textContent.trim())).toEqual(['Explain Silent Hops']);
    expect(explainIn(hopRow(4))).toEqual([]);
  });
});

/** The `reachable` Recording's HTTP Check. */
const CHECK: HttpCheck = {
  outcome: 'ok',
  statusCode: 200,
  redirectLocation: null,
  timings: { totalMs: 41, dnsMs: null, tcpMs: 4, tlsMs: 12, firstByteMs: 21, downloadMs: 4 },
  protocol: 'HTTP/2',
};

describe('The HTTP Lesson (#64)', () => {
  it('waits on the rail until the HTTP Check arrives, then explains it with its waterfall', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    send('dns', DNS);
    send('origin', ORIGIN);
    for (const hop of HOPS) send('hop', hop);
    click(entryPoint());
    expect(railButton('HTTP').getAttribute('aria-disabled')).toBe('true');

    send('httpCheck', CHECK);
    click(railButton('HTTP'));

    expect(lessonHeading().textContent).toBe('What the HTTP Check measured');
    expect(document.activeElement).toBe(lessonHeading());
    expect(panel().textContent).toContain('Measured by the Probe: Globalping probe, Ashburn, US (AS14618)');
    expect(panel().textContent).toContain(
      'The TCP handshake took 4 ms, about one round trip, matching the 3.6 ms average round trip the traceroute measured to the Destination.',
    );
  });

  it('gives the waterfall a text equivalent: each part of the time in ms, and the average round trip', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ httpCheck: CHECK }));
    click(entryPoint());
    click(railButton('HTTP'));

    const times = within(panel()).getByRole('list', { name: 'Where the 41 ms went' });
    expect(within(times).getAllByRole('listitem').map((item) => item.textContent.trim().replace(/\s+/g, ' '))).toEqual([
      'TCP connect 4 ms',
      'TLS handshake 12 ms',
      'Waiting for first byte 21 ms',
      'Download 4 ms',
      'Average round trip 3.6 ms',
    ]);
    // The bar itself is drawn for sight only: the list says the same.
    expect(panel().querySelector('.waterfall')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('has no waterfall for an HTTP Check that timed out', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    const timeout: HttpCheck = {
      ...CHECK,
      outcome: 'timeout',
      statusCode: null,
      protocol: null,
      timings: { totalMs: null, dnsMs: null, tcpMs: null, tlsMs: null, firstByteMs: null, downloadMs: null },
    };
    send('completed', readyTrace({ httpCheck: timeout }));
    click(entryPoint());
    click(railButton('HTTP'));

    expect(panel().textContent).toContain('No response in time: the HTTP Check timed out.');
    expect(within(panel()).queryByRole('list', { name: /^Where the/ })).toBeNull();
  });
});

describe('"Explain" on the HTTP Check panel (#64)', () => {
  it('opens the Walkthrough at the HTTP Lesson, with focus on its heading', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ httpCheck: CHECK }));

    click(within(region('HTTP Check')).getByRole('button', { name: 'Explain the HTTP Check' }));

    expect(lessonHeading().textContent).toBe('What the HTTP Check measured');
    expect(document.activeElement).toBe(lessonHeading());
  });
});

describe('The Limits Lesson (#65)', () => {
  it('comes last once the Trace is ready, about the Trace as a whole, and says IPmap found an anycast Destination', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ destination: { ip: '93.184.215.14', network: NO_NETWORK, location: NO_LOCATION, anycast: true } }));
    click(entryPoint());

    click(railButton('Limits'));

    expect(lessonHeading().textContent).toBe('What this Trace cannot show');
    expect(within(rail()).getAllByRole('button').at(-1)?.textContent.trim()).toBe('Limits');
    expect(panel().textContent).not.toContain('Measured by');
    expect(panel().textContent).toContain('About this Trace as a whole');
    expect(panel().textContent).toContain('This Trace was measured from one place: the Globalping Probe in Ashburn, US (AS14618).');
    expect(panel().textContent).toContain("RIPE IPmap's lookup found the Destination, 93.184.215.14, to be anycast");
    expect(within(panel()).getByRole('button', { name: 'Done' })).toBeTruthy();
  });
});

describe('The Walkthrough of a failed Trace (#65)', () => {
  /** Starts a Trace and fails it with `code`, after `before` has had its say. */
  async function failWith(code: string, before: (send: (type: string, data: unknown) => void) => void = () => undefined) {
    const app = await renderApp();
    const send = app.submit();
    before(send);
    send('phase', { phase: 'failed', at: AT });
    send('failed', { code, message: 'server message', at: AT });
    return app;
  }

  it('explains a name DNS found no address for, after the URL Lesson (DNS_NO_RESULT)', async () => {
    const { click } = await failWith('DNS_NO_RESULT');

    click(entryPoint());
    expect(within(rail()).getAllByRole('button').map((button) => button.textContent.trim())).toEqual(['URL', 'DNS']);
    click(within(panel()).getByRole('button', { name: 'Next: DNS' }));

    expect(lessonHeading().textContent).toBe('Why the name has no address');
    expect(panel().textContent).toContain('Looked up by the Voyager server');
    expect(panel().textContent).toContain('The Voyager server asked DNS for example.com, and the answer held no address to trace');
  });

  it('puts the error box first, before the Walkthrough, which ends with "Try another URL", focusing the URL field', async () => {
    const { click } = await failWith('DNS_NO_RESULT');

    expect(screen.getByRole('alert').compareDocumentPosition(entryPoint()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    click(entryPoint());
    click(within(panel()).getByRole('button', { name: 'Next: DNS' }));
    expect(within(panel()).queryByRole('button', { name: 'Done' })).toBeNull();

    click(within(panel()).getByRole('button', { name: 'Try another URL' }));

    expect(document.activeElement).toBe(screen.getByLabelText('Website URL'));
  });

  it('explains IPv4 and IPv6 for a name with only IPv6 addresses (NO_IPV4)', async () => {
    const { click } = await failWith('NO_IPV4');

    click(entryPoint());
    click(railButton('IPv4 and IPv6'));

    expect(lessonHeading().textContent).toBe('Why there was no address to trace');
  });

  it('keeps the Lessons for what arrived when no Hop came in time, then says in Limits there is no Route (TRACE_TIMEOUT)', async () => {
    const { click } = await failWith('TRACE_TIMEOUT', (send) => {
      send('dns', DNS);
    });

    click(entryPoint());

    expect(within(rail()).getAllByRole('button').map((button) => button.textContent.trim())).toEqual(['URL', 'DNS', 'Limits']);
    click(railButton('Limits'));
    expect(panel().textContent).toContain('The Trace timed out before any Hop answered, so there is no Route to show.');
  });

  it.each(['TRACE_SOURCE_UNAVAILABLE', 'BLOCKED_DESTINATION', 'INTERNAL'])(
    'offers no Walkthrough, and closes an open one, when the failure is not about the Route (%s)',
    async (code) => {
      const { submit, click } = await renderApp();
      const send = submit();
      send('dns', DNS);
      click(entryPoint());

      send('phase', { phase: 'failed', at: AT });
      send('failed', { code, message: 'server message', at: AT });

      expect(queryRegion('Walkthrough')).toBeNull();
      expect(queryEntryPoint()).toBeNull();
      expect(screen.getByRole('alert')).toBeTruthy();
    },
  );
});
