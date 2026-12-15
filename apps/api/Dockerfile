# syntax=docker/dockerfile:1
# voyager-api: multi-stage build. The build context is the repository root (render.yaml dockerContext: .).
# The base image is pinned by digest (security.md §10); update the digest deliberately.
ARG NODE_IMAGE=node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
# MaxMind's geoipupdate, pinned by digest like the base image.
ARG GEOIPUPDATE_IMAGE=ghcr.io/maxmind/geoipupdate:v8.0.0@sha256:51e70dd6f16cd3e4d845ac02d09940b10772a75b9d741427d235a78570923c1d
# Where GeoLite2 City and ASN come from: `download` (the default, and the only choice in production)
# or `test`, MaxMind's public test databases, for CI where there is no MaxMind account.
ARG GEOLITE2_SOURCE=download

# GeoLite2 downloaded with the account in the `GeoIP.conf` build secret (a Render secret file:
# AccountID, LicenseKey, EditionIDs GeoLite2-City GeoLite2-ASN). The secret is mounted for this one
# RUN only, so it is never in a layer; `required=true` fails the build without it rather than ship
# without data. /geolite, not the image's /usr/share/GeoIP: a VOLUME drops what a RUN writes there.
# No -v: its verbose output could print the configuration, and the key with it, to the build log.
FROM ${GEOIPUPDATE_IMAGE} AS geolite-download
RUN --mount=type=secret,id=GeoIP_conf,dst=/etc/secrets/GeoIP.conf,required=true \
    mkdir -p /geolite \
 && geoipupdate -f /etc/secrets/GeoIP.conf -d /geolite \
 && test -s /geolite/GeoLite2-City.mmdb && test -s /geolite/GeoLite2-ASN.mmdb

# MaxMind's public test databases (apps/api/test-data/geolite2): made-up locations, never production.
FROM scratch AS geolite-test
COPY apps/api/test-data/geolite2/GeoLite2-City-Test.mmdb /geolite/GeoLite2-City.mmdb
COPY apps/api/test-data/geolite2/GeoLite2-ASN-Test.mmdb /geolite/GeoLite2-ASN.mmdb

# BuildKit builds only the stage this names, so a test build needs no secret.
FROM geolite-${GEOLITE2_SOURCE} AS geolite

FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci -w @voyager/contracts -w @voyager/api --include-workspace-root --ignore-scripts --no-audit --no-fund
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN npm run build -w @voyager/contracts && npm run build -w @voyager/api

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev -w @voyager/contracts -w @voyager/api --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force
COPY --from=build /repo/packages/contracts/dist packages/contracts/dist
COPY --from=build /repo/apps/api/dist apps/api/dist
# Only the two databases: GEOLITE2_CITY_PATH and GEOLITE2_ASN_PATH default to these paths.
COPY --from=geolite /geolite/GeoLite2-City.mmdb /geolite/GeoLite2-ASN.mmdb /data/
# The country shapes, one copy shared with the web app (#45): enrichment reads them from here.
COPY apps/web/public/geo/ne_110m_admin_0_countries.geojson apps/web/public/geo/
USER node
WORKDIR /app/apps/api
EXPOSE 10000
CMD ["node", "dist/server.js"]
