# Drive Workspace — exclusive upload admission

## Downstream correction

The imported WebDAV PUT path silently ignored If-None-Match, while the CS3 IfNotExist option performed an early Stat but did not persist its intent into the upload coordinator. A Stat alone is not an exclusive creation transaction. The existing coordinator already carries if-none-match metadata to PrepareUpload and the decomposed tree already uses O_EXCL for the node and a non-replacing symlink for the parent name.

The development patch maps exactly one If-None-Match: * condition to the existing CS3 exclusive option, persists it in upload metadata, and checks the explicit storage capability at initiation, simple-upload receipt and finish. Existing targets are refused; conflicts return HTTP 412 on the covered WebDAV path. The storage preparation guard rejects an occupied placeholder or existing-target session before any purge/rollback handlers are installed. Existing quota, checksum, authorization, postprocessing and session mechanisms remain in place. No new storage protocol or crypto is introduced.

The explicit ExclusiveUploadCreator capability is admitted for the separate-blob decomposed implementation and forwarded by its middleware; a driver with only NodeCreator is not sufficient. This is a source-level capability gate, not proof that every deployed filesystem or S3 configuration has been qualified. Legacy chunking, unsupported or unknown drivers, duplicate/ambiguous conditions, combined conditions, conditional zero-length PUT and secret filedrop renaming are not enabled. Ordinary unconditional uploads are not intentionally changed. No client upload controls are enabled.

## Verification and remaining gates

Focused Go tests cover CS3 intent propagation and error mapping, wildcard admission, malformed/combined conditions, conditional partial and empty PUT refusal, missing driver capabilities, legacy chunk refusal before session allocation, and exclusive preparation admission of new destinations versus occupied or malformed destinations. Existing download, integrity and configuration tests remain part of the regression suite. Local tests exercise admission functions and synthetic HTTP/coordinator paths. In addition, real local separate-blob decomposed storage integration tests use disposable directories, real messagepack metadata, real node locks, exclusive symlink publication and the actual local blobstore, with synthetic permission decisions. A ten-run repetition of the concurrent test covers 120 two-writer contests: exactly one winner per name, one collision, and matching winner resource ID and independently calculated SHA-256 after another conflicting request. Rejected node and blob paths must be absent. Additional real-driver cases cover occupied node IDs, denied parent upload permission, quota refusal and truncated sources; the original file is read back unchanged. This qualifies the tested local inline preparation boundary, not the full authenticated network upload lifecycle.

Before enabling client upload, qualify a disposable authenticated WebDAV/CS3 backend using the exact reviewed driver and configuration. Repeat the local-storage collision, quota, permission and cleanup cases through the full request/session lifecycle, including simultaneous network requests, parent deletion/revocation, async postprocessing, interruption and restart, checksum failure and retry admission. The current fixture exercises permission denial at preparation rather than real Identity permission revocation during a network transfer. Verify a successful file by authenticated readback and an independently computed SHA-256. Assess empty files, resumable uploads and production authentication separately. Exclusive creation does not prohibit subsequent authorized updates by other clients. No claims of durable atomic content publication, universal conditional HTTP support, or production readiness are made.

## Rollback

Revert the reviewed downstream patch through normal source controls; no schema or persistent configuration change is introduced. Keep exclusive upload clients disabled until the complete server contract is qualified. Do not treat the older silent omission of the condition as safe.

## Local build evidence — 2026-12-12

The source-only backend build with vendored dependencies and disable_crypt tag completed successfully; the version command identifies GoreeCloud Drive 9.3.0+dev, and the CLI SHA-256 verification of synthetic abc bytes passed. Binary SHA-256: 48a6c50bbd7ae78b80cb3da65ab4c65afa5efe6fff8795913ed648c89cbb6fd1. The subsequent additions are test and documentation files only. The actual local driver suite passed ten repetitions and a fresh full affected five-package regression, with Go vet passing for the driver. Go race-detector, cross-process contention, real permission service, remote blobstore, full runtime assets, production integration and durable crash recovery remain unqualified. The integration tests are included in the existing local backend workflow package test step. No publication or deployment occurred.


## Persisted session lifecycle qualification — 2026-12-12

The real local driver fixture now also uses the production upload coordinator and filesystem-backed upload session store. Two exclusive sessions are initiated with synthetic user context, their metadata is read back from disk, the coordinator and store are reconstructed, and the receive calls run concurrently without a user in the request context. Session reconstruction supplies the original synthetic executant. Exactly one creation succeeds, one receives a collision, the rejected node and blob do not remain, and both completed/rejected session records are removed. The successful resource ID and SHA-256 are independently read back. Checksum mismatch and permission denial at completion likewise leave neither published content nor a staged session.

