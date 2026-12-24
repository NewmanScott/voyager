import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Hop } from '@voyager/contracts';
import { type HopSelection, KEEPS_POPUP } from '../trace/selection';
import type { HopExplain, HopExplanation } from '../walkthrough/hop-explanations';
import { waterfallRows } from './waterfall';

/**
 * Every Hop of the Route in TTL order as a latency waterfall (#107): filled in as each is discovered
 * and updated as it is enriched (FR-6, FR-11, FR-12), each row its RTT and what it adds to the time so
 * far (#109), with where the Hop is or why it is not placed (FR-13). The rest of a Hop is in its popup. Linked to the globe both ways
 * (FR-14): it highlights and selects Hops, and shows the Hops highlighted and selected on the globe.
 * Each Hop's button is the keyboard path to its popup (NFR-4), which opens on the globe or at the
 * Hop's chip in the Hop strip, never here (#72).
 */
@Component({
  selector: 'app-hop-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A click in the list picks a Hop, or does nothing: it never closes the popup.
  host: { [KEEPS_POPUP]: '' },
  template: `
    <section aria-labelledby="hops-heading">
      <h2 id="hops-heading">Hops</h2>
      <!-- #107: where the time went. The Hop strip under the globe already shows the Route's places in order. -->
      <p id="hops-legend" class="legend">
        Each bar is the time so far, to one scale: grey for the Hops before, blue for what this Hop adds.
        Click or tap a Hop to see its address, network and packet loss.
      </p>
      <ol aria-describedby="hops-legend">
        @for (row of rows(); track row.index) {
          <!-- #63: only Silent and Internal rows and rows where the ASN changes have one. -->
          @let explanation = explanations().get(row.index);
          <li
            [class]="row.kind"
            [class.highlighted]="highlightedHop() === row.index"
            [class.selected]="selectedHop() === row.index"
            (mouseenter)="hover(row.index)"
            (mouseleave)="hover(null)"
          >
            <button
              type="button"
              class="hop-button"
              [attr.aria-expanded]="selectedHop() === row.index"
              (click)="selectedHopChange.emit(row.index)"
              (focusin)="focus(row.index)"
              (focusout)="focus(null)"
            >
              Hop {{ row.index }}
            </button>
            <span class="what">
              {{ row.what }}
              @if (explanation) {
                <button type="button" class="explain-link explain" (click)="onExplain($event, row.index, explanation)">{{ explanation.label }}</button>
              }
            </span>
            <span class="rtt">{{ row.rtt ?? '—' }}</span>
            @if (row.bar; as bar) {
              <!-- Decoration: the RTT and what the Hop adds are the row's text. -->
              <span class="bar" aria-hidden="true">
                <span class="track" [style.inline-size.%]="bar.end * 100"></span>
                @if (bar.end > bar.addedFrom) {
                  <span class="part" [style.inset-inline-start.%]="bar.addedFrom * 100" [style.inline-size.%]="(bar.end - bar.addedFrom) * 100"></span>
                }
              </span>
            }
            @if (row.added; as added) {
              <span class="added"><span class="visually-hidden">, </span>{{ added }}</span>
            }
          </li>
        }
      </ol>
    </section>
  `,
  styles: `
    h2 {
      margin-inline: 0.5rem;
    }
    .legend {
      margin: 0 0.5rem 0.5rem;
      color: var(--faint);
      font-size: 0.75rem;
      text-wrap: pretty;
    }
    ol {
      margin: 0;
      padding: 0;
      list-style: none;
      border-top: 1px solid var(--line);
    }
    /*
     * Two lines per Hop: its number, what it is and its average RTT; then the bar, to the scale every
     * row shares, and what the Hop adds. The numbers sit in one right-hand column, tabular.
     */
    li {
      display: grid;
      grid-template-columns: 3.25rem minmax(0, 1fr) 4.25rem;
      grid-template-areas:
        'hop what rtt'
        '. bar added';
      column-gap: 0.625rem;
      row-gap: 0.375rem;
      align-items: center;
      padding: 0.5rem;
      position: relative;
      border-bottom: 1px solid var(--line);
      cursor: pointer;
    }
    /* The button's hit area covers its row, so a click anywhere on the row selects the Hop (#107). */
    .hop-button::after {
      content: '';
      position: absolute;
      inset: 0;
      z-index: 1;
    }
    .hop-button {
      grid-area: hop;
      justify-self: start;
      min-height: 0;
      padding: 0;
      border: 0;
      background: none;
      font: inherit;
      font-weight: 600;
      color: inherit;
      text-decoration: underline dotted;
      text-underline-offset: 0.2em;
      cursor: pointer;
      white-space: nowrap;
    }
    .what {
      grid-area: what;
      min-width: 0;
      color: var(--muted);
      overflow-wrap: anywhere;
    }
    .rtt,
    .added {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .rtt {
      grid-area: rtt;
      color: var(--data);
    }
    .added {
      grid-area: added;
      color: var(--faint);
      font-size: 0.8125rem;
    }
    .bar {
      grid-area: bar;
      position: relative;
      block-size: 0.5rem;
    }
    .track,
    .part {
      position: absolute;
      inset-block: 0;
      border-radius: 0.25rem;
    }
    .track {
      inset-inline-start: 0;
      min-inline-size: 2px;
      background: color-mix(in srgb, var(--faint) 35%, transparent);
    }
    .part {
      min-inline-size: 2px;
      background: var(--data);
    }
    .silent .what,
    .internal .what {
      font-style: italic;
    }
    .silent .rtt {
      color: var(--faint);
    }
    /* Pointed at here or on the globe: a quiet lift. Selected (its popup open): amber, the selection colour. */
    li.highlighted {
      background: var(--raised);
    }
    li.selected {
      background: color-mix(in srgb, var(--accent) 14%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
    }
    /* Small and quiet under what the Hop is: the row stays the subject. */
    .explain {
      position: relative;
      z-index: 2;
      display: block;
      font-size: 0.85em;
      font-style: normal;
      text-align: start;
    }
  `,
})
export class HopList {
  readonly hops = input.required<readonly Hop[]>();
  /**
   * The Hop highlighted here or on the globe (FR-14). An input and an output rather than a `model`:
   * the list never keeps a highlight of its own, so it can't drift from the globe's.
   */
  readonly highlightedHop = input<HopSelection | null>(null);
  readonly highlightedHopChange = output<HopSelection | null>();
  /** The Hop whose popup is open (FR-17). */
  readonly selectedHop = input<HopSelection | null>(null);
  readonly selectedHopChange = output<HopSelection | null>();
  /** The rows with an "Explain" link, by Hop index, and the Lesson each opens (#63). */
  readonly explanations = input<ReadonlyMap<number, HopExplanation>>(new Map());
  readonly explain = output<HopExplain>();

  /** An "Explain" link opens its Lesson at this row's Hop; the click is the link's, not the row's. */
  protected onExplain(event: Event, hop: number, { lesson }: HopExplanation): void {
    event.stopPropagation();
    this.explain.emit({ lesson, hop });
  }

  protected readonly rows = computed(() => waterfallRows(this.hops()));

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
}
