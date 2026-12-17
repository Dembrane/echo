# syntax=docker/dockerfile:1.29.0
# Build context: echo/ (the frontend and the platform). The image holds the built static
# files and one compiled server binary, nothing else.
FROM node:24-slim AS frontend
WORKDIR /f
RUN corepack enable && corepack prepare pnpm@10 --activate
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
COPY frontend/src/ui/package.json ./src/ui/package.json
# The pnpm store survives between builds, so only changed packages are downloaded.
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY frontend/ ./
# Types are checked in CI's frontend job; the image only bundles. The manifest is what CI's
# portal first-load check reads from this image, so the bundle is built once per commit; it
# moves out of dist so the web server never serves it.
RUN pnpm exec vite build --manifest && mkdir -p /f/meta && mv dist/.vite /f/meta/.vite

# A .br and .gz copy of each text file, made once here so the server never compresses per
# request. Its own stage, so it reruns only when the frontend or the script changes.
FROM oven/bun:1.4 AS compressed
COPY platform/apps/web/src/precompress.ts /precompress.ts
COPY --from=frontend /f/dist /dist
RUN bun /precompress.ts /dist

FROM oven/bun:1.4 AS server
WORKDIR /
COPY --parents platform/package.json platform/bun.lock platform/apps/*/package.json platform/packages/*/package.json platform/legacy/*/package.json ./
WORKDIR /platform
RUN --mount=type=cache,id=bun-cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production --ignore-scripts
COPY platform/ ./
RUN bun build apps/web/src/main.ts --compile --minify --sourcemap --target=bun-linux-x64 --outfile /out/web

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=server /out/web /app/web
COPY --from=compressed /dist /app/dist
COPY --from=frontend /f/meta /app/build-meta
ARG RELEASE=dev
ENV APP_RELEASE=${RELEASE} WEB_DIST_DIR=/app/dist NODE_ENV=production
USER nonroot
EXPOSE 8080
ENTRYPOINT ["/app/web"]