The simple exclusive receive path now refuses a request length differing from the admitted session size before reading the body. Its input is bounded to the declared size plus at most one byte for excess detection; an interrupted or excess receive does not publish content, and a nonempty staged session cannot be replayed as a simple upload. The original retention behavior for incomplete or excess simple sessions is retained, so safe expiration/termination and quota management still require qualification. The common exclusive finish path validates actual staged file length before checksums or storage preparation. Unconditional and legacy chunk paths retain their existing behavior.

A separate adapter-level TUS test writes the first three bytes, reconstructs the store and coordinator, verifies the recovered offset, refuses a stale offset, appends the remaining three bytes, completes the upload and verifies full SHA-256 and session cleanup. This is real disk-backed session recovery across object reconstruction, not a process-kill or power-loss test and not authenticated HTTP TUS traffic. Four focused lifecycle tests passed ten repetitions; the five affected backend packages and focused Go vet passed. Full WebDAV/data gateway request authentication, transfer token admission, actual network HTTP/TUS, concurrent processes, async postprocessing, retention and crash recovery remain open. Client upload interfaces remain disabled. The prior full backend binary predates the new length guard and requires a fresh build before exact-source qualification.


## HTTP transfer gateway qualification — 2026-12-12

The existing metadata gateway signer and persisted-session URL signer both emit HS256 JWTs with audience reva, issued-at and expiration claims, and the destination URL. The data gateway now explicitly requires that algorithm, audience, expiration, nonfuture issued-at and nonempty target. Repeated transfer-token headers are refused. Existing single-header and last-path-segment token forms remain supported. Raw rejected tokens and the full incoming request URL were removed from the gateway's explicit rejection log and handler tracing attributes; this is not a comprehensive upstream proxy, tracing or log-redaction audit. No new token protocol or cryptography is introduced.

The simple transfer handler now maps BadRequest to HTTP 400 and NotSupported to HTTP 501 rather than a generic 500. Real loopback HTTP integration uses the existing gateway and simple transfer handler with actual coordinator, persistent session store and local storage driver. Synthetic signed transfer tokens target the disposable HTTP server, and initiation uses synthetic user and permission context, not actual CS3 or Identity authentication. Invalid credentials return 403 without initiating a transfer; an incorrect request length returns 400; competing admitted uploads produce one 200 and one 412, preserve the winner's ID and SHA-256, and leave no session records. Token-admission cases test wrong signatures, algorithms, missing or expired claims, missing/wrong audience, absent or future issued-at, missing target, repeated headers and path-token compatibility. Both focused suites passed ten repetitions. No real credentials or production data are used.

This qualifies the tested transfer-token HTTP boundary, not user authentication, WebDAV initiation, actual TUS HTTP, method-scoped token authorization, token revocation, target-origin restrictions, proxy isolation, other log surfaces or production deployment. The native upload controls remain disabled. A separate release review must verify compatibility with every issuer and consumer, clock synchronization, key management, transport restrictions and all required integrations.


## TUS HTTP resume qualification — 2026-12-12

The actual TUS HTTP manager (vendored tusd), data gateway, upload coordinator, persistent file session store and real disposable local decomposed driver now have a shared loopback integration test. Synthetic user context initiates an exclusive six-byte upload and a synthetic signed transfer token admits HEAD and PATCH through the real data gateway. The test checks initial offset zero, rejects an invalid token without advancing the offset, writes three bytes, reconstructs the coordinator, store and TUS handler, and observes offset three through HTTP HEAD. It rejects a stale offset with 409 and an oversized chunk with 413 without advancing the offset. The final PATCH returns 204 with offset six; independent storage readback matches the expected resource identity and SHA-256, session files are absent, and replay after completion cannot change the resulting file. The receiver replacement is serialized against request handling.

Twenty repetitions passed, followed by fresh decomposedfs, upload and data gateway package tests, TUS manager compilation and focused Go vet. The test is automatically included in the existing decomposedfs CI package suite. The preceding published checkpoint 2e27aac80a59d3c459d67c4cc4d2b7dc454f8fb1 passed all three hosted jobs in run 48987498655. This addition changes tests and documentation only.

The test qualifies loopback HTTP TUS resumption after in-process receiver reconstruction, not an operating-system crash, real account authentication, external TLS/proxy routing, deployed storage, concurrent processes, session expiration or asynchronous postprocessing. No production data or credentials were used. The imported TUS manager's completion event consumer has no explicit fixture shutdown hook; this test does not qualify its service lifecycle or goroutine cleanup. Client upload controls remain disabled until the remaining request-initiation, authentication and production qualification gates are satisfied.

## Exclusive WebDAV request framing — 2026-12-12

Exclusive PUT now uses the HTTP parser's ContentLength rather than the ordinary legacy header fallback. Unknown lengths, transfer encodings, inconsistent or repeated length hints and nondecimal/overflowing values are refused before CS3 initiation. The Finder expected-length rewriting path is refused for exclusive requests. Ordinary PUT retains the existing behavior; exclusive empty uploads remain unsupported.

