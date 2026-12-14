import { describe, expect, it } from 'vitest';
import { createDns, type DnsClient } from './dns.js';
import { fakeDnsClient, hangingDnsClient } from './fake-dns-client.js';

function dnsWith(client: DnsClient, timeoutMs = 5000) {
  let clock = 1000;
  return createDns({
    client: () => client,
    timeoutMs,
    now: () => (clock += 12),
  });
}

const signal = () => new AbortController().signal;

describe('dns: resolving a Target hostname and picking the Destination', () => {
  it('lists A, AAAA and CNAME records with TTLs and picks the first A record as the Destination', async () => {
    const dns = dnsWith(
      fakeDnsClient({
        'www.example.com': { CNAME: ['example.edgesuite.net'] },
        'example.edgesuite.net': {
          A: [{ address: '93.184.215.14', ttl: 300 }, { address: '93.184.215.15', ttl: 300 }],
          AAAA: [{ address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', ttl: 120 }],
        },
      }),
    );

    const outcome = await dns.resolve('www.example.com', signal());

    expect(outcome).toEqual({
      ok: true,
      allowedCount: 2,
      dns: {
        resolver: 'Voyager API (us-east)',
        destinationIp: '93.184.215.14',
        durationMs: 12,
        records: [
          { type: 'CNAME', value: 'example.edgesuite.net', ttl: null },
          { type: 'A', value: '93.184.215.14', ttl: 300 },
          { type: 'A', value: '93.184.215.15', ttl: 300 },
          { type: 'AAAA', value: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', ttl: 120 },
        ],
      },
    });
  });

  it('follows a CNAME chain to its end', async () => {
    const dns = dnsWith(
      fakeDnsClient({
        'a.example': { CNAME: ['b.example'] },
        'b.example': { CNAME: ['c.example'], A: [{ address: '8.8.8.8', ttl: 60 }] },
        'c.example': { A: [{ address: '8.8.8.8', ttl: 60 }] },
      }),
    );

    const outcome = await dns.resolve('a.example', signal());

    expect(outcome.ok && outcome.dns.records.filter((r) => r.type === 'CNAME')).toEqual([
      { type: 'CNAME', value: 'b.example', ttl: null },
      { type: 'CNAME', value: 'c.example', ttl: null },
    ]);
  });

  it('skips A records in blocked ranges when picking the Destination', async () => {
    const dns = dnsWith(
      fakeDnsClient({
        'mixed.example': {
          A: [
            { address: '10.0.0.5', ttl: 30 },
            { address: '93.184.215.14', ttl: 30 },
            { address: '127.0.0.1', ttl: 30 },
          ],
        },
      }),
    );

    const outcome = await dns.resolve('mixed.example', signal());

    expect(outcome).toMatchObject({ ok: true, dns: { destinationIp: '93.184.215.14' }, allowedCount: 1 });
  });

  it('fails with BLOCKED_DESTINATION when every A record is blocked', async () => {
    const dns = dnsWith(
      fakeDnsClient({
        'internal.example': { A: [{ address: '10.0.0.5', ttl: 30 }, { address: '169.254.169.254', ttl: 30 }] },
      }),
    );

    expect(await dns.resolve('internal.example', signal())).toEqual({
      ok: false,
      code: 'BLOCKED_DESTINATION',
    });
  });

  it('fails with NO_IPV4 when there are only AAAA records', async () => {
    const dns = dnsWith(
      fakeDnsClient({ 'v6.example': { AAAA: [{ address: '2001:4860:4860::8888', ttl: 30 }] } }),
    );

    expect(await dns.resolve('v6.example', signal())).toEqual({ ok: false, code: 'NO_IPV4' });
  });

  it('fails with DNS_NO_RESULT when the name does not exist', async () => {
    const dns = dnsWith(fakeDnsClient({}));

    expect(await dns.resolve('nope.example', signal())).toEqual({ ok: false, code: 'DNS_NO_RESULT' });
  });

  it('fails with DNS_NO_RESULT when a CNAME leads nowhere', async () => {
    const dns = dnsWith(fakeDnsClient({ 'dangling.example': { CNAME: ['gone.example'] } }));

    expect(await dns.resolve('dangling.example', signal())).toEqual({ ok: false, code: 'DNS_NO_RESULT' });
  });

  it('fails with DNS_FAILURE when the resolver errors', async () => {
    const dns = dnsWith(fakeDnsClient({ 'broken.example': { error: 'ESERVFAIL' } }));

    expect(await dns.resolve('broken.example', signal())).toEqual({ ok: false, code: 'DNS_FAILURE' });
  });

  it('fails with DNS_FAILURE and cancels the queries when the resolver times out', async () => {
    const client = hangingDnsClient();
    const dns = dnsWith(client, 20);

    expect(await dns.resolve('slow.example', signal())).toEqual({ ok: false, code: 'DNS_FAILURE' });
    expect(client.cancelled).toBe(true);
  });

  it('rethrows an error that did not come from the resolver', async () => {
    const bug = new TypeError('not a resolver error');
    const dns = dnsWith({ ...fakeDnsClient({}), resolve4: () => Promise.reject(bug) });

    await expect(dns.resolve('example.com', signal())).rejects.toBe(bug);
  });

  it('stops and rethrows the abort reason when the Trace is aborted', async () => {
    const client = hangingDnsClient();
    const dns = dnsWith(client);
    const controller = new AbortController();
    const reason = new Error('cancelled by the Viewer');

    const pending = dns.resolve('slow.example', controller.signal);
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(client.cancelled).toBe(true);
  });
});
