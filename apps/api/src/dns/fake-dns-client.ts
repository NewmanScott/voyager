import type { DnsClient } from './dns.js';

type Address = { address: string; ttl: number };
export interface FakeZoneEntry {
  A?: Address[];
  AAAA?: Address[];
  CNAME?: string[];
  /** Every query for this name fails with this resolver error code. */
  error?: string;
}

function dnsError(code: string, hostname: string): Error {
  return Object.assign(new Error(`${code} ${hostname}`), { code, hostname });
}

/**
 * A `DnsClient` that answers from a fixed zone, the way `node:dns` does: `ENOTFOUND` for an
 * unknown name and `ENODATA` for a known name without records of that type.
 */
export function fakeDnsClient(zone: Record<string, FakeZoneEntry>): DnsClient {
  function lookup<T>(
    hostname: string,
    pick: (entry: FakeZoneEntry) => T[] | undefined,
    followCname = false,
  ): Promise<T[]> {
    const entry = zone[hostname];
    if (!entry) return Promise.reject(dnsError('ENOTFOUND', hostname));
    if (entry.error) return Promise.reject(dnsError(entry.error, hostname));
    const records = pick(entry);
    if (records?.length) return Promise.resolve(records);
    // Like a real resolver, address queries answer through a CNAME.
    const [alias] = entry.CNAME ?? [];
    if (followCname && alias !== undefined) return lookup(alias, pick, true);
    return Promise.reject(dnsError('ENODATA', hostname));
  }
  return {
    resolve4: (hostname) => lookup(hostname, (e) => e.A, true),
    resolve6: (hostname) => lookup(hostname, (e) => e.AAAA, true),
    resolveCname: (hostname) => lookup(hostname, (e) => e.CNAME),
    cancel: () => undefined,
  };
}

/**
 * The zone `FAKE_DNS=true` answers from: example.com at the `reachable` recording's Destination,
 * so a hostname Target plays back with no real lookup.
 */
export const FAKE_DNS_ZONE: Record<string, FakeZoneEntry> = {
  'example.com': { A: [{ address: '93.184.215.14', ttl: 300 }] },
};

/** A `DnsClient` whose queries never answer until cancelled, like `node:dns` on `cancel()`. */
export function hangingDnsClient(): DnsClient & { readonly cancelled: boolean } {
  const rejects: ((error: Error) => void)[] = [];
  let cancelled = false;
  const hang = <T>(): Promise<T> => new Promise<T>((_resolve, reject) => rejects.push(reject));
  return {
    resolve4: hang,
    resolve6: hang,
    resolveCname: hang,
    cancel: () => {
      cancelled = true;
      for (const reject of rejects.splice(0)) reject(dnsError('ECANCELLED', 'cancelled'));
    },
    get cancelled() {
      return cancelled;
    },
  };
}

/**
 * A `fakeDnsClient` whose answers are held until `release()`, so a test can watch a Trace
 * while it is still `resolving`.
 */
export function gatedDnsClient(zone: Record<string, FakeZoneEntry>): {
  client: () => DnsClient;
  release: () => void;
} {
  let open: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const inner = fakeDnsClient(zone);
  const held =
    <A extends unknown[], T>(query: (...args: A) => Promise<T>) =>
    async (...args: A): Promise<T> => {
      await gate;
      return query(...args);
    };
  return {
    client: () => ({
      resolve4: held((hostname: string, options: { ttl: true }) => inner.resolve4(hostname, options)),
      resolve6: held((hostname: string, options: { ttl: true }) => inner.resolve6(hostname, options)),
      resolveCname: held((hostname: string) => inner.resolveCname(hostname)),
      cancel: () => {
        inner.cancel();
      },
    }),
    release: () => {
      open?.();
    },
  };
}
