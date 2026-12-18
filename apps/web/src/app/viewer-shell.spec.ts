import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { render, screen, within } from '@testing-library/angular';
import { type DnsResult, type Hop, type Trace, TraceRecording } from '@voyager/contracts';
import reachableJson from '../../../../packages/contracts/fixtures/recordings/reachable.json';
import { App } from './app';
import { HEALTH_RETRY_DELAY_MS } from './core/health-warmup';
import { RUNTIME_CONFIG } from './core/runtime-config';
import { EVENT_SOURCE_FACTORY, type EventSourceLike } from './core/trace-stream';
import { GLOBE_LIBRARY } from './globe/globe-view';
import { PREFERS_REDUCED_MOTION } from './core/reduced-motion';
import { ANIMATION_FRAMES, type AnimationFrames } from './globe/replay-player';
import { WEBGL_AVAILABLE } from './globe/webgl';

const API = 'https://api.test';
const TRACE_ID = '6f1c2c1e-8a8c-4a4b-9b1a-0d0c1b2a3f4e';
const AT = '2026-12-13T10:00:00.000Z';

/** Stands in for the browser's EventSource, which jsdom lacks. */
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

/** The `reachable` Recording, as the API streams it before Enrichment: private addresses redacted to Internal Hops. */
const RECORDING = TraceRecording.parse(reachableJson);
const PRIVATE = /^(10\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;
const HOPS: Hop[] = RECORDING.hops.map((hop): Hop => {
  if (hop.kind === 'silent') return { ...hop, enriched: false };
  if (PRIVATE.test(hop.ip)) return { index: hop.index, kind: 'internal', enriched: false, rtt: hop.rtt };
  return {
    ...hop,
    enriched: false,
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'pending' },
  };
});
const DESTINATION_IP = RECORDING.destinationIp;
const DNS: DnsResult = {
  resolver: 'Voyager API (us-east)',
  destinationIp: DESTINATION_IP,
  durationMs: 14,
  records: [{ type: 'A', value: DESTINATION_IP, ttl: 300 }],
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
      ip: DESTINATION_IP,
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      anycast: false,
    },
    origin: RECORDING.origin,
    hops: HOPS,
    httpCheck: RECORDING.httpCheck,
    summary: {
      hopCount: { total: 6, responding: 3, silent: 1, internal: 2, placed: 0 },
      destinationReached: true,
      totalRttMs: 3.6,
    },
    warnings: [],
    failure: null,
    ...overrides,
  };
}

/** Animation frames the test fires by hand, so it can move the Replay's clock. */
class FakeFrames implements AnimationFrames {
  private readonly callbacks = new Map<number, (timeMs: number) => void>();
  private nextId = 1;
  private nowMs = 0;

  request(callback: (timeMs: number) => void): number {
    const id = this.nextId++;
    this.callbacks.set(id, callback);
    return id;
  }

  cancel(id: number): void {
    this.callbacks.delete(id);
  }

  /** Fires the frames waiting now, `ms` after the last ones. */
  tick(ms: number): void {
    this.nowMs += ms;
    const waiting = [...this.callbacks.values()];
    this.callbacks.clear();
    for (const callback of waiting) callback(this.nowMs);
  }
}

/** Renders the page; without WebGL by default, as jsdom has none (FR-27). By default the Replay's frames never fire. */
async function renderApp({
  webGl = false,
  frames = { request: () => 1, cancel: () => undefined },
  reducedMotion = false,
}: { webGl?: boolean; frames?: AnimationFrames; reducedMotion?: boolean } = {}) {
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
      { provide: ANIMATION_FRAMES, useValue: frames },
      { provide: PREFERS_REDUCED_MOTION, useValue: () => reducedMotion },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  http.expectOne(`${API}/api/v1/health`).flush({ status: 'ok', version: 'abc1234' });
  view.detectChanges();

  /** Submits `url`, answers the POST with 202, and returns a sender for the Trace's events. */
  const submit = (url = 'https://example.com/') => {
    screen.getByLabelText<HTMLInputElement>('Website URL').value = url;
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
  const press = (key: string) => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    view.detectChanges();
  };
  return { ...view, submit, click, press };
}

