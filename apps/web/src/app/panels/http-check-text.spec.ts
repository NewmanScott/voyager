import type { HttpCheck } from '@voyager/contracts';
import { httpCheckText } from './http-check-text';

const OK: HttpCheck = {
  outcome: 'ok',
  statusCode: 200,
  redirectLocation: null,
  timings: { totalMs: 92, dnsMs: null, tcpMs: 1, tlsMs: 7, firstByteMs: 84, downloadMs: 0 },
  protocol: 'HTTP/1.1',
};

const NO_TIMINGS = { totalMs: null, dnsMs: null, tcpMs: null, tlsMs: null, firstByteMs: null, downloadMs: null };

describe('httpCheckText (FR-10)', () => {
  it('shows the status code and protocol, and each timing the Probe measured', () => {
    expect(httpCheckText(OK)).toEqual({
      outcome: 'HTTP 200 over HTTP/1.1',
      redirect: null,
      timings: [
        { label: 'Total', value: '92 ms' },
        { label: 'TCP connect', value: '1 ms' },
        { label: 'TLS handshake', value: '7 ms' },
        { label: 'Waiting for first byte', value: '84 ms' },
        { label: 'Download', value: '0 ms' },
      ],
    });
  });

  it('shows a redirect location as not followed', () => {
    const redirect: HttpCheck = { ...OK, statusCode: 301, redirectLocation: 'https://github.com/', protocol: null };

    expect(httpCheckText(redirect)).toMatchObject({
      outcome: 'HTTP 301',
      redirect: 'Redirects to https://github.com/ (not followed)',
    });
  });

  it('explains a check that got no response, with no timings', () => {
    const failed: HttpCheck = { outcome: 'failed', statusCode: null, redirectLocation: null, timings: NO_TIMINGS, protocol: null };

    expect(httpCheckText(failed)).toEqual({ outcome: 'No response: the connection or TLS handshake failed', redirect: null, timings: [] });
  });

  it('explains a check that ran out of time', () => {
    const timeout: HttpCheck = { outcome: 'timeout', statusCode: null, redirectLocation: null, timings: NO_TIMINGS, protocol: null };

    expect(httpCheckText(timeout).outcome).toBe('No response in time: the HTTP Check timed out');
  });
});
