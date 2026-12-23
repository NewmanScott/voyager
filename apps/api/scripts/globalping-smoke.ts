/**
 * The live Globalping smoke test (testing.md §1), run by hand, never in CI:
 *
 *   npm run smoke:globalping -- <ipv4> [--host <hostname>] [--scheme http|https] [--path </p?q>]
 *     [--country CC] [--record <name>] [--description <text>]
 *
 * Runs one real `mtr` measurement and its `http` HTTP Check through `GlobalpingTraceSource` and
 * prints the Origin, the Warnings, the Route and the HTTP Check. `--host` is the Target's hostname
 * the HTTP Check sends as the Host (by default the IP itself, sent with no Host override). `GLOBALPING_TOKEN` is used if it is set (from the environment or `.env`).
 * With `--record`, every Globalping request and response is written to
 * `packages/contracts/fixtures/globalping/<name>.json` for the contract tests. Only request
 * bodies and response bodies and ETags are kept: never headers, so never the token.
 */
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { GLOBALPING_EXCHANGES_DIR } from '@voyager/contracts/recordings';
import { CountryCode, type RawHop } from '@voyager/contracts';
import { loadConfig } from '../src/config/config.js';
import { classify } from '../src/ip-policy/ip-policy.js';
import {
  type GlobalpingExchange,
  GlobalpingExchanges,
  recordedRequest,
} from '../src/trace-sources/fake-globalping-fetch.js';
import { GlobalpingTraceSource } from '../src/trace-sources/globalping-trace-source.js';
import { toHop } from '../src/trace-sources/trace-source.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: 'string' },
    scheme: { type: 'string', default: 'https' },
    path: { type: 'string', default: '/' },
    country: { type: 'string' },
    record: { type: 'string' },
    description: { type: 'string' },
  },
});

const target = classify(positionals[0] ?? '');
if (!target.allowed) {
  console.error('Usage: npm run smoke:globalping -- <public IPv4> [--host <hostname>] [--country CC] [--record <name>]');
  process.exit(2);
}
const scheme = values.scheme;
if (scheme !== 'http' && scheme !== 'https') {
  console.error('--scheme takes http or https');
  process.exit(2);
}
const country = values.country === undefined ? null : CountryCode.safeParse(values.country).data;
if (country === undefined) {
  console.error('--country takes an ISO 3166-1 alpha-2 code such as DE');
  process.exit(2);
}
if (values.record !== undefined && !/^[a-z0-9-]+$/.test(values.record)) {
  console.error('--record takes a lowercase file name such as reachable');
  process.exit(2);
}

// The API's own config, so the token, URL and default location are checked the same way. CORS
// does not matter to this script.
const config = loadConfig({ CORS_ALLOWED_ORIGINS: 'http://localhost', ...process.env });
const { apiUrl, token, defaultProbeLocation } = config.globalping;

const exchanges: GlobalpingExchange[] = [];
const recordingFetch: typeof fetch = async (input, init = {}) => {
  const response = await fetch(input, init);
  const text = await response.clone().text();
  exchanges.push({
    request: recordedRequest(apiUrl, input, init),
    response: {
      status: response.status,
      etag: response.headers.get('etag'),
      ...(text.length > 0 ? { body: JSON.parse(text) as unknown } : {}),
    },
  });
  return response;
};

const source = new GlobalpingTraceSource({ apiUrl, token, defaultProbeLocation, fetch: recordingFetch });
const hostname = values.host ?? target.ip;
const signal = AbortSignal.timeout(config.traceTimeoutMs);
const run = source.start({
  destinationIp: target.ip,
  hostname,
  scheme,
  path: values.path,
  delegationHostname: values.host ?? null,
  viewerCountry: country,
  signal,
  httpCheckSignal: AbortSignal.any([signal, AbortSignal.timeout(config.httpCheckTimeoutMs)]),
  delegationPathSignal: AbortSignal.any([signal, AbortSignal.timeout(config.delegationPathTimeoutMs)]),
});

console.log(`Globalping ${token === null ? 'without a token' : 'with GLOBALPING_TOKEN'}: mtr ${target.ip}, ${scheme}://${hostname}${values.path}`);
let failed = false;
const hops: RawHop[] = [];
try {
  const { origin, warnings } = await run.origin;
  console.log(`Origin: ${origin.label}`);
  for (const warning of warnings) console.log(`Warning ${warning.code}: ${warning.message}`);
  for await (const raw of run.hops) {
    hops.push(raw);
    const hop = toHop(raw);
    const shown = hop.kind === 'responding' ? `${hop.ip} ${hop.hostname ?? ''} ${hop.rtt.avgMs} ms` : hop.kind;
    console.log(`${String(hop.index).padStart(3)}  ${shown}`);
  }
  const last = hops.findLast((hop) => hop.kind === 'responding');
  console.log(last?.kind === 'responding' && last.ip === target.ip ? 'Destination reached.' : 'Destination not reached.');
} catch (error) {
  failed = true;
  console.error('The run failed:', error instanceof Error ? error.message : error);
}
try {
  console.log('HTTP Check:', JSON.stringify(await run.httpCheck));
} catch (error) {
  failed = true;
  console.error('The HTTP Check failed:', error instanceof Error ? error.message : error);
}
for (const warning of run.httpCheckWarnings) console.log(`Warning ${warning.code}: ${warning.message}`);
try {
  console.log('Delegation Path:', JSON.stringify(await run.delegationPath));
} catch (error) {
  failed = true;
  console.error('The Delegation Path failed:', error instanceof Error ? error.message : error);
}

if (values.record !== undefined) {
  const recording = GlobalpingExchanges.parse({
    description: values.description ?? `${target.ip} (${scheme}://${hostname}${values.path})${values.country ? ` from ${values.country}` : ''}`,
    exchanges,
  });
  const file = new URL(`${values.record}.json`, GLOBALPING_EXCHANGES_DIR);
  await writeFile(file, `${JSON.stringify(recording, null, 2)}\n`);
  console.log(`Recorded ${exchanges.length} exchanges to ${file.pathname}`);
}
process.exit(failed ? 1 : 0);
