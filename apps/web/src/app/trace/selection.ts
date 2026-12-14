/**
 * What the hop list and the globe share about the Hop the Viewer inspects (FR-14, FR-17). It lives
 * here, beside the page's state, so neither `globe/` nor `panels/` imports the other for it.
 */

/** A Hop of the Route by its TTL position, or the Origin: what the Viewer can highlight or inspect. */
export type HopSelection = number | 'origin';

/**
 * Marks where a click leaves the popup open: the hop list and the globe markers, where a click picks a
 * Hop and so switches the popup instead.
 */
export const KEEPS_POPUP = 'data-keeps-popup';
