# Development Graph explorer

The independent browser application now includes an authenticated read-only file explorer. It uses the imported server's existing Graph v1.0 route handlers (services/graph/pkg/service/v0/service.go, drives.go, driveitems.go), not a new storage engine or authorization service.

## Scope

Serve the built web files on a dedicated HTTPS test origin which routes /graph/v1.0 to the same isolated development backend. HTTP loopback is permitted for synthetic local testing only. The explorer requires a short-lived development bearer token issued by the test identity provider; no login flow, token issuance, persistent credentials, refresh, or production identity integration is implemented. Do not paste production tokens or use an untrusted origin. The application does not initiate requests until the user connects.

- GET /graph/v1.0/me/drives discovers spaces visible to the authenticated user.
- GET /graph/v1.0/drives/{driveID}/items/{driveItemID}/children enumerates a previously discovered root or folder.
- Users can navigate to nested folders, return to the parent, return to space discovery, and disconnect. File entries are metadata-only. No download, upload, rename, delete, sharing, remote-item traversal, or background activity.
- The local integrity page remains separate and retains its connect-src 'none' policy. The explorer's CSP allows same-origin connections only.

The server remains the authorization authority. Client traversal admission limits unexpected local requests but is not access control. The client refuses external origins, redirects, unissued identifiers, partial/paginated responses and malformed or oversized inventories. It caps JSON bodies at 4 MiB, lists at 5,000 entries, tracked folders per space at 50,000, nesting at 64 and requests at 15 seconds. Unsupported ID syntax and remote items fail closed rather than becoming navigable. Empty Graph lists (null from space listing or omitted value in an empty object) follow current upstream behavior. Larger or paginated inventories need a reviewed continuation contract.

The bearer credential is retained in closure memory only for the session; password input is cleared immediately, cookies omitted, cache disabled, referrer omitted, no persistence, and disconnect/pagehide aborts active requests and clears the UI. 401 closes the session, 403/404 produce a generic denial, and other error bodies are not displayed. Text is rendered through textContent, never HTML. Browser extensions, compromised origins or scripts, OS memory and other components are outside this guarantee. Session shutdown does not revoke the issuer's token. Use short-lived test tokens only.

## Evidence and outstanding work

Node unit tests cover exact routes, request options, credential/origin validation, traversal, empty lists, malformed or paginated inventories, authorization denial, byte bounds, redirects, delayed responses, concurrent requests and unsupported remote items. Chromium smoke uses only a local synthetic Graph HTTP server and fictional credentials to exercise the actual interface. Neither proves the imported server's real authentication behavior. Validate isolated server and identity integration before enabling connected production access. Android remains the local integrity client. MIPS, secure interactive OIDC authorization-code/PKCE flow, token lifecycle, account isolation, real Graph integration, authenticated downloads and writes, accessibility and visual acceptance remain pending.
