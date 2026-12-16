import { ChangeDetectionStrategy, Component, type ElementRef, viewChild } from '@angular/core';

/**
 * About & privacy (FR-29): how a Trace is measured, what the Viewer should not over-read, and who
 * the location data comes from. A native modal dialog, so the page behind it is inert. Escape or the
 * Close button closes it, and the focus goes back to what opened it.
 */
@Component({
  selector: 'app-about-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'onEscape($event)' },
  template: `
    <!-- closedby="any": a click on the backdrop closes it too, where the browser supports it. -->
    <dialog #dialog aria-labelledby="about-heading" closedby="any" (close)="onClosed()">
      <div class="about">
        <header>
          <h2 id="about-heading">About &amp; privacy</h2>
          <button type="button" (click)="close()">Close</button>
        </header>

        <p class="lead">
          Voyager traces the network Route to a website you name, shows it on a globe and explains it with the
          Trace's own measured numbers.
        </p>

        <h3>How a Trace is measured</h3>
        <ul>
          <li>
            <strong>The Route is measured from a Globalping Probe, not from your device.</strong>
            Each Trace names its Probe as the Origin. Your own connection may take a different Route.
          </li>
          <li>
            <strong>The animation is a Replay of the measured round-trip times, not live packets.</strong>
            No packet is captured or followed; the markers light up in proportion to the times the Probe measured.
          </li>
          <li>
            <strong>Locations are approximate.</strong>
            They come from lookups, not from the Hops themselves, and a location the measured round-trip time rules
            out is not drawn.
          </li>
        </ul>

        <h3>Privacy</h3>
        <p>
          <strong>Globalping measurement results are public.</strong>
          Anyone with a measurement's ID can see the website it traced and its Route, so don't trace an address you
          want to keep private.
        </p>

        <h3>Data sources</h3>
        <p>
          Hop locations come from <a href="https://ipmap.ripe.net/">RIPE IPmap</a>, airport codes in Hop hostnames
          from <a href="https://ourairports.com/">OurAirports</a>, and GeoLite2.
        </p>
        <p class="maxmind">
          This product includes GeoLite2 data created by MaxMind, available from
          <a href="https://www.maxmind.com">https://www.maxmind.com</a>.
        </p>
      </div>
    </dialog>
  `,
  styles: `
    /* No box of its own: the page's grid places the panel and the stage, and the dialog opens above both. */
    :host {
      display: contents;
    }
    dialog {
      box-sizing: border-box;
      width: min(36rem, calc(100vw - 2rem));
      max-height: min(40rem, calc(100dvh - 2rem));
      padding: 0;
      border: 1px solid var(--line);
      border-radius: 0.5rem;
      background: var(--surface);
      color: var(--text);
      box-shadow: 0 16px 48px rgb(0 0 0 / 55%);
      overflow-y: auto;
      scrollbar-gutter: stable;
    }
    dialog::backdrop {
      background: rgb(11 16 32 / 72%);
    }
    .about {
      padding: 1rem 1.5rem 1.5rem;
      font-size: 0.875rem;
      line-height: 1.55;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
    }
    h2 {
      margin: 0;
      /* The Name size on the type ramp, as the page's own name (#68). */
      font-size: 1.25rem;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--text);
    }
    h3 {
      margin: 1.5rem 0 0.375rem;
      font-size: 0.8125rem;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: var(--muted);
    }
    p,
    ul {
      max-width: 62ch;
      margin: 0 0 0.5rem;
    }
    .lead {
      margin-top: 0.75rem;
      color: var(--muted);
    }
    ul {
      padding-left: 1.1rem;
    }
    li + li {
      margin-top: 0.5rem;
    }
    li::marker {
      color: var(--faint);
    }
    strong {
      font-weight: 600;
    }
    .maxmind {
      color: var(--muted);
    }
  `,
})
export class AboutDialog {
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private returnFocus: HTMLElement | null = null;

  /**
   * Opens the dialog over the page. Closing gives the focus to `opener`: named, not read from the
   * active element, as a click doesn't focus a button in every browser.
   */
  open(opener: HTMLElement): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) return;
    this.returnFocus = opener;
    dialog.showModal();
  }

  protected close(): void {
    this.dialog().nativeElement.close();
  }

  /** Closes on Escape itself, so nothing behind the dialog (a Hop's popup) acts on the same key. */
  protected onEscape(event: Event): void {
    if (!this.dialog().nativeElement.open) return;
    event.preventDefault();
    this.close();
  }

  protected onClosed(): void {
    this.returnFocus?.focus();
    this.returnFocus = null;
  }
}
