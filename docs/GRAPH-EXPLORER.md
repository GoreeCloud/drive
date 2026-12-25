# Development Graph explorer

The Android parts of this page describe the development client that the present
[Android app](ANDROID.md) replaced on December 24, 2026.

The independent browser and native Android applications include an authenticated file explorer; the browser application can also [add folders and files](WORKSPACE.md). It uses the imported server's existing Graph v1.0 route handlers (services/graph/pkg/service/v0/service.go, drives.go, driveitems.go), not a new storage engine or authorization service.

## Scope

Serve the built web files on a dedicated HTTPS test origin which routes /graph/v1.0 to the same isolated development backend. HTTP loopback is permitted for synthetic local testing only. The explorer requires a short-lived development bearer token issued by the test identity provider; no login flow, token issuance, persistent credentials, refresh, or production identity integration is implemented. Do not paste production tokens or use an untrusted origin. The application does not initiate requests until the user connects.

- GET /graph/v1.0/me/drives discovers spaces visible to the authenticated user.
- GET /graph/v1.0/drives/{driveID}/items/{driveItemID}/children enumerates a previously discovered root or folder.
- Users can navigate to nested folders, return to the parent, return to space discovery, and disconnect. The web client opens the personal space at once and is described in [Web interface](WEB-INTERFACE.md). Web and Android support bounded verified downloads of eligible file entries as described below. Web also supports creating folders, bounded create-only upload of files and folders, rename, move, deletion to the trash, restore and confirmed permanent deletion from the trash; no sharing, remote-item traversal, or background activity.
- The local integrity page remains separate and retains its connect-src 'none' policy. The explorer's CSP allows same-origin connections only; images, audio and video may also come from content that the page itself downloaded (`blob:`).

The server remains the authorization authority. Client traversal admission limits unexpected local requests but is not access control. Clients refuse external origins, redirects, unissued identifiers, unsupported or incomplete pagination, and malformed or oversized inventories. Clients cap JSON bodies at 4 MiB, lists at 5,000 entries, tracked folders across all spaces at 50,000, nesting at 64 and requests at 15 seconds. Unsupported ID syntax and remote items fail closed rather than becoming navigable. Empty Graph lists (null from space listing or omitted value in an empty object) follow current upstream behavior. Both first-party clients consume the opt-in backend folder continuation contract below; space discovery still rejects pagination.

The bearer credential is retained in closure memory only for the session; password input is cleared immediately, cookies omitted, cache disabled, referrer omitted, no persistence, and disconnect/pagehide aborts active requests and clears the UI. 401 closes the session, 403/404 produce a generic denial, and other error bodies are not displayed. Text is rendered through textContent, never HTML. Browser extensions, compromised origins or scripts, OS memory and other components are outside this guarantee. Session shutdown does not revoke the issuer's token. Use short-lived test tokens only.

## Evidence and outstanding work

Node unit tests cover exact routes, request options, credential/origin validation, traversal, empty lists, malformed or paginated inventories, authorization denial, byte bounds, redirects, delayed responses, concurrent requests and unsupported remote items. Chromium smoke uses only a local synthetic Graph HTTP server and fictional credentials to exercise the actual interface. Neither proves the imported server's real authentication behavior. Validate isolated server and identity integration before enabling connected production access. Android uses the same route and traversal model with an explicit HTTPS test origin and short-lived test token. Its JVM tests inject a synthetic transport; platform TLS and actual Android interaction still require runtime qualification. MIPS, secure interactive OIDC authorization-code/PKCE flow, token lifecycle, account isolation, real Graph integration, production download qualification and writes, accessibility and visual acceptance remain pending.

## Android development transport

Use an explicit HTTPS origin without path, query, userinfo or fragment. The token is sent only to this selected origin using fixed Graph GET paths and the validated folder continuation query. The native client uses platform HttpsURLConnection certificate and hostname verification, disables redirects and caching, and makes no automatic network request. No private endpoint is built in. The Internet permission is required and checked in the compiled APK together with the existing AndroidX signature-only receiver guard. Production credentials are prohibited in this development workflow.

