/** Every API route lives under this prefix (api.md). */
export const API_PREFIX = '/api/v1';

/** The health route, relative to `API_PREFIX`. */
export const HEALTH_ROUTE = '/health';

/** The Trace collection route, relative to `API_PREFIX`. */
export const TRACES_ROUTE = '/traces';

/** The full path of a Trace snapshot. */
export function tracePath(traceId: string): string {
  return `${API_PREFIX}${TRACES_ROUTE}/${encodeURIComponent(traceId)}`;
}

/** The full path of a Trace's SSE event stream. */
export function traceEventsPath(traceId: string): string {
  return `${tracePath(traceId)}/events`;
}
