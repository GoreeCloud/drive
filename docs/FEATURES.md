# Features

## Imported source capabilities (not independently verified)
The upstream source includes filesystem-backed storage, file sharing, WebDAV and graph APIs, revisions, search, previews, identity services and audit logging. Their presence does not establish operational readiness in GoreeCloud Drive.

## Independently implemented development candidate
Offline SHA-256 stream digest and verification CLI with bounded reads, failure handling and JSON output; see [Integrity](INTEGRITY.md). Hosted runtime verification is required before admission.

Web and Android local file integrity clients, immutable GC UI source integration, and a read-only content-only migration comparator. See [Clients](CLIENTS.md) and [Replacement qualification](REPLACEMENT.md). These are development capabilities, not complete cloud clients or migration certification.

Authenticated read-only web and Android Graph explorers for development tokens, discovered spaces and nested folder metadata; see [Graph explorer](GRAPH-EXPLORER.md). Synthetic HTTP/browser and JVM transport/unit qualification are distinct from production identity and server integration.

Plain web downloads of up to 2 GiB. Verified web and Android downloads of eligible files (up to 32 MiB on web and 16 MiB on Android), with explicit trusted SHA-256 comparison, identity and length checks, no save on mismatch, and session-scoped save link. See [Graph explorer](GRAPH-EXPLORER.md). Android explicit document-provider saving is implemented; real-server and physical-device qualification remain pending.

## Planned GoreeCloud implementation
Native front-end, resilient synchronization, resumable transfers, conflict resolution, private family spaces, independent backup and recovery, privacy controls, signature storage and integrity capabilities, platform integrations and accessibility. No claim of completion is made for these features.

### Drive Continuity (development)
Session-only web and Android range resume, explicit pause/retry, exact range and strong ETag validation, and mandatory whole-file integrity verification are implemented. See [Continuity](CONTINUITY.md). Durable checkpoints, large streaming transfers and real-server/device qualification remain pending.

### File organization and verified previews (development)
Both first-party clients support folder-scoped filename search, category filters, deterministic sorting, session favorites and literal verified UTF-8 previews (64 KiB maximum). See [Organization](ORGANIZATION.md). These are local views of authorized listings; no persistent favorites, global indexing, rich media viewer or end-to-end encryption is claimed.

### Drive Workspace (development)
The web client implements explicitly enabled loopback-only create-only folder management with current-folder scope, name validation, collision refusal and authenticated readback. See [Workspace](WORKSPACE.md). Uploads, other mutations and Android folder creation remain pending.

### Verified Android destination readback (development)
After explicit document-provider saving, the native client reopens the selected URI and streams its exact expected bytes through SHA-256 before reporting verified success. A missing, unreadable, truncated, extended or altered destination is not a verified save. No automatic deletion or retry; the user can inspect the destination and select another. This is point-in-time provider readback, not proof of atomic publication, physical disk persistence or real-device behavior.

### Conditional server downloads (development)
The downstream WebDAV/data-transfer path now forwards explicit version preconditions and evaluates returned storage metadata before responding; stale If-Match is rejected and stale If-Range does not produce partial content. This is not atomic-snapshot qualification. See [Server consistency](SERVER-CONSISTENCY.md).

### Exclusive upload admission (development)
The downstream backend carries explicit create-only WebDAV upload conditions through CS3 and the coordinator, restricts admission to the separate-blob exclusive-creation path, and refuses occupied placeholders before cleanup registration. See [Exclusive upload](EXCLUSIVE-UPLOAD.md). Real disposable local-driver concurrent creation, rejected-node/blob cleanup, quota refusal and truncated-source rejection have passed. Client upload remains disabled pending full authenticated network/session and configured storage qualification.

### Persisted exclusive upload sessions (development)
Actual coordinator and local disk-store tests cover competing preinitiated uploads, checksum and permission denial, bounded simple upload lengths, and resumable adapter offset recovery after store reconstruction. The common finish path now checks staged byte length before exclusive publication. Full authenticated HTTP lifecycle and client uploads are not qualified.

### Transfer gateway admission (development)
The gateway requires the existing HS256 transfer-token algorithm, audience, expiry and issued-at contract, rejects duplicate token headers, and omits raw rejected tokens from its explicit rejection log. Actual loopback HTTP tests cover request-size refusal and exclusive concurrent upload completion. See [Exclusive upload](EXCLUSIVE-UPLOAD.md); production Identity and full WebDAV/TUS lifecycle remain unqualified.

