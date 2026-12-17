import { type Locator, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { API_BASE_URL } from './servers';

/** Opens a tab of the docked panel by clicking it, as a Viewer would (#69). */
async function openTab(page: Page, name: 'Trace' | 'Walkthrough' | 'Hops' | 'HTTP & DNS') {
  const tab = page.getByRole('tab', { name: name === 'Hops' ? /^Hops/ : name, exact: name !== 'Hops' });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** Whether `region`, or anything in it, is wider than its box and scrolls sideways to show the rest. */
async function scrollsSideways(region: Locator): Promise<boolean> {
  // The e2e project has no DOM types: the properties read are typed.
  return region.evaluate((element) => {
    interface Box { scrollWidth: number; clientWidth: number; querySelectorAll(selector: string): Iterable<Box> }
    const view = globalThis as unknown as { getComputedStyle(box: Box): { overflowX: string } };
    const root = element as unknown as Box;
    const boxes = [root, ...root.querySelectorAll('*')];
    return boxes.some((box) => box.scrollWidth > box.clientWidth + 1 && ['auto', 'scroll'].includes(view.getComputedStyle(box).overflowX));
  });
}

test('submitting a Target streams its Route into the hop list until the Trace is ready', async ({ page }) => {
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();

  // An IP literal is its own Destination: no DNS lookup, so the run needs no network at all.
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await submit.click();

  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');
  // The hop list lives on the panel's Hops tab, which counts the Hops arrived (#69).
  await openTab(page, 'Hops');
  await expect(page.getByRole('tab', { name: /^Hops/ })).toHaveText(/Hops\s*6/);
  const hops = page.getByRole('region', { name: 'Hops' });
  const rows = hops.getByRole('row');
  await expect(rows).toHaveCount(1 + 6);
  await expect(rows.nth(1)).toContainText('Internal hop');
  await expect(rows.nth(4)).toContainText('No response');
  await expect(rows.nth(6)).toContainText('1.1.1.1');
  await expect(hops).not.toContainText('192.168.1.1');
  // Enriched while `enriching`, from the recorded IPmap answers (#41): Hop 3 in Ashburn is placed by
  // IPmap, and 1.1.1.1 is anycast. No recorded Hop is in the GeoLite2 test databases.
  await expect(rows.nth(3)).toContainText('Ashburn, US (approximate)');
  await expect(rows.nth(3)).toContainText('Location: RIPE IPmap');
  // Hop 5 is unknown to IPmap: its GTT hostname names Washington (#44).
  await expect(rows.nth(5)).toContainText('Washington, US (approximate)');
  await expect(rows.nth(5)).toContainText('Location: hostname');
  await expect(rows.nth(6)).toContainText('Anycast: served from many locations');
  await expect(rows.nth(6)).toContainText('Not placed: anycast');
  await openTab(page, 'Trace');
  await expect(page.getByText('1 of 3 Responding Hops could not be placed on the globe')).toBeVisible();

  const summary = page.getByRole('region', { name: 'Summary' });
  await expect(summary).toContainText('6 Hops: 3 responding, 1 silent, 2 internal');
  await expect(summary).toContainText('Destination reached');
  await expect(summary).toContainText('Total RTT to destination: 3.6 ms');
  await expect(summary).toContainText('Destination location: Anycast: served from many locations');
  await expect(page.getByRole('contentinfo')).toContainText('RIPE IPmap');

  // From the same Probe as the Route (#20).
  await openTab(page, 'HTTP & DNS');
  const httpCheck = page.getByRole('region', { name: 'HTTP Check' });
  await expect(httpCheck).toContainText('HTTP 200 over HTTP/2');
  await expect(httpCheck).toContainText('Waiting for first byte');
  await expect(httpCheck).toContainText('21 ms');
});

test('an enriched Hop shows its approximate location, or why it is not placed on the globe', async ({ page }) => {
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();

  // London in the GeoLite2 test database: 3.1 ms from the recording's Probe in Ashburn is too fast.
  await page.getByLabel('Website URL').fill('http://81.2.69.142/');
  await submit.click();

  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');
  await openTab(page, 'Hops');
  const destination = page.getByRole('region', { name: 'Hops' }).getByRole('row').nth(6);
  await expect(destination).toContainText('London, GB (approximate)');
  await expect(destination).toContainText('Not placed: implausible location for its round-trip time');
  // FR-10: the Summary gives the Destination's approximate location too.
  await openTab(page, 'Trace');
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText(
    'Destination location: London, GB (approximate)',
  );
});

test("the globe's markers are small and round, never stretched by the page's button height (#78)", async ({ page }) => {
  // Software-rendered WebGL (SwiftShader, as on a CI runner): the markers reach the page only when
  // the globe draws, which can lag Ready by seconds there, as in the #43 test below.
  test.slow();
  const slowGlobe = { timeout: 15_000 };
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await submit.click();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');

  // The recorded Route places the Origin, Hop 3 and Hop 5 on the globe.
  const markers = page.locator('.globe-marker');
  await expect(markers).toHaveCount(3, slowGlobe);
  for (const marker of await markers.all()) {
    const box = await marker.boundingBox();
    if (box === null) throw new Error('a marker is not rendered');
    const name = await marker.getAttribute('aria-label');
    expect(Math.abs(box.width - box.height), `${name} is as tall as it is wide`).toBeLessThanOrEqual(1);
  }
  for (const hop of await page.locator('.globe-marker--hop').all()) {
    const box = await hop.boundingBox();
    expect(box?.width, 'a Hop marker is a small dot').toBeLessThanOrEqual(9);
  }
});

test('a Hop can be inspected from the hop list by keyboard, with why it is not on the globe (#24)', async ({ page }) => {
  // Software-rendered WebGL (SwiftShader, as on a CI runner) keeps the page busy drawing the globe.
  test.slow();
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await submit.click();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');
  await openTab(page, 'Hops');

  const hopButton = page.getByRole('region', { name: 'Hops' }).getByRole('button', { name: 'Hop 6' });
  await hopButton.focus();
  await page.keyboard.press('Enter');

  // A Hop with no marker has its popup at its chip in the Hop strip, never on the globe (#72).
  const popup = page.locator('app-hop-strip').getByRole('dialog', { name: 'Hop 6' });
  await expect(popup).toBeVisible();
  await expect(popup).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('region', { name: 'Hops' }).getByRole('dialog')).toHaveCount(0);
  // Above the strip, starting over its chip.
  const chip = page.getByRole('list', { name: 'The Route, Hop by Hop' }).getByRole('button', { name: /^Hop 6/ });
  const [popupBox, chipBox] = [await popup.boundingBox(), await chip.boundingBox()];
  expect(popupBox && chipBox && popupBox.y + popupBox.height <= chipBox.y).toBe(true);
  expect(popupBox && chipBox && popupBox.x < chipBox.x + chipBox.width && popupBox.x + popupBox.width > chipBox.x).toBe(true);
  await expect(popup).toContainText('Destination (Hop 6)');
  await expect(popup).toContainText('Not placed: anycast');

  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(hopButton).toBeFocused();

  // A Silent Hop has no marker either: Space opens it too.
  await page.getByRole('region', { name: 'Hops' }).getByRole('button', { name: 'Hop 4' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog', { name: 'Hop 4' })).toContainText('Silent: did not answer');
});

test('picking a Placed Hop from the hop list opens its popup on the globe, which is always in view (#43, #69)', async ({ page }) => {
  // Software-rendered WebGL (SwiftShader, as on a CI runner) keeps the page busy drawing the globe.
  test.slow();
  // 1.1.1.1 is anycast, so never placed: the real stream is passed through with the Destination
  // (Hop 6) placed in Washington, near the recording's Probe in Ashburn.
  const placeDestination = (hop: unknown): unknown =>
    typeof hop === 'object' && hop !== null && 'index' in hop && hop.index === 6 && 'enriched' in hop && hop.enriched
      ? {
          ...hop,
          location: { city: 'Washington', country: 'US', point: { lat: 38.9, lng: -77.04 }, accuracyRadiusKm: 20 },
          placement: { placed: true, source: 'geolite2' },
        }
      : hop;
  await page.route(`${API_BASE_URL}/api/v1/traces/*/events`, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/^event: (\w+)\ndata: (.*)$/gm, (_line, event: string, data: string) => {
      const parsed: unknown = JSON.parse(data);
      const changed =
        event === 'hop'
          ? placeDestination(parsed)
          : event === 'completed' && typeof parsed === 'object' && parsed !== null && 'hops' in parsed && Array.isArray(parsed.hops)
            ? { ...parsed, hops: parsed.hops.map(placeDestination) }
            : parsed;
      return `event: ${event}\ndata: ${JSON.stringify(changed)}`;
    });
    await route.fulfill({ response, body });
  });

  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();
  // The globe needs WebGL. A test browser without it (a CI runner with no GPU and no SwiftShader)
  // should fail here, saying so, rather than time out on a popup that was never going to appear.
  const noWebGl = 'This test needs WebGL in the test browser, but the page shows the no-WebGL fallback or no globe';
  await expect(page.locator('app-globe-fallback'), noWebGl).toHaveCount(0);
  // The globe slows every step, and the stream above only arrives once the whole Trace is recorded.
  const slowGlobe = { timeout: 15_000 };
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await submit.click();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready', slowGlobe);

  const globe = page.locator('app-globe-view');
  await expect(globe.locator('canvas'), noWebGl).toBeAttached(slowGlobe);
  await openTab(page, 'Hops');
  const hopButton = page.getByRole('region', { name: 'Hops' }).getByRole('button', { name: 'Hop 6' });
  await hopButton.scrollIntoViewIfNeeded();
  // On a wide screen the globe stays in view beside the panel's tabs (#69).
  await expect(globe).toBeInViewport();
  await hopButton.focus();
  await page.keyboard.press('Enter');

  const popup = globe.getByRole('dialog', { name: 'Hop 6' });
  await expect(popup).toBeInViewport({ ratio: 1, ...slowGlobe });
  await expect(popup).toContainText('Washington, US', slowGlobe);
  await expect(hopButton).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(hopButton).toBeFocused();
});

test.describe('the Replay (#25)', () => {
  /** Traces 1.1.1.1, whose recording places Hop 3 in Ashburn and Hop 5 in Washington, until `ready`. */
  async function traceToReady(page: Page) {
    await page.goto('/');
    const submit = page.getByRole('button', { name: 'Trace route' });
    await expect(submit).toBeEnabled();
    await expect(page.locator('app-globe-fallback'), 'This test needs WebGL in the test browser').toHaveCount(0);
    await page.getByLabel('Website URL').fill('http://1.1.1.1/');
    await submit.click();
    await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready', { timeout: 15_000 });
    return page.getByRole('region', { name: 'Replay' });
  }

  test('a packet travels the Route once it is ready, and the Viewer can pause, restart and change the speed', async ({ page }) => {
    test.slow();
    const replay = await traceToReady(page);

    await expect(replay).toContainText('A replay of measured round-trip times, not live packets.');
    const packet = page.locator('.globe-packet');
    await expect(packet).toHaveCount(1);
    // globe.gl places the packet's element on screen with a CSS transform. The recorded Route is
    // short and mostly the pause at the Destination, so every frame of a whole loop is looked at.
    const placesOverMs = (ms: number) =>
      // The e2e project has no DOM types: the element is typed by the one property read.
      packet.evaluate(async (element: { style: { transform: string } }, until: number) => {
        const places = new Set<string>();
        const end = performance.now() + until;
        while (performance.now() < end) {
          places.add(element.style.transform);
          await new Promise((resolve) => setTimeout(resolve, 16));
        }
        return places.size;
      }, ms);
    expect(await placesOverMs(4000), 'the packet moves while playing').toBeGreaterThan(1);

    await replay.getByRole('button', { name: 'Pause' }).click();
    await expect(replay.getByRole('button', { name: 'Play' })).toBeVisible();
    expect(await placesOverMs(1000), 'the packet stands still while paused').toBe(1);
    await replay.getByRole('button', { name: 'Restart' }).click();
    await replay.getByRole('button', { name: 'Play' }).click();
    await expect(replay.getByRole('button', { name: 'Pause' })).toBeVisible();

    // One native select (#68): the keyboard picks a speed.
    const speed = replay.getByRole('combobox', { name: 'Speed' });
    await expect(speed).toHaveValue('1');
    await speed.focus();
    await page.keyboard.press('ArrowDown');
    await expect(speed).toHaveValue('2');
  });

  test('starts paused when the Viewer prefers reduced motion (FR-23), the strip following it without smooth scrolling (#71)', async ({ page }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const replay = await traceToReady(page);

    await expect(replay.getByRole('button', { name: 'Play' })).toBeVisible();
    await expect(page.locator('.globe-packet')).toHaveCount(1);
    const strip = page.getByRole('list', { name: 'The Route, Hop by Hop' });
    await expect(strip.locator('[aria-current="step"]')).toHaveText(/^Origin/);
    await expect(strip).toHaveCSS('scroll-behavior', 'auto');
  });

  test("sits at the Hop strip's left end, and marks the chip of the Hop the packet is at as it moves (#71)", async ({ page }) => {
    test.slow();
    const replay = await traceToReady(page);
    const strip = page.getByRole('list', { name: 'The Route, Hop by Hop' });

    const controls = await replay.boundingBox();
    const chips = await strip.boundingBox();
    expect(controls && chips, 'both are on screen').toBeTruthy();
    if (controls && chips) {
      expect(controls.x + controls.width, 'the controls come first, at the left end').toBeLessThanOrEqual(chips.x);
      expect(controls.y < chips.y + chips.height && chips.y < controls.y + controls.height, 'in one band').toBe(true);
    }

    const current = strip.locator('[aria-current="step"]');
    await expect(current).toHaveCount(1);
    // The recorded Route is Origin, Hop 3 and Hop 5 on the globe: from a restart the mark visits each
    // in turn. Every change of mark is recorded as it happens (#77), however busy the page is, rather
    // than looked for now and then; at 0.25x each leg takes 800 ms, so no frame can skip one.
    await replay.getByRole('combobox', { name: 'Speed' }).selectOption('0.25');
    // The e2e project has no DOM types: what is used of the list and the page is typed.
    interface Marks { marks?: Promise<string[]> }
    await strip.evaluate((list: { querySelector(selector: string): { textContent: string | null } | null }, until: number) => {
      const page = globalThis as unknown as Marks & {
        MutationObserver: new (callback: () => void) => { observe(target: unknown, options: object): void; disconnect(): void };
      };
      page.marks = new Promise((resolve) => {
        const names: string[] = [];
        const observer = new page.MutationObserver(note);
        function note() {
          const name = /^(Origin|Hop \d+)/.exec(list.querySelector('[aria-current="step"]')?.textContent?.trim() ?? '')?.[1];
          if (name !== undefined && names.at(-1) !== name) names.push(name);
          if (names.slice(-3).join() === 'Origin,Hop 3,Hop 5') done();
        }
        function done() {
          observer.disconnect();
          resolve(names);
        }
        observer.observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
        note();
        setTimeout(done, until);
      });
    }, 10_000);
    await replay.getByRole('button', { name: 'Restart' }).click();
    const marked = await page.evaluate(() => (globalThis as unknown as Marks).marks ?? Promise.resolve([]));
    // Before the restart the mark may have been anywhere: from it on, it is the Route in order.
    expect(marked.slice(-3)).toEqual(['Origin', 'Hop 3', 'Hop 5']);
    // The packet's chip is followed into view, except while a Hop is selected: its chip stays in view.
    await expect(current).toBeInViewport({ ratio: 0.9 });
    // At 4x the packet loops back to the Origin, at the strip's other end, within the wait. Chosen
    // first: a click outside a chip's popup (#72) closes it.
    await replay.getByRole('combobox', { name: 'Speed' }).selectOption('4');
    const last = strip.getByRole('button', { name: /^Hop 6/ });
    await last.click();
    await expect(last).toHaveAttribute('aria-expanded', 'true');
    await page.mouse.move(0, 0);
    await page.waitForTimeout(3000);
    await expect(last).toHaveAttribute('aria-expanded', 'true');
    await expect(last).toBeInViewport({ ratio: 0.9 });
  });
});

test.describe('the Viewer Location (#26)', () => {
  const VIEWER_LOCATION = `${API_BASE_URL}/api/v1/viewer-location`;

  /** Opens the page with a globe, recording every call to `/viewer-location`. */
  async function openWithGlobe(page: Page) {
    const fallbackCalls: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith(VIEWER_LOCATION)) fallbackCalls.push(request.url());
    });
    await page.goto('/');
    await expect(page.locator('app-globe-fallback'), 'This test needs WebGL in the test browser').toHaveCount(0);
    return fallbackCalls;
  }

  test("marks the browser's location on the globe, rounded, without a prompt on load or a call to the API", async ({ page, context }) => {
    test.slow();
    await context.grantPermissions(['geolocation']);
    // Somewhere stubbed in the browser: the real position and IP of the machine are never used.
    await context.setGeolocation({ latitude: 53.80081, longitude: -1.54912, accuracy: 30 });
    const fallbackCalls = await openWithGlobe(page);

    await expect(page.locator('.globe-viewer')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show my location' }).click();

    await expect(page.getByTestId('viewer-location-status')).toHaveText(
      'Shown as the blue ring, from your browser, to about 10 km.',
    );
    const marker = page.locator('.globe-viewer');
    await expect(marker).toHaveCount(1);
    await expect(marker).toHaveAttribute('title', 'You (not the trace origin)');
    expect(fallbackCalls, 'browser coordinates never go to the API').toEqual([]);
  });

  test('falls back to the IP when geolocation is denied, naming only the country when that is all it knows', async ({ page, context }) => {
    await context.clearPermissions();
    // The test API sees only localhost: the answer is stubbed rather than taken from any real IP.
    await page.route(VIEWER_LOCATION, (route) =>
      route.fulfill({ json: { source: 'ip', city: null, country: 'BT', point: null, accuracyRadiusKm: null } }),
    );
    const fallbackCalls = await openWithGlobe(page);

    await page.getByRole('button', { name: 'Show my location' }).click();

    await expect(page.getByTestId('viewer-location-status')).toHaveText('You (not the trace origin): somewhere in Bhutan');
    await expect(page.locator('.globe-viewer')).toHaveCount(0);
    expect(fallbackCalls).toHaveLength(1);
  });

  test('says "Location unavailable" when neither the browser nor the IP gives a location', async ({ page, context }) => {
    await context.clearPermissions();
    // The real API, asked from localhost, which GeoLite2 knows nothing about.
    await openWithGlobe(page);

    await page.getByRole('button', { name: 'Show my location' }).click();

    await expect(page.getByTestId('viewer-location-status')).toHaveText('Location unavailable');
    await expect(page.getByRole('button', { name: 'Trace route' })).toBeEnabled();
  });
});

