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
