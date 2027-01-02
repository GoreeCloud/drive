# syntax=docker/dockerfile:1
# SPDX-License-Identifier: Apache-2.0
#
# Backend-only GoreeCloud Drive image: no upstream browser UI, no office engine
# and no built-in identity provider. Development candidate, see README.md.
# Build from the repository root:
#   docker build -f deploy/backend/Dockerfile --build-arg REVISION="$(git rev-parse HEAD)" .

FROM golang:1.27.5-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50 AS source
WORKDIR /src
ENV GOWORK=off GOPROXY=off GOSUMDB=off GOTOOLCHAIN=local GOFLAGS=-mod=vendor
COPY go.mod go.sum LICENSE ./
COPY vendor ./vendor
COPY internal ./internal
COPY pkg ./pkg
COPY protogen ./protogen
COPY services ./services
COPY opencloud ./opencloud
COPY devtools/drive-backend-fixture ./devtools/drive-backend-fixture

FROM source AS build
ARG BUILD_JOBS=4
# The module is fully vendored: compiling needs no network.
RUN --network=none --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=1 go build -p "$BUILD_JOBS" -tags drive_no_office,drive_no_web -trimpath \
      -o /out/opencloud ./opencloud/cmd/opencloud

# Synthetic identity provider and probe for the isolated rehearsal only.
FROM source AS fixture-build
ARG BUILD_JOBS=4
RUN --network=none --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -p "$BUILD_JOBS" -trimpath -o /out/fixture ./devtools/drive-backend-fixture
RUN install -d -o 10001 -g 10001 /out/state

FROM scratch AS fixture
COPY --from=fixture-build /out/fixture /fixture-tool
COPY --from=fixture-build --chown=10001:10001 /out/state /fixture
USER 10001:10001
ENTRYPOINT ["/fixture-tool"]

# GoreeMark's own engine for the web client, from its pinned source. The fingerprint in
# third_party/goreemark/SOURCE.json decides whether the result is the reviewed one.
FROM rust:1.99-slim-trixie@sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7 AS goreemark-build
ADD https://github.com/GoreeCloud/goreemark.git#eed70e09d2381b070b94512a89a1944cebcfe0ad /goreemark
WORKDIR /goreemark
RUN rustup target add wasm32-unknown-unknown && cargo fetch --locked
RUN --network=none sh web/build.sh

FROM scratch AS goreemark
COPY --from=goreemark-build /goreemark/target/wasm32-unknown-unknown/web/goreemark_web.wasm /

# First-party web client. The build only copies and verifies reviewed files.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS web-build
WORKDIR /src
COPY LICENSE ./
COPY third_party ./third_party
COPY --from=goreemark /goreemark_web.wasm ./third_party/goreemark/
COPY apps/web ./apps/web
# The page tells which revision it is, and when it was built (UTC, 2026-12-25T20:00:00Z).
ARG REVISION=unknown
ARG BUILT=
# 1 takes the page for a broken connection off every device again.
ARG WITHDRAW_OFFLINE=
RUN --network=none REVISION="$REVISION" BUILT="$BUILT" WITHDRAW_OFFLINE="$WITHDRAW_OFFLINE" node apps/web/build.mjs

# Serves the web client and forwards the protocol paths to the backend, so that
# both share one origin.
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS web
# Repaired system packages that the base image does not have yet. Remove this once
# the pinned base image has at least these versions.
RUN apk add --no-cache --upgrade \
      'busybox>=1.37.0-r35' 'busybox-binsh>=1.37.0-r35' 'ssl_client>=1.37.0-r35' \
      'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0'
COPY --from=web-build --chmod=u=rwX,go=rX /src/apps/web/dist /srv
COPY --chmod=0644 deploy/backend/Caddyfile /etc/caddy/Caddyfile
COPY --chmod=0755 deploy/backend/web-entrypoint.sh /usr/bin/drive-web
ARG REVISION=unknown
LABEL org.opencontainers.image.title="GoreeCloud Drive web" \
      org.opencontainers.image.description="GoreeCloud Drive web client development candidate; not a release" \
      org.opencontainers.image.source="https://github.com/GoreeCloud/drive" \
      org.opencontainers.image.revision="$REVISION" \
      org.opencontainers.image.licenses="Apache-2.0 AND MIT"
USER 10001:10001
EXPOSE 8080/tcp
ENTRYPOINT ["/usr/bin/drive-web"]

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS runtime
# libcrypt.so.1 and libc.so.6 are the only direct native requirements. Both are
# part of the base image; the certificates are not.
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN install -d -o 10001 -g 10001 -m 0700 /etc/opencloud /var/lib/opencloud
COPY --from=build /out/opencloud /usr/bin/opencloud
COPY --chmod=0755 deploy/backend/entrypoint.sh /usr/bin/drive-backend
COPY --chmod=0644 LICENSE /usr/share/doc/goreecloud-drive/LICENSE
ARG REVISION=unknown
LABEL org.opencontainers.image.title="GoreeCloud Drive backend" \
      org.opencontainers.image.description="GoreeCloud Drive backend-only development candidate; not a release" \
      org.opencontainers.image.source="https://github.com/GoreeCloud/drive" \
      org.opencontainers.image.revision="$REVISION" \
      org.opencontainers.image.authors="GoreeCloud; derived from OpenCloud GmbH and upstream contributors" \
      org.opencontainers.image.licenses="Apache-2.0"
ENV OC_CONFIG_DIR=/etc/opencloud OC_BASE_DATA_PATH=/var/lib/opencloud HOME=/var/lib/opencloud
USER 10001:10001
WORKDIR /var/lib/opencloud
VOLUME ["/etc/opencloud", "/var/lib/opencloud"]
EXPOSE 9200/tcp
ENTRYPOINT ["/usr/bin/drive-backend"]
CMD ["server"]