The native Compose explorer uses GC UI's Material 3 Expressive theme, in-memory session state and an IO coroutine; the local integrity screen remains separate. Disconnect, switching screens or Activity destruction invalidate the session; delayed results are fenced. Cancellation checks occur between reads; blocking network calls may remain until platform timeouts. Connect/read timeouts are 10 seconds, with a 15-second elapsed-time check between blocking operations, not a hard DNS deadline. Response bodies are bounded at 4 MiB; inventory and total session folder limits match the web implementation. Android bounds JSON nesting to 64 before invoking the platform parser. The Android platform org.json parser is exercised on JVM through the pinned test-only org.json:json:20250517 dependency (local artifact SHA-256 3ea61b2a06e31edf1c91134fe9106b0ebb16628be169f3db75bc7a2b06b45796, POM reports Public Domain). Test-only parser behavior is not proof of exact Android platform parser behavior or real TLS trust validation. No release/runtime library was added. No token persistence, issuer revocation, Android device test, production identity enrollment or server integration is claimed.

## Drive Integrity — verified web download

The web explorer permits an explicitly selected file in the current directory to be downloaded only when its inventory includes a size of at most 2 GiB (32 MiB for a comparison with a trusted fingerprint, see [Workspace](WORKSPACE.md)) and a full resource ID matching the discovered storage/space identity. It builds a fixed same-origin GET /dav/spaces/{resourceID}, never a server-supplied URL. The imported server's default WebDAV path and vendor Reva MakeStorageSpaceReference/handleSpacesGet accept a full resource ID. The actual data gateway emits OC-FileId, which must equal the selected ID. External redirects, 401, denial, partial responses, missing/mismatched identity, inconsistent size and interrupted bodies fail closed. No server-provided Content-Disposition is trusted.

The web client also offers a plain download, which checks identity and size and shows the calculated fingerprint without claiming a comparison. For a verified download the user must enter a SHA-256 fingerprint obtained independently from a trusted source. A bounded in-memory buffer is hashed through existing WebCrypto integrity functions. Only a complete matching result can be offered through an inert application/octet-stream Blob and an explicit save link with a sanitized prefixed filename. Mismatches cannot be saved through this workflow. Navigation, disconnect, replacement and input changes revoke any previously offered object URL. Saving a file transfers responsibility to the browser/OS; it cannot retract a file already saved. No automatic opening, persistent application storage, or background transfer. The separate web test upload workflow is described below.

The imported Reva GET implementation documents a remaining race: the conditional ETag is not forwarded to the data gateway. This workflow therefore does not claim a snapshot-consistent transfer or independent proof of origin. It establishes byte equality with the separately trusted fingerprint. Real server integration, authenticated download acceptance, large streaming transfers, resume, server-side version locking, production Identity are still unqualified. The local synthetic browser test exercises wrong and correct fingerprints and save-link invalidation; it does not save to a physical user's filesystem.


## Native Android verified downloads

The native explorer admits only current-folder files with a full resource identity matching the discovered space, known size no greater than 16 MiB, and no remote-item facet. The dedicated HTTPS transport uses fixed resource-ID GET paths, platform TLS verification, no redirects or proxy, identity encoding, and bounded reads. The response must be HTTP 200, have the exact OC-FileId, no Content-Range, and match the expected byte count. A supplied independently trusted SHA-256 digest must match before a verified result becomes available. No automatic opening or saving, temporary download file, persistent token or additional permission is introduced. The native cap is deliberately lower than the web cap to bound two in-memory copies during verification on mobile devices.

The user explicitly chooses a destination through Android's Storage Access Framework CreateDocument picker. The app writes only the verified bytes to the returned content URI, uses a sanitized suggested name, closes the output stream, reopens the same URI and checks exact byte count and SHA-256. Success requires complete matching readback and stream closure. The provider controls destination creation, potential overwrite confirmation and storage (including possible remote storage); Drive does not promise atomic publication, physical-media durability or independence from a provider that serves cached or fabricated bytes. A provider that refuses reopening is reported as an unconfirmed save. Failed writes or cancellation may leave a partial/empty destination; the app never deletes an arbitrary provider document. During the picker/save, navigation and disconnect controls are disabled to avoid conflicting actions. Disconnect, folder navigation, selection changes and fingerprint edits discard the in-memory verified result; Android lifecycle destruction cancels the coroutine and drops its state, though an already-blocked provider operation may still finish. Memory-only does not imply cryptographic erasure.

Tests inject a synthetic Graph/DAV transport and exercise resource and scope validation, fingerprint mismatch, size limits, cancellation, byte ownership, output errors and filename sanitization. Separate JVM save tests cover output closure before readback, matching and corrupt content, truncation/excess, empty and multi-chunk content, provider access failures, stream closure failures, stalled reads, cancellation and preservation of the verified source buffer. Actual platform TLS, Android interaction, document-provider behavior, full server integration, conditional consistency, resumable and large-file transfers and production sign-in remain release gates.