Real loopback HTTP tests exercise the WebDAV handlePut boundary with a synthetic CS3 gateway client and disposable transfer endpoint. They verify exact exclusive intent, destination and length propagation, body and transfer credential forwarding, HTTP 201 and resource identity, collision/aborted 412, unsupported 501 and mismatched-length 400 before contacting the gateway. The framing, Finder and HTTP initiation tests passed twenty repetitions, six affected backend packages passed and focused Go vet passed. The previous published TUS checkpoint 8627dd4c6dfa28bac8f02d1e3e827f21e6c33ff3 passed all three hosted jobs in run 48988138143.

This is a real HTTP handler test with synthetic CS3 responses, not a complete authenticated WebDAV router, real CS3 network service, production Identity, TLS or deployed-driver test. Together with the existing real transfer-gateway/session/storage fixtures it establishes complementary boundaries, not a single end-to-end authenticated test. Client upload controls remain disabled.

## Exclusive transfer admission and receipt — 2026-12-12

The WebDAV exclusive PUT path now requires a nonnil initiation response/status, explicit created=true confirmation, and exactly one simple transfer protocol with an absolute HTTP(S) endpoint without userinfo or fragment. It refuses redirects using a per-request client copy, preserving the configured transport and timeout. HTTP responses other than 200 cannot be interpreted as exclusive completion: unexpected 2xx/3xx become 502, while ordinary error responses retain their mapping. A successful transfer must contain exactly one nonblank, non-comma-combined OC-FileId receipt before WebDAV reports 201. A missing receipt may indicate an already committed transfer; the handler does not automatically retry, delete or claim success. Ordinary nonexclusive uploads retain their existing transfer behavior except malformed nil initiation responses are refused and nil protocol entries are skipped.

Seventeen receipt scenarios passed using synthetic gateway responses and real loopback transfer servers, including duplicate protocol, invalid endpoint form, redirect refusal without contacting the redirect target, partial and unexpected success status refusal, absent/ambiguous receipt, and valid creation. Focused suites passed twenty repetitions, six affected Go packages and focused vet passed. Prior checkpoint ba5f644fb17fafe1e4b2357a22318fa76694f743 passed all three hosted checks in run 48988594211.

This is an admission and response-shape guard, not cryptographic receipt verification, a destination-origin allowlist or proof of content durability. The data gateway's separate redirect handling and token scoping require further review. Complete authenticated runtime, client uploads, async processing and safe uncertain-outcome reconciliation remain unqualified.


## Graph create-only TUS session initiation (development)

The imported `createUploadSession` handler previously did not propagate
exclusive creation intent; its documented conflict behavior was not a
storage precondition. This checkpoint adds an explicit opt-in contract
on the existing route:

```http
POST /graph/v1.0/drives/{driveID}/items/{parentID}/createUploadSession
Content-Type: application/json
If-None-Match: *

{"item":{"name":"Fixture.txt","fileSize":3,"@microsoft.graph.conflictBehavior":"fail"}}
```

The request must carry authenticated user context from the existing Graph
authorization stack and a same-space root or folder resource identity.
The request body is limited to 4 KiB, exact JSON fields without duplicates
or trailing values, a portable NFC single segment (at most 255 UTF-8 bytes,
no legacy chunk suffix), and a canonical integer file size from 1 byte
through 32 MiB. The wildcard must occur exactly once; other HTTP
conditions, query parameters, alternate transfer framing and client
checksum headers are refused. This is a bounded development contract,
not general Graph compatibility. Explicit `fail` without the wildcard
now receives 400 rather than silently using unconditional initiation.
Legacy requests without conditions retain the existing response shape
and behavior; the unconditional path does not guarantee no overwrite.
Other upstream conflict options are not qualified.

The handler delegates to the existing CS3 InitiateFileUpload with
IfNotExist=true, a single relative child name, and Upload-Length.
The storage provider and coordinator retain responsibility for permission,
quota, exclusive session metadata and final exclusive publication.
The handler requires a created=true receipt and exactly one TUS protocol.
Only a signed-gateway token of bounded JWT syntax and the configured
HTTPS public origin's exact /data endpoint are admitted. Other origins,
direct provider URLs, missing or duplicate TUS protocols, ambiguous
receipts and missing conditions are refused. The response is HTTP 200,
Cache-Control: no-store, and a minimal JSON object with uploadUrl (an
origin-relative /data/{transfer-token} capability), protocol=tus and
uploadLength. It never returns the unrelated simple upload capability
or arbitrary upstream opaque data. Token syntax is not signature
verification; the existing gateway verifies its own token at use.
Transfer tokens remain sensitive and must not be persisted or logged.
The route does not independently qualify gateway method scoping,
expiration, authorization revocation or every proxy log surface.

