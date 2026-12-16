import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Hop } from '@voyager/contracts';
import { type HopSelection, KEEPS_POPUP } from '../trace/selection';
import type { HopExplain, HopExplanation } from '../walkthrough/hop-explanations';
import { toHopRow } from './route-text';

/**
 * Every Hop of the Route in TTL order, filled in as each is discovered and updated as it is enriched
 * (FR-6, FR-11, FR-12), with the reason a Hop is not placed (FR-13). Linked to the globe both ways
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
      <!--
        #68: each Hop is two lines that fit the panel, every field kept: the Hop, its address and hostname,
        then its location, network, round trip and loss. Still a table for assistive technology: the roles
        are explicit, as the rows are laid out as grids. The header row is laid out the same way.
      -->
      <table role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col" class="hop">Hop</th>
            <th role="columnheader" scope="col" class="address">Address</th>
            <th role="columnheader" scope="col" class="hostname">Hostname</th>
            <th role="columnheader" scope="col" class="network">Network</th>
            <th role="columnheader" scope="col" class="location">Location</th>
            <th role="columnheader" scope="col" class="rtt"><span aria-hidden="true">Avg RTT</span><span class="visually-hidden">Average RTT</span></th>
            <th role="columnheader" scope="col" class="loss">Loss</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          @for (row of rows(); track row.index) {
            <!-- #63: only Silent and Internal rows and rows where the ASN changes have one. -->
            @let explanation = explanations().get(row.index);
            <tr
              role="row"
              [class]="row.kind"
              [class.highlighted]="highlightedHop() === row.index"
              [class.selected]="selectedHop() === row.index"
              (click)="selectedHopChange.emit(row.index)"
              (mouseenter)="hover(row.index)"
              (mouseleave)="hover(null)"
            >
              <td role="cell" class="hop">
                <button
                  type="button"
                  class="hop-button"
                  [attr.aria-expanded]="selectedHop() === row.index"
                  (focusin)="focus(row.index)"
                  (focusout)="focus(null)"
                >
                  Hop {{ row.index }}
                </button>
              </td>
              <td role="cell" class="address">
                @if (row.kind === 'responding') {
                  <code>{{ row.address }}</code>
                } @else {
                  {{ row.address }}
                  @if (explanation) {
                    <button type="button" class="explain-link explain" (click)="onExplain($event, row.index, explanation)">{{ explanation.label }}</button>
                  }
                }
              </td>
              <td role="cell" class="hostname">{{ row.hostname }}</td>
              <td role="cell" class="network">
                {{ row.network }}
                @if (row.kind === 'responding' && explanation) {
                  <button type="button" class="explain-link explain" (click)="onExplain($event, row.index, explanation)">{{ explanation.label }}</button>
                }
              </td>
              <td role="cell" class="location">
                {{ row.location }}
                @if (row.locationSource; as source) {
                  <span class="source">{{ source }}</span>
                }
                @if (row.unplacedReason; as reason) {
                  <span class="unplaced">{{ reason }}</span>
                }
              </td>
              <td role="cell" class="rtt">{{ row.rtt }}</td>
              <td role="cell" class="loss">{{ row.loss }}</td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
  styles: `
    table {
      display: block;
      width: 100%;
      border-collapse: collapse;
    }
    thead,
    tbody {
      display: block;
    }
    /*
     * Two lines per Hop (#68): the Hop, its address, its hostname; then, under the address, its
     * location, network, round trip and loss. The location gets the most room: it carries its source
     * or the reason it is not placed.
     */
    tr {
      display: grid;
      grid-template-columns: 3.25rem minmax(0, 1.4fr) minmax(0, 1fr) 4.5rem 2.75rem;
      grid-template-areas:
        'hop address address hostname hostname'
        '. location network rtt loss';
      column-gap: 0.625rem;
      row-gap: 0.125rem;
      padding: 0.5rem 0.5rem;
      border-bottom: 1px solid var(--line);
    }
    thead tr {
      padding-block: 0.25rem 0.375rem;
      color: var(--faint);
      font-size: 0.6875rem;
      font-weight: 600;
    }
    th,
    td {
      display: block;
      min-width: 0;
      padding: 0;
      border: 0;
      text-align: left;
      overflow-wrap: anywhere;
    }
    th {
      color: inherit;
      font-size: inherit;
    }
    .hop {
      grid-area: hop;
    }
    .address {
      grid-area: address;
    }
    .hostname {
      grid-area: hostname;
    }
    .location {
      grid-area: location;
    }
    .network {
      grid-area: network;
    }
    .rtt {
      grid-area: rtt;
      text-align: right;
    }
    .loss {
      grid-area: loss;
      text-align: right;
    }
    td.rtt {
      color: var(--data);
    }
    td.hostname,
    td.network,
    td.location,
    td.loss {
      color: var(--muted);
    }
    h2 {
      margin-inline: 0.5rem;
    }
    .source {
      display: block;
      font-size: 0.85em;
      color: var(--faint);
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
      font-weight: 600;
      color: inherit;
      text-decoration: underline dotted;
      text-underline-offset: 0.2em;
      cursor: pointer;
      white-space: nowrap;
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
}
