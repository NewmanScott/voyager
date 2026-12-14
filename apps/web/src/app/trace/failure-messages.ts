import type { FailureCode } from '@voyager/contracts';

/** What the Viewer can do next: start the same Target again, or edit the URL. */
export type FailureAction = 'retry' | 'edit';

export interface FailureExplanation {
  message: string;
  action: FailureAction;
  /** The API's short technical reason (`failed` event `message`), shown under the explanation. */
  detail?: string;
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