Conflicts map to 412, permission denial or missing destination to 404,
unauthenticated to 401, unsupported driver to 501, quota to 507,
and uncertain upstream initiation/receipt to 502 without private error
details. A 502 may leave an allocated session; do not automatically
retry, delete or claim successful initiation. No completion is inferred
from session creation. No new dependency, storage schema, credential
protocol, client upload UI or production setting is introduced.

The Graph handler tests inject synthetic authenticated user context
and a mocked CS3 gateway. They verify exact intent and target, root
and nested parents, conditional admission, conflict/error mapping,
malformed receipt refusal, and legacy behavior. These complement the
existing real local TUS/storage tests above, but are not a single
authenticated end-to-end runtime test. Client controls stay disabled:
before enabling even test uploads in the client, qualify an isolated
full Graph/CS3/TUS request path, exclusive collision and permission
changes, completion/readback SHA-256, uncertain initiation,
retention/expiration and asynchronous processing. The existing
coordinator does not support a SHA-256 initiation promise, so this
contract makes no such promise. Rollback is a reviewed source revert,
not removal of live files or sessions.

Local verification: four admission unit tests and four pagination unit
tests passed; 52 focused Graph specs passed (22 new session scenarios
plus 30 folder regressions; 782 unselected). Admission unit tests passed
20 repetitions. Five affected vendored package test suites passed; the
simple manager package compiled but has no test files. Full Graph vet
reports 14 existing diagnostics (protobuf lock copies and an unused
slices.DeleteFunc result); an exact-parent source overlay reproduced
all 14 with no additions or removals. Vet is therefore not passing and
this unrelated baseline debt remains open. No live request was issued.

## Combined Graph-to-storage TUS lifecycle qualification — 2026-12-12

The new `TestExclusiveGraphTUSStorageLifecycle` exercises a single
disposable loopback HTTPS flow from the actual Graph initiation handler
through the actual CS3 storage-provider service, the filesystem-backed
coordinator/session store, the real data gateway, vendored TUS manager,
and separate-blob decomposed filesystem. A fixture-only account context,
gateway dispatch/signing bridge, provider protocol-prefix dispatch and
permission decisions replace the real identity and service-routing
infrastructure. The fixture uses existing JWT and TUS libraries, a
disposable TLS certificate and synthetic credentials. No live service,
account or storage path is contacted. The test is in the existing
vendored driver test package to reuse the private real-driver fixture;
its Graph imports are test-only.

The test refuses missing authentication before session allocation and
an invalid transfer token before data admission. It stages three bytes,
confirms the destination is absent (specific NotFound), reconstructs
the receiver, recovers offset three through HEAD, rejects stale offsets
and oversized PATCHes, then completes six bytes. The first and final
PATCH resource-ID receipts must match the independently read stored
resource identity and its full SHA-256. Completed-session replay and a
subsequent create-only collision leave the original file unchanged. Two
sessions admitted before publication compete for one name; the first
publishes and the second fails without changing the winner. Permission
revocation after the first chunk prevents final publication. Completed,
conflicted and denied sessions leave no session files in the fixture.

Initial integration failed with 404 because the fixture dispatched
the provider's full /tus/{id} path directly to the manager. The imported
dataprovider strips the protocol segment before dispatch; the fixture
now mirrors that boundary. No production code or safeguard was weakened.
After correcting the fixture, the final strengthened test passed 20
repetitions, fresh decomposedfs package tests and vet passed, and the
upload, decomposedfs, storageprovider, datagateway and WebDAV package
regressions passed. Existing backend CI already executes this package,
so no additional workflow or dependency is required.

This is cross-boundary component integration, not a full authenticated
deployment or a real CS3 network routing test. The fixture does not
exercise the production proxy middleware, real identity/token issuance,
cross-process persistence, physical crash recovery, all permissions,
async postprocessing, session expiration/termination, method-scoped
capabilities, large file performance or authenticated HTTP download
readback. It validates readback of the actual local stored bytes and
identity. Keep client upload controls disabled pending those relevant
gates. Rollback is a reviewed test/documentation revert.

The previous exact revision c0086129 passed hosted backend and web
checks in run 49029996730, attempt 1. Android failed before compilation
because Gradle could not resolve org.jetbrains.kotlin.plugin.compose
2.2.10. The unchanged pinned Android source and cached dependencies
built locally; existing 83 test results matched the prior run. A
failed-job-only rerun was requested without changing dependency versions
or repositories. Exact hosted rerun evidence must be checked separately.

## Scoped transfer capabilities — 2026-12-12

