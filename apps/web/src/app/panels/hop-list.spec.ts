import { render, screen, within } from '@testing-library/angular';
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

async function renderList(
  inputs: { selectedHop?: HopSelection | null; highlightedHop?: HopSelection | null; inlinePopup?: boolean } = {},
) {
  const selectedHopChange = vi.fn<(hop: HopSelection | null) => void>();
  const highlightedHopChange = vi.fn<(hop: HopSelection | null) => void>();
  const view = await render(HopList, {
    inputs: { hops: HOPS, destinationIp: null, selectedHop: null, highlightedHop: null, inlinePopup: false, ...inputs },
    on: { selectedHopChange, highlightedHopChange },
  });
  return { ...view, selectedHopChange, highlightedHopChange };
}

const rowOf = (name: string) => screen.getByRole('button', { name }).closest('tr') as HTMLElement;

describe('HopList: linked to the globe (FR-14)', () => {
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

  it('opens the popup from a click anywhere on the row', async () => {
    const { selectedHopChange } = await renderList();

    within(rowOf('Hop 2')).getByText('No response').click();

    expect(selectedHopChange).toHaveBeenCalledWith(2);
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

  it('leaves the popup to the globe when there is one', async () => {
    await renderList({ selectedHop: 3 });

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('HopList without WebGL (FR-27)', () => {
  it('shows the popup under the selected row, with why the Hop is not on the globe', async () => {
    await renderList({ selectedHop: 3, inlinePopup: true });

    const dialog = screen.getByRole('dialog', { name: 'Hop 3' });
    expect(dialog.textContent).toContain('Not placed: country only');
    expect(dialog.closest('tr')?.previousElementSibling).toBe(rowOf('Hop 3'));
  });

  it('scrolls the popup into view as it opens, leaving focus on the Hop button (NFR-4)', async () => {
    // jsdom has no scrollIntoView: give elements one for this test only.
    const scrolled = vi.fn<(options?: ScrollIntoViewOptions) => void>();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrolled, configurable: true });
    try {
      const { rerender, detectChanges } = await renderList({ inlinePopup: true });
      const button = screen.getByRole('button', { name: 'Hop 3' });
      button.focus();

      await rerender({ partialUpdate: true, inputs: { selectedHop: 3 } });
      detectChanges();

      expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
      const [target] = scrolled.mock.contexts;
      expect(target instanceof Element && target.contains(screen.getByRole('dialog', { name: 'Hop 3' }))).toBe(true);
      expect(document.activeElement).toBe(button);
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('closes the popup on Escape', async () => {
    const { selectedHopChange } = await renderList({ selectedHop: 3, inlinePopup: true });

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(selectedHopChange).toHaveBeenCalledWith(null);
  });
});
