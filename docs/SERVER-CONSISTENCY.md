# Conditional download consistency — downstream development patch

## Root cause

The imported v9.3.0 Reva WebDAV GET handler forwarded Range but not If-Match or If-Range to the data gateway. The latter had a TODO for these conditions. The decomposed storage driver's Download can retry opening a replacement blob and return refreshed metadata when the original blob has disappeared. A condition tested only against the initial metadata therefore cannot reliably guard the returned representation.

## Implemented contract

- Preserve explicit client Range, If-Match and If-Range headers, including repeated values; do not forward browser credentials or unrelated headers through this helper.
- Match the RFC 9110 entity-tag grammar, including quoted commas, wildcard and strong versus weak comparison. Reject malformed or unmatched If-Match with HTTP 412 before returning a body. Check both the initial reader-admission metadata and the metadata returned after opening.
- Only honor Range when If-Range is absent or a single exact strong entity-tag matches the returned metadata. A stale, weak, ambiguous, malformed or date-form If-Range conservatively falls back to a full response; no partial bytes are advertised under a stale requested version. Date-form validators deliberately do not establish version equivalence.
- Preserve existing range and full-response machinery; close readers even on rejected preconditions. Refuse absent metadata or missing GET readers. Set the WebDAV proxy's zero content length for non-success responses before writing the status.
- Add focused vendor package tests to the existing backend CI check. No dependency, runtime configuration, authentication or storage schema change.

## Limits and acceptance

This is an explicit-client-condition fix, not a universal read transaction. The original decomposed driver's ETag derives from file identity plus timestamp (or a temporary ETag), not immutable blob content. The local filesystem driver also has a stat/open gap. Do not infer a globally strong content-version guarantee from the HTTP syntax. Unconditional reads, same-tag changes, storage-driver locking, upstream caching semantics, authorization races, date-form conditional requests and the rest of the original HTTP conditional implementation require separate review. Existing If-None-Match behavior is not generalized by this patch. Multi-range behavior remains the imported implementation. No new server-side cryptography or protocol is introduced.

Both clients send If-Match and If-Range on resumed ranges; an HTTP 412 invalidates the checkpoint. The independent trusted SHA-256 gate in the clients remains mandatory. Durable recovery across app restart is not enabled: production account binding, key management and storage/retention qualification are still required. Synthetic Go handler tests simulate a changed metadata version after opening the reader, matching/stale validators, weak/date validators, unsatisfiable ranges, body refusal and reader closure. Header forwarding has a separate focused regression. These are not a real storage driver, proxy, authenticated runtime or concurrency stress test. Production deployment and migration remain prohibited until independently qualified.

## Rollback

Earlier versions are covered by `TestRevisionChecksums` in the `posix` driver; see [Workspace](WORKSPACE.md#new-versions-and-earlier-ones).

The change is restricted to the named downstream vendor files, tests, CI step and documentation. Revert the reviewed patch through normal source controls if incompatible behavior is found; no storage migration is involved. Do not use the old server behavior as evidence of version safety.

## Search results that never expired

The search service keeps each answer for one second. Upstream, every request for the same answer started that second again, so a page that asked more often than once a second got the first answer for as long as it kept asking, without files added in between. The answer now expires one second after it was made, however often it is asked for. A test in `services/search/pkg/service/grpc/v0` covers this.
