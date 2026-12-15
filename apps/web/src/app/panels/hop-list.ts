import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output } from '@angular/core';
import type { Hop } from '@voyager/contracts';
import { PREFERS_REDUCED_MOTION } from '../globe/replay-player';
import { type HopSelection, KEEPS_POPUP } from '../trace/selection';
import type { HopExplain, HopExplanation } from '../walkthrough/hop-explanations';
import { HopPopup } from './hop-popup';
import { selectionDetails, toHopRow } from './route-text';

/**
 * Every Hop of the Route in TTL order, filled in as each is discovered and updated as it is enriched
 * (FR-6, FR-11, FR-12), with the reason a Hop is not placed (FR-13). Linked to the globe both ways
 * (FR-14): it highlights and selects Hops, and shows the Hops highlighted and selected on the globe.
 * Each Hop's button is the keyboard path to its popup (NFR-4).
 */
@Component({
  selector: 'app-hop-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HopPopup],
  // A click in the list picks a Hop, or does nothing: it never closes the popup.
  host: { [KEEPS_POPUP]: '' },
  template: `
    <section aria-labelledby="hops-heading">
      <h2 id="hops-heading">Hops</h2>
      <!-- #69: seven columns don't fit the docked panel; the table scrolls sideways rather than squeeze. -->
      <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Hop</th>
            <th scope="col">Address</th>
            <th scope="col">Hostname</th>
            <th scope="col">Network</th>
            <th scope="col">Location</th>
            <th scope="col">Average RTT</th>
            <th scope="col">Loss</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.index) {
            <!-- #63: only Silent and Internal rows and rows where the ASN changes have one. -->
            @let explanation = explanations().get(row.index);
            <tr
              [class]="row.kind"
              [class.highlighted]="highlightedHop() === row.index"
              [class.selected]="selectedHop() === row.index"
              (click)="selectedHopChange.emit(row.index)"
              (mouseenter)="hover(row.index)"
              (mouseleave)="hover(null)"
            >
              <td>
                <button
                  type="button"
                  class="hop-button"
                  [attr.data-hop]="row.index"
                  [attr.aria-expanded]="selectedHop() === row.index"
                  (focusin)="focus(row.index)"
                  (focusout)="focus(null)"
                >
                  Hop {{ row.index }}
                </button>
              </td>
              <td>
                @if (row.kind === 'responding') {
                  <code>{{ row.address }}</code>
                } @else {
                  {{ row.address }}
                  @if (explanation) {
                    <button type="button" class="explain-link explain" (click)="onExplain($event, row.index, explanation)">{{ explanation.label }}</button>
                  }
                }
              </td>
              <td>{{ row.hostname }}</td>
              <td>
                {{ row.network }}
                @if (row.kind === 'responding' && explanation) {
                  <button type="button" class="explain-link explain" (click)="onExplain($event, row.index, explanation)">{{ explanation.label }}</button>
                }
              </td>
              <td>
                {{ row.location }}
                @if (row.locationSource; as source) {
                  <span class="source">{{ source }}</span>
                }
                @if (row.unplacedReason; as reason) {
                  <span class="unplaced">{{ reason }}</span>
                }
              </td>
              <td>{{ row.rtt }}</td>
              <td>{{ row.loss }}</td>
            </tr>
            @if (selectedHop() === row.index && inlineDetails(); as details) {
              <tr class="popup-row">
                <td colspan="7">
                  <app-hop-popup [details]="details" [reveal]="revealPopup()" (closed)="selectedHopChange.emit(null)" />
                </td>
              </tr>
            }
          }
        </tbody>
      </table>
      </div>
    </section>
  `,
  styles: `
    .table-scroll {
      overflow-x: auto;
    }
    table {
      min-width: 38rem;
    }
    code {
      white-space: nowrap;
    }
    th,
    td {
      text-align: left;
      vertical-align: top;
      padding: 0.35rem 0.5rem;
    }
    h2 {
      margin-inline: 0.5rem;
    }
    .source {
      display: block;
      font-size: 0.85em;
      color: var(--muted);
    }
    .unplaced {
      display: block;
      font-size: 0.85em;
      color: var(--warn);
    }
    .silent,
    .internal {
      color: var(--muted);
      font-style: italic;
    }
    tbody tr {
      cursor: pointer;
    }
    /* Pointed at here or on the globe: a quiet lift. Selected (its popup open): amber, the selection colour. */
    tr.highlighted {
      background: var(--raised);
    }
    tr.selected {
      background: color-mix(in srgb, var(--accent) 14%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
    }
    .hop-button {
      min-height: 0;
      padding: 0;
      border: 0;
      background: none;
      font: inherit;
      color: inherit;
      text-decoration: underline dotted;
      text-underline-offset: 0.2em;
      cursor: pointer;
      white-space: nowrap;
    }
    tr {
      scroll-margin-top: 1rem;
    }
    tr.popup-row {
      cursor: auto;
    }
    /* Small and quiet under the cell's own text, like the location source: the row stays the subject. */
    .explain {
      display: block;
      font-size: 0.85em;
      font-style: normal;
      text-align: start;
    }
  `,
})
export class HopList {
  readonly hops = input.required<readonly Hop[]>();
  /** So the popup can title the Hop that is the Destination. */
  readonly destinationIp = input<string | null>(null);
  /**
   * The Hop highlighted here or on the globe (FR-14). An input and an output rather than a `model`:
   * the list never keeps a highlight of its own, so it can't drift from the globe's.
   */
  readonly highlightedHop = input<HopSelection | null>(null);
  readonly highlightedHopChange = output<HopSelection | null>();
  /** The Hop whose popup is open (FR-17). */
  readonly selectedHop = input<HopSelection | null>(null);
  readonly selectedHopChange = output<HopSelection | null>();
  /**
   * The popup opens under its row when the globe has no marker to hold it: for a Hop with no marker,
   * or for any Hop without WebGL (FR-27).
   */
  readonly inlinePopup = input(false);
  /**
   * Whether an inline popup scrolls itself into view as it opens: yes for a Hop the Viewer picks, no for
   * one a Lesson opens, which never scrolls away from the Lesson (#60).
   */
  readonly revealPopup = input(true);
  /** The rows with an "Explain" link, by Hop index, and the Lesson each opens (#63). */
  readonly explanations = input<ReadonlyMap<number, HopExplanation>>(new Map());
  readonly explain = output<HopExplain>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly prefersReducedMotion = inject(PREFERS_REDUCED_MOTION);

