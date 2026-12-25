# First-party Drive clients

The present Android app is described in [Android app](ANDROID.md) and the present web
client in [Web interface](WEB-INTERFACE.md). What this page and the pages it links to
say about Android before December 24, 2026 is the record of the development client
that the new app replaced.

The web and Android development applications are original Drive clients, not wrappers around the upstream OpenCloud UI. The initial implemented feature is private local file integrity: select a file, calculate SHA-256, compare with an independently trusted expected hash, distinguish mismatch from success, and clear results. Both clients additionally include a [development Graph explorer](GRAPH-EXPLORER.md); web uses a same-origin test deployment and Android uses a user-selected HTTPS test origin. Both explorers also support bounded integrity-verified downloads using a separately trusted SHA-256 fingerprint. Web now supports explicit disposable-loopback-only folder creation and bounded resumable create-only test uploads with independent content readback. Android debug builds now offer an explicit HTTPS-loopback-only create-only upload candidate, with a 16 MiB limit, independent readback and memory-only resumption. Device transport and picker behavior remain unqualified. Neither client has production sign-in, production writes, sync, sharing or production release capability yet.

## Verified shared UI input

- Previous verified source (earlier December 13): GoreeCloud/gc-ui protected main, revision 15724afcfbc703537debbe86cd56d40eed1ae381, resolved through authenticated GitHub metadata on 2026-12-13. Upstream quality run 49129528153 and UI web application qualification run 49129528055 passed. Compared all 46 consumed paths and exact bytes with the previous a462c68f9ec33fcef53e0070532a8e95790d70f2 pin; only src/components.css changed, adding forced-colors progress styling. Drive now applies the shared gc-progress class to its native upload progress element. A Chromium regression checks the actual element under forced colors after ordinary synthetic transfer tests.
- Local verification (2026-12-13): all 97 web unit tests and 43 migration/recovery tests passed; the web build, Chromium mobile-width interaction and forced-colors progress regression passed. The exact revised CI shell steps accepted the current pin, verified but refused a stale pin, and the source verifier rejected a deliberately tampered CSS fixture. Hosted exact-revision checks and independent visual/security/release acceptance remain required.
- CI previously exited 1 before any web tests when upstream main advanced beyond the pin (run 49107094072). Verify the immutable pinned source and complete byte/digest inventory before tests; check current upstream main again after the browser tests. A stale or unavailable pin still fails qualification, but a valid older snapshot can produce meaningful regression evidence. No runtime fetching, release exception or change to backend authorization. Roll back this candidate via a reviewed revert; any older source remains subject to the currency gate.
- All 46 consumed files are copied verbatim, including complete web source, canonical tokens, complete Android Material 3 Expressive source project, and original MIT license. See third_party/gc-ui/SOURCE.json.
- Web uses actual shared CSS and theme functions; Android compiles the shared expressive module as a source composite, not an invented published Maven coordinate. Android uses the opt-in Lagoon palette; web uses neutral with OS appearance. These design choices are development defaults pending founder visual acceptance.
- Re-resolve protected main before qualification, compare exact upstream files, check current upstream CI, review changes, rebuild, test accessibility and upgrade through a reviewed dependency update. Never fetch mutable UI code at application runtime. A stale pin is not release eligible.

### December 13 follow-up

Refreshed the 46-file shared UI source inventory to protected-main revision 05a0ea1ceecf16668709de369d06835cc2371e33. Upstream GC UI quality, UI web and Slint availability workflows passed. Three consumed files changed (availability.js, components.css, elements.js): availability labels and accessible notification behavior. Original license and Android source are unchanged. Web now includes current-listing summaries, precise known-byte totals, distinct empty states and a clear-filters action. See ORGANIZATION.md. This update does not qualify production sign-in or release.

### Folder navigation follow-up

Added session-only accessible ancestor navigation with fresh Graph listing, upload-lock and disconnect safeguards. Corrected stale heading on failed navigation and guarded subtree jumps against repeating an existing ancestor. See ORGANIZATION.md. Existing transfer admission and protected-main UI currency checks are unchanged. Initial Chromium regression exposed a fixture timing assumption: the root heading and disabled Back control no longer imply completed enumeration. The test now waits for unlocked navigation and refreshed rows; the full browser suite passes, including denied listing recovery. Rollback: reviewed revert on the draft branch. No production changes.

### Android organization parity

Native Compose explorer adds direct-file counts and exact BigInteger known-byte totals, clear filters, empty and no-match states, and admitted ancestor navigation. A separate completed-listing flag prevents failed or invalidated listings from appearing empty or admitting filters/search. Breadcrumb callbacks check session and path; navigation uses existing Graph enumeration and upload locks. Tests cover overflow, unknown sizes, filtered summaries, ancestor truncation, invalid roots, cycles and depth. No new dependencies or permission. Android runtime qualification remains separate from JVM and APK builds. Local JDK 17 / Gradle 9.4.1 offline verification: 98 JVM tests passed (10 suites, zero failures/errors/skips), debug APK assembled, package com.goreecloud.drive and expected permission inventory verified, debug signature verified. APK SHA-256 fb6cd96ec76fc151f4bcb1d42db359e84518aa07fa72e5e33b97fe630715d527 (13,036,816 bytes); local development evidence only, not a release artifact. Existing AGP compile SDK 37.1 support warning, password transformation deprecation and native symbol stripping warning remain visible; no suppression or permission change. Web 100 tests, Python 43 tests and exact 46-file GC UI source comparison also passed. Rollback: reviewed revert on the existing draft branch.