## Opt-in backend folder pagination (development)

The existing explicit drive-item children GET route now accepts
`?gc-page-size=N` (canonical decimal 1–200). Legacy requests without
`gc-page-size` or `gc-page-token` keep their existing response and ordering.
The opt-in route rejects duplicate or unrelated query parameters, including
selection and expansion. Each response contains a JSON array in `value`;
a nonterminal page also has a query-relative `@odata.nextLink` containing
the page size and an offset/digest cursor. No external origin or path is
returned. The terminal page omits the continuation; empty folders return
an empty array.

Every page re-runs the existing authorized ListContainer lookup for the
same folder; denial remains denial, and a cursor is not authorization.
The server sorts a copy by unique item ID, hashes the serialized inventory,
collection identity and requested page size with standard SHA-256, and
rejects changed inventories or mismatched cursors with HTTP 409 rather than
silently mixing observations. The digest is public consistency metadata,
not a signature, secret, grant or cryptographic proof of snapshot isolation.
A deliberately modified offset is not prevented by the digest; it cannot
grant access to anything outside the currently authorized listing.
Malformed requests and unsupported inventories fail without page data.
Page item bytes are bounded to 2 MiB (plus small JSON envelope), the
inventory to 5,000 items and 32 MiB of serialized item bytes. Each page
still loads and formats the full provider inventory, so this limits
response size but does not implement provider-native streaming or a
server-side resource cap before ListContainer returns. No new persistence,
dependencies, credentials or write operations are introduced.

Web and Android request 200-item pages using the fixed children path and accept
only the exact query-relative continuation syntax with a canonical
cumulative offset and unchanged digest. A legacy server that ignores
the opt-in query and returns a single bounded inventory remains compatible.
Both enforce cross-page unique strictly increasing IDs, 32 pages,
5,000 items, 32 MiB total response bodies and a cooperative 30-second
enumeration deadline. The previous current-folder transfer admission is
cleared on navigation; no page is admitted until the complete inventory
has passed validation. Subtree search uses the same listing reader and
retains its independent global time and item limits. Failure, denial,
cancellation or a stale cursor publishes no partial listing. Neither client
independently authenticates the server's digest or infer snapshot
isolation. Space discovery still refuses pagination. Web folder-creation
readback also requires complete paginated enumeration, and an interrupted
readback remains uncertain without repeating the mutation.
Real authenticated backend interaction, runtime Android testing, and
performance qualification remain outstanding. Rollback is a reviewed revert
of the pagination change; existing unpaginated clients remain compatible.

## Resumable create-only web test uploads

The existing explicit development-write checkbox is off by default
and is visible only on a loopback origin. Opening a fully enumerated
folder enables selection of one nonempty local file (1 byte through
32 MiB). Remote/non-loopback origins do not get this web
control. Android has a separate debug-only candidate described below. Real Graph initiation currently requires a configured HTTPS
public origin; the browser fixture uses disposable HTTP loopback
only. Never connect production credentials or a production backend
through a loopback tunnel.

The client validates a portable NFC name, rejects existing names
case-insensitively, calculates SHA-256 locally, and sends one
exclusive Graph initiation POST. The response must match the fixed
bounded JSON receipt and a relative /data JWT capability with the
expected length and TUS protocol. No Graph bearer token, cookies
or referrer are sent to the transfer capability. Requests are
same-origin, no-store and redirect-refusing with a 15-second
request timeout. No URL or credential is persisted, rendered or
logged. Only one upload may be pending per session.

The in-memory engine uses sequential 1 MiB PATCHes. It checks HEAD
length and offsets before each explicit start/resume, rejects offsets
outside the acknowledged/attempted range, and requires the same
previously unlisted, space-scoped OC-FileId on PATCH receipts.
A lost acknowledgement can resume only from a reconciled HEAD.
If the final response is lost and the session disappeared, completion
can be checked only using an earlier validated resource identity;
otherwise the outcome is uncertain. The client does not automatically
retry an uncertain initiation, nor does it blindly retry PATCH.
Pause aborts the current request. Explicit cancellation reconciles
HEAD and sends DELETE only for an incomplete session. A lost or
unconfirmed cancellation acknowledgement blocks further writes;
disconnect is not server-side cancellation.

