import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Every WCAG 2.0, 2.1 and 2.2 rule at levels A and AA (axe's tags), the bar NFR-4 sets. */
const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Scans the page as it stands with axe and fails on any WCAG 2.2 AA violation (NFR-4, #75).
 * The globe's WebGL canvas is left out: axe can't read what it draws, and its markers' and
 * popups' own HTML is still scanned.
 */
export async function expectNoAccessibilityViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA).exclude('app-globe-view canvas').analyze();
  const violations = results.violations.map((violation) => ({
    rule: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map((node) => ({ target: node.target.join(' '), summary: node.failureSummary })),
  }));
  expect(violations, 'WCAG 2.2 AA violations found by axe').toEqual([]);
}