The public proxy can route /data requests directly to the data provider,
without invoking the internal data gateway. Both boundaries now use the
same existing HS256 JWT verifier with a required signed scope, audience
reva, issued-at and expiration. The metadata gateway issues read scope
for downloads, simple-upload scope for PUT, and tus-upload scope for
HEAD/PATCH/DELETE. The persisted session's postprocessing URL is read
scope (GET/HEAD only). The proxy's existing direct TUS Location signer
also issues tus-upload scope; it recognizes a canonical UUID session
endpoint and does not re-sign an already signed gateway Location.
The existing TUS creation handler remains separate from transfer tokens.
Unknown or missing scopes, method overrides, mismatched operations and
duplicate transfer-token headers are rejected before backend dispatch.
Only HTTP(S) target URLs without userinfo or fragments are admitted.
The internal gateway strips the transfer credential before forwarding,
does not follow upstream redirects, and rejects redirect responses
without forwarding Location; conditional 304 is preserved. The public
proxy's normal response behavior is not a comprehensive redirect audit.

This changes the existing signed transfer contract; it does not introduce
new cryptography or dependencies. All three issuers and both verifiers
must move together. Previously issued unscoped tokens cannot be used
against the new verifier. Before any deployment, inventory external
issuers/consumers and direct exposed data endpoints, drain or reconcile
in-flight sessions, verify token renewal and expiration, and plan an
approved coordinated upgrade/rollback. Do not mix scoped and unscoped
components or fall back to unconditional writes. Cross-origin browser
preflight, external clients, direct provider access, live Identity,
proxy host trust, destination allowlists, signed-target query constraints,
key rotation, comprehensive redaction, session expiry/termination,
crash durability and asynchronous processing remain unqualified.
DELETE is limited to the signed TUS session method; this change does
not independently qualify termination behavior or authorize deleting
published content. Client upload controls remain disabled.

Validation: six focused packages passed 20 repetitions, including
both authorization boundaries, metadata and postprocessing signer
tests, and the existing Graph/TUS/storage fixture with denied staged
GET and denied method override while preserving the offset. Nine
affected package suites passed fresh full package runs, including
conditional WebDAV download, and focused vet passed for rhttp,
datagateway, upload and decomposedfs. Initial compile failures were
unused imports after refactoring; corrected without relaxing tests.
The previous exact revisions 4258f3b3 and c0086129 (attempt 2) both
passed all three hosted jobs. The expanded backend workflow runs the
shared scope, issuer and proxy regressions.

## Persisted deadline and incomplete-session cancellation — 2026-12-12

The storage provider already records the configured upload expiration as
Unix seconds, but the transfer coordinator did not enforce that persisted
deadline independently of the signed capability. New admission rejects
malformed or elapsed deadlines, including exact equality with current
time. Missing expiration remains the existing configuration-disabled
contract. Present values must be canonical positive integer seconds.
The persisted deadline is now carried through the session metadata view.
Simple PUT, TUS lookup/info/read, chunk admission and completion check
the deadline; the completion path rechecks before node preparation after
checksum work. An expired unprocessed TUS session returns 410 when reached
with a still-valid transfer credential, and an expired simple PUT is
permission-denied (403 at the existing simple HTTP handler). An expired
JWT can be rejected before session lookup. No new expiry configuration
or token format is introduced.

Mutation requires uploading status. Processing sessions can still be
read under the separate read-scoped postprocessing capability, but
cannot be modified or cancelled through the TUS adapter. The exclusive
path rejects deferred-length mutation and concatenation. Exclusive
cancellation takes the existing staging-file flock without creating
the file, reloads the latest persisted state and size while locked,
and removes only incomplete staging bytes and metadata. It refuses
fully staged, processing, inconsistent or expired sessions. It never
calls node rollback or file deletion for exclusive cancellation.
Chunk writes open the lock without creation and check that the open
file still matches the staging inode. Cancellation success requires
confirmed removal of the session metadata. Nonexclusive cancellation
retains the existing rollback path for active incomplete sessions
with reconstructed actor context; legacy/deferred client compatibility
is not independently qualified.

The loopback Graph/TUS fixture uses the storage provider's configured
future deadline, then deterministically sets an elapsed persisted
deadline and reconstructs the receiver while its synthetic transfer
credential remains valid. HEAD/PATCH/DELETE return 410 and the staged
bytes and destination absence remain unchanged. Cancellation while the
file lock is held returns 423, then succeeds with 204 after release;
replay and subsequent PATCH return 404. A completed upload's DELETE
returns 404, and cancellation of an incomplete competitor preserves
the published winner's exact resource identity and SHA-256. Unit tests
exercise the exact deadline boundary, malformed metadata, reloaded
expiry, simple PUT and finish refusal, processing reads and mutation
refusal, and stale-adapter cancellation of a fully staged session.

No automatic expired-session garbage collection is introduced. Expired
or ambiguously completed staged data stays available for authorized
reconciliation; cancellation cannot safely claim success for partial
cleanup failure. A request that began before expiry may stage bytes
after the deadline, but cannot enter node preparation after the final
deadline check. An already-admitted commit or postprocessing operation
is not forcibly interrupted. The local lock tests do not qualify
distributed filesystem locking, process crash recovery, every legacy
driver, asynchronous cleanup or production token renewal. Existing
administrative expiration filtering and purge behavior are unchanged.
Keep client upload controls disabled pending remaining security and
authenticated HTTP readback gates. Rollback requires a reviewed source
revert and session reconciliation before deployment.

