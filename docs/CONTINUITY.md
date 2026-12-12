# Drive Continuity — session-only web transfer foundation

The development web explorer now offers a separate resume-capable download action for eligible nonempty files up to 32 MiB. Existing verified full-file downloads remain available, including empty files. The user selects a discovered file and supplies an independently trusted SHA-256 fingerprint. No production credentials are intended for this workflow.

## Transfer contract

- Fixed same-origin authenticated WebDAV GET on the selected full resource ID, with sequential single byte ranges of at most 1 MiB.
- Require HTTP 206, exact OC-FileId, exact Content-Range start/end/total, exact body length, matching declared length when present, and an explicitly strong quoted ETag. Send If-Range on subsequent requests. Reject unsupported encoded ranges and full responses to range requests.
- Commit an offset only when an entire range has been read and validated. Transport interruption, pause, or an explicitly retryable HTTP response retains completed ranges, discards the incomplete range and waits for user-initiated retry. No automatic retry loop or background transfer.
- A changed or invalid ETag, wrong identity/range, invalid response, denied access or expired session discards the checkpoint. A complete transfer is checked against the independently trusted SHA-256 fingerprint before enabling the explicit inert Blob save link.
- Only one active transfer and one bounded in-memory checkpoint per Graph session. Checkpoints are bound to the exact space, item, expected digest and size. Changing the selection or fingerprint, navigation, clear, ordinary full download, page exit or disconnect invalidates the checkpoint. No IndexedDB, persistent credential or temporary file is used. Memory clearing is best effort, not cryptographic erasure.
- Browser fetch redirects are refused; opaque network errors cannot always distinguish network interruption from redirect refusal. A retry remains constrained to the same authenticated path and independently trusted digest.

## Consistency limits and qualification

The imported Reva WebDAV handler forwards Range and returns metadata headers from the data gateway. The data gateway source explicitly leaves If-Range and If-Match preconditions unfinished. Consequently, a matching ETag does not prove an atomic server snapshot. Full-file SHA-256 verification is mandatory; a mixed or corrupted transfer must not be published even if ETags remain unchanged. Actual upstream ETag format, seekable reader support, authorization, range response headers and proxy behavior require isolated real-server qualification. Strict ETag admission may refuse some deployments; the full verified download remains an explicit alternative.

This foundation does not survive page reload, browser termination or application restart. It is not yet large-file streaming, a durable transfer journal, an offline sync engine or an upload implementation. Android retains its existing full verified download workflow. A durable multi-platform transfer design must address private storage, atomic checkpointing, identity/permission revalidation, storage limits, safe recovery and server consistency before being qualified.

## Verification

Node tests exercise interruption, exact retry offset, pause, final-verification retry, changed/weak ETags, bad ranges, corrupt bytes, wrong resource identity, stale scope, checkpoint cleanup and concurrent-operation refusal. The Chromium interaction fixture simulates a 503 during the second range and checks that retry requests exactly the same range with the prior ETag before enabling the save link. Test fixtures contain synthetic bytes only; no live files or production accounts are used.