  /**
   * Scrolls Hop `index`'s row to the top of the view, so its popup under it shows too, and gives its
   * button the focus. Smooth, unless the Viewer prefers reduced motion.
   */
  reveal(index: number): void {
    const button = this.host.nativeElement.querySelector<HTMLElement>(`[data-hop="${String(index)}"]`);
    if (button === null) return;
    button.closest('tr')?.scrollIntoView({ block: 'start', behavior: this.prefersReducedMotion() ? 'auto' : 'smooth' });
    button.focus({ preventScroll: true });
  }

  /** An "Explain" link opens its Lesson at this row's Hop; the click is the link's, not the row's. */
  protected onExplain(event: Event, hop: number, { lesson }: HopExplanation): void {
    event.stopPropagation();
    this.explain.emit({ lesson, hop });
  }

  protected readonly rows = computed(() => this.hops().map(toHopRow));

  /**
   * The row under the pointer and the Hop button with focus. Not a highlight of the list's own: they
   * only decide what it asks to highlight, the hovered row first, so neither clears the other.
   */
  private hovered: number | null = null;
  private focused: number | null = null;

  protected hover(index: number | null): void {
    this.hovered = index;
    this.highlightedHopChange.emit(this.hovered ?? this.focused);
  }

  protected focus(index: number | null): void {
    this.focused = index;
    this.highlightedHopChange.emit(this.hovered ?? this.focused);
  }

  /** The popup shown in the list, when the globe can't hold it. */
  protected readonly inlineDetails = computed(() =>
    this.inlinePopup()
      ? selectionDetails(this.selectedHop(), { origin: null, hops: this.hops(), destinationIp: this.destinationIp() })
      : null,
  );
}
