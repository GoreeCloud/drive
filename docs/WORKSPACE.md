# Drive Workspace — folders, uploads and changes

The web client creates folders, uploads new files and whole folders, and renames, moves, deletes and restores items. It never replaces an existing item, except when somebody uploads a new version of a file on purpose; the content before is kept. Deleted items go to the trash of their space, and stay there until someone deletes them forever. Changes are available in sessions whose token the provider issued to this page at sign-in; the server decides what the account may change. A session with a pasted token can change data only on a loopback origin (localhost, 127.0.0.1, or ::1) and after an explicit opt-in. The space that collects what others shared offers no changes.

## Server contract

The imported Graph CreateDriveItem handler mounts received shares; it is not an ordinary folder creation API. The existing Reva WebDAV spaces handler supports bodyless MKCOL at /dav/spaces/{current-folder-resource-id}/{encoded-single-name}. Its CreateContainer implementation checks permissions and returns 201 on success, 405 for an existing item and other errors for missing parents, access denial or conflicts. The decomposed storage driver checks CreateContainer permissions and existing child nodes; its directory publication uses a filesystem symlink that refuses an existing name. Server-side authorization and storage conflict handling remain authoritative; a client preflight is not a lock.

The client only admits a successfully enumerated current folder with a matching full storage/space resource identity. It validates a single portable NFC name, at most 255 UTF-8 bytes, rejects traversal, separators, percent escapes, reserved names, unsafe controls and existing names including case/normalization equivalents. It uses fixed same-origin paths, bearer authentication, no cookies, no redirects and no request body. It never automatically renames, replaces or deletes. It creates the folders of an uploaded folder, and no others. Existing name checks use the unfiltered listing, not the visible filter results.

After attempting a mutation, the client invalidates write and download admission and discards any transfer checkpoint. A 201 must be followed by a fresh authenticated Graph children listing showing an exact new folder name and new matching resource ID. Acknowledgement without matching readback, network failure or an unexpected response leaves the outcome unconfirmed. No automatic retry or rollback occurs. Refresh the current folder before attempting another write, including after a collision or uncertain response. The UI offers an explicit refresh action; the successful workflow also refreshes the visible list. Disconnect clears the opt-in, input and session state, but cannot reverse a request that has already reached the server.

## Rename, move, delete and restore

These use the existing WebDAV interface. The client sends each change once and confirms it by reading the folder or the trash again. A browser drops open requests when the device changes networks, so the reading is repeated up to three times. The change itself is never sent again. If the result still does not show, it is reported as unconfirmed.

- **Rename and move** send `MOVE` with `Overwrite: F`. The source is addressed by its full resource identity, not its path, so a listing that is out of date cannot hit another item. Success requires the same identity under the new name in the destination. Items move only within their space, and a folder cannot be moved into itself.
- **Delete** sends `DELETE` by resource identity. The server moves the item to the trash of its space. Nothing is deleted for good in this step.
- **Several items** are moved, deleted or restored one after another, each with its own request as above. A refusal concerns only its item. After a broken connection nothing more is sent. The folder is read once at the end, and that listing decides what is reported as done.
- **Trash** lists only direct entries of the current space's trash. The response is limited to 4 MiB and 5,000 entries. It is parsed as inert XML, and a document type declaration or an unexpected path is refused.
- **Restore** puts an item back at its original path. It is refused when the folder no longer exists or the name is taken; restore the folder first.
- **Delete forever** and **Empty trash** ask first, name the item or the number of items, and start on **Keep**. Both send one `DELETE` for each item that was listed and confirmed. The request that empties a whole trash is not used, because it would also take items that arrived after the person looked. Repeating such a request is safe, so it is sent up to three times if the connection breaks. The first refusal stops the rest. The trash is then read again, and the message says how many items are gone. This frees the space; only a backup can bring the content back.

The server had a gap here. The `posix` driver checked that a name was free and then renamed. A file created between the two steps was silently replaced, both for a move and for a restore. Both now use `renameat2` with `RENAME_NOREPLACE`, so the kernel refuses an existing name in the same step. A file system without that call, such as NFS, uses a hard link for files, which also refuses an existing name; there, a folder can still take the place of an empty folder created at the same moment. Tests race a move and a restore against another move to one name. With the original call both tests fail because two items took the same name.

## New versions and earlier ones

