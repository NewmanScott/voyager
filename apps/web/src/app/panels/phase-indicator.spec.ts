import { render, screen } from '@testing-library/angular';
import type { ClientPhase } from '../trace/trace-store';
import { PhaseIndicator } from './phase-indicator';

async function renderPhase(phase: ClientPhase) {
  return render(PhaseIndicator, { inputs: { phase } });
}

describe('PhaseIndicator (FR-5, #68 D7)', () => {
  it('leaves the line "Phase: Ready" to assistive technology while the phase indicator shows the Phase', async () => {
    await renderPhase('ready');

    const announcement = screen.getByTestId('phase-announcement');
    expect(announcement.textContent.trim()).toBe('Phase: Ready');
    expect(announcement.classList).toContain('visually-hidden');
  });

  it('shows the line where the phase indicator has no stop for the Phase', async () => {
    await renderPhase('submitting');

    const announcement = screen.getByTestId('phase-announcement');
    expect(announcement.textContent.trim()).toBe('Phase: Starting the Trace…');
    expect(announcement.classList).not.toContain('visually-hidden');
  });

  it('gives each stop a short label for a narrow screen beside its full one', async () => {
    const { container } = await renderPhase('tracing');

    const stops = [...container.querySelectorAll('li')].map((stop) => [
      stop.querySelector('.full')?.textContent.trim(),
      stop.querySelector('.short')?.textContent.trim(),
    ]);
    expect(stops).toEqual([
      ['Resolving DNS', 'DNS'],
      ['Tracing the Route', 'Route'],
      ['Locating Hops', 'Locations'],
      ['Ready', 'Ready'],
    ]);
  });
});
