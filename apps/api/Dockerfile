# syntax=docker/dockerfile:1
# voyager-api: multi-stage build. The build context is the repository root (render.yaml dockerContext: .).
# The base image is pinned by digest (security.md §10); update the digest deliberately.
ARG NODE_IMAGE=node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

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
# The recorded Routes TRACE_SOURCE=fake plays back (public data, read only when it is selected).
COPY packages/contracts/fixtures/recordings packages/contracts/fixtures/recordings
USER node
WORKDIR /app/apps/api
EXPOSE 10000
CMD ["node", "dist/server.js"]
