// SPIKE (M0, issue #3): throwaway. Check 4: Globalping behaviour.
// Runs from anywhere (not Render-specific). Uses GLOBALPING_TOKEN if set; works without one at a lower quota.
// Usage: node globalping-check.mjs [hostname] [redirectHostname]
import { resolve4 } from 'node:dns/promises';

const API = 'https://api.globalping.io/v1';
const LOCATION = process.env.DEFAULT_PROBE_LOCATION ?? 'Virginia, US';
const headers = { 'Content-Type': 'application/json', ...(process.env.GLOBALPING_TOKEN ? { Authorization: `Bearer ${process.env.GLOBALPING_TOKEN}` } : {}) };

async function create(body) {
  const r = await fetch(`${API}/measurements`, { method: 'POST', headers, body: JSON.stringify(body) });
  const json = await r.json();
  if (!r.ok) throw Object.assign(new Error(`create ${r.status}`), { json, body });
  return json.id;
}

async function poll(id) {
  for (let i = 0; i < 60; i++) {
    const r = await fetch(`${API}/measurements/${id}`, { headers });
    const json = await r.json();
    if (json.status !== 'in-progress') return json;
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error(`timeout polling ${id}`);
}

const probeKey = (p) => p && `${p.city}|${p.country}|${p.asn}|${p.network}|${p.resolvers?.join(',')}`;

const host = process.argv[2] ?? 'example.com';
const redirectHost = process.argv[3] ?? 'github.com';
const report = {};

// 4a. mtr against an IP literal
const [ip] = await resolve4(host);
report.target = { host, ip };
const mtrId = await create({ type: 'mtr', target: ip, locations: [{ magic: LOCATION }], limit: 1, measurementOptions: { packets: 3 } });
const mtr = await poll(mtrId);
const mtrRes = mtr.results?.[0];
report.mtr = {
  id: mtrId,
  status: mtrRes?.result?.status,
  probe: mtrRes?.probe,
  hopCount: mtrRes?.result?.hops?.length ?? 0,
  respondingHops: (mtrRes?.result?.hops ?? []).filter((h) => h.resolvedAddress).length,
  hopsWithAsn: (mtrRes?.result?.hops ?? []).filter((h) => (h.asn ?? []).length > 0).length,
  sampleHop: mtrRes?.result?.hops?.[1],
  pass_ipLiteralAccepted: mtrRes?.result?.status === 'finished',
};

// 4b. http against the IP with request.host, reusing the mtr's Probe via locations: <measurementId>
const httpId = await create({
  type: 'http',
  target: ip,
  locations: mtrId,
  measurementOptions: { protocol: 'HTTPS', request: { host, path: '/', method: 'HEAD' } },
});
const http = await poll(httpId);
const httpRes = http.results?.[0];
report.http = {
  id: httpId,
  status: httpRes?.result?.status,
  statusCode: httpRes?.result?.statusCode,
  resolvedAddress: httpRes?.result?.resolvedAddress,
  timings: httpRes?.result?.timings,
  tlsSubject: httpRes?.result?.tls?.subject,
  rawOutputHead: httpRes?.result?.rawOutput?.slice(0, 300),
  pass_hostHeaderWorks: httpRes?.result?.status === 'finished' && httpRes?.result?.statusCode < 500,
  pass_sameProbe: probeKey(httpRes?.probe) === probeKey(mtrRes?.probe),
  probesCompared: { mtr: probeKey(mtrRes?.probe), http: probeKey(httpRes?.probe) },
};

// 4c. OQ-1: does http follow redirects? Plain HTTP to a host that redirects to HTTPS.
const [rip] = await resolve4(redirectHost);
const redirId = await create({
  type: 'http',
  target: rip,
  locations: [{ magic: LOCATION }],
  limit: 1,
  measurementOptions: { protocol: 'HTTP', request: { host: redirectHost, path: '/', method: 'HEAD' } },
});
const redir = await poll(redirId);
const redirRes = redir.results?.[0]?.result;
report.redirect = {
  id: redirId,
  target: { host: redirectHost, ip: rip },
  statusCode: redirRes?.statusCode,
  location: redirRes?.headers?.location ?? null,
  followsRedirects: redirRes ? !(redirRes.statusCode >= 300 && redirRes.statusCode < 400) : null,
};

console.log(JSON.stringify(report, null, 2));
