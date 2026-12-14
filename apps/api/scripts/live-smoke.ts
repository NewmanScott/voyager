/**
 * The live deploy check (docs/agents/workflow.md step 8), run by hand after the owner merges:
 *
 *   npm run smoke:live -- <merged-sha> [--api <base-url>] [--url <target>] [--wait <seconds>]
 *
 * Waits until `/api/v1/health` reports the merged commit, then runs one real Trace and streams
 * its events. Exits 0 only when the Trace reaches `ready`. Paths and bodies come from
 * `@voyager/contracts`, so this check cannot drift from the API it is checking.
 */
import { parseArgs } from 'node:util';
import {
  API_PREFIX,
  CreateTraceResponse,
  HEALTH_ROUTE,
  HealthResponse,
  TRACES_ROUTE,
  TraceEvent,
  traceEventsPath,
  type CreateTraceRequest,
} from '@voyager/contracts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    api: { type: 'string', default: 'https://voyager-api-6zan.onrender.com' },
    url: { type: 'string', default: 'https://example.com' },
    wait: { type: 'string', default: '900' },
  },
});

const sha = positionals[0];
if (sha === undefined || !/^[0-9a-f]{7,40}$/.test(sha)) {
  console.error('Usage: npm run smoke:live -- <merged-sha> [--api <base-url>] [--url <target>] [--wait <seconds>]');
  process.exit(2);
}
const api = values.api.replace(/\/$/, '');
const deadline = Date.now() + Number(values.wait) * 1000;

async function waitForDeploy(): Promise<void> {
  for (;;) {
    const response = await fetch(`${api}${API_PREFIX}${HEALTH_ROUTE}`).catch(() => null);
    const health = HealthResponse.safeParse(response?.ok ? await response.json() : null);
    const version = health.data?.version ?? '(unreachable)';
    if (version.startsWith(sha ?? '')) {
      console.log(`health: ${version}`);
      return;
    }
    if (Date.now() > deadline) throw new Error(`Live API still reports ${version}, not ${sha ?? ''}.`);
    console.log(`waiting for deploy: live is ${version}`);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
}

async function startTrace(): Promise<string> {
  const body: CreateTraceRequest = { url: values.url };
  const response = await fetch(`${api}${API_PREFIX}${TRACES_ROUTE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const created = CreateTraceResponse.safeParse(await response.json());
  if (!created.success) throw new Error(`POST ${TRACES_ROUTE} answered ${response.status}, not a Trace.`);
  return created.data.traceId;
}

/** Reads the SSE stream until `completed` or `failed`, printing one line per event. */
async function followTrace(traceId: string): Promise<boolean> {
  const response = await fetch(`${api}${traceEventsPath(traceId)}`, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok || response.body === null) throw new Error(`Event stream answered ${response.status}.`);
  let buffer = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk.replaceAll('\r\n', '\n');
    let end: number;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event === undefined || data === undefined) continue;
      const parsed = TraceEvent.safeParse({ event, data: JSON.parse(data) as unknown });
      if (!parsed.success) throw new Error(`Event "${event}" does not match the contract.`);
      console.log(`${event}: ${data.slice(0, 160)}`);
      if (parsed.data.event === 'completed') return parsed.data.data.phase === 'ready';
      if (parsed.data.event === 'failed') return false;
    }
  }
  throw new Error('The event stream closed before the Trace finished.');
}

try {
  await waitForDeploy();
  const traceId = await startTrace();
  console.log(`trace: ${traceId} (${values.url})`);
  const ready = await followTrace(traceId);
  console.log(ready ? 'PASS: the Trace reached ready.' : 'FAIL: the Trace did not reach ready.');
  process.exit(ready ? 0 : 1);
} catch (error) {
  console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
