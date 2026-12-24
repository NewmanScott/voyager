import { render, screen } from '@testing-library/angular';
import type { Hop } from '@voyager/contracts';
import type { HopSelection } from '../trace/selection';
import { HopList } from './hop-list';

const RTT = { minMs: 1.9, avgMs: 2.1, maxMs: 2.4, samples: 3 };

const HOPS: Hop[] = [
  { index: 1, kind: 'internal', enriched: false, rtt: RTT },
  { index: 2, kind: 'silent', enriched: false, lossPercent: 100 },
  {
    index: 3,
    kind: 'responding',
    enriched: true,
    ip: '89.160.20.128',
    hostname: null,
    rtt: RTT,
    lossPercent: 0,
    network: { asn: 29518, organisation: 'Bredband2 AB' },
    location: { city: null, country: 'SE', point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'country-only' },
  },
];

async function renderList(inputs: { selectedHop?: HopSelection | null; highlightedHop?: HopSelection | null } = {}) {
  const selectedHopChange = vi.fn<(hop: HopSelection | null) => void>();
  const highlightedHopChange = vi.fn<(hop: HopSelection | null) => void>();
  const view = await render(HopList, {
    inputs: { hops: HOPS, selectedHop: null, highlightedHop: null, ...inputs },
    on: { selectedHopChange, highlightedHopChange },
  });
  return { ...view, selectedHopChange, highlightedHopChange };
}

const rowOf = (name: string) => screen.getByRole('button', { name }).closest('li') as HTMLElement;

describe('HopList: linked to the globe (FR-14)', () => {
  it('says a Hop can be clicked for its address, network and packet loss, as part of the list\'s description (#109)', async () => {
    await renderList();
    expect(
      screen.queryByRole('list', { description: /Click or tap a Hop to see its address, network and packet loss\./ }),
    ).not.toBeNull();
  });

  it('gives each Hop a native button, so Enter and Space open its popup from the keyboard (NFR-4)', async () => {
    const { selectedHopChange } = await renderList();
    const button = screen.getByRole('button', { name: 'Hop 3' });

    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    button.focus();
    // A browser turns Enter or Space on a focused button into this click.
    button.click();

    expect(selectedHopChange).toHaveBeenCalledWith(3);
    expect(document.activeElement).toBe(button);
  });

  it('highlights a Hop while the pointer is over its row, or its button has focus', async () => {
    const { highlightedHopChange } = await renderList();
    const row = rowOf('Hop 1');

    row.dispatchEvent(new MouseEvent('mouseenter'));
    row.dispatchEvent(new MouseEvent('mouseleave'));
    screen.getByRole('button', { name: 'Hop 3' }).dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    screen.getByRole('button', { name: 'Hop 3' }).dispatchEvent(new FocusEvent('focusout', { bubbles: true }));

    expect(highlightedHopChange.mock.calls).toEqual([[1], [null], [3], [null]]);
  });

  it('keeps the focused Hop highlighted when the pointer leaves another row', async () => {
    const { highlightedHopChange } = await renderList();
    screen.getByRole('button', { name: 'Hop 3' }).dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    rowOf('Hop 1').dispatchEvent(new MouseEvent('mouseenter'));
    rowOf('Hop 1').dispatchEvent(new MouseEvent('mouseleave'));

    expect(highlightedHopChange.mock.calls.at(-1)).toEqual([3]);
  });

  it('keeps the hovered Hop highlighted when focus leaves another Hop button', async () => {
    const { highlightedHopChange } = await renderList();
    rowOf('Hop 1').dispatchEvent(new MouseEvent('mouseenter'));

    screen.getByRole('button', { name: 'Hop 3' }).dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    screen.getByRole('button', { name: 'Hop 3' }).dispatchEvent(new FocusEvent('focusout', { bubbles: true }));

    expect(highlightedHopChange.mock.calls.at(-1)).toEqual([1]);
  });

  it('marks the row of the Hop highlighted on the globe, and the row whose popup is open', async () => {
    await renderList({ highlightedHop: 2, selectedHop: 3 });

    expect(rowOf('Hop 2').classList).toContain('highlighted');
    expect(rowOf('Hop 1').classList).not.toContain('highlighted');
    expect(screen.getByRole('button', { name: 'Hop 3' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Hop 1' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('shows only the highlight it is given, so it never drifts from the globe', async () => {
    const { highlightedHopChange } = await renderList({ highlightedHop: 2 });

    rowOf('Hop 2').dispatchEvent(new MouseEvent('mouseleave'));

    expect(highlightedHopChange).toHaveBeenCalledWith(null);
    expect(rowOf('Hop 2').classList).toContain('highlighted');
  });

  it('never shows a popup: the globe or the Hop strip holds it (#72)', async () => {
    await renderList({ selectedHop: 3 });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Hop 3' }).getAttribute('aria-expanded')).toBe('true');
  });
});

/*
 * #72: without WebGL, or for a Hop with no marker, the popup opens at its chip in the Hop strip, not
 * under its row. What these tests checked here (the popup's text and why the Hop is not on the globe,
 * the focus staying put as it opens, Escape closing it) is now checked at the chip, in the App's tests
 * of the Hop strip (viewer-shell.spec.ts).
 */
describe('HopList without WebGL (FR-27)', () => {
  it('marks the selected row, with no popup under it', async () => {
    await renderList({ selectedHop: 3 });

    expect(rowOf('Hop 3').classList).toContain('selected');
    expect(screen.getAllByRole('listitem')).toHaveLength(HOPS.length);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
