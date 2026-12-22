import { describe, expect, it } from 'vitest';
import { Limits, type LimitSettings } from './limits.js';

const SETTINGS: LimitSettings = {
  runningPerIp: 1,
  perIpPerMinute: 3,
  perIpPerHour: 20,
  perHour: 200,
  streamsPerIp: 3,
  traceTimeoutMs: 90_000,
};

function clock(start = Date.parse('2026-12-18T10:00:00.000Z')) {
  let ms = start;
  return {
    now: () => new Date(ms),
    advance: (byMs: number) => {
      ms += byMs;
    },
  };
}

describe('Limits', () => {
  it('lets a Viewer start a Trace when nothing has been started', () => {
    const limits = new Limits(SETTINGS, clock().now);
    expect(limits.refusal('203.0.113.7')).toBeNull();
  });

  it('refuses a second running Trace from the same IP, retrying when the running one times out', () => {
    const time = clock();
    const limits = new Limits(SETTINGS, time.now);
    limits.acquire('203.0.113.7');
    time.advance(30_000);
    expect(limits.refusal('203.0.113.7')).toEqual({ code: 'CONCURRENT_TRACE', retryAfterSeconds: 60 });
    expect(limits.refusal('198.51.100.1')).toBeNull();
  });

  it('frees the running slot once the Trace settles', () => {
    const limits = new Limits(SETTINGS, clock().now);
    const release = limits.acquire('203.0.113.7');
    release();
    expect(limits.refusal('203.0.113.7')).toBeNull();
  });

  it('frees a slot only once, however often release is called', () => {
    const limits = new Limits({ ...SETTINGS, runningPerIp: 2 }, clock().now);
    const first = limits.acquire('203.0.113.7');
    limits.acquire('203.0.113.7');
    first();
    first();
    limits.acquire('203.0.113.7');
    expect(limits.refusal('203.0.113.7')?.code).toBe('CONCURRENT_TRACE');
  });

  it('refuses a fourth Trace in a minute, retrying when the oldest leaves the window', () => {
    const time = clock();
    const limits = new Limits(SETTINGS, time.now);
    for (let i = 0; i < 3; i += 1) {
      limits.acquire('203.0.113.7')();
      time.advance(10_000);
    }
    // Started at 0 s, 10 s and 20 s; now 30 s. The first leaves the minute at 60 s.
    expect(limits.refusal('203.0.113.7')).toEqual({ code: 'RATE_LIMITED', retryAfterSeconds: 30 });
    time.advance(30_000);
    expect(limits.refusal('203.0.113.7')).toBeNull();
  });

  it('refuses past the hourly per-IP limit, retrying when the oldest leaves the hour', () => {
    const time = clock();
    const limits = new Limits({ ...SETTINGS, perIpPerMinute: 100, perIpPerHour: 2 }, time.now);
    limits.acquire('203.0.113.7')();
    time.advance(60_000);
    limits.acquire('203.0.113.7')();
    time.advance(60_000);
    expect(limits.refusal('203.0.113.7')).toEqual({ code: 'RATE_LIMITED', retryAfterSeconds: 3_480 });
  });

  it('checks the running slot before the windows', () => {
    const limits = new Limits({ ...SETTINGS, perIpPerMinute: 1 }, clock().now);
    limits.acquire('203.0.113.7');
    expect(limits.refusal('203.0.113.7')?.code).toBe('CONCURRENT_TRACE');
  });

  it('refuses everyone past the app-wide hourly limit, after the per-IP checks', () => {
    const time = clock();
    const limits = new Limits({ ...SETTINGS, perHour: 2 }, time.now);
    limits.acquire('203.0.113.7')();
    time.advance(1_000);
    limits.acquire('198.51.100.1')();
    expect(limits.refusal('192.0.2.9')).toEqual({ code: 'CAPACITY_EXCEEDED', retryAfterSeconds: 3_599 });
    expect(limits.refusal('203.0.113.7')?.code).toBe('CAPACITY_EXCEEDED');
  });

  it('never asks for a wait under one second', () => {
    const time = clock();
    const limits = new Limits({ ...SETTINGS, perIpPerMinute: 1 }, time.now);
    limits.acquire('203.0.113.7')();
    time.advance(59_900);
    expect(limits.refusal('203.0.113.7')).toEqual({ code: 'RATE_LIMITED', retryAfterSeconds: 1 });
  });

  it('gives each IP three event streams at a time', () => {
    const limits = new Limits(SETTINGS, clock().now);
    const streams = [1, 2, 3].map(() => limits.openStream('203.0.113.7'));
    expect(streams.every((close) => close !== null)).toBe(true);
    expect(limits.openStream('203.0.113.7')).toBeNull();
    expect(limits.openStream('198.51.100.1')).not.toBeNull();
    streams[0]?.();
    expect(limits.openStream('203.0.113.7')).not.toBeNull();
  });
});
