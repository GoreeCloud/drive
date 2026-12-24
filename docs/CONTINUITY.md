# Drive Continuity — session-only web and Android transfer foundation

The Android parts of this page describe the development client that the present
[Android app](ANDROID.md) replaced on December 24, 2026.

Both development explorers offer a separate resume-capable download action for eligible nonempty files up to 32 MiB on web and 16 MiB on Android. Existing verified full-file downloads remain available, including empty files. The user selects a discovered file and supplies an independently trusted SHA-256 fingerprint. No production credentials are intended for this workflow.

## Transfer contract

- Fixed same-origin web or explicitly selected HTTPS Android authenticated WebDAV GET on the selected full resource ID, with sequential single byte ranges of at most 1 MiB.
- Require HTTP 206, exact OC-FileId, exact Content-Range start/end/total, exact body length, matching declared length when present, and an explicitly strong quoted ETag. Send both If-Range and If-Match on subsequent requests. Reject unsupported encoded ranges and full responses to range requests.
- Commit an offset only when an entire range has been read and validated. Transport interruption, pause, or an explicitly retryable HTTP response retains completed ranges, discards the incomplete range and waits for user-initiated retry. No automatic retry loop or background transfer.
- A changed or invalid ETag, wrong identity/range, invalid response, denied access or expired session discards the checkpoint. A complete transfer is checked against the independently trusted SHA-256 fingerprint before enabling the explicit inert Blob save link on web or native document-picker save and destination readback on Android.
- Only one active transfer and one bounded in-memory checkpoint per Graph session. Checkpoints are bound to the exact space, item, expected digest and size. Changing the selection or fingerprint, navigation, clear, ordinary full download, page exit or disconnect invalidates the checkpoint. No IndexedDB, persistent credential or temporary file is used. Android clears its checkpoint buffer on teardown; range buffers and provider copies may remain transiently in memory. Memory clearing is best effort, not cryptographic erasure.
- Browser fetch redirects are refused; opaque network errors cannot always distinguish network interruption from redirect refusal. A retry remains constrained to the same authenticated path and independently trusted digest.

## Consistency limits and qualification

The original imported Reva WebDAV handler forwarded Range but omitted If-Range and If-Match. A GoreeCloud development patch now forwards explicit client conditions, refuses unmatched If-Match with 412 and falls back to a full response for a nonmatching If-Range. It evaluates the returned storage metadata again before emitting any content, including when the decomposed driver reopens a replacement blob. See [Server consistency](SERVER-CONSISTENCY.md). The upstream ETag is still derived from identity and timestamp, not necessarily immutable blob content; a matching ETag does not prove an atomic server snapshot. Full-file SHA-256 verification is mandatory; a mixed or corrupted transfer must not be published even if ETags remain unchanged. Actual upstream ETag format, seekable reader support, authorization, range response headers and proxy behavior require isolated real-server qualification. Strict ETag admission may refuse some deployments; the full verified download remains an explicit alternative.

This foundation does not survive page reload, browser termination or application restart. It is not yet large-file streaming, a durable transfer journal, an offline sync engine or an upload implementation. Android also retains its existing full verified download workflow. Its native Kotlin checkpoint uses the existing platform HTTPS GET transport model with certificate and hostname validation, no redirects or proxy, 10-second connect/read timeouts, and a 30-second elapsed-time check between blocking operations per range. Pause is cooperative between network reads; a blocked read or DNS operation may take longer. Coroutine cancellation discards the checkpoint rather than preserving it. Explicit pause preserves completed ranges. The UI renders progress on the main coroutine scope and fences late results by session and operation. A durable multi-platform transfer design must address private storage, atomic checkpointing, identity/permission revalidation, storage limits, safe recovery and server consistency before being qualified.

## Verification

Node tests exercise interruption, exact retry offset, pause, final-verification retry, changed/weak ETags, bad ranges, corrupt bytes, wrong resource identity, stale scope, checkpoint cleanup and concurrent-operation refusal. The Chromium interaction fixture simulates a 503 during the second range and checks that retry requests exactly the same range with the prior ETag before enabling the save link. Test fixtures contain synthetic bytes only; no live files or production accounts are used.

Android JVM transport fixtures cover exact range and token routing, interruption and retry, pause at the first and final committed chunk, stale ETags, malformed ranges, corrupt content, status mapping, scope, checkpoint discard, concurrent requests, cancellation and bounded reads. Actual Android network, UI and provider behavior remains unqualified. No additional runtime dependency or permission is required.

The server-side exclusive upload path now also has real loopback HTTP TUS offset recovery evidence after receiver reconstruction, including stale-offset and excess-chunk rejection. This is distinct from client-side durable download checkpoints, which remain pending. See [Exclusive upload](EXCLUSIVE-UPLOAD.md).
