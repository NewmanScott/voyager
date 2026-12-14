import { Resolver } from 'node:dns/promises';
import type { DnsRecord, DnsResult, FailureCode } from '@voyager/contracts';
import { classify, type AllowedIp } from '../ip-policy/ip-policy.js';

/** The subset of `node:dns/promises` `Resolver` this module uses, so tests can inject a fake. */
export interface DnsClient {
  resolve4(hostname: string, options: { ttl: true }): Promise<{ address: string; ttl: number }[]>;
  resolve6(hostname: string, options: { ttl: true }): Promise<{ address: string; ttl: number }[]>;
  resolveCname(hostname: string): Promise<string[]>;
  /** Rejects every outstanding query. */
  cancel(): void;
}

export type DnsFailureCode = Extract<
  FailureCode,
  'DNS_NO_RESULT' | 'DNS_FAILURE' | 'NO_IPV4' | 'BLOCKED_DESTINATION'
>;

export type DnsOutcome =
  | {
      ok: true;
      /** `dns.destinationIp` is the first A record that `ip-policy` allows: the only address a Trace may act on. */
      dns: DnsResult & { destinationIp: AllowedIp };
      /** How many A records `ip-policy` allows (more than one raises `MULTIPLE_DESTINATIONS`). */
      allowedCount: number;
    }
  | { ok: false; code: DnsFailureCode };

export interface DnsOptions {
  /** A fresh client per lookup, so cancelling one Trace's queries leaves the others alone. */
  client?: () => DnsClient;
  /** Overall limit for one lookup (security.md §4: 5 s). */
  timeoutMs: number;
  /** Monotonic milliseconds, for `durationMs`. */
  now: () => number;
}

export interface Dns {
  /**
   * Resolves A, AAAA and CNAME once and picks the Destination. Resolver errors and the timeout
   * become failure codes; an abort of `signal` rejects with its reason; any other error is rethrown.
   */
  resolve(hostname: string, signal: AbortSignal): Promise<DnsOutcome>;
}

/** FR-10: the records are labelled "Resolved by Voyager API (us-east)". */
const RESOLVER_LABEL = 'Voyager API (us-east)';
/** Resolver codes that mean "no such name" or "no records of this type", not a failure. */
const NO_DATA_CODES = new Set(['ENODATA', 'ENOTFOUND']);
const MAX_CNAME_CHAIN = 8;
/** Every error code `node:dns` rejects with: only these (and the timeout) are resolver failures. */
const RESOLVER_ERROR_CODES = new Set([
  'ENODATA', 'EFORMERR', 'ESERVFAIL', 'ENOTFOUND', 'ENOTIMP', 'EREFUSED', 'EBADQUERY', 'EBADNAME',
  'EBADFAMILY', 'EBADRESP', 'ECONNREFUSED', 'ETIMEOUT', 'EOF', 'EFILE', 'ENOMEM', 'EDESTRUCTION',
  'EBADSTR', 'EBADFLAGS', 'ENONAME', 'EBADHINTS', 'ENOTINITIALIZED', 'ELOADIPHLPAPI',
  'EADDRGETNETWORKPARAMS', 'ECANCELLED',
]);

class DnsTimeout extends Error {
  override readonly name = 'DnsTimeout';
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}

function isNoData(error: unknown): boolean {
  return NO_DATA_CODES.has(errorCode(error) ?? '');
}

/** A timeout, or an error `node:dns` raised: anything else is a bug and is rethrown. */
function isResolverFailure(error: unknown): boolean {
  return error instanceof DnsTimeout || RESOLVER_ERROR_CODES.has(errorCode(error) ?? '');
}

/** Runs a query, turning "no records" into an empty list. Any other error is rethrown. */
async function query<T>(run: () => Promise<T[]>): Promise<T[]> {
  try {
    return await run();
  } catch (error) {
    if (isNoData(error)) return [];
    throw error;
  }
}

async function followCnames(client: DnsClient, hostname: string): Promise<string[]> {
  const chain: string[] = [];
  let current = hostname;
  while (chain.length < MAX_CNAME_CHAIN) {
    const [next] = await query(() => client.resolveCname(current));
    if (next === undefined || next === hostname || chain.includes(next)) break;
    chain.push(next);
    current = next;
  }
  return chain;
}

async function lookup(client: DnsClient, hostname: string) {
  const [cnames, a, aaaa] = await Promise.all([
    followCnames(client, hostname),
    query(() => client.resolve4(hostname, { ttl: true })),
    query(() => client.resolve6(hostname, { ttl: true })),
  ]);
  const records: DnsRecord[] = [
    ...cnames.map((value): DnsRecord => ({ type: 'CNAME', value, ttl: null })),
    ...a.map(({ address, ttl }): DnsRecord => ({ type: 'A', value: address, ttl })),
    ...aaaa.map(({ address, ttl }): DnsRecord => ({ type: 'AAAA', value: address, ttl })),
  ];
  return { records, a: a.map((r) => r.address), hasAaaa: aaaa.length > 0 };
}

/** Rejects when the timeout fires or `signal` aborts; `clear` releases the timer and listener. */
function deadline(timeoutMs: number, signal: AbortSignal, onStop: () => void) {
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      onStop();
      reject(new DnsTimeout(`DNS lookup took longer than ${timeoutMs} ms`));
    }, timeoutMs);
    onAbort = () => {
      onStop();
      // The caller rethrows `signal.reason` itself; this only stops the race.
      reject(new Error('DNS lookup aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  const clear = () => {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  };
  return { stopped, clear };
}

export function createDns(options: DnsOptions): Dns {
  const newClient = options.client ?? (() => new Resolver());
  return {
    async resolve(hostname, signal) {
      signal.throwIfAborted();
      const client = newClient();
      const started = options.now();
      const { stopped, clear } = deadline(options.timeoutMs, signal, () => {
        client.cancel();
      });
      let result: Awaited<ReturnType<typeof lookup>>;
      try {
        result = await Promise.race([lookup(client, hostname), stopped]);
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        // A timeout or a resolver error (SERVFAIL, REFUSED, …): handled as the Trace's failure code.
        if (isResolverFailure(error)) return { ok: false, code: 'DNS_FAILURE' };
        throw error;
      } finally {
        clear();
      }

      if (result.a.length === 0) {
        return { ok: false, code: result.hasAaaa ? 'NO_IPV4' : 'DNS_NO_RESULT' };
      }
      const allowed = result.a.flatMap((ip): AllowedIp[] => {
        const classified = classify(ip);
        return classified.allowed ? [classified.ip] : [];
      });
      const [destinationIp] = allowed;
      if (destinationIp === undefined) return { ok: false, code: 'BLOCKED_DESTINATION' };
      return {
        ok: true,
        allowedCount: allowed.length,
        dns: {
          resolver: RESOLVER_LABEL,
          records: result.records,
          destinationIp,
          durationMs: options.now() - started,
        },
      };
    },
  };
}
