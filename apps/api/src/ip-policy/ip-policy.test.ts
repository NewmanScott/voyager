import { describe, expect, it } from 'vitest';
import { classify, type AllowedIp } from './ip-policy.js';

/** Every blocked range of security.md §4 with its first and last address, worked out by hand. */
const BLOCKED_EDGES: [range: string, first: string, last: string][] = [
  ['0.0.0.0/8', '0.0.0.0', '0.255.255.255'],
  ['10.0.0.0/8', '10.0.0.0', '10.255.255.255'],
  ['100.64.0.0/10', '100.64.0.0', '100.127.255.255'],
  ['127.0.0.0/8', '127.0.0.0', '127.255.255.255'],
  ['169.254.0.0/16', '169.254.0.0', '169.254.255.255'],
  ['172.16.0.0/12', '172.16.0.0', '172.31.255.255'],
  ['192.0.0.0/24', '192.0.0.0', '192.0.0.255'],
  ['192.0.2.0/24', '192.0.2.0', '192.0.2.255'],
  ['192.88.99.0/24', '192.88.99.0', '192.88.99.255'],
  ['192.168.0.0/16', '192.168.0.0', '192.168.255.255'],
  ['198.18.0.0/15', '198.18.0.0', '198.19.255.255'],
  ['198.51.100.0/24', '198.51.100.0', '198.51.100.255'],
  ['203.0.113.0/24', '203.0.113.0', '203.0.113.255'],
  ['224.0.0.0/4', '224.0.0.0', '239.255.255.255'],
  // 255.255.255.255/32 lies inside 240.0.0.0/4 but is checked first, so it is reported as itself;
  // 255.255.255.254 is the last address only 240.0.0.0/4 covers.
  ['240.0.0.0/4', '240.0.0.0', '255.255.255.254'],
  ['255.255.255.255/32', '255.255.255.255', '255.255.255.255'],
];

/**
 * The address just outside each end of a blocked range, where that address is public. The ends
 * that touch another blocked range (224/4 and 240/4 meet; 240/4 runs to the top) have none.
 */
const JUST_OUTSIDE: [range: string, below: string | null, above: string | null][] = [
  ['0.0.0.0/8', null, '1.0.0.0'],
  ['10.0.0.0/8', '9.255.255.255', '11.0.0.0'],
  ['100.64.0.0/10', '100.63.255.255', '100.128.0.0'],
  ['127.0.0.0/8', '126.255.255.255', '128.0.0.0'],
  ['169.254.0.0/16', '169.253.255.255', '169.255.0.0'],
  ['172.16.0.0/12', '172.15.255.255', '172.32.0.0'],
  ['192.0.0.0/24', '191.255.255.255', '192.0.1.0'],
  ['192.0.2.0/24', '192.0.1.255', '192.0.3.0'],
  ['192.88.99.0/24', '192.88.98.255', '192.88.100.0'],
  ['192.168.0.0/16', '192.167.255.255', '192.169.0.0'],
  ['198.18.0.0/15', '198.17.255.255', '198.20.0.0'],
  ['198.51.100.0/24', '198.51.99.255', '198.51.101.0'],
  ['203.0.113.0/24', '203.0.112.255', '203.0.114.0'],
  ['224.0.0.0/4', '223.255.255.255', null],
];

describe('ip-policy classify', () => {
  it('allows a public IPv4 address and hands it back as an AllowedIp', () => {
    expect(classify('93.184.215.14')).toEqual({ allowed: true, ip: '93.184.215.14' });
    expect(classify('8.8.8.8')).toEqual({ allowed: true, ip: '8.8.8.8' });
  });

  it('only classify() makes an AllowedIp: the type checker rejects a plain string', () => {
    // @ts-expect-error a string that never passed classify() is not an AllowedIp
    const forged: AllowedIp = '10.0.0.1';
    expect(classify(forged).allowed).toBe(false);
  });

  it.each(BLOCKED_EDGES)('blocks the first and last address of %s', (range, first, last) => {
    expect(classify(first)).toEqual({ allowed: false, range });
    expect(classify(last)).toEqual({ allowed: false, range });
  });

  it.each(JUST_OUTSIDE)('allows the public address just outside %s', (_range, below, above) => {
    for (const ip of [below, above]) {
      if (ip !== null) expect(classify(ip), ip).toEqual({ allowed: true, ip });
    }
  });

  it('classifies an IPv4-mapped IPv6 address by its IPv4 part', () => {
    expect(classify('::ffff:10.0.0.1')).toEqual({ allowed: false, range: '10.0.0.0/8' });
    expect(classify('::ffff:7f00:1')).toEqual({ allowed: false, range: '127.0.0.0/8' });
    expect(classify('::ffff:93.184.215.14')).toEqual({ allowed: true, ip: '93.184.215.14' });
  });

  it('fails closed on anything that is not a valid IPv4 address', () => {
    for (const input of ['', 'example.com', '2606:2800:220:1::1', '::1', '1.2.3', '256.1.1.1', '010.0.0.1', '0x7f.0.0.1', ' 8.8.8.8', '[::1]', '1.2.3.4.5']) {
      expect(classify(input), input).toEqual({ allowed: false, range: null });
    }
  });
});
