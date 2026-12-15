import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { VIEWER_LOCATION_ROUTE, type ViewerLocation } from '@voyager/contracts';
import { findViewerLocation, type ViewerLocationLookup } from '../viewer/viewer.js';

export interface ViewerRoutesOptions {
  /** Where the Viewer's IP is, from GeoLite2 City (wired in `compose.ts`). */
  viewerLocation: ViewerLocationLookup;
}

/**
 * `GET /viewer-location` (api.md §1): the Viewer Location from their IP, the fallback when the
 * browser gives none (FR-25). Always `200`: with no answer every field is `null`. A local lookup,
 * so it has no rate limit of its own. The IP is never logged (security.md §9).
 */
export const viewerRoutes: FastifyPluginAsyncZod<ViewerRoutesOptions> = async (api, { viewerLocation }) => {
  api.get(VIEWER_LOCATION_ROUTE, async (request): Promise<ViewerLocation> =>
    // `request.ip` counts TRUST_PROXY_HOPS back from the socket peer; client headers are never read (security.md §7).
    findViewerLocation(viewerLocation, request.ip),
  );
};
