# Drive Workspace — create-only folder management

The first native web write capability is an explicit, create-only folder operation. It is disabled by default and restricted in the client to an HTTP or HTTPS loopback origin (localhost, 127.0.0.1, or ::1), plus a session-specific opt-in at connection. The authenticated read-only explorer remains available without opting in. Use only a disposable test deployment and short-lived development token. A loopback origin is a client-side gate, not proof of backend isolation: do not route the test origin to production.

## Server contract

The imported Graph CreateDriveItem handler mounts received shares; it is not an ordinary folder creation API. The existing Reva WebDAV spaces handler supports bodyless MKCOL at /dav/spaces/{current-folder-resource-id}/{encoded-single-name}. Its CreateContainer implementation checks permissions and returns 201 on success, 405 for an existing item and other errors for missing parents, access denial or conflicts. The decomposed storage driver checks CreateContainer permissions and existing child nodes; its directory publication uses a filesystem symlink that refuses an existing name. Server-side authorization and storage conflict handling remain authoritative; a client preflight is not a lock.

The client only admits a successfully enumerated current folder with a matching full storage/space resource identity. It validates a single portable NFC name, at most 255 UTF-8 bytes, rejects traversal, separators, percent escapes, reserved names, unsafe controls and existing names including case/normalization equivalents. It uses fixed same-origin paths, bearer authentication, no cookies, no redirects and no request body. It never automatically renames, replaces, deletes or creates intermediate folders. Existing name checks use the unfiltered listing, not the visible filter results.

After attempting a mutation, the client invalidates write and download admission and discards any transfer checkpoint. A 201 must be followed by a fresh authenticated Graph children listing showing an exact new folder name and new matching resource ID. Acknowledgement without matching readback, network failure or an unexpected response leaves the outcome unconfirmed. No automatic retry or rollback occurs. Refresh the current folder before attempting another write, including after a collision or uncertain response. The UI offers an explicit refresh action; the successful workflow also refreshes the visible list. Disconnect clears the opt-in, input and session state, but cannot reverse a request that has already reached the server.

## Qualification and limits

Node tests validate opt-in, destination scope, portable names, collision detection, exact request method/path, readback, uncertain outcome, denied access, expired session and delayed responses. Browser integration runs a synthetic loopback Graph/DAV server using fictional credentials and exercises folder creation and duplicate refusal. It does not write real cloud data. Real backend authorization, simultaneous writers, proxy behavior, driver selection and Android runtime implementation remain unqualified.

Client uploads remain intentionally disabled. The downstream [exclusive upload admission patch](EXCLUSIVE-UPLOAD.md) now carries an explicit wildcard condition through the existing CS3/coordinator path and refuses unsupported drivers and occupied placeholders. The zero-length conditional PUT path is refused instead of falling through to TouchFile. Local separate-blob driver contention and cleanup tests now pass; full authenticated network/session and deployed storage qualification remain required. The native Android explorer remains read-only with verified downloads. No third-party runtime SDK, new permission, production account, release or deployment is introduced.

The local coordinator/session lifecycle now passes restart-like store reconstruction and competing upload tests, including TUS adapter offset recovery. Full authenticated WebDAV and data-gateway integration remain required before exposing uploads.

Exclusive WebDAV initiation now validates actual HTTP framing before contacting the gateway. Conflicting length hints, unknown lengths and legacy Finder rewriting are refused. See [Exclusive upload](EXCLUSIVE-UPLOAD.md) for tested boundaries and remaining qualification.

Exclusive WebDAV creation also requires an unambiguous transfer endpoint, no redirect, and a resource receipt before reporting creation. An uncertain response is not an instruction to retry; independently reconcile the destination first.
