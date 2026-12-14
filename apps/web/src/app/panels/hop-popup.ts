import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import type { HopDetails } from './route-text';

/** A click this far (px) from where the mouse went down was a drag, such as rotating the globe. */
const DRAG_PX = 5;

/**
 * Marks where a click leaves the popup open: the hop list and the globe markers, where a click picks a
 * Hop and so switches the popup instead.
 */
export const KEEPS_POPUP = 'data-keeps-popup';

/**
 * The popup of one Hop, or the Origin (FR-17): lays out the text from `hopDetails` or `originDetails`.
 * Non-modal, so focus stays where it was (NFR-4). It asks to close on Escape, or on a click outside
 * it that doesn't pick another Hop.
 */
@Component({
  selector: 'app-hop-popup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'closed.emit()',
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
      @if (details().reason; as reason) {
        <p class="reason">{{ reason }}</p>
      }
    </div>
  `,
  styles: `
    .hop-popup {
      min-width: 14rem;
      max-width: 20rem;
      padding: 0.5rem 0.75rem;
      border-radius: 0.375rem;
      background: #fff;
      color: #111;
      box-shadow: 0 2px 10px rgb(0 0 0 / 35%);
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
      color: #555;
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .reason {
      margin: 0.375rem 0 0;
      color: #8a4b00;
    }
  `,
})
export class HopPopup {
  readonly details = input.required<HopDetails>();
  readonly closed = output();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private down: { x: number; y: number } | null = null;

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
