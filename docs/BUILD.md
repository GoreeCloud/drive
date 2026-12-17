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

### Recorded comparison — phase seven

Hosted run [49247576448, combined job 151509252582](https://github.com/GoreeCloud/drive/actions/runs/49247576448/job/151509252582), Go 1.26.0 Linux amd64, measured 159,285,656 standard bytes and 158,163,800 combined bytes, a difference of 1,121,856 bytes (0.7043%). The checked-out PR merge commit was `3e3932d6b16b42ae10b4c43a2628137a3a01c17b`, source tree `ae7093b22297a8f4cb70f2865895aec48ea3b737`, independently matched to extraction head `b8082263c8747e7259bf6f69e86ba967ba12d630`. Standard SHA-256 `96e3fbed0fc7c67e80eea3ab1512dcf2f702d720b890f8d03fe7fd7c53427abf`; combined SHA-256 `775c5a0a331462be6760997e2325f80565dc9c670ab080094b1aba0916892caa`. Both builds used the development-only disable_crypt tag. This is measured executable size, not memory or production performance.

### Native LDAP crypt compatibility candidate

An additional Linux CGO CI job omits the upstream disable_crypt tag while retaining drive_no_office and drive_no_web. It checks the existing libcrypt development prerequisite, vendored native crypt dependency, synthetic password verification (including wrong-password rejection), reduced runtime and proxy tests, compilation and dynamic linkage. It does not alter the standard development job, production configuration, identity policy, or credentials. This is compatibility testing of a retained library, not authorization to enable legacy password schemes or a production security qualification. No dependency version or vendored source changes. The job deliberately fails if the runner prerequisite is missing; it never silently falls back to the disabled build. Argon2 remains the existing password hashing scheme for newly created service credentials.

### Private native backend packaging rehearsal

The native-crypt compatibility job creates and independently reads back a
private, unsigned USTAR archive in runner temporary storage. Its exact
inventory is bin/opencloud, LICENSE and BUILD.json; no configuration,
frontend, storage data or credentials are included. The executable is
the already tested Linux amd64 CGO candidate. The workflow checks its Go
build metadata before supplying the checkout revision and toolchain.
The Python helper uses fixed member order, modes, zero timestamps and
numeric ownership, verifies all three members against the trusted build
inputs, and refuses pre-existing output paths. Verification never extracts
files. A failed creation may leave an incomplete archive; do not use it.
The archive is not uploaded, installed or distributed.

Identical input bytes and metadata yield identical archive bytes. This is
not independent executable reproducibility or signed provenance. The
helper expects trusted, quiescent runner inputs and its own archive, not
untrusted package files. It does not establish ELF identity on its own,
dependency authenticity, complete third-party license notices, or runtime
compatibility. A compatible C runtime and libcrypt are still required and
are not bundled. Production container base selection, runtime package
inventory, vulnerability and license review, external identity and storage
qualification, and release acceptance remain outstanding.

### Retained native module license evidence

The native reduced profile's actual Go dependency listing supplies module
paths, versions and replacement identities to an offline inventory helper.
It records root-level LICENSE, LICENCE, COPYING and NOTICE candidates
(case-insensitive filenames), their byte lengths and SHA-256 digests.
Missing root-level candidates are explicitly reported, not interpreted as
unlicensed code. The full JSON remains in runner temporary storage; only
aggregate evidence is logged. The helper expects a trusted vendored tree
and a reviewed Go module inventory.

Local Go 1.27.5 Linux amd64 at parent head 29dede0ca44f50e6c013fa37583c7556230b3145:
327 compiled third-party modules, four versioned replacements, 327
modules with root-level candidates, 351 candidate files. These numbers
are toolchain/profile-dependent. The hosted phase-fourteen native
packaging job 151663053181 succeeded with an actual 158,172,736-byte
executable and a 158,197,760-byte private archive (SHA-256
c098e6be94c83d74049b9196cb1133bb35d31a14e1474536bbcf6e8cc21847cd).
The archive was not uploaded or distributed.

This inventory is not legal clearance, an SBOM, vulnerability analysis
or a complete notice bundle. Review actual terms, fork provenance,
nested/package-specific licenses, copied code and assets, Go standard
library and native runtime components, source availability and
distribution obligations separately before release. No dependency or
license text is modified.

### Direct native runtime evidence

The native compatibility CI job also records GNU readelf program
interpreter, direct DT_NEEDED library names, per-library ELF version
requirements and embedded library-search-path presence from the
already built executable, without executing it in the inspection step.
It separately records the runner's libc6 and libcrypt1 package versions.
The expected Linux amd64 interpreter, libc and libcrypt dependency
and absence of embedded library search paths are checked. Existing
native executable and linkage checks remain unchanged.

This evidence is deliberately narrower than a complete runtime inventory:
transitive dependencies, dynamically loaded modules, external programs,
runtime data, filesystem and configuration behavior, minimum supported
distribution, license obligations and vulnerabilities require separate
qualification. The parser expects trusted English GNU readelf output from
the build job, not arbitrary third-party executable input. A production
container image or release is not created.

### Private third-party notice review bundle

The native reduced-profile job creates a separate unsigned ZIP of the
existing root-level notice candidates and INVENTORY.json, preserving
exact original bytes and module/replacement attribution. Fixed entry
order, timestamps and modes make identical inputs deterministic.
Creation refuses an existing output; verification independently
recollects source evidence and compares every member without extracting.
Missing candidates remain visible in the manifest. The bundle stays
in runner temporary storage and is not distributed or installed.

Local Go 1.27.5 Linux amd64 at parent cdcf5473ca32d1a5ddc469cf9e21db2155e743cb:
351 notice files plus inventory, 1,917,032 bytes, repeated archives
byte-identical (SHA-256
dc0d6fbe22c73e1e9f3ff461b6c3be394753e677685b102045e0bcebbef906d7).
This is a private review aid, not a qualified release notice package.
Actual license obligations, nested notices, copied assets, Go standard
library, native runtime packages, replacement provenance and applicable
source-distribution obligations remain open. No license text or
dependency version is changed. The helper expects a trusted, quiescent
vendored checkout and its own generated archive.

### Native direct version-name coverage

Hosted phase sixteen native job 151780304217 recorded only libc.so.6
and libcrypt.so.1 as direct dependencies, loader
/lib64/ld-linux-x86-64.so.2, nine GLIBC version names (highest 2.34),
XCRYPT_2.0, and no embedded library search paths. The hosted runner
reported libc6 2.43-2ubuntu2.7 and libcrypt1 1:4.5.1-1.
The coverage helper compares each required version name to the actual
GNU readelf definition section of each reviewed provider; a higher
version number alone is not sufficient. It refuses unexpected direct
dependency sets. Existing runtime execution checks remain required.

Local comparison of that hosted requirement report with the development
laptop's libc6 2.39-0ubuntu8.13 and libcrypt1 1:4.4.36-4build1 confirmed
all ten required version names. This is static name coverage, not
execution of the hosted binary on the laptop, per-symbol resolution,
transitive dependency verification or minimum distribution qualification.
The CI step compares the actual new executable's reported requirements
with the runner's installed providers. No production base is selected.

### Standalone private bundle integrity inspection

The offline inspect_backend_bundle.py helper verifies a previously
created private development archive against a separately trusted SHA-256
digest without requiring the original build directory. It checks the
fixed member inventory, metadata, development build identity and binary
and license content hashes. It does not extract or run files. The native
CI job rehearses this using its locally created archive after the existing
source-based verification; the CI-computed digest is same-run integrity
evidence, not independent provenance. A recipient must obtain an expected
digest through a trusted separate channel. This is not a signature,
publisher authentication, a recovery/install tool or production approval.
Only trusted, quiescent inputs are supported.

### Bounded Android CI dependency-resolution retry

The Android CI job runs its original pinned Gradle tasks through
android_ci_build.py. It retries once after 15 seconds only when the
observed Kotlin Compose 2.2.10 plugin marker resolution failure occurs
in the root Android build file before any task output. All other
failures, including compilation and unit test failures, return the
original result without a retry. The second result is authoritative;
both attempt logs remain visible. No dependency pin, repository,
test selection, APK check or cache trust policy changes. This mitigates
the recurring hosted resolution failure, not its unconfirmed upstream
cause. Actual hosted retry behavior requires CI observation.

### Expected source identity for package inspection

An optional --expected-revision argument compares the independently
reviewed full checkout SHA against the archive's build manifest, in
addition to the required expected archive digest and existing member
checks. CI supplies the actual checkout revision. Older digest-only
inspection remains available. A matching revision claim is not signed
provenance or proof that the executable was compiled from that source.