test('the Walkthrough opens on a Trace, moves from the URL Lesson through the Path and Round trips Lessons, opens Silent hops from a hop row, moves on to the HTTP and Limits Lessons, and ends with Done (#60, #62, #63, #64, #65)', async ({ page }) => {
  // Six Lessons, three of them turning the globe to their Hop: the globe slows every move.
  test.slow();
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await submit.click();

  // The Walkthrough has its own tab (#69).
  await openTab(page, 'Walkthrough');
  const entry = page.getByRole('button', { name: 'Walk through this Trace' });
  await expect(entry).toBeVisible();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');
  // It never opens by itself.
  await expect(page.getByRole('region', { name: 'Walkthrough' })).toHaveCount(0);

  await entry.click();
  const walkthrough = page.getByRole('region', { name: 'Walkthrough' });
  const heading = walkthrough.getByRole('heading', { level: 3 });
  await expect(heading).toHaveText('What the URL asks for');
  await expect(heading).toBeFocused();
  await expect(walkthrough).toContainText('1.1.1.1 is already an IP address, so no DNS lookup was needed');

  await walkthrough.getByRole('button', { name: 'Next: Path' }).click();
  await expect(heading).toHaveText('How traceroute finds the path');
  await expect(heading).toBeFocused();
  await expect(walkthrough).toContainText('Measured by the Probe: Globalping probe, Ashburn, US (AS14618)');
  await expect(walkthrough).toContainText('The Probe found 6 Hops on the way to 1.1.1.1. The Destination answered at Hop 6.');
  // Opening the Lesson never leaves it. The Destination Hop is anycast, so its popup is open at its
  // chip in the Hop strip, beside the Lesson; the Lesson's own link takes the focus there (#72).
  await expect(heading).toBeInViewport();
  const popup = page.locator('app-hop-strip').getByRole('dialog', { name: 'Hop 6' });
  await expect(popup).toBeInViewport({ ratio: 1 });
  await walkthrough.getByRole('button', { name: 'Show Hop 6 in the Hop strip' }).click();
  await expect(page.getByRole('list', { name: 'The Route, Hop by Hop' }).getByRole('button', { name: /^Hop 6/ })).toBeFocused();
  await expect(popup).toBeVisible();

  // The Walkthrough tab is still open, at the Path Lesson.
  await expect(page.getByRole('tab', { name: 'Walkthrough' })).toHaveAttribute('aria-selected', 'true');
  await expect(heading).toHaveText('How traceroute finds the path');
  await walkthrough.getByRole('button', { name: 'Next: Round trips' }).click();
  await expect(heading).toHaveText('How far a round trip can go');

  // A Silent row's own link, on the Hops tab, opens the Silent hops Lesson on the Walkthrough tab (#63, #69).
  await openTab(page, 'Hops');
  const hops = page.getByRole('region', { name: 'Hops' });
  await hops.getByRole('row').filter({ has: page.getByRole('button', { name: 'Hop 4', exact: true }) })
    .getByRole('button', { name: 'Explain Silent Hops' }).click();
  await expect(heading).toHaveText('Why some Hops stay quiet');
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(walkthrough).toContainText('Of the 6 Hops the Probe found, 1 was Silent and 2 were Internal.');
  await expect(walkthrough).toContainText('Hop 4 never answered, yet Hop 5 beyond it did');

  // The HTTP Lesson draws the HTTP Check's time to scale, against the average round trip to the Destination (#64).
  await walkthrough.getByRole('button', { name: 'Next: HTTP' }).click();
  await expect(heading).toHaveText('What the HTTP Check measured');
  await expect(heading).toBeFocused();
  await expect(walkthrough.getByRole('list', { name: 'Where the 41 ms went' })).toBeVisible();
  await expect(walkthrough).toContainText('The TCP handshake took 4 ms, about one round trip, matching the 3.6 ms average round trip the traceroute measured to the Destination.');

  // The Limits Lesson closes the cycle; this Destination is anycast, so it says why it isn't placed (#65).
  await walkthrough.getByRole('button', { name: 'Next: Limits' }).click();
  await expect(heading).toHaveText('What this Trace cannot show');
  await expect(heading).toBeFocused();
  await expect(walkthrough).toContainText('This Trace was measured from one place: the Globalping Probe in Ashburn, US (AS14618).');
  await expect(walkthrough).toContainText("RIPE IPmap's lookup found the Destination, 1.1.1.1, to be anycast");

  // Nothing follows the Limits Lesson, so Next is Done, which closes the Walkthrough.
  await walkthrough.getByRole('button', { name: 'Done' }).click();
  await expect(walkthrough).toHaveCount(0);
  await expect(entry).toBeFocused();
});