Validation: three deadline/cancellation unit tests plus the expanded
Graph/TUS lifecycle test passed 20 repetitions in two packages; eight
affected package suites and focused upload/decomposedfs vet passed.
Initial test compilation failed on a non-comparable TUS error struct
and a reused variable declaration; corrected without removing tests.
The previous exact revision 4f81010a passed all three hosted jobs.
The three focused upload unit tests also passed with Go's race detector;
this is not a cross-process or distributed filesystem race qualification.

## Authenticated DAV content readback and signed download target binding — 2026-12-12

Readback now exercises the existing DAV resource-ID URL used by the web
client in the combined Graph/TUS fixture. The real DAV handler performs
Stat and download initiation through the in-process real CS3 provider,
whose endpoint is signed by the existing read-scope helper. The real
internal gateway and spaces data manager return actual local stored
bytes over loopback HTTP to the DAV handler, which serves the external
fixture client over HTTPS. User authentication, provider actor context,
service dispatch and permission decisions remain synthetic; no real
account or live storage is contacted. No TLS verification is disabled
and no production service configuration is changed.

The complete HTTP response must contain the exact upload resource ID,
expected content length, a non-weak ETag, no Content-Range, and the
expected SHA-256 independently calculated from received bytes. The
fixture also checks a matching conditional range (206, exact range,
identity, validator and content), stale If-Match (412), matching
If-None-Match (304), unauthenticated request (401) and revoked download
permission (403) without response bytes. DAV now forwards repeated
If-None-Match headers alongside the existing Range/If-Match/If-Range
conditions. This is not a new general HTTP conditional implementation.

Inspection found that unsigned request query metadata could modify
the effective signed download target: the storage download utility
interprets a filename query as a resource path. The shared verifier
now refuses all caller query strings (including an empty query marker)
on read-scoped transfer requests; both gateways preserve the exact
signed query of the issuer instead. Legacy upload query metadata is
unchanged. Tests check both gateway boundaries independently, including
encoded and repeated query names, and the real storage readback fixture
verifies that a rejected query cannot retrieve bytes. A normal signed
read still returns the correct resource identity and hash. No new
cryptography, API endpoint or dependencies are introduced.

Five focused package tests passed 20 repetitions each; nine affected
full package suites passed, including existing upload and download
regressions. The initial DAV condition test failed because the test
fixture did not supply the new header; corrected to exercise repeated
If-None-Match values. The existing hosted backend workflow already
runs these packages. The tests establish component integration with
synthetic authentication, not production Identity, end-to-end live
proxy routing, direct-provider isolation, browser CORS, external
client compatibility, async postprocessing, arbitrary query semantics
or concurrent storage snapshot guarantees. The tested payload is
small; maximum transfer size and performance remain unqualified.
Signed read callers using unsigned query metadata must be reviewed
before a coordinated deployment. A reviewed source revert is the
rollback, subject to preserving security at both gateways.
Client upload controls remain disabled pending a qualified client
implementation and remaining integration gates.

## Web client development checkpoint — 2026-12-12

The earlier disabled-client-control statements describe preceding
checkpoints. The web explorer now has an explicit, default-off
disposable-loopback-only create-only upload workflow. It uses the
existing Graph/TUS contract, bounded in-memory bytes, HEAD offset
reconciliation, explicit pause/resume and incomplete-session
cancellation, followed by independent authenticated inventory and
HTTP SHA-256 readback. The browser uses a synthetic fixture;
the prior real component integration is separate evidence.
Production upload controls and Android upload remain disabled.
See [Graph explorer](GRAPH-EXPLORER.md) for the complete development
contract, safety limits, test coverage and reconciliation behavior.
No production configuration or storage-authority change is made.
Rollback is a reviewed client source revert; it does not undo
previous server mutations.

## Android client development checkpoint — 2026-12-12

Replaced on December 24, 2026: see [Android app](ANDROID.md).

The native Android client now has a default-off debug-only,
HTTPS-loopback-only upload candidate, using the existing Graph/TUS
contract with a smaller 16 MiB snapshot limit. It provides
OpenDocument selection, progress, cooperative pause/resume and
explicit incomplete-session cancellation, followed by matching
inventory and independent DAV content readback. JVM-injected
transport tests are not proof of Android platform PATCH, document
picker interaction or actual backend integration. Production uploads,
durable recovery and release readiness remain unqualified. See
[Graph explorer](GRAPH-EXPLORER.md) for the complete constraints.

## Provider-local recoverable upload admission (development checkpoint)

