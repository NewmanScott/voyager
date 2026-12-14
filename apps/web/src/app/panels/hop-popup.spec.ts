import { render, screen } from '@testing-library/angular';
import type { Hop, Origin, Placement } from '@voyager/contracts';
import { HopPopup } from './hop-popup';
import { hopDetails, originDetails, type HopDetails } from './route-text';

const RTT = { minMs: 1.9, avgMs: 2.1, maxMs: 2.4, samples: 3 };

function responding(placement: Placement = { placed: true, source: 'geolite2' }): Extract<Hop, { kind: 'responding' }> {
  return {
    index: 5,
    kind: 'responding',
    enriched: true,
    ip: '89.160.20.128',
    hostname: 'edge.example.net',
    rtt: RTT,
    lossPercent: 0,
    network: { asn: 29518, organisation: 'Bredband2 AB' },
    location: { city: 'Linköping', country: 'SE', point: { lat: 58.4, lng: 15.6 }, accuracyRadiusKm: 76 },
    placement,
  };
}

const ORIGIN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Ashburn, US (AS14618)',
  network: { asn: 14618, organisation: 'Amazon.com, Inc.' },
  location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
};

async function renderPopup(details: HopDetails) {
  const closed = vi.fn<() => void>();
  const view = await render(HopPopup, { inputs: { details }, on: { closed } });
  return { ...view, closed, dialog: screen.getByRole('dialog', { name: details.name }) };
}

describe('HopPopup (FR-17)', () => {
  it('shows a Placed Hop: address, hostname, network, approximate location, RTT min/avg/max and loss', async () => {
    const { dialog } = await renderPopup(hopDetails(responding(), null));

    expect(dialog.getAttribute('aria-label')).toBe('Hop 5');
    expect(dialog.textContent).toContain('89.160.20.128');
    expect(dialog.textContent).toContain('edge.example.net');
    expect(dialog.textContent).toContain('AS29518 Bredband2 AB');
    expect(dialog.textContent).toContain('Linköping, SE (approximate)');
    expect(dialog.textContent).toContain('1.9 / 2.1 / 2.4 ms');
    expect(dialog.textContent).toContain('0 %');
    expect(dialog.textContent).not.toContain('Not placed');
  });

  it.each([
    ['no-location', 'Not placed: no location'],
    ['country-only', 'Not placed: country only'],
    ['implausible', 'Not placed: implausible location for its round-trip time'],
  ] as const)('explains why an Unplaced Hop (%s) is not on the globe', async (reason, text) => {
    const { dialog } = await renderPopup(hopDetails(responding({ placed: false, reason }), null));

    expect(dialog.textContent).toContain(text);
  });

  it('shows a Silent Hop as "No response", and that it did not answer', async () => {
    const { dialog } = await renderPopup(hopDetails({ index: 3, kind: 'silent', enriched: false, lossPercent: 100 }, null));

    expect(dialog.getAttribute('aria-label')).toBe('Hop 3');
    expect(dialog.textContent).toContain('No response');
    expect(dialog.textContent).toContain('100 %');
    expect(dialog.textContent).toContain('Silent: did not answer');
  });

  it('shows an Internal Hop as "Internal hop" with its latency, and why it has no location', async () => {
    const { dialog } = await renderPopup(hopDetails({ index: 1, kind: 'internal', enriched: false, rtt: RTT }, null));

    expect(dialog.textContent).toContain('Internal hop');
    expect(dialog.textContent).toContain('1.9 / 2.1 / 2.4 ms');
    expect(dialog.textContent).toContain('Internal: a private or reserved address, so it has no location');
  });

  it('titles the Destination as the Destination', async () => {
    const { dialog } = await renderPopup(hopDetails(responding(), '89.160.20.128'));

    expect(screen.getByRole('heading', { name: 'Destination (Hop 5)' })).toBeTruthy();
    expect(dialog.getAttribute('aria-label')).toBe('Hop 5');
  });

  it('shows the Origin: its Probe, network and approximate location', async () => {
    const { dialog } = await renderPopup(originDetails(ORIGIN));

    expect(dialog.textContent).toContain('Globalping probe, Ashburn, US (AS14618)');
    expect(dialog.textContent).toContain('AS14618 Amazon.com, Inc.');
    expect(dialog.textContent).toContain('Ashburn, US (approximate)');
  });

  it('is non-modal and has its contents announced politely (NFR-4)', async () => {
    const { dialog } = await renderPopup(hopDetails(responding(), null));

    expect(dialog.getAttribute('aria-modal')).not.toBe('true');
    expect(dialog.getAttribute('aria-live')).toBe('polite');
  });

  it('closes on Escape', async () => {
    const { closed } = await renderPopup(hopDetails(responding(), null));

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('leaves Escape alone when something else has already handled it', async () => {
    const { closed } = await renderPopup(hopDetails(responding(), null));

    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    handled.preventDefault();
    document.dispatchEvent(handled);

    expect(closed).not.toHaveBeenCalled();
  });

  it('leaves Escape to a text field, where it clears or cancels the typing', async () => {
    const { closed } = await renderPopup(hopDetails(responding(), null));
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', '');
    document.body.append(input, textarea, editable);

    for (const field of [input, textarea, editable]) {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }

    expect(closed).not.toHaveBeenCalled();
    input.remove();
    textarea.remove();
    editable.remove();
  });

  it('closes on Escape from a button, such as the Hop button in the list', async () => {
    const { closed } = await renderPopup(hopDetails(responding(), null));
    const button = document.createElement('button');
    document.body.append(button);

    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(closed).toHaveBeenCalledOnce();
    button.remove();
  });

  it('closes on a click outside it, but not on a click inside it', async () => {
    const { closed, dialog } = await renderPopup(hopDetails(responding(), null));

    dialog.click();
    expect(closed).not.toHaveBeenCalled();

    document.body.click();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('stays open on a click in the hop list or on a marker, which picks a Hop instead', async () => {
    const { closed } = await renderPopup(hopDetails(responding(), null));
    const row = document.createElement('div');
    row.setAttribute('data-keeps-popup', '');
    const cell = row.appendChild(document.createElement('span'));
    document.body.appendChild(row);

    cell.click();

    expect(closed).not.toHaveBeenCalled();
    row.remove();
  });

  it('stays open when the Viewer drags the globe round', async () => {
    const { closed } = await renderPopup(hopDetails(responding(), null));

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 100 }));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 160, clientY: 120 }));

    expect(closed).not.toHaveBeenCalled();
  });
});
