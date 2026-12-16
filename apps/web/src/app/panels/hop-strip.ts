import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  DestroyRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Hop, Origin } from '@voyager/contracts';
import { type HopSelection, KEEPS_POPUP } from '../trace/selection';
import { hopChip, originChip } from './route-text';

/** How far past a chip the strip scrolls to bring it into view, so the edge fade never hides it. */
const SCROLL_MARGIN_PX = 32;
/** How far a popup at a chip keeps from the strip's ends. */
const POPUP_INSET_PX = 8;

/**
 * The Hop strip (#70, FR-43): the Route in order along the bottom of the stage, an Origin chip then
 * one chip per Hop. It shares the page's one selection and highlight (FR-14) with the globe and the
 * hop list: a click selects, a hover or the focus highlights, and a selection made elsewhere marks
 * its chip and scrolls it into view. During a Replay the chip of the Hop the packet is at is marked
 * current and followed into view (#71, FR-46). One tab stop; the arrow keys, Home and End move between chips.
 *
 * The popup it is given as content (#72) opens above the selected chip and follows it as the strip
 * scrolls, kept inside the strip's ends: the page gives it the popup of a Hop with no marker on the
 * globe, and of every Hop without WebGL, so a selection never has to leave the tab the Viewer reads.
 */
@Component({
  selector: 'app-hop-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A click on a chip picks a Hop: it never closes the popup.
  host: { [KEEPS_POPUP]: '', '(window:resize)': 'measureFades(); placePopup()' },
  template: `
    <ol
      #list
      class="chips"
      aria-label="The Route, Hop by Hop"
      [class.fade-start]="fadeStart()"
      [class.fade-end]="fadeEnd()"
      (scroll)="measureFades(); placePopup()"
      (pointerenter)="pointerInside = true"
      (pointerleave)="pointerInside = false"
    >
      @for (chip of chips(); track chip.selection; let i = $index) {
        <li>
          <button
            type="button"
            class="chip"
            [class.quiet]="chip.quiet"
            [class.destination]="chip.destination"
            [class.origin]="chip.selection === 'origin'"
            [class.selected]="selectedHop() === chip.selection"
            [class.highlighted]="highlightedHop() === chip.selection"
            [class.current]="currentHop() === chip.selection"
            [attr.aria-expanded]="selectedHop() === chip.selection"
            [attr.aria-current]="currentHop() === chip.selection ? 'step' : null"
            [tabIndex]="i === tabStop() ? 0 : -1"
            (click)="selectedHopChange.emit(chip.selection)"
            (keydown)="onKeydown($event)"
            (mouseenter)="hover(chip.selection)"
            (mouseleave)="hover(null)"
            (focusin)="focus(i, chip.selection)"
            (focusout)="focus(null, null)"
          >
            <!-- Named by its own text (WCAG 2.5.3): the hidden commas and words only make it read as a sentence. -->
            <span class="label"
              >@if (currentHop() === chip.selection) {<span class="packet" aria-hidden="true"></span>}{{ chip.label }}@if (chip.destination) {<span class="visually-hidden">, </span><span class="mark">Destination</span>}</span>
            <span class="visually-hidden">, </span><span class="place">{{ chip.place }}</span>
            @if (chip.rtt; as rtt) {
              <span class="visually-hidden">, </span><span class="rtt">{{ rtt }}<span class="visually-hidden"> average round trip</span></span>
            }
          </button>
        </li>
      }
    </ol>
    <!-- Outside the list, whose sideways scroll would clip it. -->
    <div #popup class="chip-popup"><ng-content /></div>
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      min-width: 0;
    }
    /* Above the strip, over the globe's lower edge, at the selected chip (placed by placePopup). */
    .chip-popup {
      position: absolute;
      z-index: 3;
      bottom: calc(100% + 0.375rem);
      left: 0;
      max-width: calc(100% - 1rem);
    }
    .chip-popup:empty {
      display: none;
    }
    .chips {
      display: flex;
      align-items: stretch;
      margin: 0;
      padding: 0.25rem 0.125rem;
      list-style: none;
      overflow-x: auto;
      scrollbar-width: thin;
      overscroll-behavior-x: contain;
      --fade: 2.5rem;
    }
    /*
     * A selection made elsewhere, or the Replay's packet (#71), glides its chip into view; under
     * reduced motion it jumps there.
     */
    @media (prefers-reduced-motion: no-preference) {
      .chips {
        scroll-behavior: smooth;
      }
    }
    /* Chips lie beyond an edge: it fades, so the strip reads as going on. */
    .chips.fade-start {
      mask-image: linear-gradient(to right, transparent, #000 var(--fade));
    }
    .chips.fade-end {
      mask-image: linear-gradient(to left, transparent, #000 var(--fade));
    }
    .chips.fade-start.fade-end {
      mask-image: linear-gradient(to right, transparent, #000 var(--fade), #000 calc(100% - var(--fade)), transparent);
    }
    li {
      display: flex;
      flex: none;
      align-items: center;
    }
    /* The line between chips: the Route itself, in the lines' quiet colour (amber is selection's). */
    li + li::before {
      content: '';
      width: 0.75rem;
      height: 1px;
      background: var(--edge);
    }
    .chip {
      /* Holds its visually hidden words, so they never widen the strip's scroll. */
      position: relative;
      display: grid;
      align-content: start;
      gap: 0.0625rem;
      min-width: 6.5rem;
      max-width: 10rem;
      min-height: 0;
      height: 100%;
      padding: 0.375rem 0.625rem;
      border: 1px solid var(--line);
      border-radius: 0.5rem;
      background: var(--raised);
      color: var(--text);
      font-size: 0.75rem;
      line-height: 1.3;
      text-align: left;
      cursor: pointer;
    }
    .chip:hover,
    .chip.highlighted {
      border-color: var(--faint);
    }
    .label {
      display: flex;
      gap: 0.375rem;
      align-items: baseline;
      color: var(--muted);
    }
    /* The Route's end: said in words, and with the brighter edge of a control. */
    .mark {
      color: var(--text);
      font-weight: 600;
    }
    .chip.destination {
      border-color: var(--edge);
    }
    .place {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 600;
    }
    .rtt {
      color: var(--data);
    }
    /* Silent and Internal Hops: present on the Route, but not places. */
    .chip.quiet {
      border-style: dashed;
      background: transparent;
    }
    .chip.quiet .place {
      color: var(--muted);
      font-weight: 400;
      font-style: italic;
    }
    /*
     * Where the Replay's packet is (#71): the packet's own pale dot beside the label and a bright
     * edge. Not amber, which is selection's, so a chip can be both and say so.
     */
    .packet {
      flex: none;
      align-self: center;
      width: 0.4375rem;
      height: 0.4375rem;
      border-radius: 50%;
      background: #fff4e0;
      box-shadow: 0 1px 4px rgb(255 170 80 / 55%);
    }
    .chip.current {
      border-color: var(--text);
      border-style: solid;
    }
    /* Selected (its popup open): amber, the selection colour, as in the hop list. */
    .chip.selected {
      border-color: var(--accent);
      border-style: solid;
      background: color-mix(in srgb, var(--accent) 16%, var(--raised));
    }
  `,
})
export class HopStrip {
  readonly origin = input<Origin | null>(null);
  readonly hops = input.required<readonly Hop[]>();
  /** So the Destination's chip can be marked. */
  readonly destinationIp = input<string | null>(null);
  /** The Hop highlighted here, on the globe or in the hop list (FR-14); never one of the strip's own. */
  readonly highlightedHop = input<HopSelection | null>(null);
  readonly highlightedHopChange = output<HopSelection | null>();
  /** The Hop whose popup is open (FR-17). */
  readonly selectedHop = input<HopSelection | null>(null);
  readonly selectedHopChange = output<HopSelection | null>();
  /** The Hop the Replay's packet is at (#71); `null` with no Replay. */
  readonly currentHop = input<HopSelection | null>(null);

