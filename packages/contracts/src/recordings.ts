/**
 * The shared Trace Source recordings (testing.md §3): `<name>.json` files of `TraceRecording`.
 * The same URL from `src/` and `dist/`. Node only, and only where the fake Trace Source or the
 * fixture tests run: the production image does not ship them.
 */
export const RECORDINGS_DIR = new URL('../fixtures/recordings/', import.meta.url);

/**
 * Raw Globalping responses recorded by hand with the live smoke script (testing.md §3):
 * `<name>.json` files of request/response exchanges, replayed by the Globalping contract tests.
 */
export const GLOBALPING_EXCHANGES_DIR = new URL('../fixtures/globalping/', import.meta.url);

/**
 * RIPE IPmap `/locate/all` responses (architecture.md §3.4): `<name>.json`, each one response body
 * with a description. `spike-hops.json` was recorded by hand from the live API; the others are
 * written for the Trace Source recordings' addresses, in the same shape, for offline work, except
 * the answers for `origin-doubtful`'s addresses, recorded from the live API and cut to the fields
 * Voyager reads.
 */
export const IPMAP_RECORDINGS_DIR = new URL('../fixtures/ipmap/', import.meta.url);
