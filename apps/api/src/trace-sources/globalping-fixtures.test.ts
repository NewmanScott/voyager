import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GLOBALPING_EXCHANGES_DIR } from '@voyager/contracts/recordings';
import { GlobalpingExchanges } from './fake-globalping-fetch.js';

describe('the recorded Globalping runs (testing.md §3)', () => {
  const files = readdirSync(GLOBALPING_EXCHANGES_DIR).filter((name) => name.endsWith('.json'));

  it('include the recorded cases the tests rely on', () => {
    expect(files).toEqual(
      expect.arrayContaining(['reachable.json', 'viewer-country.json', 'no-probe-in-country.json', 'not-reached.json', 'behind-cdn.json', 'http-check.json', 'http-redirect.json', 'host-override-rejected.json', 'delegation-path.json']),
    );
  });

  it.each(files)('%s is a list of Globalping exchanges the fake fetch can replay', (name) => {
    const json: unknown = JSON.parse(readFileSync(new URL(name, GLOBALPING_EXCHANGES_DIR), 'utf8'));
    const result = GlobalpingExchanges.safeParse(json);

    expect(result.error?.issues ?? []).toEqual([]);
  });
});
