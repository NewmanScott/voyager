import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TraceRecording } from './trace-recording.js';

const RECORDINGS = new URL('../fixtures/recordings/', import.meta.url);

describe('the shared fixtures (testing.md §3)', () => {
  const files = readdirSync(RECORDINGS).filter((name) => name.endsWith('.json'));

  it('include the recorded cases the tests rely on', () => {
    expect(files).toEqual(expect.arrayContaining(['reachable.json', 'not-reached.json', 'mostly-silent.json']));
  });

  it.each(files)('%s matches the contracts schema of a Trace Source recording', (name) => {
    const json: unknown = JSON.parse(readFileSync(new URL(name, RECORDINGS), 'utf8'));
    const result = TraceRecording.safeParse(json);

    expect(result.error?.issues ?? []).toEqual([]);
  });

  it.each(files)('%s lists its Hops in TTL order, from 1 with no gaps', (name) => {
    const recording = TraceRecording.parse(JSON.parse(readFileSync(new URL(name, RECORDINGS), 'utf8')));

    expect(recording.hops.map((hop) => hop.index)).toEqual(recording.hops.map((_hop, i) => i + 1));
  });
});