test('the Round trips Lesson shows a Hop placed implausibly far for its round-trip time as the counter-example (#62)', async ({ page }) => {
  // The Lesson turns the globe to its Hop, and the globe slows every move.
  test.slow();
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();
  // London in the GeoLite2 test database: 3.1 ms from the recording's Probe in Ashburn is too fast.
  await page.getByLabel('Website URL').fill('http://81.2.69.142/');
  await submit.click();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');

  await openTab(page, 'Walkthrough');
  await page.getByRole('button', { name: 'Walk through this Trace' }).click();
  const walkthrough = page.getByRole('region', { name: 'Walkthrough' });
  await walkthrough.getByRole('navigation', { name: 'Lessons' }).getByRole('button', { name: 'Round trips' }).click();

  await expect(walkthrough.getByRole('heading', { level: 3 })).toHaveText('How far a round trip can go');
  const counterExample = walkthrough.getByRole('group', { name: 'Hop 6, placed in London, United Kingdom by a database' });
  await expect(counterExample).toContainText('faster than light allows');
  await expect(walkthrough).toContainText('That is physically impossible, so the location is wrong and Hop 6 is not drawn on the globe.');
});

test.describe('the docked panel at 1100 px (#69)', () => {
  test.use({ viewport: { width: 1100, height: 800 } });

  test('the page never scrolls: the panel scrolls inside itself, whatever tab is open', async ({ page }) => {
    await page.goto('/');
    const submit = page.getByRole('button', { name: 'Trace route' });
    await expect(submit).toBeEnabled();
    await page.getByLabel('Website URL').fill('http://1.1.1.1/');
    await submit.click();
    await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');

    const pageScrolls = () =>
      // The e2e project has no DOM types: the one property read is typed.
      page.evaluate(() => {
        const root = (globalThis as unknown as { document: { documentElement: { scrollHeight: number; clientHeight: number; scrollWidth: number; clientWidth: number } } }).document.documentElement;
        return root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth;
      });
    const globe = page.locator('app-globe-view, app-globe-fallback');

    for (const name of ['Trace', 'Hops', 'HTTP & DNS', 'Walkthrough'] as const) {
      await openTab(page, name);
      expect(await pageScrolls(), `the page scrolls with the ${name} tab open`).toBe(false);
      await expect(globe).toBeInViewport();
    }

    // Every Hop fits the panel on two lines, with every field and no sideways scroll (#68 D1).
    await openTab(page, 'Hops');
    expect(await scrollsSideways(page.getByRole('region', { name: 'Hops' })), 'the hop list scrolls sideways').toBe(false);

    // The longest content, an open Lesson, scrolls inside the tab panel, never the page.
    await openTab(page, 'Walkthrough');
    await page.getByRole('button', { name: 'Walk through this Trace' }).click();
    await page.getByRole('region', { name: 'Walkthrough' }).getByRole('button', { name: 'Next: Path' }).click();
    expect(await pageScrolls()).toBe(false);
    await expect(page.getByRole('tabpanel')).toHaveCSS('overflow-y', 'auto');
  });
  test('the Hop strip lies under the globe and its zoom controls, follows a selection from the Hops tab, and works by keyboard (#70)', async ({ page }) => {
    // Software-rendered WebGL (SwiftShader, as on a CI runner) keeps the page busy drawing the globe.
    test.slow();
    await page.goto('/');
    const submit = page.getByRole('button', { name: 'Trace route' });
    await expect(submit).toBeEnabled();
    await expect(page.getByRole('list', { name: 'The Route, Hop by Hop' })).toHaveCount(0);
    await page.getByLabel('Website URL').fill('http://1.1.1.1/');
    await submit.click();
    await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');

    const strip = page.getByRole('list', { name: 'The Route, Hop by Hop' });
    const chips = strip.getByRole('button');
    await expect(chips).toHaveCount(1 + 6);
    // Chrome puts a space between the chip's block-level parts, before each comma.
    await expect(chips.last()).toHaveAccessibleName(/^Hop 6\s?, Destination\s?, Anycast\s?, 3\.6 ms average round trip$/);

    // Under the globe, reaching the bottom of the screen, with the zoom controls above it.
    const globe = page.locator('app-globe-view, app-globe-fallback');
    const stripBox = await strip.boundingBox();
    const globeBox = await globe.boundingBox();
    if (stripBox === null || globeBox === null) throw new Error('the strip or the globe is not rendered');
    expect(globeBox.y + globeBox.height).toBeLessThanOrEqual(stripBox.y + 1);
    expect(stripBox.y + stripBox.height).toBeGreaterThan(800 - 40);
    const zoomOut = page.getByRole('button', { name: 'Zoom out' });
    if ((await zoomOut.count()) > 0) {
      const zoomBox = await zoomOut.boundingBox();
      if (zoomBox === null) throw new Error('the zoom controls are not rendered');
      expect(zoomBox.y + zoomBox.height).toBeLessThanOrEqual(stripBox.y);
    }

    // A selection made in the Hops tab marks its chip and brings it into view.
    await openTab(page, 'Hops');
    await page.getByRole('region', { name: 'Hops' }).getByRole('button', { name: 'Hop 6' }).click();
    await expect(chips.last()).toHaveAttribute('aria-expanded', 'true');
    await expect(chips.last()).toBeInViewport({ ratio: 1 });

    // One tab stop: the selected chip. The arrow keys move between chips; Enter or Space selects.
    await chips.last().focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(chips.nth(4)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(chips.nth(4)).toHaveAttribute('aria-expanded', 'true');
    // A Silent Hop has no marker: its popup opens at its chip, never in the Hops tab (#72).
    await expect(page.locator('app-hop-strip').getByRole('dialog', { name: 'Hop 4' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('region', { name: 'Hops' }).getByRole('dialog')).toHaveCount(0);
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');
    await expect(chips.first()).toHaveAttribute('aria-expanded', 'true');
  });
});

test.describe('the bottom sheet at 390 px (#73)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  /** Whether the page itself scrolls, in either direction. */
  const pageScrolls = (page: Page) =>
    // The e2e project has no DOM types: the one property read is typed.
    page.evaluate(() => {
      const root = (globalThis as unknown as { document: { documentElement: { scrollHeight: number; clientHeight: number; scrollWidth: number; clientWidth: number } } }).document.documentElement;
      return root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth;
    });

  async function traceToReady(page: Page) {
    await page.goto('/');
    const submit = page.getByRole('button', { name: 'Trace route' });
    await expect(submit).toBeEnabled();
    await page.getByLabel('Website URL').fill('http://1.1.1.1/');
    await submit.click();
    await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready', { timeout: 15_000 });
  }

  test('the globe fills the screen above the Hop strip and a collapsed sheet, and a Trace runs to its Walkthrough', async ({ page }) => {
    test.slow();
    await traceToReady(page);

    // Collapsed: the header, the URL form and the phase indicator; no tabs.
    const handle = page.getByRole('button', { name: 'Trace details' });
    await expect(handle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('heading', { level: 1, name: 'Voyager' })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'About & privacy' })).toBeInViewport();
    await expect(page.getByLabel('Website URL')).toBeInViewport();
    await expect(page.locator('app-phase-indicator .phases')).toBeInViewport();
    await expect(page.getByRole('tablist')).toBeHidden();
    expect(await pageScrolls(page), 'the page scrolls').toBe(false);

    // The globe, then the strip just above the sheet, which reaches the bottom of the screen.
    const globe = await page.locator('app-globe-view, app-globe-fallback').boundingBox();
    const strip = await page.getByRole('list', { name: 'The Route, Hop by Hop' }).boundingBox();
    const sheet = await handle.boundingBox();
    if (globe === null || strip === null || sheet === null) throw new Error('the globe, the strip or the sheet is not rendered');
    expect(globe.width).toBe(390);
    expect(globe.y + globe.height).toBeLessThanOrEqual(strip.y + 1);
    expect(strip.y + strip.height).toBeLessThanOrEqual(sheet.y);
    expect(sheet.y - (strip.y + strip.height), 'the strip sits just above the sheet').toBeLessThan(24);

    // Replay is play/pause only, still saying what it plays.
    const replay = page.getByRole('region', { name: 'Replay' });
    if ((await replay.count()) > 0) {
      await expect(replay.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveAccessibleDescription('A replay of measured round-trip times, not live packets.');
      await expect(replay.getByRole('button', { name: 'Restart' })).toBeHidden();
      await expect(replay.getByRole('combobox', { name: 'Speed' })).toBeHidden();
    }

    // Expanded: the tabs too, and the Walkthrough opens there; the page still never scrolls.
    await handle.click();
    await expect(handle).toHaveAttribute('aria-expanded', 'true');
    // Expanded, the header folds to one row and the globe keeps at least 200 px (#68 D2).
    const expandedGlobe = await page.locator('app-globe-view, app-globe-fallback').boundingBox();
    expect(expandedGlobe?.height, 'the globe left above the expanded sheet').toBeGreaterThanOrEqual(200);
    await expect(page.getByText('See the network route to a website, replayed on a globe.')).toBeHidden();
    await openTab(page, 'Hops');
    expect(await scrollsSideways(page.getByRole('region', { name: 'Hops' })), 'the hop list scrolls sideways').toBe(false);
    await openTab(page, 'Walkthrough');
    await page.getByRole('button', { name: 'Walk through this Trace' }).click();
    const walkthrough = page.getByRole('region', { name: 'Walkthrough' });
    const heading = walkthrough.getByRole('heading', { level: 3 });
    await expect(heading).toHaveText('What the URL asks for');
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await walkthrough.getByRole('button', { name: 'Next: Path' }).click();
    await expect(heading).toHaveText('How traceroute finds the path');
    await expect(heading).toBeInViewport();
    expect(await pageScrolls(page), 'the page scrolls').toBe(false);
    // The handle stays in reach however far the sheet is scrolled, and collapses it.
    await expect(handle).toBeInViewport();
    await handle.click();
    await expect(page.getByRole('tablist')).toBeHidden();
    await expect(page.getByLabel('Website URL')).toBeInViewport();
  });

  test('the handle expands and collapses the sheet from the keyboard and by dragging, and an Explain link expands it', async ({ page }) => {
    test.slow();
    await traceToReady(page);
    const handle = page.getByRole('button', { name: 'Trace details' });

    await handle.focus();
    await page.keyboard.press('Enter');
    await expect(handle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('tablist')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(handle).toHaveAttribute('aria-expanded', 'false');

    const drag = async (byPx: number) => {
      const box = await handle.boundingBox();
      if (box === null) throw new Error('the handle is not rendered');
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - byPx / 2, { steps: 5 });
      await page.mouse.move(x, y - byPx, { steps: 5 });
      await page.mouse.up();
    };
    await drag(250);
    await expect(handle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('tablist')).toBeVisible();
    // A short drag lets the sheet fall back where it was.
    await drag(-20);
    await expect(handle).toHaveAttribute('aria-expanded', 'true');
    await drag(-250);
    await expect(handle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('tablist')).toBeHidden();

    // Opening a tab in a sheet scrolled past the tabs goes back to them.
    await handle.click();
    await openTab(page, 'Hops');
    await page.getByRole('region', { name: 'Hops' }).getByRole('row').last().scrollIntoViewIfNeeded();
    await openTab(page, 'Trace');
    const explain = page.getByRole('region', { name: 'Summary' }).getByRole('button', { name: 'Explain the Path' });
    await expect(explain).toBeInViewport();

    // An Explain link opens its Lesson on the Walkthrough tab, the sheet expanded.
    await explain.click();
    await expect(handle).toHaveAttribute('aria-expanded', 'true');
    const heading = page.getByRole('region', { name: 'Walkthrough' }).getByRole('heading', { level: 3 });
    await expect(heading).toHaveText('How traceroute finds the path');
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
  });
});

test('About & privacy opens as a modal dialog over the page, and Escape gives the focus back to its button (#74)', async ({ page }) => {
  await page.goto('/');
  const about = page.getByRole('button', { name: 'About & privacy' });
  await about.click();

  const dialog = page.getByRole('dialog', { name: 'About & privacy' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('The Route is measured from a Globalping Probe, not from your device.');
  // Modal: the page behind it is inert, so the URL field can't be reached.
  await expect(page.getByLabel('Website URL')).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Website URL')).not.toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(about).toBeFocused();

  await about.press('Enter');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(about).toBeFocused();
  await expect(page.getByRole('contentinfo')).toContainText('OurAirports');
});