const tablist = () => screen.getByRole('tablist');
const tab = (name: string | RegExp) => within(tablist()).getByRole('tab', { name });
const tabpanel = () => screen.getByRole('tabpanel');
const selectedTab = () => within(tablist()).getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true');
/** Whether `first` comes before `second` in the page. */
const before = (first: Node, second: Node) => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
/** Whether a popup is attached to the Hop strip, at its chip, rather than on the globe or in a tab (#72). */
const atChip = (dialog: HTMLElement) => dialog.closest('app-hop-strip') !== null && !tabpanel().contains(dialog);

describe('The panel above the tabs (#69)', () => {
  it('has the name, a tagline and an About & privacy button, then the URL form, the server status and the phase indicator', async () => {
    const { submit } = await renderApp();
    submit();

    const heading = screen.getByRole('heading', { level: 1, name: 'Voyager' });
    const about = screen.getByRole('button', { name: 'About & privacy' });
    const form = screen.getByLabelText('Website URL');
    const status = screen.getByText(/Measurement server ready/);
    const phases = screen.getByTestId('phase-announcement');

    expect(before(heading, about)).toBe(true);
    expect(before(about, form)).toBe(true);
    expect(before(form, status)).toBe(true);
    expect(before(status, phases)).toBe(true);
    expect(before(phases, tablist())).toBe(true);
  });

  it("puts a failed Trace's error box under the phase indicator, before the tabs", async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('failed', { code: 'TRACE_SOURCE_UNAVAILABLE', message: 'Globalping is down.', at: AT });

    const alert = screen.getByRole('alert');
    expect(before(screen.getByTestId('phase-announcement'), alert)).toBe(true);
    expect(before(alert, tablist())).toBe(true);
  });

  it('keeps the credits at the foot of the panel', async () => {
    await renderApp();

    expect(screen.getByRole('contentinfo').textContent).toContain('GeoLite2');
  });
});

