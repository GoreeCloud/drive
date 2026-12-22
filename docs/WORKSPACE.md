# Drive Workspace — create-only folders and uploads

The web client creates folders and uploads new files. It never replaces, renames or deletes an item. Changes are available in sessions whose token the provider issued to this page at sign-in; the server decides what the account may change. A session with a pasted token can change data only on a loopback origin (localhost, 127.0.0.1, or ::1) and after an explicit opt-in. The space that collects what others shared offers no changes.

## Server contract

The imported Graph CreateDriveItem handler mounts received shares; it is not an ordinary folder creation API. The existing Reva WebDAV spaces handler supports bodyless MKCOL at /dav/spaces/{current-folder-resource-id}/{encoded-single-name}. Its CreateContainer implementation checks permissions and returns 201 on success, 405 for an existing item and other errors for missing parents, access denial or conflicts. The decomposed storage driver checks CreateContainer permissions and existing child nodes; its directory publication uses a filesystem symlink that refuses an existing name. Server-side authorization and storage conflict handling remain authoritative; a client preflight is not a lock.

The client only admits a successfully enumerated current folder with a matching full storage/space resource identity. It validates a single portable NFC name, at most 255 UTF-8 bytes, rejects traversal, separators, percent escapes, reserved names, unsafe controls and existing names including case/normalization equivalents. It uses fixed same-origin paths, bearer authentication, no cookies, no redirects and no request body. It never automatically renames, replaces, deletes or creates intermediate folders. Existing name checks use the unfiltered listing, not the visible filter results.

After attempting a mutation, the client invalidates write and download admission and discards any transfer checkpoint. A 201 must be followed by a fresh authenticated Graph children listing showing an exact new folder name and new matching resource ID. Acknowledgement without matching readback, network failure or an unexpected response leaves the outcome unconfirmed. No automatic retry or rollback occurs. Refresh the current folder before attempting another write, including after a collision or uncertain response. The UI offers an explicit refresh action; the successful workflow also refreshes the visible list. Disconnect clears the opt-in, input and session state, but cannot reverse a request that has already reached the server.

## Qualification and limits

Node tests validate opt-in, destination scope, portable names, collision detection, exact request method/path, readback, uncertain outcome, denied access, expired session and delayed responses. Browser integration runs a synthetic loopback Graph/DAV server using fictional credentials and exercises folder creation and duplicate refusal. It does not write real cloud data. The [container rehearsal](../deploy/backend/README.md#rehearse) covers the real backend, proxy and default storage driver with synthetic accounts. Android has no folder creation.

Uploads use the same rule. The downstream [exclusive upload admission patch](EXCLUSIVE-UPLOAD.md) carries an explicit wildcard condition through the existing CS3/coordinator path and refuses unsupported drivers and occupied placeholders. The zero-length conditional PUT path is refused instead of falling through to TouchFile. An upload can be paused, resumed and cancelled while the page stays open. The stored file is read back and compared before it is reported as uploaded. If the outcome stays unknown, nothing is retried: **Check folder** lists the folder again. Files of 1 byte to 32 MiB with a portable name are accepted, one at a time.

The local coordinator/session lifecycle now passes restart-like store reconstruction and competing upload tests, including TUS adapter offset recovery. The rehearsal adds the authenticated path through the proxy and the data gateway.

Exclusive WebDAV initiation now validates actual HTTP framing before contacting the gateway. Conflicting length hints, unknown lengths and legacy Finder rewriting are refused. See [Exclusive upload](EXCLUSIVE-UPLOAD.md) for tested boundaries and remaining qualification.

Exclusive WebDAV creation also requires an unambiguous transfer endpoint, no redirect, and a resource receipt before reporting creation. An uncertain response is not an instruction to retry; independently reconcile the destination first.
