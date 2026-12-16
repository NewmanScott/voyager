import { fireEvent, render, screen } from '@testing-library/angular';
import type { ReplayClock, ReplaySpeed } from '../globe/replay';
import { ReplayControls } from './replay-controls';

async function renderControls(clock: Partial<ReplayClock> = {}) {
  const togglePlaying = vi.fn<() => void>();
  const restart = vi.fn<() => void>();
  const speedChange = vi.fn<(speed: ReplaySpeed) => void>();
  const view = await render(ReplayControls, {
    inputs: { clock: { elapsedMs: 0, speed: 1, playing: true, ...clock } },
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

  it('offers speeds from 0.25× to 4×, with the current one chosen', async () => {
    await renderControls({ speed: 2 });

    const speeds = screen.getByRole('radiogroup', { name: 'Speed' });
    const options = screen.getAllByRole('radio');
    expect(speeds).toBeTruthy();
    expect(options.map((option) => option.closest('label')?.textContent.trim())).toEqual([
      '0.25×',
      '0.5×',
      '1×',
      '2×',
      '4×',
    ]);
    expect(screen.getByRole('radio', { name: '2×' })).toHaveProperty('checked', true);
  });

  it('changes the speed when another is chosen', async () => {
    const { speedChange } = await renderControls({ speed: 1 });

    fireEvent.click(screen.getByRole('radio', { name: '0.25×' }));

    expect(speedChange).toHaveBeenCalledWith(0.25);
  });
});
