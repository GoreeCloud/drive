# Drive organization, advanced search, secure sharing and collaboration

Founder requirements, December 14, 2026. Engineering acceptance design; not a release or production deployment. Canonical task authority remains OpenCloud Task Projects.

## Folder colors
Exactly 16 choices: red, coral, orange, amber, yellow, lime, green, mint, teal, cyan, sky, blue, indigo, purple, pink and slate, plus reset to default (not a seventeenth color). Accessible names, keyboard operation, contrast and non-color indication are required. The first web development implementation uses session-only personal annotations keyed by space and folder identity, limited to 5,000; navigation retains choices and disconnect clears them. No server metadata is changed. Qualify Android and other native clients, durable personal metadata, account/profile isolation, rename/move behavior and opt-in preference synchronization. A personal color must never modify authorization, shared folder identity or another person's preferences.

## Advanced search
Existing current-folder filters and bounded nested filename search are development foundations. Require global and scoped filename, extension/type, path, size, date, owner, tags, colors, favorites, shared status and content search where authorized. Support exact phrases, exclusion, combinations, sorting, pagination, cancellable queries, explicit partial results, saved searches and opt-in indexing of supported text, documents and OCR where qualified. Keep indexing local/self-hosted; enforce access at indexing, query, result, preview and retrieval time. Revocation must invalidate results, snippets and caches; no disclosure of inaccessible names, metadata or counts. Do not send private queries or documents to external AI by default. Content indexing requires resource limits, lifecycle/recovery, document parser isolation and privacy qualification. Existing search services are not proof of this integration.

## Secure sharing
Require files, folders and documents to support explicit recipient invitations and optional deliberately created links; private by default. Use existing backend share and permission contracts with GoreeCloud Identity; qualify owner, viewer, editor and other narrowly scoped roles, inherited permissions, groups, expiration, revocation, password-protected links where appropriate, access review and audit, safe previews, and download controls where enforceable. Anonymous sharing off by default. No automatic public links or silent permission expansion. Test non-owner denial, scope, revocation, nested inheritance, link lifecycle, protected metadata, and concurrent permission changes. Link restrictions cannot prevent all copying by an authorized recipient. Encryption in transit and at rest, and any optional end-to-end mode, require qualified key and recovery lifecycle; no custom cryptography.

## Collaboration
Require shared workspaces and folder membership, file versions and recovery, comments, mentions, activity, notifications, explicit role management and concurrent editing without silent loss. Integrate qualified document editors for supported types, including GoreeMark subject to its Candidate gate; real-time co-editing only with a verified editor and concurrency contract. Unsupported types use explicit version/check-out or conflict-preserving workflows; do not claim universal simultaneous editing. Separate presence from access; minimize activity data and retain privacy controls. Test simultaneous edits, offline conflicts, role changes, revoked sessions, version restore, notification scope and audit consistency. Preserve existing collaboration engine until a qualified replacement exists.

## Integration and acceptance
Use native GoreeCloud UI with accessibility, Mesh for applicable private connectivity, Identity for permission scope, Open Sync for eligible opt-in personal preferences, Wardveil for security qualification and GoreeShield for privacy. All six dispositions require verification before release eligibility. No production sharing, indexing, collaboration or identity changes at this checkpoint. Reuse imported Graph, DAV, sharing, search and collaboration capabilities after exact-scope behavior review; do not create a second storage or permissions authority.

## Development checkpoint: Android color parity and current-folder query syntax

Both first-party clients now provide the same named 16-color session palette plus default reset. Android uses a swatch and accessible text menu, web a colored folder symbol and a dialog with named colors. No permanent or shared metadata is written. Both current-folder searches accept quoted contiguous phrases and leading-minus exclusions, including excluded phrases, with existing category, size and favorite filters. Malformed quoted terms return no matches. This is filename matching on the already retrieved authorized listing, not full-text, global, saved or indexed search. Nested search retains its existing bounded filename semantics. Android device interaction and production integration remain to be qualified.

### Retained backend contract inspection

Source inspection found the Graph invitation, list/get/update/delete permission,
link creation/password handlers in services/graph/pkg/service/v0/api_driveitem_permissions*.go,
and the existing beta search-query handler in searchquery.go. The retained
services/collaboration/README.md describes WOPI-based integration with an
external editor and required gateway/app-registry services. These are implementation
entry points only; no production permissions, index or external editor was
configured or tested. The reduced no-office build does not contain the
collaboration engine. Preserve the standard profile and qualify the appropriate
engine and first-party client integration before claiming collaborative editing.

### Current-folder metadata query checkpoint

Both clients now recognize unquoted color:purple (any of the sixteen palette names), color:default, and ext:pdf (exact final extension, ASCII letters/digits, 1–16 characters). Negation is supported within the corresponding folder or file category. Quoted qualifiers remain literal name phrases. Invalid recognized qualifiers return no matches. Colors are session-local, scoped to the currently admitted space and folder; extensions are filename metadata, not MIME/content validation. Changing a matching color refreshes visible results. Existing filters combine with these terms. No additional backend query or indexing occurs.

### Exact size range and persistence admission

Current-folder queries now accept inclusive minbytes: and maxbytes: decimal byte bounds, alone or together with names and existing qualifiers. Both clients use the same exact integer query range 0 through 9007199254740991; unknown sizes, folders and sizes outside that common range never satisfy size predicates, including negated predicates. No recursive size calculation or new backend request.

Durable personal metadata is gated on verified Identity account binding (issuer and immutable account identity), opt-in persistence, account-switch isolation, explicit removal, authorized-resource revalidation, and qualified Open Sync integration. The current development bearer-token sessions do not supply that qualification; neither token strings nor manually entered account names are acceptable persistence keys. Sharing and collaboration must use server-enforced permissions and verified Identity; no live invitation, link creation, role mutation or external editor setup has been performed.