- **Upload new version** sends a resumable upload to the WebDAV interface with `If-Match` and the version of the file that was on the screen. The server answers 412 if the file has another one. The address of the transfer is only accepted on the own origin and in the exact form of the server. The answer to each part must name the same file. Afterward the file is found by its identity and its content is compared as after every upload.
- The server checks the version when the upload starts, not when it ends. A change in between is therefore not refused. It becomes an earlier version as well, and the client recognizes this from the list of versions and says so. No content is lost in either case.
- **Earlier versions** are read with `PROPFIND` below `/dav/meta/{file}/v`. Only entries of this very file with a valid date, size and version are accepted. **Restore** sends one `COPY`; the list and the size of the file are then read again and decide what is reported.

Two faults of the server were fixed. A version was delivered with the checksum of the present content, so every client that compares the two would have refused an intact version. And the list gave the content that a restore replaced the time of the restore instead of its own.

## Qualification and limits

Node tests validate opt-in, destination scope, portable names, collision detection, exact request method/path, readback, uncertain outcome, denied access, expired session and delayed responses. Browser integration runs a synthetic loopback Graph/DAV server using fictional credentials and exercises folder creation and duplicate refusal. It does not write real cloud data. The [container rehearsal](../deploy/backend/README.md#rehearse) covers the real backend, proxy and default storage driver with synthetic accounts. It also covers uploading a folder from the disk, deleting for good and the space that this frees, and rename, move, delete and restore, including refused name collisions and a restore from the trash after recovery from a backup. Android has no folder creation and none of these changes.

Uploads use the same rule. The downstream [exclusive upload admission patch](EXCLUSIVE-UPLOAD.md) carries an explicit wildcard condition through the existing CS3/coordinator path and refuses unsupported drivers and occupied placeholders. The zero-length conditional PUT path is refused instead of falling through to TouchFile. An upload can be paused, resumed and cancelled while the page stays open. The stored file is compared before it is reported as uploaded. If the outcome stays unknown, nothing is retried: **Check folder** lists the folder again. Files of 1 byte to 2 GiB with a portable name are accepted.

A file up to 32 MiB is read back completely and compared by SHA-256. A larger one is read, sent and summed piece by piece, so it never has to fit in memory. Its Adler-32 checksum is compared with the one the server calculated from the content it received. That finds accidental damage without downloading the file again. It is no protection against a server that lies.

If the answer to the request that starts an upload is lost, nothing of the file was sent. The folder is read again and the upload is started anew, with the pauses below; the empty session on the server expires.

A lost connection is continued by itself: after 1, 2, 4, 8, 15, 30, 30 and then every 60 seconds, twelve times without progress, or at once when the device is online or the page is visible again. The server is asked first how much has arrived. After that the queue waits for **Resume upload**. The screen is kept on while a transfer runs, where the browser allows it. If the answer to the only request of a small file is lost, the new file in the folder is identified by its name, size and content.

The sign-in is renewed before a request that would use an expired token. An outage does not end the session; only the provider does.

Downloads over 32 MiB also continue where they stopped, if the server gives a strong version, and are compared with the server's checksum before they are saved. They can be cancelled. The browser keeps the content until it is saved. Reading pauses every 30 milliseconds, so that buttons and the renewal of the sign-in keep working.

One case still ends the session: the provider issues each renewal token once. If the connection breaks after it did so and before the answer arrives, the next renewal is refused.

Up to 2,000 files and folders can be chosen or dropped at once. They are sent one after another, and each takes the complete path above: a fresh listing, a create-only write and a readback. A file that is refused does not stop the others. A pause, or an interruption that lasts too long, holds the queue until it is resumed or cancelled, and an unknown result holds it until the folder was checked; that file is not sent again. The folder stays locked while files are waiting. The list shows the result of every file. The queue exists only while the page is open.

A folder can be chosen or dropped as well. Its folders are created when their first file is due. A folder that already exists is used, so uploading the same folder again adds what is missing and replaces nothing. If the answer to a creation is lost, the folder is looked up before anything else is sent. A folder that cannot be created, for example because a file has its name, fails only the files inside it. Empty folders are created when a folder is dropped; the browser's folder dialog does not report them. A dropped folder that cannot be read completely is not uploaded in part. Folders can be nested 32 levels deep. `.DS_Store`, `Thumbs.db` and `desktop.ini` inside a folder are left out.

The local coordinator/session lifecycle now passes restart-like store reconstruction and competing upload tests, including TUS adapter offset recovery. The rehearsal adds the authenticated path through the proxy and the data gateway.

Exclusive WebDAV initiation now validates actual HTTP framing before contacting the gateway. Conflicting length hints, unknown lengths and legacy Finder rewriting are refused. See [Exclusive upload](EXCLUSIVE-UPLOAD.md) for tested boundaries and remaining qualification.

Exclusive WebDAV creation also requires an unambiguous transfer endpoint, no redirect, and a resource receipt before reporting creation. An uncertain response is not an instruction to retry; independently reconcile the destination first.