describe('The tabs (#69)', () => {
  it('has Trace, Walkthrough, Hops and HTTP & DNS, with Trace open at first', async () => {
    await renderApp();

    expect(within(tablist()).getAllByRole('tab').map((t) => t.textContent.trim())).toEqual([
      'Trace',
      'Walkthrough',
      'Hops',
      'HTTP & DNS',
    ]);
    expect(selectedTab()).toBe(tab('Trace'));
    expect(tabpanel().getAttribute('aria-labelledby')).toBe(tab('Trace').id);
  });

  it('opens a tab on a click, and only the open tab is in the tab order', async () => {
    const { click } = await renderApp();

    click(tab('Hops'));

    expect(tab('Hops').getAttribute('aria-selected')).toBe('true');
    expect(tab('Trace').getAttribute('aria-selected')).toBe('false');
    expect(within(tablist()).getAllByRole('tab').map((t) => t.tabIndex)).toEqual([-1, -1, 0, -1]);
    expect(tabpanel().getAttribute('aria-labelledby')).toBe(tab('Hops').id);
  });

  it('moves between tabs with the arrow keys, Home and End, wrapping round, the focus on the open tab', async () => {
    const { press } = await renderApp();
    tab('Trace').focus();

    press('ArrowRight');
    expect(selectedTab()).toBe(tab('Walkthrough'));
    expect(document.activeElement).toBe(tab('Walkthrough'));

    press('ArrowLeft');
    press('ArrowLeft');
    expect(selectedTab()).toBe(tab('HTTP & DNS'));
    expect(document.activeElement).toBe(tab('HTTP & DNS'));

    press('Home');
    expect(document.activeElement).toBe(tab('Trace'));
    press('End');
    expect(document.activeElement).toBe(tab('HTTP & DNS'));
    press('ArrowRight');
    expect(selectedTab()).toBe(tab('Trace'));
  });

  it('counts the Hops arrived on the Hops tab as they stream in from the Recording', async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    expect(tab(/^Hops/).textContent.trim()).toBe('Hops');

    const [first, second] = HOPS;
    send('hop', first);
    send('hop', second);
    expect(tab(/^Hops/).textContent.replace(/\s+/g, ' ').trim()).toBe('Hops 2');

    for (const hop of HOPS.slice(2)) send('hop', hop);
    expect(tab(/^Hops/).textContent.replace(/\s+/g, ' ').trim()).toBe(`Hops ${String(HOPS.length)}`);
  });

  it('says in each empty tab what will appear there, and when', async () => {
    const { click } = await renderApp();

    expect(tabpanel().textContent).toContain('Type a website above');
    click(tab('Walkthrough'));
    expect(tabpanel().textContent).toContain('A Walkthrough of the Trace appears here');
    click(tab(/^Hops/));
    expect(tabpanel().textContent).toContain('Hops appear here one by one as the Route is traced.');
    click(tab('HTTP & DNS'));
    expect(tabpanel().textContent).toContain('DNS appears here once the lookup is done');
  });

  it('holds the Warnings, Summary, Destination and Origin on the Trace tab', async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ warnings: [{ code: 'MULTIPLE_DESTINATIONS', message: 'Only one address is traced.', at: AT }] }));

    const panel = tabpanel();
    const warning = within(panel).getByText('Only one address is traced.');
    const summary = within(panel).getByRole('region', { name: 'Summary' });
    const destination = within(panel).getByRole('region', { name: 'Destination' });
    const origin = within(panel).getByRole('region', { name: 'Origin' });
    expect(before(warning, summary)).toBe(true);
    expect(before(summary, destination)).toBe(true);
    expect(before(destination, origin)).toBe(true);
    expect(within(panel).queryByRole('region', { name: 'Hops' })).toBeNull();
  });

  it("says on the Trace tab where the Trace was measured from and why, and never asks where the Viewer is (#86)", async () => {
    const { submit } = await renderApp({ webGl: true });
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());

    const origin = within(tabpanel()).getByRole('region', { name: 'Origin' });
    expect(origin.textContent.replace(/\s+/g, ' ')).toContain(
      'Measured from a Probe in the United States, the country your IP address is in.',
    );
    expect(document.body.textContent).not.toMatch(/my location|not the trace origin/i);
  });

  it('holds the hop list on the Hops tab, and the HTTP Check then DNS on the HTTP & DNS tab', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());

    click(tab(/^Hops/));
    expect(within(tabpanel()).getByRole('region', { name: 'Hops' })).toBeTruthy();

    click(tab('HTTP & DNS'));
    const http = within(tabpanel()).getByRole('region', { name: 'HTTP Check' });
    const dns = within(tabpanel()).getByRole('region', { name: 'DNS' });
    expect(before(http, dns)).toBe(true);
  });

  it('keeps an open Hop selected across tabs', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    click(tab(/^Hops/));
    click(within(tabpanel()).getByRole('button', { name: 'Hop 3' }));

    click(tab('Trace'));
    // #72: the popup is at its chip on the stage, so it stays open whatever tab is open.
    expect(atChip(screen.getByRole('dialog', { name: 'Hop 3' }))).toBe(true);
    click(tab(/^Hops/));

    expect(within(tabpanel()).getByRole('button', { name: 'Hop 3' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('opens the Trace tab and closes the Walkthrough when a new Trace starts', async () => {
    const { submit, click } = await renderApp();
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    click(tab('Walkthrough'));
    click(screen.getByRole('button', { name: 'Walk through this Trace' }));
    expect(screen.getByRole('region', { name: 'Walkthrough' })).toBeTruthy();

    submit('https://example.org/');

    expect(selectedTab()).toBe(tab('Trace'));
    click(tab('Walkthrough'));
    expect(screen.queryByRole('region', { name: 'Walkthrough' })).toBeNull();
  });
});

describe('The Walkthrough tab (#69)', () => {
  const lessonHeading = () => within(screen.getByRole('region', { name: 'Walkthrough' })).getByRole('heading', { level: 3 });

  async function readyApp() {
    const app = await renderApp();
    const send = app.submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    return app;
  }

  it('holds the lead line and "Walk through this Trace", which opens the Walkthrough there with focus on its heading', async () => {
    const { click } = await readyApp();
    click(tab('Walkthrough'));
    expect(tabpanel().textContent).toContain('A Walkthrough explains this Trace Lesson by Lesson');

    click(within(tabpanel()).getByRole('button', { name: 'Walk through this Trace' }));

    expect(within(tabpanel()).getByRole('region', { name: 'Walkthrough' })).toBeTruthy();
    expect(document.activeElement).toBe(lessonHeading());
  });

  it.each([
    ['Trace', 'Summary', 'Explain the Path', 'How traceroute finds the path'],
    ['HTTP & DNS', 'HTTP Check', 'Explain the HTTP Check', 'What the HTTP Check measured'],
    ['HTTP & DNS', 'DNS', 'Explain DNS', 'How the name became an address'],
  ])('switches from the %s tab to the Walkthrough tab when "%s" asks, at its Lesson with focus on its heading', async (from, region, link, heading) => {
    const { click } = await readyApp();
    click(tab(from));

    click(within(screen.getByRole('region', { name: region })).getByRole('button', { name: link }));

    expect(selectedTab()).toBe(tab('Walkthrough'));
    expect(lessonHeading().textContent).toBe(heading);
    expect(document.activeElement).toBe(lessonHeading());
  });

  it("switches from the Hops tab to the Walkthrough tab at a hop row's Lesson", async () => {
    const { click } = await readyApp();
    click(tab(/^Hops/));

    click(within(tabpanel()).getByRole('button', { name: 'Explain Silent Hops' }));

    expect(selectedTab()).toBe(tab('Walkthrough'));
    expect(lessonHeading().textContent).toBe('Why some Hops stay quiet');
    expect(document.activeElement).toBe(lessonHeading());
  });

  it('leaves the focus on the tab when the Viewer comes back to an open Walkthrough by keyboard', async () => {
    const { click, press } = await readyApp();
    click(tab('Walkthrough'));
    click(within(tabpanel()).getByRole('button', { name: 'Walk through this Trace' }));
    click(tab('Trace'));
    tab('Trace').focus();

    press('ArrowRight');

    expect(lessonHeading()).toBeTruthy();
    expect(document.activeElement).toBe(tab('Walkthrough'));
  });

  it('takes the focus to the chip, the Lesson still open, when a Lesson asks to show its Hop in the Hop strip (#72)', async () => {
    const { click } = await readyApp();
    click(tab('Walkthrough'));
    click(within(tabpanel()).getByRole('button', { name: 'Walk through this Trace' }));
    click(within(tabpanel()).getByRole('button', { name: /^Path/ }));
    expect(atChip(screen.getByRole('dialog', { name: 'Hop 6' }))).toBe(true);

    click(within(tabpanel()).getByRole('button', { name: 'Show Hop 6 in the Hop strip' }));

    const chip = within(screen.getByRole('list', { name: 'The Route, Hop by Hop' })).getByRole('button', { name: /^Hop 6/ });
    expect(document.activeElement).toBe(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(selectedTab()).toBe(tab('Walkthrough'));
    expect(lessonHeading().textContent).toBe('How traceroute finds the path');
  });
});

describe('The bottom sheet on a narrow screen (#73)', () => {
  /** The sheet's handle. Only a narrow screen shows it, and the harness's page is never narrow: it is found hidden. */
  const handle = () => screen.getByRole('button', { name: 'Trace details', hidden: true });
  /** The part of the sheet the handle shows and hides. */
  const details = () => {
    const id = handle().getAttribute('aria-controls');
    const region = id === null ? null : document.getElementById(id);
    if (region === null) throw new Error('the handle controls nothing');
    return region;
  };

  async function readyApp() {
    const app = await renderApp();
    const send = app.submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace());
    return app;
  }

  it('starts collapsed, and its handle expands and collapses it, saying which it is', async () => {
    const { click } = await renderApp();
    expect(handle().getAttribute('aria-expanded')).toBe('false');

    click(handle());
    expect(handle().getAttribute('aria-expanded')).toBe('true');

    click(handle());
    expect(handle().getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the header, the URL form and the phase indicator out of the part it expands, and the tabs in it', async () => {
    const { submit } = await renderApp();
    submit();

    for (const always of [
      screen.getByRole('heading', { level: 1, name: 'Voyager' }),
      screen.getByRole('button', { name: 'About & privacy' }),
      screen.getByLabelText('Website URL'),
      screen.getByTestId('phase-announcement'),
    ]) {
      expect(details().contains(always)).toBe(false);
    }
    expect(details().contains(tablist())).toBe(true);
    expect(details().contains(tabpanel())).toBe(true);
  });

  it('keeps a failed Trace\'s error box out of the part it expands, so a collapsed sheet still shows it', async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('failed', { code: 'TRACE_SOURCE_UNAVAILABLE', message: 'Globalping is down.', at: AT });

    expect(details().contains(screen.getByRole('alert'))).toBe(false);
  });

  it('expands when "Walk through this Trace" opens the Walkthrough', async () => {
    const { click } = await readyApp();
    click(tab('Walkthrough'));

    click(screen.getByRole('button', { name: 'Walk through this Trace' }));

    expect(handle().getAttribute('aria-expanded')).toBe('true');
  });

  it('expands when an "Explain" link opens its Lesson', async () => {
    const { click } = await readyApp();
    expect(handle().getAttribute('aria-expanded')).toBe('false');

    click(screen.getByRole('button', { name: 'Explain the Path' }));

    expect(handle().getAttribute('aria-expanded')).toBe('true');
    expect(selectedTab()).toBe(tab('Walkthrough'));
  });
});

describe('The stage (#69)', () => {
  it('shows the 2D route summary in the globe’s place, outside the tabs, without WebGL', async () => {
    await renderApp();

    const route = screen.getByRole('region', { name: 'Route' });
    expect(tabpanel().contains(route)).toBe(false);
  });
});

describe('The Hop strip (#70)', () => {
  const strip = () => screen.getByRole('list', { name: 'The Route, Hop by Hop' });
  const chips = () => within(strip()).getAllByRole('button');
  const chip = (name: string | RegExp) => within(strip()).getByRole('button', { name });
  /**
   * What a screen reader reads for each chip: its own text, with no `aria-label` over it, so the name
   * always holds the visible text (WCAG 2.5.3, axe's label-content-name-mismatch).
   */
  const chipNames = () =>
    chips().map((c) => {
      expect(c.hasAttribute('aria-label')).toBe(false);
      return c.textContent.replace(/\s+/g, ' ').trim();
    });

  /** The Recording's Hops once enriched: Hop 3 placed in Ashburn, the Destination anycast, Hop 5 with no location. */
  const ENRICHED: Hop[] = HOPS.map((hop): Hop => {
    if (hop.kind !== 'responding') return { ...hop, enriched: true };
    const enriched = { ...hop, enriched: true as const };
    if (hop.index === 3)
      return {
        ...enriched,
        location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
        placement: { placed: true, source: 'ipmap' },
      };
    if (hop.ip === DESTINATION_IP) return { ...enriched, placement: { placed: false, reason: 'anycast' } };
    return { ...enriched, placement: { placed: false, reason: 'no-location' } };
  });

  async function readyApp(options: { webGl?: boolean } = {}) {
    const app = await renderApp(options);
    const send = app.submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ hops: ENRICHED }));
    return app;
  }

  it('is not there before any Trace, nor before the Trace has an Origin or a Hop', async () => {
    const { submit } = await renderApp();
    expect(screen.queryByRole('list', { name: 'The Route, Hop by Hop' })).toBeNull();

    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    expect(screen.queryByRole('list', { name: 'The Route, Hop by Hop' })).toBeNull();

    send('origin', RECORDING.origin);
    expect(chipNames()).toEqual(['Origin, Ashburn, US']);
  });

  it('adds a chip for each Hop as it streams in from the Recording, in Route order', async () => {
    const { submit } = await renderApp();
    const send = submit();
    send('phase', { phase: 'tracing', at: AT });
    const [first, second] = HOPS;

    send('hop', first);
    expect(chipNames()).toEqual(['Hop 1, Internal hop, 0.5 ms average round trip']);
    send('hop', second);
    expect(chips()).toHaveLength(2);

    for (const hop of HOPS.slice(2)) send('hop', hop);
    expect(chipNames().map((name) => name.split(',')[0])).toEqual(['Hop 1', 'Hop 2', 'Hop 3', 'Hop 4', 'Hop 5', 'Hop 6']);
  });

  it('names each chip by its Hop number, place or quiet label and average round-trip time, the Destination marked', async () => {
    await readyApp();

    expect(chipNames()).toEqual([
      'Origin, Ashburn, US',
      'Hop 1, Internal hop, 0.5 ms average round trip',
      'Hop 2, Internal hop, 1.3 ms average round trip',
      'Hop 3, Ashburn, US, 2.1 ms average round trip',
      'Hop 4, No response',
      'Hop 5, No location, 3.4 ms average round trip',
      'Hop 6, Destination, Anycast, 3.6 ms average round trip',
    ]);
  });

  it('selects a Hop on a click, as its hop-list row does, and follows a selection made in the Hops tab', async () => {
    const { click } = await readyApp();
    click(tab(/^Hops/));

    click(chip(/^Hop 3/));
    expect(chip(/^Hop 3/).getAttribute('aria-expanded')).toBe('true');
    expect(within(tabpanel()).getByRole('button', { name: 'Hop 3' }).getAttribute('aria-expanded')).toBe('true');
    expect(atChip(screen.getByRole('dialog', { name: 'Hop 3' }))).toBe(true);

    click(within(tabpanel()).getByRole('button', { name: 'Hop 5' }));
    expect(chip(/^Hop 5/).getAttribute('aria-expanded')).toBe('true');
    expect(chip(/^Hop 3/).getAttribute('aria-expanded')).toBe('false');

    click(chip(/^Origin/));
    expect(chip(/^Origin/).getAttribute('aria-expanded')).toBe('true');
    expect(chip(/^Hop 5/).getAttribute('aria-expanded')).toBe('false');
  });

  it('is one tab stop: the arrow keys, Home and End move between chips, and the selected chip is the stop', async () => {
    const { click, press } = await readyApp();
    expect(chips().map((c) => c.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1]);

    chip(/^Origin/).focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(chip(/^Hop 1/));
    press('End');
    expect(document.activeElement).toBe(chip(/^Hop 6/));
    press('ArrowRight');
    expect(document.activeElement).toBe(chip(/^Hop 6/));
    press('ArrowLeft');
    expect(document.activeElement).toBe(chip(/^Hop 5/));
    press('Home');
    expect(document.activeElement).toBe(chip(/^Origin/));
    // Moving the focus never selects: Enter or Space (a click) does.
    expect(chips().every((c) => c.getAttribute('aria-expanded') === 'false')).toBe(true);

    click(tab(/^Hops/));
    const hop4 = within(tabpanel()).getByRole('button', { name: 'Hop 4' });
    hop4.focus();
    click(hop4);
    expect(chips().map((c) => c.tabIndex)).toEqual([-1, -1, -1, -1, 0, -1, -1]);
  });

  it("opens a Hop's popup at its chip without WebGL, leaving the open tab as it is (#72)", async () => {
    const { click } = await readyApp();

    click(chip(/^Hop 5/));

    const dialog = screen.getByRole('dialog', { name: 'Hop 5' });
    expect(atChip(dialog)).toBe(true);
    expect(dialog.textContent).toContain('Not placed: no location');
    expect(selectedTab()).toBe(tab('Trace'));
  });

  it('opens the Origin’s popup at its chip without WebGL (#72)', async () => {
    const { click } = await readyApp();

    click(chip(/^Origin/));

    const dialog = screen.getByRole('dialog', { name: 'Origin' });
    expect(atChip(dialog)).toBe(true);
    expect(dialog.textContent).toContain('Ashburn');
  });

  it('opens the popup of a Hop with no marker at its chip with WebGL, wherever it was picked (#72)', async () => {
    const { click } = await readyApp({ webGl: true });
    click(tab(/^Hops/));

    click(within(tabpanel()).getByRole('button', { name: 'Hop 5' }));

    const dialog = screen.getByRole('dialog', { name: 'Hop 5' });
    expect(atChip(dialog)).toBe(true);
    expect(dialog.closest('.globe-view')).toBeNull();
  });

  it('shows no popups in the Hops tab: the globe or the strip holds them (#72)', async () => {
    const { click } = await readyApp();
    click(tab(/^Hops/));

    click(within(tabpanel()).getByRole('button', { name: 'Hop 6' }));

    expect(within(tabpanel()).queryByRole('dialog')).toBeNull();
    expect(atChip(screen.getByRole('dialog', { name: 'Hop 6' }))).toBe(true);
    expect(within(tabpanel()).getByRole('button', { name: 'Hop 6' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('closes the popup at a chip on Escape, clearing the selection, the focus staying on the chip (#72)', async () => {
    const { click, press } = await readyApp();
    chip(/^Hop 4/).focus();
    click(chip(/^Hop 4/));
    expect(screen.getByRole('dialog', { name: 'Hop 4' }).textContent).toContain('Silent: did not answer');

    press('Escape');

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chip(/^Hop 4/).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(chip(/^Hop 4/));
  });

  it('closes the popup at a chip on a click outside it and outside the strip, but not on a click in it (#72)', async () => {
    const { click } = await readyApp();
    click(chip(/^Hop 5/));

    click(screen.getByRole('dialog', { name: 'Hop 5' }));
    expect(screen.getByRole('dialog', { name: 'Hop 5' })).toBeTruthy();

    click(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays on the stage beside the 2D route summary without WebGL, outside the tabs', async () => {
    await readyApp();

    const stage = screen.getByRole('region', { name: 'Route map' });
    expect(stage.contains(screen.getByRole('region', { name: 'Route' }))).toBe(true);
    expect(stage.contains(strip())).toBe(true);
    expect(tabpanel().contains(strip())).toBe(false);
  });

  it('sits on the stage under the globe with WebGL', async () => {
    await readyApp({ webGl: true });

    expect(screen.getByRole('region', { name: 'Route map' }).contains(strip())).toBe(true);
  });

  it('is gone with the last Trace when a new one starts', async () => {
    const { submit } = await readyApp();

    submit('https://example.org/');

    expect(screen.queryByRole('list', { name: 'The Route, Hop by Hop' })).toBeNull();
  });
});

describe('Replay in the Hop strip (#71)', () => {
  const strip = () => screen.getByRole('list', { name: 'The Route, Hop by Hop' });
  const chip = (name: RegExp) => within(strip()).getByRole('button', { name });
  const replay = () => screen.queryByRole('region', { name: 'Replay' });
  /** The chips marked as where the Replay's packet is. */
  const current = () =>
    within(strip())
      .getAllByRole('button')
      .filter((c) => c.getAttribute('aria-current') === 'step')
      .map((c) => c.textContent.replace(/\s+/g, ' ').trim().split(',')[0]);

  /**
   * The Recording's Hops once enriched, with Hops 3, 5 and 6 (the Destination) placed. Each ΔRTT is
   * under 5 ms, so each of the three arcs takes 200 ms at 1x, and the packet then waits 1.5 s at the
   * Destination before the Replay loops.
   */
  const POINTS: Record<number, { lat: number; lng: number; city: string }> = {
    3: { lat: 39.04, lng: -77.49, city: 'Ashburn' },
    5: { lat: 40.71, lng: -74.01, city: 'New York' },
    6: { lat: 42.36, lng: -71.06, city: 'Boston' },
  };
  const PLACED: Hop[] = HOPS.map((hop): Hop => {
    if (hop.kind !== 'responding') return { ...hop, enriched: true };
    const point = POINTS[hop.index];
    if (point === undefined) return { ...hop, enriched: true, placement: { placed: false, reason: 'no-location' } };
    return {
      ...hop,
      enriched: true,
      location: { city: point.city, country: 'US', point: { lat: point.lat, lng: point.lng }, accuracyRadiusKm: 20 },
      placement: { placed: true, source: 'ipmap' },
    };
  });

  async function replaying(options: { webGl?: boolean; reducedMotion?: boolean } = {}) {
    const frames = new FakeFrames();
    const app = await renderApp({ webGl: true, frames, ...options });
    const send = app.submit();
    send('origin', RECORDING.origin);
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ hops: PLACED }));
    /** Lets `ms` of real time pass, frame by frame. */
    const wait = (ms: number) => {
      frames.tick(0);
      frames.tick(ms);
      app.detectChanges();
    };
    return { ...app, wait };
  }

  it("puts the Replay controls at the strip's left end, before the first chip", async () => {
    await replaying();

    const controls = replay();
    expect(controls).not.toBeNull();
    expect(screen.getByRole('region', { name: 'Route map' }).contains(controls)).toBe(true);
    expect(before(controls as HTMLElement, chip(/^Origin/))).toBe(true);
  });

  it('marks the chip of the Hop the packet is at, in step with the globe, looping back to the Origin', async () => {
    const { wait } = await replaying();
    expect(current()).toEqual(['Origin']);

    wait(250);
    expect(current()).toEqual(['Hop 3']);
    wait(200);
    expect(current()).toEqual(['Hop 5']);
    wait(200);
    expect(current()).toEqual(['Hop 6']);
    // At the Destination for 1.5 s, then the Replay loops.
    wait(1400);
    expect(current()).toEqual(['Hop 6']);
    wait(200);
    expect(current()).toEqual(['Origin']);
  });

  it('keeps the mark where it is while paused, and takes it back to the Origin on Restart', async () => {
    const { wait, click } = await replaying();
    wait(250);

    click(within(replay() as HTMLElement).getByRole('button', { name: 'Pause' }));
    wait(500);
    expect(current()).toEqual(['Hop 3']);

    click(within(replay() as HTMLElement).getByRole('button', { name: 'Restart' }));
    expect(current()).toEqual(['Origin']);
  });

  it('marks the Origin of a Replay that starts paused under reduced motion (FR-23)', async () => {
    await replaying({ reducedMotion: true });

    expect(within(replay() as HTMLElement).getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(current()).toEqual(['Origin']);
  });

  it('marks no chip before the Trace is ready, when there is no Replay yet (FR-22)', async () => {
    const { submit } = await renderApp({ webGl: true });
    const send = submit();
    send('origin', RECORDING.origin);
    for (const hop of PLACED) send('hop', hop);

    expect(replay()).toBeNull();
    expect(current()).toEqual([]);
  });

  it('marks no chip without WebGL, where there is no Replay (FR-27)', async () => {
    await replaying({ webGl: false });

    expect(replay()).toBeNull();
    expect(current()).toEqual([]);
  });

  it('keeps the selection apart from the mark', async () => {
    const { wait, click } = await replaying();
    click(chip(/^Hop 5/));
    wait(250);

    expect(current()).toEqual(['Hop 3']);
    expect(chip(/^Hop 5/).getAttribute('aria-expanded')).toBe('true');
    expect(chip(/^Hop 3/).getAttribute('aria-expanded')).toBe('false');
  });
});
