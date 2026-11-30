# The Linux computer `pnpm check` runs its checks in on macOS (scripts/check.ts, ADR 0157): Ubuntu 24.04, as
# the release workflow's runner, with Node 24 and npm, pnpm (through Corepack, at the version package.json names), git,
# the Docker command line (the tests start their Postgres, Valkey and the rest on the computer's own Docker)
# and what the PDF, thumbnail and OCR tests need (Poppler, libvips, Tesseract with English, German and French).
FROM node:24-bookworm-slim AS node

FROM docker:29-cli AS docker

FROM ubuntu:24.04
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git poppler-utils libvips-tools \
    tesseract-ocr tesseract-ocr-eng tesseract-ocr-deu tesseract-ocr-fra \
  && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin /usr/local/bin
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
# The working tree is mounted from the computer, owned by another user there: git may read it all the same.
RUN corepack enable pnpm && git config --system --add safe.directory '*'
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 TURBO_TELEMETRY_DISABLED=1 \
  npm_config_store_dir=/pnpm-store TURBO_CACHE_DIR=/turbo-cache
