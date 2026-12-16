import { fireEvent, render, screen } from '@testing-library/angular';
import type { ReplaySpeed } from '../globe/replay';
import { ReplayControls } from './replay-controls';

async function renderControls(state: { playing?: boolean; speed?: ReplaySpeed } = {}) {
  const togglePlaying = vi.fn<() => void>();
  const restart = vi.fn<() => void>();
  const speedChange = vi.fn<(speed: ReplaySpeed) => void>();
  const view = await render(ReplayControls, {
    inputs: { speed: 1, playing: true, ...state },
    on: { togglePlaying, restart, speedChange },
  });
  return { ...view, togglePlaying, restart, speedChange };
}

describe('ReplayControls (FR-22)', () => {
  it('says it is a Replay of measured round-trip times, not live packets', async () => {
    await renderControls();

    const region = screen.getByRole('region', { name: 'Replay' });
    expect(region.textContent).toContain('A replay of measured round-trip times, not live packets.');
  });

  it('describes play/pause as that Replay, so it says so where it is the only control shown (#73)', async () => {
    await renderControls();

    expect(
      screen.queryByRole('button', { name: 'Pause', description: 'A replay of measured round-trip times, not live packets.' }),
    ).not.toBeNull();
  });

  it('pauses from the Pause button while playing', async () => {
    const { togglePlaying } = await renderControls({ playing: true });

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(togglePlaying).toHaveBeenCalledTimes(1);
  });

  it('offers Play while paused', async () => {
    await renderControls({ playing: false });

    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('restarts the Replay', async () => {
    const { restart } = await renderControls();

    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it('offers speeds from 0.25× to 4× in one compact Speed control, with the current one chosen (#68 D3)', async () => {
    await renderControls({ speed: 2 });

    const speed = screen.getByRole('combobox', { name: 'Speed' });
    const options = screen.getAllByRole('option');
    expect(options.map((option) => option.textContent.trim())).toEqual(['0.25×', '0.5×', '1×', '2×', '4×']);
    expect((speed as HTMLSelectElement).value).toBe('2');
    expect(screen.getByRole('option', { name: '2×' })).toHaveProperty('selected', true);
  });

  it('changes the speed when another is chosen', async () => {
    const { speedChange } = await renderControls({ speed: 1 });

    fireEvent.change(screen.getByRole('combobox', { name: 'Speed' }), { target: { value: '0.25' } });

    expect(speedChange).toHaveBeenCalledWith(0.25);
  });

  it('keeps its hint for assistive technology, the page showing it in the globe\'s caption (#68 D3)', async () => {
    await renderControls();

    expect(screen.getByText('A replay of measured round-trip times, not live packets.').classList).toContain('visually-hidden');
  });
});
