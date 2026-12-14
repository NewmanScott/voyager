import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { HealthWarmup } from './core/health-warmup';
import { DnsPanel } from './panels/dns-panel';
import { FailureNotice } from './panels/failure-notice';
import { HopList } from './panels/hop-list';
import { HttpCheckPanel } from './panels/http-check-panel';
import { PhaseIndicator } from './panels/phase-indicator';
import { TraceSummaryPanel } from './panels/trace-summary';
import type { FailureAction } from './trace/failure-messages';
import { TraceStore } from './trace/trace-store';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PhaseIndicator, DnsPanel, FailureNotice, TraceSummaryPanel, HttpCheckPanel, HopList],
})
export class App {
  private readonly warmup = inject(HealthWarmup);
  protected readonly trace = inject(TraceStore);

  private readonly urlInput = viewChild.required<ElementRef<HTMLInputElement>>('urlInput');

  private readonly state = this.warmup.state;
  protected readonly version = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.version : null;
  });
  protected readonly ready = computed(() => this.version() !== null);

  constructor() {
    this.warmup.start();
  }

  protected onSubmit(event: Event, url: string): void {
    event.preventDefault();
    if (url.trim().length === 0) return;
    this.trace.submit(url.trim());
  }

  protected onFailureAction(action: FailureAction): void {
    if (action === 'retry') {
      this.trace.retry();
      return;
    }
    const input = this.urlInput().nativeElement;
    input.focus();
    input.select();
  }
}
