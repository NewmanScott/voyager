import { describe, expect, it } from 'vitest';
import type { Hop, Warning } from '@voyager/contracts';
import {
  classifyHosts,
  formatLiveReport,
  liveFailures,
  readTraceSnapshot,
  summariseHops,
  type LiveObservations,
} from './live-report';

const rtt = { minMs: 1, avgMs: 1, maxMs: 1, samples: 3 };
const noNetwork = { asn: null, organisation: null };
const noLocation = { city: null, country: null, point: null, accuracyRadiusKm: null };

function responding(index: number, placement: Extract<Hop, { kind: 'responding' }>['placement']): Hop {
  return {
    index,
    enriched: true,
    kind: 'responding',
    ip: `203.0.113.${index}`,
    hostname: null,
    rtt,
    lossPercent: 0,
    network: noNetwork,
    location: noLocation,
    placement,
  };
}

describe('summariseHops', () => {
  it('counts Placed Hops by source and Unplaced Hops by reason, beside the Silent and Internal Hops', () => {
    const hops: Hop[] = [
      { index: 1, enriched: true, kind: 'internal', rtt },
      responding(2, { placed: true, source: 'ipmap' }),
      responding(3, { placed: true, source: 'ipmap' }),
      { index: 4, enriched: true, kind: 'silent', lossPercent: 100 },
      responding(5, { placed: true, source: 'hostname' }),
      responding(6, { placed: false, reason: 'implausible' }),
      responding(7, { placed: false, reason: 'anycast' }),
    ];

    expect(summariseHops(hops)).toEqual({
      total: 7,
      placed: { total: 3, bySource: { ipmap: 2, hostname: 1 } },
      unplaced: { total: 2, byReason: { implausible: 1, anycast: 1 } },
      silent: 1,
      internal: 1,
    });
  });

  it('gives empty counts for a Route with no Hops', () => {
    expect(summariseHops([])).toEqual({
      total: 0,
      placed: { total: 0, bySource: {} },
      unplaced: { total: 0, byReason: {} },
      silent: 0,
      internal: 0,
    });
  });
});

describe('classifyHosts', () => {
  const ours = ['https://voyager-web.example', 'https://voyager-api.example'];

  it('splits every host the page contacted into ours and third-party, each listed once', () => {
    const contacted = [
      'https://voyager-web.example/',
      'https://voyager-web.example/main.js',
      'https://voyager-api.example/api/v1/health',
      'https://fonts.example/css?family=Inter',
      'https://voyager-api.example/api/v1/traces',
      'https://fonts.example/inter.woff2',
      'https://analytics.example/collect',
    ];

    expect(classifyHosts(contacted, ours)).toEqual({
      ours: ['voyager-api.example', 'voyager-web.example'],
      thirdParty: ['analytics.example', 'fonts.example'],
    });
  });

  it('treats the same hostname on another port as a different host', () => {
    expect(classifyHosts(['https://voyager-api.example:8443/'], ours).thirdParty).toEqual(['voyager-api.example:8443']);
  });

  it('counts a WebSocket host like any other', () => {
    expect(classifyHosts(['wss://socket.example/live'], ours).thirdParty).toEqual(['socket.example']);
  });

  it('passes over data and blob URLs, which contact no host', () => {
    const contacted = ['data:image/png;base64,AAAA', 'blob:https://voyager-web.example/1234'];

    expect(classifyHosts(contacted, ours)).toEqual({ ours: [], thirdParty: [] });
  });
});

describe('liveFailures', () => {
  const clean: LiveObservations = { created: true, finalPhase: 'ready', consoleErrors: [], thirdPartyHosts: [] };

  it('passes a Trace that reached ready with no console error and only our hosts contacted', () => {
    expect(liveFailures(clean)).toEqual([]);
  });

  it('fails a Trace that did not reach ready, naming where it stopped', () => {
    expect(liveFailures({ ...clean, finalPhase: 'failed' })).toEqual(['The Trace ended failed, not ready.']);
    expect(liveFailures({ ...clean, finalPhase: null })).toEqual(['The Trace never finished.']);
  });

  it('fails when no Trace was created, rather than calling it unfinished', () => {
    expect(liveFailures({ ...clean, created: false, finalPhase: null })).toEqual(['No Trace was created.']);
  });

  it('fails on any console error, counting them', () => {
    expect(liveFailures({ ...clean, consoleErrors: ['TypeError: x is undefined'] })).toEqual(['1 console error.']);
    expect(liveFailures({ ...clean, consoleErrors: ['a', 'b'] })).toEqual(['2 console errors.']);
  });

  it('fails on contact with a third-party host, naming each', () => {
    expect(liveFailures({ ...clean, thirdPartyHosts: ['fonts.example', 'analytics.example'] })).toEqual([
      'Contacted a third-party host: fonts.example, analytics.example.',
    ]);
  });

  it('lists every reason when several hold', () => {
    expect(liveFailures({ created: true, finalPhase: 'failed', consoleErrors: ['a'], thirdPartyHosts: ['cdn.example'] })).toHaveLength(3);
  });
});

