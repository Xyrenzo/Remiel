# syntax=docker/dockerfile:1
# Remiel - competition CLI `safetrip`. The network is used only while building; run with --network none.
#
#   docker build -t remiel .
#       builds with lexical retrieval; --build-arg FETCH_MODELS=1 downloads the pinned embedder
#   docker build --build-context assets=dist/assets-docker -t remiel .
#       uses files already staged from a local cache: the stage `assets` below is replaced
#
# Multi-arch: docker buildx build --platform linux/amd64,linux/arm64 .
ARG NODE_IMAGE=node:24-bookworm-slim

# Split the context into small directories so source edits do not invalidate downloads or `npm ci`.
FROM ${NODE_IMAGE} AS source-files
RUN --mount=type=bind,target=/ctx set -eu; cd /ctx; \
    mkdir -p /out/manifests /out/fetcher /out/data /out/src /out/code/tools/package /out/code/tools/data/geo; \
    if [ -d data/manifests ]; then cp -r data/manifests/. /out/manifests/; fi; \
    cp tools/package/src/assets.ts tools/package/src/stage-assets.ts /out/fetcher/; \
    find . -name package.json -not -path '*/node_modules/*' -exec cp --parents '{}' /out/src/ ';'; \
    cp package-lock.json /out/src/; \
    cp -r packages config /out/code/; \
    if [ -d apps ]; then cp -r apps /out/code/; fi; \
    cp -r tools/package/docker /out/code/tools/package/; \
    cp -r tools/package/notices /out/code/licenses; \
    cp tools/data/geo/materialize.ts /out/code/tools/data/geo/; \
    if [ -d data ]; then cp -r data/. /out/data/; fi

FROM ${NODE_IMAGE} AS assets-fetch
ARG FETCH_MODELS=0
COPY --from=source-files /out/fetcher/ /fetch/tools/package/src/
COPY --from=source-files /out/manifests/ /fetch/data/manifests/
RUN mkdir -p /assets; if [ "$FETCH_MODELS" = 1 ]; then \
    node /fetch/tools/package/src/stage-assets.ts --target docker --fetch --cache /tmp/cache --out /assets \
    && rm -rf /tmp/cache; fi

# Replaced by `--build-context assets=<dir>`.
FROM scratch AS assets
COPY --from=assets-fetch /assets/ /

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY --from=source-files /out/src/ ./
# No GPU: skip the optional CUDA download of onnxruntime-node and llama.cpp downloads.
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip NODE_LLAMA_CPP_SKIP_DOWNLOAD=true
RUN if [ -f apps/cli/package.json ]; then ws=apps/cli; else ws=packages/core; fi; \
    npm ci --omit=dev --no-audit --no-fund --workspace="$ws" --include-workspace-root=false

FROM deps AS runtime
ARG ALLOW_STUB=0
WORKDIR /app
# Keep the model layer independent of source and dependency changes.
COPY --link --from=assets / ./
COPY --from=source-files /out/data/ ./data/
COPY --from=source-files /out/code/ ./
COPY --chmod=755 tools/package/docker/entrypoint.sh /usr/local/bin/safetrip
RUN node tools/data/geo/materialize.ts /app \
 && node tools/package/docker/link-cli.mjs /app "${ALLOW_STUB}" \
 && ln -s data/geo /app/geo \
 && ln -s safetrip /usr/local/bin/remiel \
 && mkdir -p /work
ENV NODE_ENV=production \
    REMIEL_ROOT=/app \
    REMIEL_DATA_DIR=/app/data \
    REMIEL_MODELS_DIR=/app/models \
    HF_HUB_OFFLINE=1
LABEL org.opencontainers.image.title="Remiel (safetrip CLI)"
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/safetrip"]
