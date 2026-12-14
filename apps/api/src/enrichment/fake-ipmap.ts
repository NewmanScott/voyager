import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { IPMAP_RECORDINGS_DIR } from '@voyager/contracts/recordings';

/** A RIPE IPmap `/locate/all` response, recorded or written in its shape (`IPMAP_RECORDINGS_DIR`). */
export const IpmapRecording = z.object({
  description: z.string(),
  response: z.object({
    status: z.number().int(),
    body: z.object({
      data: z.record(z.string(), z.unknown()),
      metadata: z.object({ service: z.object({ contributions: z.record(z.string(), z.unknown()) }) }).loose(),
    }).loose(),
  }),
});
export type IpmapRecording = z.infer<typeof IpmapRecording>;

/** Reads `packages/contracts/fixtures/ipmap/<name>.json` and checks it. */
export async function loadIpmapRecording(name: string): Promise<IpmapRecording> {
  const text = await readFile(new URL(`${name}.json`, IPMAP_RECORDINGS_DIR), 'utf8');
  return IpmapRecording.parse(JSON.parse(text));
}

export const FAKE_IPMAP_API_URL = 'https://ipmap.test/v1';

function pick(record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.flatMap((key) => (key in record ? [[key, record[key]]] : [])));
}

/**
 * A `fetch` that answers `/locate/all` from `recording`, as IPmap would: only for the addresses
 * asked for, in `resources`. Nothing leaves the machine.
 */
export function recordedIpmapFetch({ response }: IpmapRecording): typeof fetch {
  return (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const resources = (url.searchParams.get('resources') ?? '').split(',');
    if (response.status !== 200) return Promise.resolve(new Response(null, { status: response.status }));
    const { body } = response;
    return Promise.resolve(
      Response.json({
        ...body,
        data: pick(body.data, resources),
        metadata: { ...body.metadata, service: { ...body.metadata.service, contributions: pick(body.metadata.service.contributions, resources) } },
      }),
    );
  };
}
