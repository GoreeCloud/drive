# Development build

The imported Go module specifies Go 1.26.0. From a clean isolated checkout with a compatible Go toolchain, run the backend source build:

    GOWORK=off GOPROXY=off GOSUMDB=off go build -mod=vendor -tags disable_crypt -trimpath -o /tmp/goreecloud-drive ./opencloud/cmd/opencloud

The build uses vendored Go source and the upstream build tag. It is a compile qualification, not a production package. The upstream React login UI and OpenCloud web asset acquisition have been removed. Embedded asset directories are intentionally empty placeholders. The Go protocol and identity services remain. See [backend boundary](BACKEND-BOUNDARY.md) for external asset and identity requirements. This is not a runnable production package; no frontend download or legacy UI build is required for compilation.

Run tests in disposable synthetic environments, without production configuration or data. CI is configured to compile the backend and exercise focused vendored tests. Full integration, generated assets, security, runtime and migration qualification are separate gates.

See [first-party clients](CLIENTS.md) for reproducible client development builds and [replacement qualification](REPLACEMENT.md) for migration evidence. Do not deploy the development binary or debug APK as a Stable release.

## Comparable development executable measurements

The combined reduced-profile CI job builds both the standard and
office/web-free executables in the same checkout, runner and toolchain,
using identical vendor and trimpath flags except for the two optional
service tags. It records source revision, toolchain, profile tags,
byte sizes, SHA-256 digests and signed size difference in the job log
and step summary. The measurement helper is read-only and never
publishes the binaries. Negative savings are reported without masking
regressions. Digests identify measured bytes, not a signature or proof
of reproducibility. Results are development evidence only; runtime,
memory, performance, independent rebuilds, production crypto, license
distribution review and release artifact signing remain separate gates.
The upstream-derived Dockerfile is still not a qualified production
packaging path.