Success requires a fresh bounded complete folder enumeration with
exactly one matching name, file facet, new resource identity and size,
followed by a full authenticated DAV GET with matching OC-FileId,
Content-Length, no Content-Range and matching locally computed
SHA-256. Readback retries after transient errors issue only reads.
An identity/integrity mismatch blocks further uploads until the
session is discarded and the destination reconciled. No automatic
overwrite, published-file deletion, durable queue, multi-file upload,
token renewal, background activity, persistent upload state or
cryptographic erasure is promised. In-memory file hashing and
readback can temporarily allocate multiple bounded buffers.
Navigation and other mutations are disabled while an upload is
pending in the explorer. Disconnect/page exit discards local state
and may leave server-side staged data; reconcile before retrying.

Local verification: 97/97 web unit tests (12 new upload tests)
and the existing GC UI source-checked build passed. The mobile-width
Chromium fixture exercised exclusive POST, an interrupted final
PATCH that advanced the server offset, explicit HEAD-based resume,
independent readback, memory-only state and refreshed listing,
alongside existing download, folder, pagination and search
regressions. The existing CI runs the new tests without a new
dependency. This is a synthetic browser fixture, not a browser
connected to the real backend integration environment. Production
Identity, asynchronous postprocessing, real HTTPS/proxy browser
integration, crash recovery and platform release gates remain open.

## Native Android resumable test-upload candidate

The native Compose explorer now exposes a default-off test upload
checkbox only in a debuggable application. The session additionally
requires an exact HTTPS loopback origin (localhost, 127.0.0.1 or
IPv6 loopback), the current fully enumerated folder, and an explicit
file selection using Android OpenDocument. No HTTP, TLS trust bypass,
proxy, emulator-host exception or production credential is authorized.
Use a disposable test server with a platform-trusted certificate.
Do not tunnel to production. No persistent URI permission is taken.
The selected provider's display name is validated; bytes are read
from its content URI into a bounded memory snapshot, rejecting
empty files or streams exceeding 16 MiB without trusting provider
size metadata. The selected provider may independently fetch bytes.

The Kotlin state machine uses the established exclusive Graph POST
and strict fixed TUS receipt, rejects portable-name conflicts,
calculates SHA-256 before transfer, and uses sequential 1 MiB
PATCHes. The transfer URL must be a bounded relative /data JWT
path; only Graph initiation and authenticated readback use the
development bearer token. The platform HTTPS transport refuses
redirects and a shared cookie handler, uses fixed-length streaming,
identity encoding and bounded response reads, and performs no
application-level automatic retry or method override. Its PATCH
support and underlying transport behavior must be qualified on
Android, not inferred from JVM-injected tests.

On interruption the client reconciles HEAD length and offsets
before sending further bytes. The same new scoped resource ID is
required on each acknowledged PATCH. A lost final receipt can
enter readback only with an earlier validated resource identity.
Pause is cooperative, checked between blocking I/O operations.
Explicit cancellation reconciles HEAD and deletes only an
incomplete staged session; lost cancellation confirmation blocks
further writes. Completion requires a matching fresh complete
folder inventory and independent authenticated DAV readback with
resource ID, exact length and SHA-256. Transient verification
failures retry reads only. After confirmed upload or cancellation
the user refreshes the folder explicitly. Navigation is blocked
while an upload is pending. Disconnect or activity destruction
drops local state, not server-side staged bytes; reconcile them
before retrying. No durable queue, background transfer, token
renewal, published-file deletion, overwrite or release capability
is introduced. Memory-only is not a secure-erasure guarantee.

This candidate is compiled with the existing GC UI source
composite and platform HTTPS APIs, without new dependencies.
The injected JVM tests cover admission, source read bounds,
strict receipt, offsets, identity, conflict, expiry, ambiguous
POST/DELETE, resumed and read-only verification paths and late
disconnect. No physical device, emulator, real TLS PATCH,
document picker UI, accessibility or large-file performance
qualification is claimed. Existing Compose password-field
deprecation warnings are not suppressed. Production writes
remain disabled. Rollback is a reviewed source revert; it does
not undo previous server mutations.

Local Android verification: 94/94 JVM tests passed (11 new
upload tests), zero failures or skipped tests, and debug APK
assembly succeeded using the existing offline Gradle cache.
The initial compile failed on a Kotlin type-inference cycle
between session closure and engine initialization; explicit
types corrected it. All 46 GC UI source hashes matched the
pinned revision. No APK was installed or released.