The upload coordinator now provides a narrow, internal
InitiateRecoverableUpload / InspectExclusiveRecovery contract. It is not
registered as a Graph endpoint or CS3 RPC and is not reachable from the
headless client. In particular, do not encode a recovery request as an
ordinary InitiateFileUpload call to an older provider: that could create
a new session. A dedicated, version-qualified authenticated RPC and
gateway route are required before exposing recovery to clients.

Opted-in initiation requires a current primary user context, explicit
storage, space and parent IDs, a restricted single-component filename,
exclusive creation, positive length at most 32 MiB, a canonical
lowercase SHA-256 of the intended complete file and a valid, explicit
future session deadline no more than 24 hours ahead. Public-share contexts are refused. The digest
is persisted in the existing session metadata, separately from the
legacy checksum algorithm metadata, and is mandatory at finish before
node creation or storage preparation. Existing non-opted-in sessions
are not eligible for this recovery method. No existing protocol response
or schema is changed.

Recovery inspection accepts only the canonical UUID of an existing
incomplete session, its exact destination reference, length, full
source SHA-256, observed offset and the SHA-256 of the intended prefix.
The server compares current actor opaque ID, issuer and user type to the
persisted executant. It checks the existing exclusive driver capability,
session state and expiry, original provider/space/parent/name and
source digest, and re-resolves the destination using the current
request context to check present permissions and destination absence.
It does not use the persisted user context for authorization. The
current candidate refuses async coordinators, legacy chunking, full or
processing sessions, non-FileStore implementations and public shares.

The inspection acquires the existing staging-file lock without creating
a missing file, reloads session state, confirms the actual regular inode
and offset, synchronizes the file, hashes the exact prefix and rechecks
file identity, length, deadline and context before returning a bounded
observation. Wrong actor, wrong scope, stale offset, wrong digest, locked
or expired session and incompatible state return the same generic
denial without session details. No new session is created, no staging
bytes are appended, and no capability is issued. This is an observation
at the locked inspection boundary, not a lease or authority to append
after the lock is released. The existing TUS offset fence and final
exclusive publication checks remain necessary.

The existing staged writer previously discarded fdatasync and file
close errors. Successful writes now propagate such errors rather than
reporting success when durability could not be established. This applies
to the shared staged writer, including legacy sessions; a failed write
may still have changed the staged offset. The file-store also rejects
a mismatched persisted session ID before resolving the binary path.

Remaining gates: dedicated authenticated CS3 and Graph recovery
contract, non-secret session reference delivery, bounded reissue using
the existing signing implementation, current authorization at resumed
mutation and final commit, recovery of ambiguous initiation and final
completion, live identity and storage integration, distributed
filesystem lock/durability, actual sync failure and disk-full injection,
power loss, compatibility and MIPS. Do not expose a recovery credential
based only on this inspection or an untrusted client offset.

## Versioned authenticated recovery observation RPC (development checkpoint)

The provider-local admission above is now reachable through two distinct
internal gRPC service/method names:

- `/goreecloud.drive.transfer.v1.GatewayRecovery/Inspect`
- `/goreecloud.drive.transfer.v1.ProviderRecovery/Inspect`

These methods use the existing generated CS3
`InitiateFileUploadRequest` and `InitiateFileUploadResponse` protobuf
message types. Only the message encoding is reused; neither handler
calls ordinary initiation. The separate method names provide an
explicit version boundary, preserve existing request-type-aware
authentication, scope and read-only interceptors, and prevent an
older peer from interpreting a recovery as a request to create a
session. The manually registered unary service descriptors use the
standard gRPC interceptor dispatch. No new protobuf runtime, signing
algorithm or dependency was introduced. No reflection descriptor or
generated client in another language is qualified.

The request must have the existing exclusive-create option
`IfNotExist=true`, no lock ID, and a reference to a specific provider,
space, parent and portable single-component name. The opaque map is
exactly these five entries, all using decoder `plain`:

| Key | Value |
| --- | --- |
| gc-recovery-session | Canonical non-nil session UUID |
| gc-recovery-source-sha256 | Lowercase hex whole-source SHA-256 |
| gc-recovery-length | Canonical decimal size, 1 through 33554432 |
| gc-recovery-offset | Canonical decimal offset, from zero to size minus one |
| gc-recovery-prefix-sha256 | Lowercase hex SHA-256 of the prefix at that offset |

The complete decoded protobuf request is limited to 4096 bytes; unknown
fields, extra opaque keys, alternate decoder, noncanonical integers,
invalid identifiers, reserved names and unsupported paths are refused.
Normal protobuf map decoding semantics apply. The client must know the
exact current staged offset and intended prefix digest; this method does
not disclose an unknown offset or enable probing arbitrary sessions.

