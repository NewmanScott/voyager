import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, inject, input, model } from '@angular/core';
import { isSheetDrag, sheetDragHeight, sheetExpandedAfterDrag } from './bottom-sheet';

/** A press on the handle in progress: where it began, and how tall the sheet was then. */
interface Press {
  readonly pointerId: number;
  readonly startY: number;
  readonly startHeight: number;
  dragging: boolean;
}

/**
 * The bottom sheet's handle on a narrow screen (#73, FR-28): a button that expands and collapses the
 * sheet by tap or keyboard, saying which it is (`aria-expanded`). Dragging it with a pointer is an
 * enhancement over the button: the sheet follows the pointer, then settles expanded or collapsed.
 * The page shows it only on a narrow screen; the docked panel has none.
 */
@Component({
  selector: 'app-sheet-handle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="handle"
      aria-label="Trace details"
      [attr.aria-expanded]="expanded()"
      [attr.aria-controls]="controls()"
      (click)="onClick()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerEnd($event)"
      (pointercancel)="onPointerEnd($event)"
    ></button>
  `,
  styles: `
    :host {
      display: block;
    }
    /* The whole width is the target; the bar in its middle is what it looks like. */
    .handle {
      display: block;
      width: 100%;
      height: 1.75rem;
      padding: 0;
      border: 0;
      border-radius: 1rem 1rem 0 0;
      background: none;
      cursor: grab;
      /* The pointer drags the sheet, never the page. */
      touch-action: none;
    }
    .handle::after {
      content: '';
      display: block;
      width: 2.5rem;
      height: 0.25rem;
      margin: 0 auto;
      border-radius: 0.125rem;
      background: var(--faint);
      transition: background-color 120ms ease-out;
    }
    .handle:hover::after,
    .handle:active::after {
      background: var(--muted);
    }
    .handle:active {
      cursor: grabbing;
    }
    .handle:focus-visible {
      outline-offset: -2px;
    }
  `,
})
export class SheetHandle {
  /** Whether the sheet is expanded. */
  readonly expanded = model.required<boolean>();
  /** The id of the part of the sheet the handle shows and hides. */
  readonly controls = input.required<string>();
  /** The sheet, which follows the pointer while it is dragged. */
  readonly sheet = input.required<HTMLElement>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private press: Press | null = null;
  /** A drag just ended: the click the browser fires after it is not a tap. */
  private dragged = false;

  protected onClick(): void {
    if (this.dragged) {
      this.dragged = false;
      return;
    }
    this.expanded.update((expanded) => !expanded);
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.dragged = false;
    // Captured from the start: the handle is short, and the first move of a drag leaves it.
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.press = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: this.sheet().getBoundingClientRect().height,
      dragging: false,
    };
  }

  protected onPointerMove(event: PointerEvent): void {
    const press = this.press;
    if (press?.pointerId !== event.pointerId) return;
    const dragPx = press.startY - event.clientY;
    if (!press.dragging) {
      if (!isSheetDrag(dragPx)) return;
      press.dragging = true;
      // While it follows the pointer, the sheet shows all it holds, expanded or not.
      this.sheet().classList.add('sheet-dragging');
    }
    this.sheet().style.height = `${String(sheetDragHeight(press.startHeight, dragPx, window.innerHeight))}px`;
  }

  protected onPointerEnd(event: PointerEvent): void {
    const press = this.press;
    if (press?.pointerId !== event.pointerId) return;
    this.press = null;
    if (!press.dragging) return;
    // A cancelled drag is followed by no click, so there is none to skip.
    this.dragged = event.type === 'pointerup';
    const sheet = this.sheet();
    sheet.classList.remove('sheet-dragging');
    sheet.style.removeProperty('height');
    this.expanded.set(sheetExpandedAfterDrag(this.expanded(), press.startY - event.clientY));
  }

  /**
   * An expanded sheet scrolls as a whole (#73): scrolled past the top of the part this handle shows
   * and hides, it goes back there, just under the handle. The docked panel has no handle in view and
   * never scrolls as a whole, so there this does nothing.
   */
  revealControlled(): void {
    const controlled = this.document.getElementById(this.controls());
    if (controlled === null) return;
    const pastTop = this.host.nativeElement.getBoundingClientRect().bottom - controlled.getBoundingClientRect().top;
    if (pastTop > 0) this.sheet().scrollTop -= pastTop;
  }
}