describe('readTraceSnapshot', () => {
  const pending = responding(2, { placed: false, reason: 'pending' });
  const enriched = responding(2, { placed: true, source: 'geolite2' });
  const snapshot = (phase: string, hops: Hop[], warnings: Warning[] = []) => ({
    id: '6f1c3c43-1a63-4f43-9a52-6e0f1b2c3d4e',
    target: { url: 'https://example.com/', hostname: 'example.com', scheme: 'https' },
    phase,
    createdAt: '2026-12-18T12:00:00.000Z',
    finishedAt: null,
    expiresAt: null,
    source: 'globalping',
    dns: null,
    delegationPath: null,
    destination: null,
    origin: null,
    hops,
    httpCheck: null,
    summary: null,
    warnings,
    failure: null,
  });

  it('reads the Phase a finished Trace ended in and its Hops', () => {
    expect(readTraceSnapshot(snapshot('ready', [enriched]))).toEqual({ finalPhase: 'ready', hops: [enriched], warnings: [] });
    expect(readTraceSnapshot(snapshot('failed', [pending]))).toEqual({ finalPhase: 'failed', hops: [pending], warnings: [] });
  });

  it("reads the Trace's Warnings, such as IPmap being unavailable", () => {
    const ipmapDown: Warning = {
      code: 'IPMAP_UNAVAILABLE',
      message: 'RIPE IPmap answered 502; Hops were placed without it.',
      at: '2026-12-18T12:00:05.000Z',
    };

    expect(readTraceSnapshot(snapshot('ready', [enriched], [ipmapDown])).warnings).toEqual([ipmapDown]);
  });

  it('has no final Phase for a Trace still running', () => {
    expect(readTraceSnapshot(snapshot('enriching', [pending])).finalPhase).toBeNull();
  });

  it('refuses a snapshot that does not match the contract', () => {
    expect(() => readTraceSnapshot({ phase: 'ready' })).toThrow('The Trace snapshot does not match the contract.');
  });
});

describe('formatLiveReport', () => {
  it('prints the Hop counts, console errors, contacted hosts and the verdict', () => {
    const report = formatLiveReport({
      web: 'https://voyager-web.example',
      target: 'https://example.com',
      finalPhase: 'ready',
      hops: {
        total: 9,
        placed: { total: 4, bySource: { ipmap: 3, hostname: 1 } },
        unplaced: { total: 2, byReason: { 'no-location': 1, anycast: 1 } },
        silent: 2,
        internal: 1,
      },
      consoleErrors: ['Failed to load resource'],
      warnings: [
        { code: 'IPMAP_UNAVAILABLE', message: 'RIPE IPmap answered 502.', at: '2026-12-18T12:00:05.000Z' },
        { code: 'DESTINATION_NOT_REACHED', message: 'The last Hop was not the Destination.', at: '2026-12-18T12:00:06.000Z' },
      ],
      hosts: { ours: ['voyager-api.example', 'voyager-web.example'], thirdParty: ['fonts.example'] },
      failures: ['1 console error.', 'Contacted a third-party host: fonts.example.'],
    });

    expect(report).toBe(
      [
        'Live check of https://voyager-web.example, tracing https://example.com',
        'Phase: ready',
        'Hops: 9 (2 silent, 1 internal)',
        '  Placed: 4 (hostname 1, ipmap 3)',
        '  Unplaced: 2 (anycast 1, no-location 1)',
        'Console errors: 1',
        '  Failed to load resource',
        'Warnings: 2',
        '  IPMAP_UNAVAILABLE: RIPE IPmap answered 502.',
        '  DESTINATION_NOT_REACHED: The last Hop was not the Destination.',
        'Hosts contacted:',
        '  voyager-api.example (ours)',
        '  voyager-web.example (ours)',
        '  fonts.example (third-party)',
        'FAIL: 1 console error.',
        'FAIL: Contacted a third-party host: fonts.example.',
      ].join('\n'),
    );
  });

  it('says PASS, and that nothing finished, where that holds', () => {
    const report = formatLiveReport({
      web: 'https://voyager-web.example',
      target: 'https://example.com',
      finalPhase: null,
      hops: summariseHops([]),
      consoleErrors: [],
      warnings: [],
      hosts: { ours: [], thirdParty: [] },
      failures: [],
    });

    expect(report).toContain('Phase: did not finish');
    expect(report).toContain('  Placed: 0\n  Unplaced: 0');
    expect(report).toContain('Console errors: 0\nWarnings: 0\nHosts contacted:');
    expect(report.endsWith('PASS')).toBe(true);
  });

  it('prints Warnings as information only: a run with Warnings and no failures still passes', () => {
    const report = formatLiveReport({
      web: 'https://voyager-web.example',
      target: 'https://example.com',
      finalPhase: 'ready',
      hops: summariseHops([]),
      consoleErrors: [],
      warnings: [{ code: 'IPMAP_UNAVAILABLE', message: 'RIPE IPmap answered 502.', at: '2026-12-18T12:00:05.000Z' }],
      hosts: { ours: [], thirdParty: [] },
      failures: liveFailures({ created: true, finalPhase: 'ready', consoleErrors: [], thirdPartyHosts: [] }),
    });

    expect(report).toContain('Warnings: 1\n  IPMAP_UNAVAILABLE: RIPE IPmap answered 502.');
    expect(report).not.toContain('FAIL:');
    expect(report.endsWith('PASS')).toBe(true);
  });
});
