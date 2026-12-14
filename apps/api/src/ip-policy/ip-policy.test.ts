import { describe, expect, it } from 'vitest';
import { classify } from './ip-policy.js';

describe('ip-policy classify', () => {
  it('allows a public IPv4 address', () => {
    expect(classify('93.184.215.14')).toEqual({ allowed: true });
    expect(classify('8.8.8.8')).toEqual({ allowed: true });
  });

  it.each([
    ['0.0.0.0', '0.0.0.0/8'],
    ['10.1.2.3', '10.0.0.0/8'],
    ['100.64.0.0', '100.64.0.0/10'],
    ['127.0.0.1', '127.0.0.0/8'],
    ['169.254.169.254', '169.254.0.0/16'],
    ['172.31.255.255', '172.16.0.0/12'],
    ['192.0.0.8', '192.0.0.0/24'],
    ['192.0.2.1', '192.0.2.0/24'],
    ['192.88.99.1', '192.88.99.0/24'],
    ['192.168.1.1', '192.168.0.0/16'],
    ['198.19.255.255', '198.18.0.0/15'],
    ['198.51.100.7', '198.51.100.0/24'],
    ['203.0.113.7', '203.0.113.0/24'],
    ['224.0.0.1', '224.0.0.0/4'],
    ['240.0.0.1', '240.0.0.0/4'],
    // The broadcast address is listed on its own in the spec but already lies in 240.0.0.0/4.
    ['255.255.255.255', '240.0.0.0/4'],
  ])('blocks %s as part of %s', (ip, range) => {
    expect(classify(ip)).toEqual({ allowed: false, range });
  });

  it('allows the addresses just outside a blocked range', () => {
    expect(classify('100.63.255.255')).toEqual({ allowed: true });
    expect(classify('100.128.0.0')).toEqual({ allowed: true });
    expect(classify('172.15.255.255')).toEqual({ allowed: true });
    expect(classify('172.32.0.0')).toEqual({ allowed: true });
  });

  it('classifies an IPv4-mapped IPv6 address by its IPv4 part', () => {
    expect(classify('::ffff:10.0.0.1')).toEqual({ allowed: false, range: '10.0.0.0/8' });
    expect(classify('::ffff:93.184.215.14')).toEqual({ allowed: true });
  });

  it('fails closed on anything that is not a valid IPv4 address', () => {
    for (const input of ['', 'example.com', '2606:2800:220:1::1', '::1', '1.2.3', '256.1.1.1', '010.0.0.1', '0x7f.0.0.1', ' 8.8.8.8']) {
      expect(classify(input), input).toEqual({ allowed: false, range: null });
    }
  });
});
