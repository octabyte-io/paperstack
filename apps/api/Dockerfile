# syntax=docker/dockerfile:1
# Install image of the api. Build context is the repo root: docker build -f apps/api/Dockerfile .
# Needs Node 24.7 or later (Argon2id in node:crypto), as package.json's engines say; every node:24
# image published today is, so the tag follows Node 24's security releases.
FROM node:24-alpine AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=1 TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# Keep only the api and the workspaces it depends on, with the turbo version the lockfile pins.
FROM base AS prune
COPY . .
RUN pnpm dlx "turbo@$(node -p 'require("./package.json").devDependencies.turbo')" \
    prune @paperstack/api --docker

# The system the image runs on: Alpine with the programs PaperStack runs and its folders. The
# app goes in last, in the image stage at the end, once the notices of all of it are written.
FROM node:24-alpine AS runtime
ENV NODE_ENV=production STORAGE_LOCAL_PATH=/var/lib/paperstack/files \
    PLUGINS_PATH=/var/lib/paperstack/plugins BUILT_IN_PLUGINS_PATH=/app/built-in-plugins \
    LOCAL_DOOR_SOCKET=/run/paperstack/api.sock BACKUPS_PATH=/var/lib/paperstack/backups \
    OCR_LANGUAGES_PATH=/usr/share/tessdata/extra
# The PostgreSQL 18 client tools (pg_dump, pg_restore; about 5 MiB): `paperstack backup` makes its
# database copy with them, and `paperstack restore` loads one.
RUN apk add --no-cache postgresql18-client
# Poppler's pdftoppm draws PDF thumbnails in the worker (a separate GPL program run as its own
# process); the api never runs it.
RUN apk add --no-cache poppler-utils
# Tesseract with five languages' data (English, German, French, Spanish and Italian: ADR 0117) and
# libvips' vipsthumbnail: the programs the built-in OCR plugin runs in the worker, shipped with it so
# the two never drift apart. A layer of its own, so the smoke test can report what OCR costs the
# image (scripts/smoke-ocr.ts).
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-deu \
    tesseract-ocr-data-fra tesseract-ocr-data-spa tesseract-ocr-data-ita vips-tools
# The storage folder belongs to the app user (node, uid 1000), so a fresh named volume mounted on it
# takes that owner too.
RUN mkdir -p -m 700 /var/lib/paperstack/files && chown node:node /var/lib/paperstack/files
# The backups folder, where `paperstack backup` writes; compose.yaml mounts the server's backups folder
# over it.
RUN mkdir -p -m 700 /var/lib/paperstack/backups && chown node:node /var/lib/paperstack/backups
# The folder of the api's local-only door (ADR 0087), where `paperstack` reaches the running api:
# only the app user may open it. It lives in the container itself, never on a volume, so the web
# and worker containers, and a `docker compose run --rm` one, never have the api's socket.
RUN mkdir -p -m 700 /run/paperstack && chown node:node /run/paperstack
# The plugins folder, mounted read-only over this empty one; the plugins the image itself carries
# live in the built-in place below.
RUN mkdir -p /var/lib/paperstack/plugins
WORKDIR /app

# What the runtime's Alpine packages are licensed under, for the notices (ADR 0155): the license of
# every installed package as `apk info --installed --license` states it (`--installed`: the node image
# keeps an older package index, whose other versions would otherwise be listed too), and the license files their `-doc`
# packages install (all pulled in by `docs`). Only this stage installs those, so the image doesn't
# grow by the whole docs; the files are copied out to the notices. Also what the Node.js image itself
# ships outside Alpine: Node.js (its LICENSE, which holds the licenses of what it bundles; newer
# node images leave it out, so it is then fetched from Node.js's sources at the exact version) and
# the package managers beside it (npm, corepack and yarn, read as the npm packages they are).
FROM runtime AS os-licenses
RUN mkdir -p /os /usr/share/licenses \
 && apk info --installed --license $(apk info | sort) > /os/packages.txt \
 && apk add --no-cache docs \
 && cp -R /usr/share/licenses /os/licenses
RUN mkdir -p /os/node/node_modules \
 && { cp /usr/local/LICENSE /os/node/LICENSE 2>/dev/null \
      || wget -qO /os/node/LICENSE \
           "https://raw.githubusercontent.com/nodejs/node/v$(node -p process.versions.node)/LICENSE"; } \
 && printf '[{"name":"Node.js","version":"%s","license":"MIT","licenseFile":"LICENSE"}]\n' \
      "$(node -p process.versions.node)" > /os/node/node.json \
 && cp -R /usr/local/lib/node_modules/. /os/node/node_modules/ \
 && for yarn in /opt/yarn-v*; do if [ -d "$yarn" ]; then cp -R "$yarn" /os/node/node_modules/yarn; fi; done

