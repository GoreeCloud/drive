# First-party file organization and verified previews

The Android parts of this page describe the development client that the present
[Android app](ANDROID.md) replaced on December 24, 2026.

Implemented in the independent dependency-free web explorer and native Kotlin/Jetpack Compose explorer, using the existing verified GoreeCloud UI source. No Dropbox, Google, Proton, remote index, external viewer, new runtime dependency or new permission is required.

## Organization

The current authorized folder (or space list) can be narrowed by a case-insensitive, Unicode NFC-normalized multiword filename query, file category and session favorites. Categories are folders/spaces, documents, images, audio/video, archives and other. Two additional filters select known zero-byte files or files with unknown/invalid size, excluding folders, spaces and unsupported records. Extension classification is a convenience heuristic, never a MIME, trust or authorization decision. Sorting supports name ascending, name descending, largest known direct file size first and smallest known direct file size first, with folders/spaces grouped first, unknown or invalid sizes after known sizes; folder aggregate sizes do not determine order, and resource IDs as deterministic tie-breakers. Search is bounded to 256 input code units and operates only on the current server-authorized listing (at most 5,000 entries).

On Android, favorites are local session annotations keyed by space and item ID. The web client keeps stars on the server since December 22, 2026; see [Web interface](WEB-INTERFACE.md). They survive folder navigation within that session but never admit an item that is absent from the current authorized listing. No favorite inventory of inaccessible files, global index, cross-device sync or persisted stars is claimed. The 5,000-favorite limit is enforced; disconnect, session replacement and application exit clear the in-memory state. Changing folders resets filters. Neither search terms nor favorite operations are sent to any service. Rendering uses text content or native Compose Text, never HTML interpolation.

The web client has more ways to sort, groups, an order for each folder, and colors and signs that the server keeps; see [Web interface](WEB-INTERFACE.md#sort-and-filter). The paragraphs above describe its filters and the Android app.

## Current listing summary (web and Android)

The visible listing reports direct folder, file and unsupported-item counts, exact known file bytes, the number of known zero-byte files and the number of files with unknown sizes. The zero-byte count never includes unknown-size files or directories. Space lists report visible spaces. File sizes are summed with integer precision even when the aggregate exceeds the JavaScript safe-integer limit; folder sizes are never counted as recursive usage or storage quota. Filtering updates the summary from the same visible records. Empty folders and filters with no matches are distinguished. Clear filters resets the query, type, sort and favorites-only filter without removing session favorites; keyboard focus returns to the search field. Loading, failed listing and disconnect clear prior summary text, and filters remain disabled until a complete listing is available. No additional request, storage, privilege or new runtime dependency is introduced. Android now implements the same direct-listing summary with BigInteger totals and distinct empty/filter states; filters remain unavailable until a listing succeeds and after upload invalidates the listing. Clear filters preserves favorites and nested results. Device interaction remains unqualified.

## Breadcrumb navigation (web)

The folder path exposes the discovered space and ancestor folders as native buttons within a labeled navigation region. The current location is non-actionable and identified with aria-current. Activating an ancestor truncates the existing session stack and requests a fresh listing through the same Graph admission and authorization checks as Back. Spaces returns to fresh space discovery. No path or URL is accepted from user input, stored or shared. Names are literal text, with direction isolation and wrapping. Loading and pending uploads disable all path actions; detached controls cannot navigate; disconnect clears the trail. The heading and trail identify the requested location immediately, even if enumeration fails; a failed listing never displays previous rows or grants new transfer admission. Search-result navigation also rejects repetition of an existing ancestor, complementing the existing subtree cycle checks and 64-level stack bound. No new backend request type, dependency or privilege. Android now exposes the same admitted ancestor path through native Compose buttons in a horizontally scrollable row, labels the current folder explicitly, rejects stale callback state and validates root, uniqueness and depth before loading. Android device interaction and accessibility remain outstanding.

## Nested folder search (web and Android)

An explicit search action performs a sequential breadth-first walk of the
currently opened, supported storage/space folder identity. A normalized
case-insensitive NFC substring matches names (not file contents). The
search term is not sent to the server; only the existing authenticated
Graph children GET requests to the connected origin are used. Up to 32 folder
listings, 5,000 inspected items, 100 matches, 15 levels below the starting
folder and a 30-second search deadline are permitted. The existing per-response limits also apply. Both clients assemble
supported Drive folder pages before scanning each listing. At a count/depth limit the interface
explicitly labels results partial; an incomplete, invalid, unsupported continuation,
denied or timed-out response does not produce a misleading complete
result. A cancellation discards the result without closing a healthy
session. Remote/unsupported facets are never traversed; unsupported or
cross-space IDs, cycles and repeated identities refuse the search.

Each result shows its literal name and containing folder path. The
containing-folder action performs a fresh authorized Graph listing;
search itself does not admit file downloads or mutation in nested
folders. The normal back stack is preserved. Search results and query
are memory-only and cleared on navigation, refresh, mutation attempt,
disconnect and page exit. The traversal is not an atomic snapshot or
global ACL-aware search index; concurrent moves or permission changes
can alter later results. No content indexing, persistence, new dependency,
new privilege or production mutation is introduced. Android retains its
independent current-folder filter and adds the same explicit subtree action
in Compose. Android cancellation is cooperative
and can wait for a bounded active network read; it does not close a
healthy session. Navigation opens the containing folder with a fresh
listing. Search never admits nested file transfers. Unit tests cover bounds,
scope,
identity, denial, cancellation and disconnect; the mobile-width Chromium
fixture searches two levels deep, opens the containing folder and checks
the back path and result clearing. Android JVM tests exercise the bounded
walk and actual GraphSession admission with synthetic responses; device
interaction is a separate qualification gate.

## Verified plain-text previews

After an eligible download has passed independently trusted SHA-256 verification, a separate preview action can display up to 64 KiB of valid UTF-8 as literal text. Invalid encodings, unsafe control characters and bidi override/isolate characters are refused. There is no execution of HTML, Markdown or scripts, no embedded browser or third-party previewer, and no further network request. This is not a PDF, office, image, audio or video previewer. The existing save option remains available, independent of text preview support. The preview is discarded on selection, fingerprint change, new download, navigation or session teardown. In-memory processing is not a guarantee of cryptographic erasure.

## Competitive references and roadmap context

- Dropbox file search, filters, sorting and private starred items: https://help.dropbox.com/view-edit/search ; https://help.dropbox.com/organize/sort-files ; https://help.dropbox.com/organize/star-doc-file-folder
- Google Drive search and type filtering: https://support.google.com/drive/answer/2375114
- Proton Drive native previews and privacy model: https://proton.me/support/drive-previewable-file-types ; https://proton.me/drive/privacy-policy

The above references motivate product capabilities, not copied implementation or a claim of feature parity. Proton's end-to-end encryption and authenticated signatures require a separately reviewed key lifecycle, file and metadata encryption, recovery and sharing design using qualified existing libraries. SHA-256 verification is not end-to-end encryption or a digital signature. Future server search, durable favorites, selective offline sync, versions/trash, upload, sharing, password/expiry controls and encrypted storage remain unqualified. Implement them against the existing storage and authorization contracts rather than inventing a separate security protocol.

## Evidence

Focused web and JVM tests cover normalization, filters, ordering, scope, bounded favorites, UTF-8 and control-character refusal, and preview size limits. The local Chromium fixture exercises filtering, sorting, starring, and actual verified-text rendering, together with the existing browsing and transfer regression suite. Android runtime interaction, real Graph/DAV integration, comprehensive accessibility and screen-size qualification remain outstanding.
