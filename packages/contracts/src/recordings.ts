/**
 * The shared Trace Source recordings (testing.md §3): `<name>.json` files of `TraceRecording`.
 * The same URL from `src/` and `dist/`. Node only, and only where the fake Trace Source or the
 * fixture tests run: the production image does not ship them.
 */
export const RECORDINGS_DIR = new URL('../fixtures/recordings/', import.meta.url);
