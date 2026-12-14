# Development backend image only; no upstream UI downloads.
FROM quay.io/opencloudeu/golang-ci:1.26 AS build

COPY ./ /opencloud/

WORKDIR /opencloud/opencloud
RUN make go-generate build

FROM alpine:3.24

RUN apk add --no-cache attr ca-certificates curl mailcap tree && \
	echo 'hosts: files dns' >| /etc/nsswitch.conf

LABEL maintainer="GoreeCloud" \
        org.opencontainers.image.title="GoreeCloud Drive" \
        org.opencontainers.image.vendor="GoreeCloud" \
        org.opencontainers.image.authors="GoreeCloud; derived from OpenCloud GmbH and upstream contributors" \
        org.opencontainers.image.description="GoreeCloud Drive development backend; not a production image" \
        org.opencontainers.image.licenses="Apache-2.0" \
        org.opencontainers.image.documentation="https://github.com/GoreeCloud/drive" \
        org.opencontainers.image.source="https://github.com/GoreeCloud/drive"

ENTRYPOINT ["/usr/bin/opencloud"]
CMD ["server"]

COPY --from=build /opencloud/opencloud/bin/opencloud /usr/bin/opencloud
