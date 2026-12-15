import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import { KEEPS_POPUP } from '../trace/selection';

/** The panel's tabs (#69), in order. */
export const VIEWER_TABS = ['trace', 'walkthrough', 'hops', 'http-dns'] as const;
export type ViewerTab = (typeof VIEWER_TABS)[number];

const TAB_LABELS: Record<ViewerTab, string> = {
  trace: 'Trace',
  walkthrough: 'Walkthrough',
  hops: 'Hops',
  'http-dns': 'HTTP & DNS',
};

/** The id of a tab's button, which names the tab panel while that tab is open. */
export function viewerTabId(tab: ViewerTab): string {
  return `viewer-tab-${tab}`;
}

/**
 * The panel's tab list (#69), after the WAI-ARIA tabs pattern: only the open tab is in the tab order,
 * and the arrow keys, Home and End move between tabs, opening each as the focus lands on it. The Hops
 * tab counts the Hops arrived. Switching tabs never closes a Hop's popup: the selection is the page's.
 */
@Component({
  selector: 'app-viewer-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { [KEEPS_POPUP]: '' },
  template: `
    <div class="tabs" role="tablist" aria-label="Trace details">
      @for (tab of tabs; track tab) {
        <button
          type="button"
          role="tab"
          [id]="tabId(tab)"
          [attr.data-tab]="tab"
          [attr.aria-selected]="tab === selected()"
          [attr.aria-controls]="panelId()"
          [tabIndex]="tab === selected() ? 0 : -1"
          (click)="selectedChange.emit(tab)"
          (keydown)="onKey($event)"
        >
          {{ labels[tab] }}
          @if (tab === 'hops' && hopCount() > 0) {
            <span class="count">{{ hopCount() }}</span>
          }
        </button>
      }
    </div>
  `,
  styles: `
    .tabs {
      display: flex;
      gap: 0.25rem;
      padding-inline: 0.75rem;
      border-bottom: 1px solid var(--line);
      overflow-x: auto;
      scrollbar-width: none;
    }
    [role='tab'] {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      min-height: 2.75rem;
      padding: 0 0.6rem;
      border: 0;
      border-bottom: 2px solid transparent;
      margin-bottom: -1px;
      background: none;
      color: var(--muted);
      font: inherit;
      font-size: 0.875rem;
      cursor: pointer;
    }
    [role='tab']:hover {
      color: var(--text);
    }
    [role='tab'][aria-selected='true'] {
      border-bottom-color: var(--accent);
      color: var(--text);
      font-weight: 600;
    }
    [role='tab']:focus-visible {
      outline-offset: -2px;
    }
    .count {
      min-width: 1.25rem;
      padding: 0 0.3rem;
      border-radius: 0.25rem;
      background: var(--raised);
      color: var(--muted);
      font-size: 0.75rem;
      font-weight: 600;
      line-height: 1.25rem;
      text-align: center;
    }
  `,
})
export class ViewerTabs {
  readonly selected = input.required<ViewerTab>();
  /** The id of the tab panel the tabs control. */
  readonly panelId = input.required<string>();
  /** How many Hops have arrived, shown on the Hops tab once there is one. */
  readonly hopCount = input(0);
  readonly selectedChange = output<ViewerTab>();

  protected readonly tabs = VIEWER_TABS;
  protected readonly labels = TAB_LABELS;
  protected readonly tabId = viewerTabId;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Arrow keys move to the next or previous tab, wrapping round; Home and End to the first and last. */
  protected onKey(event: KeyboardEvent): void {
    const index = VIEWER_TABS.indexOf(this.selected());
    const last = VIEWER_TABS.length - 1;
    const moves: Partial<Record<string, number>> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const to = moves[event.key];
    const tab = to === undefined ? undefined : VIEWER_TABS[to];
    if (tab === undefined) return;
    event.preventDefault();
    this.selectedChange.emit(tab);
    this.host.nativeElement.querySelector<HTMLElement>(`[data-tab="${tab}"]`)?.focus();
  }
}
