// SPIKE (M0, issue #3): throwaway. Answers network-feasibility questions on Render.
// Not production code: no tests, minimal error handling. See ./README.md.
import Fastify from 'fastify';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import maxmind from 'maxmind';

const app = Fastify({ logger: true, trustProxy: false });
const PORT = Number(process.env.PORT ?? 10000);
const DATA = process.env.GEOLITE_DIR ?? '/data';

// Fixed targets only: this URL is public, so it must not run traceroute against arbitrary hosts.
const TARGETS = ['1.1.1.1', '8.8.8.8', '9.9.9.9', 'example.com'];

// ---- Check 1: it deployed and answers ----
app.get('/health', async () => ({ ok: true, sha: process.env.RENDER_GIT_COMMIT ?? 'local' }));

// ---- Check 6: X-Forwarded-For format behind Render's proxy ----
app.get('/headers', async (req) => ({
  socketRemoteAddress: req.socket.remoteAddress,
  xForwardedFor: req.headers['x-forwarded-for'] ?? null,
  xForwardedForParts: (req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  xRealIp: req.headers['x-real-ip'] ?? null,
  forwarded: req.headers['forwarded'] ?? null,
  trueClientIp: req.headers['true-client-ip'] ?? null,
  cfConnectingIp: req.headers['cf-connecting-ip'] ?? null,
  allHeaderNames: Object.keys(req.headers).sort(),
}));

// ---- Check 2: unprivileged traceroute ----
function run(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({
        cmd: [cmd, ...args].join(' '),
        ms: Date.now() - started,
        exitCode: err?.code ?? 0,
        killed: err?.killed ?? false,
        error: err && !stdout ? String(err.message) : null,
        stdout,
        stderr,
      });
    });
  });
}

// A "Responding Hop" is a hop line that contains at least one IP address (not just "*" or "no reply").
const IP_RE = /\b\d{1,3}(?:\.\d{1,3}){3}\b/;
function respondingHops(stdout) {
  return stdout
    .split('\n')
    .filter((l) => /^\s*\d+[:?]?\s/.test(l))
    .filter((l) => IP_RE.test(l) && !/no reply/.test(l)).length;
}

app.get('/traceroute', async (req) => {
  const target = String(req.query.target ?? '1.1.1.1');
  if (!TARGETS.includes(target)) return { error: `target must be one of ${TARGETS.join(', ')}` };
  const results = await Promise.all([
    run('traceroute', ['-U', '-n', '-q', '1', '-w', '2', '-m', '30', target], 90_000),
    run('tracepath', ['-n', '-m', '30', target], 90_000),
  ]);
  return {
    target,
    results: results.map((r) => ({ ...r, respondingHops: respondingHops(r.stdout) })),
  };
});

app.get('/traceroute/all', async () => {
  const out = [];
  for (const target of TARGETS.slice(0, 3)) {
    const r = await run('traceroute', ['-U', '-n', '-q', '1', '-w', '2', '-m', '30', target], 90_000);
    const t = await run('tracepath', ['-n', '-m', '30', target], 90_000);
    out.push({ target, traceroute: respondingHops(r.stdout), tracepath: respondingHops(t.stdout) });
  }
  return { pass: out.every((o) => Math.max(o.traceroute, o.tracepath) >= 5), out };
});

// ---- Check 3: SSE unbuffered through the proxy, heartbeat keeps it open >= 60 s ----
// Phase 1: one event per second for 10 s (buffering shows up as events arriving in a clump).
// Phase 2: silence except a ": heartbeat" comment every 15 s, for 65 s.
// Phase 3: a final "done" event at ~75 s. If it arrives, the stream survived.
app.get('/sse', (req, reply) => {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  const t0 = Date.now();
  let seq = 0;
  const send = (event, data) => res.write(`id: ${++seq}\nevent: ${event}\ndata: ${JSON.stringify({ ...data, serverMs: Date.now() - t0 })}\n\n`);
  const timers = [];
  for (let i = 0; i < 10; i++) timers.push(setTimeout(() => send('tick', { i }), i * 1000));
  const hb = setInterval(() => res.write(`: heartbeat ${Date.now() - t0}\n\n`), 15_000);
  timers.push(setTimeout(() => { send('done', {}); clearInterval(hb); res.end(); }, 75_000));
  req.raw.on('close', () => { timers.forEach(clearTimeout); clearInterval(hb); });
});

app.get('/sse.html', async (_req, reply) => {
  reply.type('text/html').send(await readFile(new URL('./sse.html', import.meta.url), 'utf8'));
});

// ---- Check 5: memory with GeoLite2 City + ASN loaded ----
let city = null;
let asn = null;
const baseline = process.memoryUsage();
async function loadGeo() {
  const c = `${DATA}/GeoLite2-City.mmdb`;
  const a = `${DATA}/GeoLite2-ASN.mmdb`;
  if (existsSync(c)) city = await maxmind.open(c);
  if (existsSync(a)) asn = await maxmind.open(a);
}

const mb = (n) => Math.round((n / 1024 / 1024) * 10) / 10;
app.get('/memory', async (req) => {
  const ip = String(req.query.ip ?? '8.8.8.8');
  // Exercise lookups so the mmdb pages are actually touched.
  const sample = ['8.8.8.8', '1.1.1.1', '9.9.9.9', '151.101.1.69', '13.107.42.14'];
  for (let i = 0; i < 2000; i++) { const s = sample[i % sample.length]; city?.get(s); asn?.get(s); }
  const m = process.memoryUsage();
  return {
    geoLoaded: { city: !!city, asn: !!asn },
    lookup: { ip, city: city?.get(ip)?.city?.names?.en ?? null, country: city?.get(ip)?.country?.iso_code ?? null, asn: asn?.get(ip) ?? null },
    baselineRssMb: mb(baseline.rss),
    rssMb: mb(m.rss),
    heapUsedMb: mb(m.heapUsed),
    externalMb: mb(m.external),
    arrayBuffersMb: mb(m.arrayBuffers),
    pass: mb(m.rss) < 300,
  };
});

await loadGeo();
app.log.info({ geo: { city: !!city, asn: !!asn } }, 'geo loaded');
await app.listen({ port: PORT, host: '0.0.0.0' });