  private readonly list = viewChild.required<ElementRef<HTMLOListElement>>('list');
  private readonly popup = viewChild.required<ElementRef<HTMLElement>>('popup');
  private readonly destroyRef = inject(DestroyRef);

  protected readonly chips = computed(() => {
    const origin = this.origin();
    const destinationIp = this.destinationIp();
    return [...(origin === null ? [] : [originChip(origin)]), ...this.hops().map((hop) => hopChip(hop, destinationIp))];
  });

  /** The chip with the focus, by position; `null` while the focus is outside the strip. */
  private readonly focused = signal<number | null>(null);
  /** The strip's one tab stop: the chip with the focus, else the selected chip, else the first. */
  protected readonly tabStop = computed(() => {
    const focused = this.focused();
    if (focused !== null) return focused;
    const selected = this.selectedHop();
    const position = this.chips().findIndex((chip) => chip.selection === selected);
    return Math.max(position, 0);
  });

  /** The pointer is over the strip, so the Replay leaves its scroll alone. */
  protected pointerInside = false;

  protected readonly fadeStart = signal(false);
  protected readonly fadeEnd = signal(false);

  constructor() {
    // A selection made anywhere brings its chip into view.
    afterRenderEffect(() => {
      const selected = this.selectedHop();
      untracked(() => {
        this.scrollToChip(selected);
      });
    });
    // The Replay's chip follows the packet into view, unless the Viewer is in the strip reading it,
    // or has a Hop selected: its chip (and a popup attached to it) stays in view.
    afterRenderEffect(() => {
      const current = this.currentHop();
      untracked(() => {
        if (this.focused() === null && !this.pointerInside && this.selectedHop() === null) this.scrollToChip(current);
      });
    });
    // Chips arrive as Hops stream in: the end fade follows them.
    afterRenderEffect(() => {
      this.chips();
      untracked(() => {
        this.measureFades();
      });
    });
    // The popup given as content opens at the selected chip. Placed when the selection or the chips
    // change, and when the popup changes size (it arrives, or its Hop is enriched); never on every
    // render, as the Replay renders the page each frame.
    afterRenderEffect(() => {
      this.selectedHop();
      this.chips();
      untracked(() => {
        this.placePopup();
      });
    });
    afterNextRender(() => {
      // jsdom has no ResizeObserver.
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        this.placePopup();
      });
      observer.observe(this.popup().nativeElement);
      this.destroyRef.onDestroy(() => {
        observer.disconnect();
      });
    });
  }

  /** Moves this chip into focus, so the Viewer is taken to the Hop there (a Lesson's "Show Hop N"). */
  focusChip(selection: HopSelection): void {
    const position = this.chips().findIndex((chip) => chip.selection === selection);
    this.list().nativeElement.querySelectorAll<HTMLButtonElement>('button')[position]?.focus();
  }

  /**
   * Lines the popup up with the selected chip's start, as the strip scrolls, without letting it run
   * past either end of the strip.
   */
  protected placePopup(): void {
    const popup = this.popup().nativeElement;
    if (popup.childElementCount === 0) return;
    const position = this.chips().findIndex((chip) => chip.selection === this.selectedHop());
    const chip = this.list().nativeElement.querySelectorAll<HTMLButtonElement>('button')[position];
    // Placed against its containing block: this strip, or the page's band around it and the Replay
    // controls (#71), so the popup may reach over them rather than cover them.
    const host = popup.offsetParent instanceof HTMLElement ? popup.offsetParent : popup.parentElement;
    if (chip === undefined || host === null) return;
    const chipStart = chip.getBoundingClientRect().left - host.getBoundingClientRect().left;
    const latest = host.clientWidth - popup.offsetWidth - POPUP_INSET_PX;
    popup.style.left = `${String(Math.max(POPUP_INSET_PX, Math.min(chipStart, latest)))}px`;
  }

  /** Fades an edge only when chips lie beyond it. */
  protected measureFades(): void {
    const { scrollLeft, scrollWidth, clientWidth } = this.list().nativeElement;
    this.fadeStart.set(scrollLeft > 1);
    this.fadeEnd.set(scrollLeft + clientWidth < scrollWidth - 1);
  }

  private scrollToChip(selection: HopSelection | null): void {
    if (selection === null) return;
    const position = this.chips().findIndex((chip) => chip.selection === selection);
    const list = this.list().nativeElement;
    const item = list.children.item(position);
    if (!(item instanceof HTMLElement)) return;
    const start = item.offsetLeft - list.offsetLeft;
    const end = start + item.offsetWidth;
    let left: number;
    if (start - SCROLL_MARGIN_PX < list.scrollLeft) left = start - SCROLL_MARGIN_PX;
    else if (end + SCROLL_MARGIN_PX > list.scrollLeft + list.clientWidth) left = end + SCROLL_MARGIN_PX - list.clientWidth;
    else return;
    // Smooth by the strip's CSS, unless the Viewer prefers reduced motion.
    list.scrollLeft = Math.max(left, 0);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const current = this.focused();
    if (current === null) return;
    const last = this.chips().length - 1;
    const next =
      event.key === 'ArrowRight'
        ? Math.min(current + 1, last)
        : event.key === 'ArrowLeft'
          ? Math.max(current - 1, 0)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    this.list().nativeElement.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  }

  /**
   * The chip under the pointer and the chip with the focus decide what the strip asks to highlight,
   * the hovered one first, so neither clears the other (as in the hop list).
   */
  private hovered: HopSelection | null = null;
  private focusedSelection: HopSelection | null = null;

  protected hover(selection: HopSelection | null): void {
    this.hovered = selection;
    this.highlightedHopChange.emit(this.hovered ?? this.focusedSelection);
  }

  protected focus(position: number | null, selection: HopSelection | null): void {
    this.focused.set(position);
    this.focusedSelection = selection;
    this.highlightedHopChange.emit(this.hovered ?? this.focusedSelection);
  }
}