## Development

Web: Node 24, no package downloads. Run node apps/web/build.mjs followed by node --test apps/web/test/*.test.mjs (or npm --prefix apps/web test). Start the independent local-only development asset host with node apps/web/static-host.mjs; use the printed literal 127.0.0.1 origin. It serves a bounded in-memory inventory, not the repository or a backend. A separately qualified HTTPS deployment is still required. WebCrypto needs a secure context. The current 32 MiB cap bounds whole-file browser buffering. No service worker, persistence, external runtime calls or telemetry. The integrity page never connects; the separate development explorer uses only explicit same-origin Graph GET requests.

Android: JDK 17, Gradle 9.4.1, AGP 9.2.0, Kotlin Compose plugin 2.2.10 (matches the imported library), Android SDK 37.1, min SDK 26. Run gradle -p apps/android :app:testDebugUnitTest :app:assembleDebug. The 1 GiB cap, 64 KiB streaming buffer, coroutine IO dispatcher and cancellation checks bound local processing. The chosen Android document provider may independently fetch a file; Drive now declares INTERNET for the explicitly initiated development Graph explorer only; the local integrity operation does not send data. No persistent URI grant, analytics or broad storage permission is added. Cleartext traffic and Android backup are disabled. The original Drive Apache-2.0 and GC UI MIT license texts are included in the development APK; complete transitive dependency notices remain a release gate. Debug signing is not release signing. AGP emits a compatibility warning for SDK 37.1; do not suppress it as a substitute for qualification.

The initial APK is not a production cloud client. Device/emulator interaction, screen reader, adaptive layouts, font scaling, accessibility and independent visual review remain release gates.

## Integration order

Use existing authenticated Graph and WebDAV interfaces, verified Identity login and scoped tokens; implement account isolation, paginated browsing and permissions first. Add conditional transfer and verified resumption, explicit offline state, durable sync journal, conflict preservation, revisions and trash; do not bypass the backend authorization layer. Follow MIPS and privacy-by-design requirements. No private endpoint, credential or family data is compiled into a public client.

Both clients offer [Drive Continuity](CONTINUITY.md), a session-only resume-capable transfer option for nonempty files up to 32 MiB on web and 16 MiB on Android. Neither is a production-qualified transfer engine.

Both clients include [private local organization and verified text previews](ORGANIZATION.md). No external service is contacted for organization or rendering.

After provider sign-in the web client can also [create folders and upload new files](WORKSPACE.md) of up to 2 GiB, and download files without entering a fingerprint. A pasted token can change data only on a loopback test origin. Android sessions remain read-only.

Android verified saving additionally requires a matching reopened document stream after output closure; providers that cannot supply readback are reported as unconfirmed. See [Graph explorer](GRAPH-EXPLORER.md).

Both explorers additionally offer explicit, cancellable [nested folder name search](ORGANIZATION.md#nested-folder-search-web-and-android). It searches only the open subtree, displays containing-folder paths and opens a freshly enumerated parent on demand. Android retains its independent current-folder filter. No server index or production authentication is implied.

Web and Android now assemble [bounded paginated folder inventories](GRAPH-EXPLORER.md#opt-in-backend-folder-pagination-development) through the opt-in Drive backend contract. Both reject incomplete inventories and preserve current-folder transfer admission.

## Independent static development host

The host binds only IPv4 loopback on an OS-assigned port, rejects other Host headers, admits exact allowlisted GET/HEAD asset paths, and refuses Graph, WebDAV, upload and unknown paths without forwarding requests. It snapshots explicit client assets and verifies pinned UI bytes at startup; it never opens request-derived paths. It sets no-store, no-sniff, no-referrer and frame-denial headers while retaining the page-level policies. The build directory is a trusted local developer input, not an adversarial upload location. No backend credentials, proxy, TLS, production hosting or identity integration are provided. The Chromium test uses the same static handler with its existing synthetic API fixture; the fixture is not a deployed backend. Stop the development host with Ctrl+C.

## Browser sign-in

Where the Drive host offers it, the web client signs in at the operator's own
identity provider with the OpenID Connect authorization code flow and PKCE. It
learns the provider, client ID and scopes from this Drive's WebFinger endpoint
([ADR 0003](adr/0003-oidc-client-config-discovery.md)), so nothing is compiled
in. The form for a test token appears only on hosts without sign-in, such as the
local development host.

The protocol work is done by the vendored, dependency-free
[oauth4webapi](../third_party/oauth4webapi/SOURCE.json) 3.8.9 (MIT); the build
refuses altered files. Access and refresh tokens stay in memory and are gone
after a reload. Only the single-use state, nonce and PKCE verifier are kept in
session storage during the redirect, for at most ten minutes, and are removed
before the response is used. The authorization code is removed from the address
before any request. With a refresh token the session renews itself; a different
account, a refusal or an expired token ends it.

The page policy permits HTTPS connections; the web container narrows it to this
Drive and the provider's origin, and the development host to itself. A host that
serves these files must send such a policy as well.

Signed-in sessions can create folders and upload new files; existing items are
never replaced. Android signs in the same way: see [Android app](ANDROID.md).
