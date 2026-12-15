import type { HttpCheck } from '@voyager/contracts';

/** The HTTP Check as the panel shows it. */
export interface HttpCheckView {
  outcome: string;
  /** Shown, never followed (OQ-1). */
  redirect: string | null;
  /** Only the timings the Probe measured, in the order the request went through them. */
  timings: { label: string; value: string }[];
}

/** One name for each part of the HTTP Check's time, shared by the panel and the HTTP Lesson (#59). */
export const TIMING_LABELS: Record<keyof HttpCheck['timings'], string> = {
  totalMs: 'Total',
  dnsMs: 'DNS',
  tcpMs: 'TCP connect',
  tlsMs: 'TLS handshake',
  firstByteMs: 'Waiting for first byte',
  downloadMs: 'Download',
};

/** The panel's order: the total, then each part in the order the request went through them. */
const PANEL_TIMINGS: (keyof HttpCheck['timings'])[] = ['totalMs', 'dnsMs', 'tcpMs', 'tlsMs', 'firstByteMs', 'downloadMs'];

function outcomeText(check: HttpCheck): string {
  if (check.outcome === 'timeout') return 'No response in time: the HTTP Check timed out';
  if (check.statusCode === null) return 'No response: the connection or TLS handshake failed';
  if (check.protocol === null) return `HTTP ${check.statusCode}`;
  return `HTTP ${check.statusCode} over ${check.protocol}`;
}

/** FR-10: the HTTP Check's status code, any redirect, and the timing breakdown where available. */
export function httpCheckText(check: HttpCheck): HttpCheckView {
  return {
    outcome: outcomeText(check),
    redirect: check.redirectLocation === null ? null : `Redirects to ${check.redirectLocation} (not followed)`,
    timings: PANEL_TIMINGS.flatMap((key) => {
      const value = check.timings[key];
      return value === null ? [] : [{ label: TIMING_LABELS[key], value: `${value} ms` }];
    }),
  };
}
