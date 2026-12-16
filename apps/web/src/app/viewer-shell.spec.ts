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
import { ANIMATION_FRAMES, PREFERS_REDUCED_MOTION } from './globe/replay-player';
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

/** Renders the page; without WebGL by default, as jsdom has none (FR-27). */
async function renderApp({ webGl = false }: { webGl?: boolean } = {}) {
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
      { provide: PREFERS_REDUCED_MOTION, useValue: () => false },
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
  it('has the name, a tagline and an About & privacy button, then the URL form, the server status and the phase steps', async () => {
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

  it("puts a failed Trace's error box under the phase steps, before the tabs", async () => {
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

  it('holds the Warnings, Summary, Destination and Viewer Location control on the Trace tab', async () => {
    const { submit } = await renderApp({ webGl: true });
    const send = submit();
    send('phase', { phase: 'ready', at: AT });
    send('completed', readyTrace({ warnings: [{ code: 'MULTIPLE_DESTINATIONS', message: 'Only one address is traced.', at: AT }] }));

    const panel = tabpanel();
    const warning = within(panel).getByText('Only one address is traced.');
    const summary = within(panel).getByRole('region', { name: 'Summary' });
    const destination = within(panel).getByRole('region', { name: 'Destination' });
    const location = within(panel).getByRole('region', { name: 'Your location' });
    expect(before(warning, summary)).toBe(true);
    expect(before(summary, destination)).toBe(true);
    expect(before(destination, location)).toBe(true);
    expect(within(panel).queryByRole('region', { name: 'Hops' })).toBeNull();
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

  it('takes the focus to the chip, the Lesson still open, when a Lesson asks to show its Hop in the Route strip (#72)', async () => {
    const { click } = await readyApp();
    click(tab('Walkthrough'));
    click(within(tabpanel()).getByRole('button', { name: 'Walk through this Trace' }));
    click(within(tabpanel()).getByRole('button', { name: /^Path/ }));
    expect(atChip(screen.getByRole('dialog', { name: 'Hop 6' }))).toBe(true);

    click(within(tabpanel()).getByRole('button', { name: 'Show Hop 6 in the Route strip' }));

    const chip = within(screen.getByRole('list', { name: 'The Route, Hop by Hop' })).getByRole('button', { name: /^Hop 6/ });
    expect(document.activeElement).toBe(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(selectedTab()).toBe(tab('Walkthrough'));
    expect(lessonHeading().textContent).toBe('How traceroute finds the path');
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