### HTTP TUS resume qualification (development)
Real loopback TUS HEAD/PATCH tests verify persisted offset recovery after receiver reconstruction, invalid-token refusal, stale-offset and excess-chunk rejection, final resource identity and SHA-256 readback, session cleanup and completed-session replay refusal. Production user authentication and client upload remain unqualified.

### Headless server synchronization (development)

The required headless client begins with a shared offline, read-only
three-way reconciliation planner in the existing Drive CLI. It detects
one-sided changes, divergent edits, deletions requiring review and
ambiguous paths without modifying files or contacting a server. The
daemon and transfer execution remain pending; the subsequent checkpoints
add read-only inventory and durable advisory journal state.
See [Headless sync](HEADLESS-SYNC.md).

### Headless local and remote inventory (development)

Explicit Linux root identity, bounded descriptor-relative SHA-256 scanning,
and authenticated HTTPS Graph/DAV inventory now feed the reconciliation
planner's tuple schema. The remote scanner verifies scope, pagination,
identity and conditional readback and repeats folder enumeration. No
automatic baseline admission, transfer execution or daemon is implemented.
See [Headless sync](HEADLESS-SYNC.md).

### Headless profile journal (development)

A private per-profile SQLite journal binds the local root, remote space and
expected Graph user, admits a one-time matching file baseline, and
transactionally retains bounded advisory reconciliation plans. It can reopen
committed records after restart and refuses uncommitted or inconsistent
state. The actual transfer operation queue, baseline advancement, durable
volume identity, and production service remain pending.
See [Headless sync](HEADLESS-SYNC.md).

### Headless durable operation intents (development)

New schema-two private journals retain bounded create-only operation
intents from a fresh matching advisory plan. Source fingerprint, observed
destination absence, download identity/version and exact plan/profile
binding are retained. Interrupted internal claims require explicit review;
matching content does not establish operation ownership. No transfer
executor or run command is available. See [Headless sync](HEADLESS-SYNC.md).

### Headless create-only download execution (development)

The schema-three journal supports one explicit, disposable HTTPS-loopback
download with an owner-private Linux root, conditional DAV retrieval,
unnamed inode staging, atomic no-replace publication, independent local
SHA-256 readback and a durable historical completion receipt. Uncertain
attempts remain fenced. Upload dispatch, general batches, range resume,
automatic baseline advancement and production execution remain disabled.
See [Headless sync](HEADLESS-SYNC.md).

### Headless create-only upload execution (development)

A schema-four private journal supports a single explicitly confirmed
disposable HTTPS-loopback upload using a bounded verified local snapshot,
exclusive Graph session initiation, strict TUS acknowledgment and scoped
resource identity checks, independent authenticated Graph/DAV readback
and a durable historical upload receipt. Uncertain operations remain
fenced without automatic replay or deletion. Durable transfer resumption,
multi-operation execution, baseline advancement and production deployment
remain pending. See [Headless sync](HEADLESS-SYNC.md).

### Headless ordered synchronization batches (development)

Schema-five journals permit explicit, sequential create-only mixed
transfer batches, verifying earlier receipts before each next dispatch.
A fully verified batch may be explicitly archived with its old/new
baseline, plans and receipts in one transaction; the next cycle uses
the advanced baseline. Four bounded archives are retained without
pruning. Actual continuous synchronization, durable transfer resumption
and production execution remain pending. See [Headless sync](HEADLESS-SYNC.md).

### Headless restart-resumable downloads (development)

Schema-six journals can retain bounded private file ranges with exact
resource/version and plan binding, continue at the last committed range
after reopening, verify the whole-file SHA-256 and publish without
replacement. Receipt and staging cleanup commit atomically. Partial
content is sensitive local state, not encrypted by this implementation.
Explicit disposable execution only; upload resume and production
service qualification remain pending. See [Headless sync](HEADLESS-SYNC.md).

### Headless durable upload acknowledgment evidence (development)

Schema-seven journals track the exclusive initiation, pending chunk
boundary and acknowledged offset without persisting the signed bearer
capability. A durably final-acknowledged interrupted upload can be
confirmed through authenticated independent readback without any remote
mutation. Unacknowledged writes and incomplete sessions remain fenced;
authenticated server session recovery and durable upload continuation
are not implemented. See [Headless sync](HEADLESS-SYNC.md).