Both services require the existing authenticated request context,
exactly one incoming core token matching that context, a primary user,
and exactly the canonical full `user` owner scope with root reference.
Restricted resource/share scopes, viewer roles, public-share tokens,
service identities, duplicate credentials and anonymous requests are
not admitted. The new service names are outside the legacy gateway
unprotected prefix. The existing read-only interceptor denies these
upload-message requests before dispatch. Authentication is not invented
in this package: the normal token and auth interceptors validate the
core JWT before these additional checks. The test fixtures exercise
the actual JWT manager and interceptor chain.

The gateway resolves the exact storage reference through the existing
storage registry using the authenticated context, requires precisely
one non-nil provider result with matching provider ID and a nonempty
address, then uses the existing configured gRPC connection pool to
invoke only the versioned provider method. There is no path rewrite,
alternate provider selection, legacy initiation fallback or automatic
application-level retry. Missing/malformed registry status is handled
as an error instead of dereferencing it. The provider checks its
configured mount ID and refuses direct-exposure configurations,
unsupported coordinators and failed provider-local inspection. Current
actor authorization and staged-byte verification remain at the
coordinator boundary.

Successful response: CS3 OK status, no protocols, and exactly six
plain opaque entries: session, length, offset and prefix as above,
plus `gc-recovery-resource` (the prospective resource opaque ID)
and `gc-recovery-expires` (canonical decimal UTC Unix seconds,
future and bounded to 24 hours). The gateway validates the response
against the admitted request, including no capability/protocol field,
and reconstructs the response rather than forwarding arbitrary data.
Provider errors are normalized; an unsupported version remains
Unimplemented. The observation is not a capability, lease, signed
receipt, or authorization to mutate after the inspection lock releases.

Tenant identity is now retained in the persisted executant and
reconstructed user context. Recovery requires presence of the tenant
binding (including the explicit empty value for single-tenant
fixtures), exact tenant equality, original issuer, opaque user ID
and user type. Older recoverable metadata with no tenant binding
is not eligible for inspection. Ordinary upload behavior retains
the existing empty-tenant representation for legacy sessions.

Verification includes strict message and owner-scope tests, actual
loopback gRPC provider registration with the existing JWT and read-only
interceptors, authenticated gateway -> storage registry -> provider
routing over real loopback gRPC, older peer rejection without ordinary
initiation, malformed provider/registry response refusal, and the
real disposable decomposedfs recovery tests including tenant mismatch
and missing tenant binding. The RPC routing peers and storage
permission decisions in these tests are synthetic; no deployed
Identity, actual service registry, production TLS or distributed
storage qualification is claimed. The loopback gRPC fixtures use
test-only insecure transport; runtime clients continue to inherit
the existing shared gRPC transport configuration. No runtime
configuration, listener activation, or production data was changed.

Remaining gates: explicit network initiation that delivers a non-secret
session reference, an authenticated offset discovery/reconciliation
contract for ambiguous partial PATCH outcomes, capability reissue with
existing scoped signer and bounded original expiry, live authorization
at resumed mutation/finalization, Graph integration, headless durable
continuation, completion recovery, cancellation, quotas and fault
injection. The new observation method does not yet make unfinished
uploads restart-resumable.

## Real deployment path — 2026-12-22

The first run of the web upload against the container with its default configuration failed, for three reasons the earlier fixtures had hidden:

1. The default `posix` storage driver was not admitted. It takes a new name with `link()`, which fails if the name exists, so it gives the required guarantee and now declares it. Tests on the real driver race eight writers for one name in 25 rounds and place a foreign file on disk between initiation and delivery. Both fail when the link is replaced by a rename.
2. The Graph session expected a link signed by the CS3 gateway. In OpenCloud 9 the storage exposes its data server and the proxy signs links, but only for WebDAV TUS requests; the earlier fixture signed them itself. Graph now signs the link of the created session with the existing transfer secret, scope and claims, for a TUS session target only. The internal address is not returned.
3. The reduced route table had no route for `/data/`, because upstream such requests match the browser UI. The route is added, and a configuration without it is refused at start.

The web container also logged the signed link when a client interrupted an upload; it is now redacted. The rehearsal covers the complete path, including eight simultaneous uploads of one name through the proxy. Not covered: a killed backend during delivery, quota, several backend processes on one storage, network file systems, antivirus and large numbers of files. The Go race detector was not used for the storage tests.

## Large files — 2026-12-22

`createUploadSession` accepts up to 2 GiB instead of 32 MiB. The content goes to the data server directly, so the limit only bounds one transfer. The 32 MiB limits of the WebDAV PUT path, session recovery and the headless client are unchanged.

Two things matter more with large files:

- **Space.** `OC_SPACES_MAX_QUOTA` limited only spaces created after it was set. A space without its own quota, or with a higher one, now uses it as well. The trash and unfinished uploads are not counted, and uploads that run at the same moment can exceed the limit slightly.
- **Abandoned uploads.** They expire after 24 hours, but upstream leaves their removal to the operator. The container entry point now removes expired ones every six hours.
