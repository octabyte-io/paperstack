# syntax=docker/dockerfile:1
# Install image of the web app. Build context is the repo root: docker build -f apps/web/Dockerfile .
FROM node:24-alpine AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=1 TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# Keep only web and the workspaces it depends on, with the turbo version the lockfile pins.
FROM base AS prune
COPY . .
RUN pnpm dlx "turbo@$(node -p 'require("./package.json").devDependencies.turbo')" \
    prune @paperstack/web --docker

# The system the image runs on: plain Node on Alpine. The app goes in last, in the image stage at the
# end, once the notices of all of it are written.
FROM node:24-alpine AS runtime
# Docker sets HOSTNAME to the container id; the standalone server binds to it, so pin all interfaces.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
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
# The plugin SDK's `/testing` build bundles in the api's public OpenAPI file (the committed copy),
# which the prune leaves out with the rest of the api.
COPY apps/api/openapi.public.json apps/api/openapi.public.json
# The root LICENSE, which the build writes into /license.txt and the Licenses page.
COPY LICENSE LICENSE
# The repository the release builds from, for the Licenses page's source archive link and the
# notices below; empty in a local build, which takes the one the root package.json names.
ARG REPOSITORY
RUN pnpm turbo run build --filter=@paperstack/web
# The runtime stage copies public/ whether or not the app has any public files yet.
RUN mkdir -p apps/web/public
# The third-party notices (ADR 0155), written from what the image ships: the packages the standalone
# server carries (sharp's libvips among them), the web package's production dependencies (a superset
# of what the client bundles every browser receives inline, the Inter font and the packages Next.js
# compiles into itself among them, deployed here only to be read, never shipped), what the plugin
# SDK's bundles the app imports inlined (from the metafiles their build wrote), the Alpine
# packages of the runtime, and Node.js with its package managers. The source archive it points
# to is this version's release asset in REPOSITORY (see above). Written at the standalone output's
# root, the image's /app, where /third-party-notices.txt reads it; the build stops when a component
# has no license.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm --filter=@paperstack/web deploy --prod --ignore-scripts --store-dir /pnpm-store /out/web
COPY --from=os-licenses /os /os
RUN node packages/third-party-notices/src/main.ts \
      --out apps/web/.next/standalone/THIRD-PARTY-NOTICES.txt \
      ${REPOSITORY:+--repository "$REPOSITORY"} --version "$(node -p 'require("./package.json").version')" \
      --node-modules /out/web/node_modules \
      --node-modules apps/web/.next/standalone/node_modules \
      --metafile packages/plugin-sdk/metafiles/ui-kit.json=packages/plugin-sdk \
      --metafile packages/plugin-sdk/metafiles/value-rules.json=packages/plugin-sdk \
      --os-packages /os/packages.txt --os-license-files /os/licenses \
      --node-modules /os/node/node_modules --extras /os/node/node.json \
 && test -f apps/web/.next/standalone/THIRD-PARTY-NOTICES.txt

FROM runtime AS image
# The core license (ADR 0155), set here so a local build carries it too; `pnpm license:check` checks it.
LABEL org.opencontainers.image.licenses="FSL-1.1-ALv2"
# Standalone output keeps the repo layout because outputFileTracingRoot is the repo root. It holds
# the notices at its root.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
