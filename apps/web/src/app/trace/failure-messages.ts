import type { FailureCode, ProblemCode } from '@voyager/contracts';

/** What the Viewer can do next: start the same Target again, or edit the URL. */
export type FailureAction = 'retry' | 'edit';

export interface FailureExplanation {
  message: string;
  action: FailureAction;
  /** The API's short technical reason (`failed` event `message`), shown under the explanation. */
  detail?: string;
  /** The `failed` event's code; absent for a refused Target and a failure with no code. */
  code?: FailureCode;
  /** How long the API asked the Viewer to wait before trying again: a 429's `Retry-After`. */
  retryAfterSeconds?: number;
}

/**
 * A plain explanation and an action for each failure code (FR-8). The API's own `message` is the
 * technical reason and is shown as `detail`, under this explanation.
 */
export const FAILURE_EXPLANATIONS: Record<FailureCode, FailureExplanation> = {
  DNS_NO_RESULT: {
    message: "We couldn't find any DNS records for this website. Check the address for typos.",
    action: 'edit',
  },
  DNS_FAILURE: {
    message: 'The DNS lookup failed or timed out. This is often temporary.',
    action: 'retry',
  },
  NO_IPV4: {
    message: 'This website has only IPv6 addresses, and Voyager can trace IPv4 only.',
    action: 'edit',
  },
  BLOCKED_DESTINATION: {
    message:
      'This website resolves only to private or reserved addresses, which Voyager does not trace.',
    action: 'edit',
  },
  TRACE_SOURCE_UNAVAILABLE: {
    message: 'No measurement Probe was available to run the Trace.',
    action: 'retry',
  },
  TRACE_TIMEOUT: {
    message: 'The Trace took too long and was stopped before any Hop answered.',
    action: 'retry',
  },
  INTERNAL: {
    message: 'Something went wrong on the measurement server. This is often temporary.',
    action: 'retry',
  },
};

/**
 * A plain explanation for each Target the browser's pre-check or the API refuses (FR-2). The
 * rule's own message (or the problem `detail`) says exactly what was wrong, shown as `detail`.
 */
export const REFUSAL_EXPLANATIONS: Partial<Record<ProblemCode, FailureExplanation>> = {
  INVALID_URL: {
    message: "This isn't a website address Voyager can trace.",
    action: 'edit',
  },
  UNSUPPORTED_SCHEME: {
    message: 'Voyager traces websites only: enter an http:// or https:// address.',
    action: 'edit',
  },
  PORT_NOT_ALLOWED: {
    message: 'Voyager traces websites on their standard port only (80 for http, 443 for https).',
    action: 'edit',
  },
  CREDENTIALS_NOT_ALLOWED: {
    message: "Addresses with a user name or password can't be traced.",
    action: 'edit',
  },
  BLOCKED_DESTINATION: {
    message: 'This address is private or reserved, so Voyager does not trace it.',
    action: 'edit',
  },
  CONCURRENT_TRACE: {
    message: 'Voyager runs one Trace at a time for each Viewer, and yours, perhaps in another tab, is still running.',
    action: 'retry',
  },
  RATE_LIMITED: {
    message: 'Voyager limits how often each Viewer can trace, to keep its measurements free.',
    action: 'retry',
  },
  CAPACITY_EXCEEDED: {
    message: 'Voyager allows only so many Traces each hour across all Viewers, to keep its measurements free.',
    action: 'retry',
  },
};

export const INVALID_RESPONSE: FailureExplanation = {
  message: 'The measurement server sent an unexpected response.',
  action: 'retry',
};

export const CONNECTION_LOST: FailureExplanation = {
  message: 'The connection to the measurement server was lost.',
  action: 'retry',
};

export const SERVER_UNREACHABLE: FailureExplanation = {
  message: 'The measurement server could not be reached.',
  action: 'retry',
};
