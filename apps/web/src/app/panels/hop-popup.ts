import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, input, output } from '@angular/core';
import { KEEPS_POPUP } from '../trace/selection';
import type { HopDetails } from './route-text';

/** A click this far (px) from where the mouse went down was a drag, such as rotating the globe. */
const DRAG_PX = 5;

/** Where Escape belongs to the typing, which it clears or cancels, rather than to the popup. */
const TEXT_FIELD = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/**
 * The popup of one Hop, or the Origin (FR-17): lays out the text from `hopDetails` or `originDetails`.
 * Non-modal, so focus stays where it was (NFR-4). It asks to close on an Escape nothing else has
 * handled, outside a text field, or on a click outside it that doesn't pick another Hop.
 */
@Component({
  selector: 'app-hop-popup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'onEscape($event)',
    '(document:mousedown)': 'onMouseDown($event)',
    '(document:click)': 'onDocumentClick($event)',
  },
  template: `
    <div class="hop-popup" role="dialog" [attr.aria-label]="details().name" aria-live="polite">
      <h3>{{ details().title }}</h3>
      <dl>
        @for (field of details().fields; track field.label) {
          <dt>{{ field.label }}</dt>
          <dd>{{ field.value }}</dd>
        }
      </dl>
      @if (details().source; as source) {
        <p class="source">{{ source }}</p>
      }
      @if (details().reason; as reason) {
        <p class="reason">{{ reason }}</p>
      }
    </div>
  `,
  styles: `
    /* A box of its own, so scrolling it into view in the hop list brings all of it (#69). */
    :host {
      display: block;
      scroll-margin-block: 0.5rem;
    }
    .hop-popup {
      min-width: 14rem;
      max-width: 20rem;
      padding: 0.5rem 0.75rem;
      border: 1px solid var(--line);
      border-radius: 0.375rem;
      background: var(--raised);
      color: var(--text);
      box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
      font-size: 0.85rem;
      text-align: left;
    }
    h3 {
      margin: 0 0 0.25rem;
      font-size: 1rem;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.125rem 0.5rem;
      margin: 0;
    }
    dt {
      color: var(--muted);
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .source {
      margin: 0.375rem 0 0;
      color: var(--muted);
    }
    .reason {
      margin: 0.375rem 0 0;
      color: var(--warn);
    }
  `,
})
export class HopPopup {
  readonly details = input.required<HopDetails>();
  readonly closed = output();
  /** Scrolls itself into view as it opens, for a popup in the hop list; focus stays where it is. */
  readonly reveal = input(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private down: { x: number; y: number } | null = null;

  constructor() {
    afterNextRender(() => {
      const host = this.host.nativeElement;
      // jsdom has no scrollIntoView.
      if (this.reveal() && typeof host.scrollIntoView === 'function') host.scrollIntoView({ block: 'nearest' });
    });
  }

  /** Escape closes the popup, unless something else has handled it or it belongs to a text field. */
  protected onEscape(event: Event): void {
    if (event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest(TEXT_FIELD) !== null) return;
    event.preventDefault();
    this.closed.emit();
  }

  protected onMouseDown(event: MouseEvent): void {
    this.down = { x: event.clientX, y: event.clientY };
  }

  protected onDocumentClick(event: MouseEvent): void {
    const down = this.down;
    this.down = null;
    if (down !== null && Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAG_PX) return;
    const target = event.target;
    if (!(target instanceof Node) || this.host.nativeElement.contains(target)) return;
    if (target instanceof Element && target.closest(`[${KEEPS_POPUP}]`) !== null) return;
    this.closed.emit();
  }
}