FROM base AS build
COPY --from=prune /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm-store
COPY --from=prune /repo/out/full/ .
RUN pnpm turbo run build --filter=@paperstack/api
# Production dependencies plus the package's "files" (dist, the drizzle migrations, the public
# OpenAPI document served at /api/v1/openapi.json, as the build just wrote it, and the API docs
# page, whose Scalar bundle the build copied into dist: Scalar's package itself stays out), and the
# fingerprints of the official plugins' UI files the build worked out from the repo's plugins,
# built first as the api's dev dependencies (ADR 0090). They
# include the font text thumbnails are drawn in (dejavu-fonts-ttf), used by the worker, never the api,
# and the parts written inside every sandboxed plugin's frame page (`@paperstack/plugin-frame`'s
# build: the frame starter code from the SDK's `/ui` code, the frame stylesheet and font; ADR 0105).
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm --filter=@paperstack/api deploy --prod --ignore-scripts --store-dir /pnpm-store /out/api \
 && test -f /out/api/openapi.public.json \
 && test -f /out/api/dist/api-docs/scalar.js && test -f /out/api/docs-page/index.html \
 && test -f /out/api/dist/official-plugin-ui.json \
 && test -f /out/api/node_modules/@paperstack/plugin-frame/dist/starter.js \
 && test -f /out/api/node_modules/@paperstack/plugin-frame/dist/frame.css \
 && test -f /out/api/node_modules/@paperstack/plugin-frame/dist/font.css
# Of the DejaVu family (about 12 MB), the image carries only the one font text thumbnails use, with
# the package's licence and readme.
RUN cd "$(realpath /out/api/node_modules/dejavu-fonts-ttf)" \
 && find . -mindepth 1 -maxdepth 1 ! -name ttf ! -name LICENSE ! -name README.md ! -name package.json \
      -exec rm -rf {} + \
 && find ttf -type f ! -name DejaVuSansMono.ttf -delete \
 && test -f ttf/DejaVuSansMono.ttf
# The official plugins built into the image (ADR 0118; AI and OCR, never the examples), as listed in
# apps/api/built-in-plugins.json: the api's build checked each is versioned with PaperStack; this copies
# their ready-to-run part (manifest, package.json, built code) into the built-in plugins place, and checks
# each listed one arrived.
RUN node apps/api/dist/plugins/emit-built-in-plugins.js /out/built-in-plugins \
 && for name in $(node -p 'require("./apps/api/built-in-plugins.json").join(" ")'); do \
      test -f "/out/built-in-plugins/$name/manifest.json" \
      && test -f "/out/built-in-plugins/$name/dist/index.js" || exit 1; \
    done \
 && chmod -R a+rX,go-w /out/built-in-plugins
# The third-party notices (ADR 0155), written from what the image ships: the deployed api's
# packages (sharp's libvips among them), what the bundles sent to browsers or loaded by the api
# inlined (the SDK's bundles, the plugin frame's starter code and its Inter font, the official
# plugins' UI files and Scalar's bundle, each from the metafile its build wrote), the Alpine
# packages of the runtime, and Node.js with its package managers. The source archive it points to
# is this version's release asset in REPOSITORY (the release passes its own; a local build takes the
# one the root package.json names). Written at the app's root; the build stops when a component has
# no license.
COPY --from=os-licenses /os /os
ARG REPOSITORY
RUN node packages/third-party-notices/src/main.ts --out /out/api/THIRD-PARTY-NOTICES.txt \
      ${REPOSITORY:+--repository "$REPOSITORY"} --version "$(node -p 'require("./package.json").version')" \
      --node-modules /out/api/node_modules \
      --metafile packages/plugin-sdk/metafiles/ui-kit.json=packages/plugin-sdk \
      --metafile packages/plugin-sdk/metafiles/value-rules.json=packages/plugin-sdk \
      --metafile packages/plugin-sdk/metafiles/testing.json=packages/plugin-sdk \
      --metafile packages/plugin-frame/metafiles/starter.json=packages/plugin-frame \
      --metafile packages/plugin-frame/metafiles/font.json=packages/plugin-frame \
      --metafile plugins/ai/metafiles/ui.json=plugins/ai \
      --metafile plugins/ocr/metafiles/ui.json=plugins/ocr \
      --metafile apps/api/metafiles/scalar.json=apps/api \
      --os-packages /os/packages.txt --os-license-files /os/licenses \
      --node-modules /os/node/node_modules --extras /os/node/node.json \
 && test -f /out/api/THIRD-PARTY-NOTICES.txt

FROM runtime AS image
# The core license (ADR 0155), set here so a local build carries it too; `pnpm license:check` checks it.
LABEL org.opencontainers.image.licenses="FSL-1.1-ALv2"
# Root-owned, so the app user can read but not change its own code.
COPY --from=build /out/api ./
# The built-in plugins place (ADR 0118): the plugins PaperStack ships (AI, OCR), read by the api and the
# worker beside the mounted plugins folder. Owned by root and read-only to the app user, like the
# code around it.
COPY --from=build /out/built-in-plugins /app/built-in-plugins
# The server's one command, on the PATH: `docker compose exec api paperstack <command>`.
COPY --chmod=755 <<'EOF' /usr/local/bin/paperstack
#!/bin/sh
exec node /app/dist/cli/main.js "$@"
EOF
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
