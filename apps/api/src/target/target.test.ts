import { describe, expect, it } from 'vitest';
import { parseTarget } from './target.js';

const API_HOSTNAME = 'voyager-api.example.net';
const parse = (input: string) => parseTarget(input, { apiHostname: API_HOSTNAME });

describe('target parseTarget', () => {
  it('rejects a Target whose scheme is not http or https', () => {
    for (const input of ['ftp://example.com', 'ws://example.com', 'file:///etc/passwd', 'gopher://example.com']) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'UNSUPPORTED_SCHEME' });
    }
  });

  it('accepts the default port for the scheme, written or not', () => {
    for (const input of ['https://example.com', 'https://example.com:443', 'http://example.com:80']) {
      expect(parse(input), input).toMatchObject({ ok: true, target: { hostname: 'example.com' } });
    }
  });

  it('rejects a Target on any other port', () => {
    for (const input of ['https://example.com:8443', 'http://example.com:443', 'https://example.com:80', 'http://example.com:22', 'example.com:8080']) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'PORT_NOT_ALLOWED' });
    }
  });

  it('rejects a Target with credentials', () => {
    for (const input of ['http://user:pw@example.com', 'https://user@example.com', 'https://:pw@example.com', 'user:pw@example.com']) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'CREDENTIALS_NOT_ALLOWED' });
    }
  });

  it('accepts a URL of exactly 2048 characters and rejects one longer', () => {
    const base = 'https://example.com/';
    const longest = base + 'a'.repeat(2048 - base.length);
    expect(parse(longest)).toMatchObject({ ok: true });
    expect(parse(`${longest}a`)).toMatchObject({ ok: false, code: 'INVALID_URL' });
  });

  it('rejects a single-label hostname', () => {
    for (const input of ['http://intranet', 'localhost', 'https://localhost/', 'http://router.']) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'INVALID_URL' });
    }
  });

  it('rejects a hostname that is not a valid name', () => {
    for (const input of [
      'https://-bad.example.com',
      'https://bad-.example.com',
      'https://a..example.com',
      `https://${'a'.repeat(64)}.com`,
      'https://under_score.example.com',
      'https://.example.com',
    ]) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'INVALID_URL' });
    }
  });

  it('converts an international hostname to punycode', () => {
    expect(parse('https://münchen.de/straße')).toEqual({
      ok: true,
      target: { url: 'https://xn--mnchen-3ya.de/stra%C3%9Fe', hostname: 'xn--mnchen-3ya.de', scheme: 'https' },
      path: '/stra%C3%9Fe',
      lookup: { by: 'dns' },
    });
  });

  it('adds https:// to a bare hostname, drops the fragment and keeps the path and query', () => {
    expect(parse('  example.com/a/b?q=1#top ')).toEqual({
      ok: true,
      target: { url: 'https://example.com/a/b?q=1', hostname: 'example.com', scheme: 'https' },
      path: '/a/b?q=1',
      lookup: { by: 'dns' },
    });
  });

  it('rejects names under the rejected suffixes, with or without a trailing dot', () => {
    for (const input of [
      'http://app.localhost',
      'http://printer.local',
      'http://foo.internal',
      'http://metadata.google.internal',
      'https://other-service.onrender.com',
      'https://onrender.com',
      'http://foo.internal.',
      'https://FOO.INTERNAL',
    ]) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'INVALID_URL' });
    }
  });

  it("rejects the API's own hostname and every name under it", () => {
    for (const input of [`https://${API_HOSTNAME}`, `https://${API_HOSTNAME}./api/v1/health`, `https://www.${API_HOSTNAME}`]) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'INVALID_URL' });
    }
    expect(parse(`https://not${API_HOSTNAME}`)).toMatchObject({ ok: true });
    expect(parseTarget(`https://${API_HOSTNAME}`, { apiHostname: null })).toMatchObject({ ok: true });
  });

  it('accepts names that only look like a rejected suffix', () => {
    for (const input of ['https://local.example.com', 'https://internal.example.com', 'https://mylocal.com', 'https://notonrender.com']) {
      expect(parse(input), input).toMatchObject({ ok: true });
    }
  });

  it('rejects an IPv6 literal', () => {
    for (const input of ['http://[::1]', 'https://[2606:2800:220:1::1]/', 'http://[::ffff:93.184.215.14]']) {
      expect(parse(input), input).toMatchObject({
        ok: false,
        code: 'INVALID_URL',
        message: expect.stringContaining('IPv6') as unknown,
      });
    }
  });

  it('makes a public IPv4 literal the Destination, so no DNS is needed', () => {
    expect(parse('http://1.1.1.1/dns-query')).toEqual({
      ok: true,
      target: { url: 'http://1.1.1.1/dns-query', hostname: '1.1.1.1', scheme: 'http' },
      path: '/dns-query',
      lookup: { by: 'ipLiteral', destinationIp: '1.1.1.1' },
    });
  });

  it('rejects an IPv4 literal in a blocked range as BLOCKED_DESTINATION', () => {
    for (const input of ['http://127.0.0.1', 'https://10.0.0.1/admin', 'http://169.254.169.254/latest/meta-data', '0.0.0.0']) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'BLOCKED_DESTINATION' });
    }
  });

  it('classifies IPv4 literals written in other forms by the address they mean', () => {
    // WHATWG URL reads these as 127.0.0.1 and 8.8.8.8, exactly as an HTTP client would.
    for (const input of ['http://2130706433', 'http://0x7f.1', 'http://0177.0.0.1', 'http://127.1']) {
      expect(parse(input), input).toMatchObject({ ok: false, code: 'BLOCKED_DESTINATION' });
    }
    expect(parse('http://0x08080808')).toMatchObject({ ok: true, lookup: { by: 'ipLiteral', destinationIp: '8.8.8.8' } });
  });

  it('rejects an IPv4 literal that is out of range', () => {
    expect(parse('http://256.1.1.1')).toMatchObject({ ok: false, code: 'INVALID_URL' });
  });

  it('explains each rejection specifically', () => {
    expect(parse('https://example.com:8443')).toMatchObject({
      message: 'Only the default port for http or https can be traced.',
    });
    expect(parse('http://intranet')).toMatchObject({ message: expect.stringContaining('intranet') as unknown });
    expect(parse('http://foo.internal')).toMatchObject({ message: expect.stringContaining('foo.internal') as unknown });
    expect(parse('http://127.0.0.1')).toMatchObject({ message: expect.stringContaining('127.0.0.1') as unknown });
  });
});
