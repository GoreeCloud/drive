# GoreeCloud Drive — headless server sync client

**Requirement:** Founder-directed, December 13, 2026 CST. Deliver a first-party
headless server synchronization client as a required Drive component, not an
optional GUI extension. This document is repository engineering evidence and
design direction, not the canonical project dossier or task authority.

## Architecture

Use a shared Go reconciliation and transfer core for the headless Linux client
and the future native desktop client. Reuse the authenticated Graph, DAV and
TUS contracts, not server filesystem internals or a second storage authority.
Integrate commands in the existing Drive executable; qualify UCLI discovery
and Server Tools provisioning rather than creating a competing tool platform.
The production service lifecycle is proposed as a least-privilege systemd
service with explicit profile enrollment and an operator-controlled local
management surface. No GUI or desktop session should be required.

The founder's December 14, 2026 task-management transition supersedes the
former Plane work-item references. Current tasks belong to the OpenCloud
GoreeCloud/Task Projects tree; GCD-001 tracks reduced backend qualification.
Resumable transfer, reconciliation, conflict/Guardian, headless/desktop
clients, MIPS and release qualification remain engineering workstreams.
Do not reconstruct the former backlog. No task closure, fleet enrollment
or new deployment is implied.

## First checkpoint: offline reconciliation

The existing Drive binary provides:

    goreecloud-drive sync --help
    goreecloud-drive sync plan < synthetic-manifests.json

The input is one UTF-8 JSON object with exactly these four fields. Each
snapshot is an array of [relative file path, lowercase SHA-256, byte count].
All three arrays are mandatory, including an explicitly empty baseline for
initial comparison. The following example contains synthetic metadata only:

    {
      "schema": 1,
      "baseline": [],
      "local": [["example.txt", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", 3]],
      "remote": []
    }

Output:

    {"schema":1,"mode":"dry-run-only","decisions":[{"path":"example.txt","action":"upload-create","review_required":false}],"review_count":0}

The result is a classification of provided metadata, never an executable
mutation plan or an authorization receipt. Every path is sorted deterministically.
The planner itself performs no network calls, file-tree scanning or
credential handling. The separate read-only inventory commands are described
below. At that first checkpoint there was no profile or journal persistence.
No daemon activation or apply command exists. JSON success
means the classification finished, not that synchronization occurred. A
review-required decision is returned in successful plan JSON. Invalid,
incomplete-schema, ambiguous or oversized input produces nonzero exit and no
success JSON. The CLI cannot prove the supplied snapshots are complete,
independently hashed, authentic, from the same enrolled scope, or current.
The operator must supply comparable complete snapshots; omission in a
snapshot must never be used as sufficient authorization for deletion.
Only file content identity (digest plus size) is compared, not directories,
renames, permissions, xattrs, ACLs, timestamps or stable remote resource IDs.

| Comparison | Decision |
| --- | --- |
| Neither changed | unchanged |
| Both agree on a new/changed file | converged |
| New file on one side only | upload-create / download-create |
| One side edited an agreed file | upload-update-review / download-update-review |
| One side removed an agreed file | local-deletion-review / remote-deletion-review |
| Both removed an agreed file | both-absent-review |
| Different edits, independent same-name creations, or edit versus deletion | conflict |

Limits: 8 MiB total manifest input, 10,000 files per snapshot, 1 TiB size
metadata per file, 64 path segments, 4,096 UTF-8 path bytes, 255 bytes per
segment, 50,000 unique prefixes and 16 MiB of accumulated prefix/key bytes.
The reader checks cancellation between reads; a blocked caller-owned reader
needs external interruption. Noncanonical paths, invalid UTF-8, reserved
device names, path traversal, duplicates, Unicode case-folded collisions,
inconsistent directory casing and file/directory transitions are refused.
Case-only renames require a future identity-aware reconciliation design.
Input and output may contain private filenames; use private files and
authorized terminals, never public logs. SHA-256 is not authentication
or proof of provenance.

## Required capability matrix

The capability matrix describes the required final client; except for the
explicit development checkpoints, its rows describe planned capabilities and
acceptance requirements, not implemented features. The names below are
proposed engineering labels, not new product authorities.

| Class | Capability | Required verification |
| --- | --- | --- |
| Signature | Drive Continuity: durable transfer and operation journal, explicit pause/resume, restart/reconnect and lost-ack recovery | Fault injection, power/process interruption and digest-matched recovery |
| Signature | Drive Resolve: three-way reconciliation, identity-aware rename tracking, concurrent edit preservation and explicit conflict resolution | Simultaneous edits, case collisions, rename/delete conflicts, no lost bytes |
| Signature | Drive Guardian: quarantine suspicious bulk changes/deletions and enforce deletion budgets | Simulated ransomware-like changes, false positives, no irreversible action without approval |
| Signature | Verified sync: independent local and remote readback, resource identity, checksums and reconciliation | Corruption, truncation, stale versions, permissions and uncertain outcomes |
| Advanced | Two-way, upload-only, download-only and separately approved mirror policies; selective sync and exclude rules | Directional authorization and no accidental propagation across profiles |
| Advanced | Multiple independent accounts, servers, profiles and roots; mount identity and shared-storage-first placement | Cross-profile isolation, absent/remounted volume refusal, disk-space and quota handling |
| Advanced | SQLite-backed durable operation journal, versioned checkpoints, transactional migration, rollback and recovery export | Crash/restart, duplicate receipt, database corruption, disk-full, retention and restored-state tests |
| Advanced | File watchers with overflow recovery and bounded periodic complete scans; change cursors when qualified | Dropped events, rename races, missed changes, unmount and reconnect |
| Advanced | Bounded parallel transfer scheduler, bandwidth and concurrency limits, priority, backpressure and offline retries | Large files, fairness, timeout, load and interrupted transfer tests |
| Advanced | Safe local atomic publication with no symlink traversal; conditional remote updates and explicit tombstones | Competing writers, link/race tests, denial, crash durability and backup/restore |
| Advanced | Selective roots, portable paths, Unicode/case policies, hardlink/symlink and metadata policy | Cross-filesystem and cross-platform tests; unsupported metadata explicitly reported |
| Advanced | Native headless service, help/version/status/health, profile inspection, plan, run-once, pause/resume, conflict and repair operations | Noninteractive clean install, unprivileged lifecycle, stable JSON and exit codes, no automatic activation |
| Intelligent | Adaptive backoff, load-aware scheduling, health monitoring, anomaly signals and predictive disk/quota checks | Deterministic resource bounds, explainable decisions, offline operation |
| AI | Opt-in local-first conflict explanation, duplicate suggestions and anomaly triage through approved GoreeCloud AI contracts | Privacy/consent, adversarial content, no automatic deletion or credential exposure, non-AI essential operation |
| Advanced | Mesh-managed orchestration, authorized API/MCP/SSH/webhook adapters, structured redacted events | Scoped authentication, independent calls, replay protection, no public listener by default |

A sync client is not a backup. Retention, independent backups and verified
restoration must precede any approved automatic deletion policy. Default
operations must preserve concurrent content and fail closed on missing
roots, incomplete scans, ambiguous identities, uncertain commits, invalid
credentials or unavailable authorization. Local and remote authority must
be explicitly configured; no private infrastructure endpoint or fallback
credentials may ship. No secrets in CLI arguments, logs or state snapshots.
Prefer qualified OS credential mechanisms and short-lived scoped identity
tokens; never persist bearer capabilities in plaintext. Do not reinvent
cryptography or file transfer protocols.

## MIPS disposition (not qualification)

| System | Applicability and gap |
| --- | --- |
| GoreeCloud UI | Shared status semantics, CLI output and future desktop/management UI; graphical surface not necessary for a headless daemon. Qualification pending. |
| Mesh | Scoped discovery, enrollment and orchestration. Pending. |
| Identity | Authentication, authorization, revocation and per-profile scope. Pending. |
| Open Sync | Eligible consent-scoped application preferences only, not file transfer, secrets or authoritative operation journals. Pending applicability/conformance review. |
| Wardveil | Security scanning, hardening, anomaly response and audit; pending. |
| GoreeShield | Privacy, minimization, local data boundaries and opt-in AI/telemetry; pending. |

Full MIPS and release qualification remain blocked. No host installation,
background automation, production credentials or live sync is authorized by
this checkpoint.

## Delivery sequence

1. Offline planner and CLI (this development checkpoint).
2. Root-bound inventory, authenticated remote enumeration, stable identities
   and snapshot completeness; verify safe symlink/mount handling.
3. Durable SQLite state, single-writer locking and restart reconciliation.
4. Qualified streaming transfer executor with preconditions, safe publication
   and independent readback. Qualify Android transport separately.
5. Controlled scheduling, watch/rescan, selective profiles and explicit
   conflict/Guardian policies.
6. Native service packaging, UCLI/Server Tools/Mesh integration and sandboxed
   runtime/recovery acceptance on supported Linux targets; only then seek
   installation, activation and production approvals.

Rollback for the current checkpoint is a reviewed source revert; no data
migration or daemon is introduced. Future state migrations require their own
backup, downgrade and recovery evidence.

## Verification

The five focused reconciliation tests passed 20 repetitions with Go's race
detector, including classification, deterministic ordering, invalid and
incomplete schema, ambiguous paths, cancellation, bounded reads and prefix
expansion. Focused Go vet and existing integrity package tests passed. The
backend CI workflow now also runs the planner race tests and compiled CLI
positive/negative smoke checks. The preceding Android checkpoint
71a2d977 passed all three hosted checks (run 49034270979).

## Second checkpoint: local and remote inventory — December 13, 2026

Three additional CLI commands produce read-only inventory evidence:

    goreecloud-drive sync root-info --root /absolute/disposable/root
    goreecloud-drive sync inventory-local --root /absolute/disposable/root --root-identity PREVIOUSLY_VERIFIED_ID --max-bytes 1048576
    goreecloud-drive sync inventory-remote --origin https://drive.example.invalid --space 'storage$space' --root-id 'storage$space!root' --max-bytes 1048576

The remote command consumes exactly one bounded development bearer token from
private stdin (optional final LF), not an argument, environment fallback,
interactive echo or saved profile. Supply it through an operator-controlled
private credential channel; never paste it into a shell command or public
log. The example origin and IDs are placeholders, not a configured service.
No server is contacted without an explicit valid HTTPS origin and scope.
The client uses the platform trust store, TLS 1.2 or newer, no HTTP proxy or
cookie jar, no redirects, and identity content encoding. Credential renewal,
Identity enrollment and secure unattended credential retrieval remain
unqualified. No real credentials were used in development.

The Linux scanner requires a canonical absolute non-root directory,
previously inspected root identity, Linux openat2, procfs descriptor
reopening and statx unique mount IDs (supported kernel required, no insecure
fallback). It pins inodes before reading, rejects links (including multiply
linked files), FIFOs, devices, sockets, unsafe names, case-folded collisions
including empty directories, and nested mount crossings. It compares inode,
mount, device, mode, link count, size, mtime and ctime across reads; a final
descriptor-relative metadata pass and root reopening check observed
changes. No file contents are emitted. Reads can update filesystem access
times. The scan requires a stable, authorized root; it is not an adversarial
concurrent-rename security proof or a filesystem snapshot. Mount identity is
runtime-specific and must be re-enrolled after a mount/boot change; this is
not the persistent volume identifier required by the eventual journal.
Non-Linux local inventory fails closed.

The remote scanner first verifies the selected scoped folder ID and strong
ETag through Graph. It enumerates the bounded query-relative pagination
contract, checks ordered unique resource IDs, stable continuation offsets
and digests, portable names, supported file/folder facets and same-space
scope. Each file is read from the fixed DAV resource-ID path with If-Match.
The response must be HTTP 200 with exact resource ID, strong ETag and
Content-Length, no Content-Range, and the exact streamed byte count.
SHA-256 is calculated independently over those received bytes. Every folder
listing and the root record are fetched again; observed metadata changes
invalidate the entire inventory. No supplied remote download URL is used.
Server-side ETags are not guaranteed content hashes, so even a matching
version and repeated listing do not establish an atomic snapshot. A
restricted principal may see only its authorized view; absent items do not
authorize deletions. The client requires a compatible paginated backend;
legacy or unfamiliar responses fail closed.

Output is one JSON object with schema 1, a read-only mode, explicit
root_identity, entries (sorted [path, sha256, size] tuples), total bytes and
directory count. Remote output additionally contains sorted resource
metadata (path, id, etag, folder and size). This is observed inventory
evidence, not an authorization or signed baseline. Local empty directories
are counted but not represented as planner entries. Preserve private output
and bind it to the authorized profile; the existing plan command accepts
the entries arrays only after an operator explicitly supplies matching
baseline/local/remote scope. There is no automatic baseline admission or
transfer executor. On any detected incomplete scan, malformed response,
permission failure, scope mismatch or exceeded budget, no successful
inventory is returned.

Limits: 1 GiB total content (operator may lower it), 10,000 items including
directories per tree, existing portable path/depth limits, 8 MiB serialized
inventory, 4 MiB combined path/key bytes, 60-second local and 120-second
remote cooperative scan budgets, 15 seconds per HTTP request, at most 32
pages and 5,000 entries per remote folder, 200 entries per page, 4 MiB
response and 32 MiB aggregate remote metadata budgets including rechecks.
Local blocked filesystem operations and caller-owned stdin reads can need
external interruption. These development limits are not large-tree or
large-file performance qualification.

Verification uses disposable Linux filesystem fixtures and synthetic HTTPS
Graph/DAV servers with test-only trusted transports. The production
transport refuses the untrusted fixture certificate. Tests cover root
identity replacement, unsafe entries, directory aliases, byte limits,
pagination, duplicate JSON keys, cross-space IDs, malicious continuation
URLs, redirects, missing/changed metadata, wrong response IDs/ETags,
unexpected ranges, encoded and oversized content, denied and stale
requests, and no successful partial result. Actual nested mount creation,
adversarial concurrent rename, real deployed Identity, real proxy/backend
interop, persistent volume enrollment and crash recovery remain
unqualified. Hosted CI includes compiled CLI smoke tests for explicit
local inventory, wrong root and insecure remote origin refusal.

Local verification: all 11 top-level sync tests (six added at this
checkpoint, including their negative subtests) passed 20 repetitions
with the Go race detector. Focused vet and existing integrity tests
passed. The initial test process exposed a Go regexp repetition-count
limit; the token bound is now enforced explicitly outside the regexp.
No safeguards or tests were relaxed. The preceding exact revision
a7e0a7a5 passed all three hosted jobs including compiled CLI smoke
checks. The new full executable build is delegated to hosted CI due
to the development host's observed 95% disk utilization; local
package test success is not compiled command/runtime qualification.

## Third checkpoint: private SQLite profile journal

The headless client now has an explicit Linux/cgo SQLite state candidate.
The package journal handle is intended for serial use by one CLI owner.
It uses the already vendored MIT-licensed Go driver
`github.com/mattn/go-sqlite3 v1.14.49` (bundled SQLite 3.53.4,
as identified by the retained amalgamation header). The dependency is
now direct, with no new version, download or module replacement.
Current independent vulnerability and release qualification remain
outstanding; the existing source/license record is not a security audit.
Without Linux/cgo support, journal commands fail closed rather than
substituting an incompatible state backend.

Example (synthetic paths and identifiers only):

    goreecloud-drive sync journal-init --state-dir /private/disposable/state --profile fixture --root /absolute/disposable/root --root-identity PREVIOUSLY_VERIFIED_ID --origin https://drive.example.invalid --space 'storage$space' --root-id 'storage$space!root' --actor EXPECTED_GRAPH_USER_ID
    goreecloud-drive sync journal-status --state-dir /private/disposable/state
    goreecloud-drive sync journal-baseline --state-dir /private/disposable/state
    goreecloud-drive sync journal-plan --state-dir /private/disposable/state
    goreecloud-drive sync journal-read-plan --state-dir /private/disposable/state

Initialization requires a dedicated, already existing, empty local directory
owned by the effective user with mode 0700, outside the selected sync root.
The root identity must be freshly verified. The profile is immutable and
includes the exact local path/runtime root identity, HTTPS origin, drive
space and remote folder ID, expected authenticated Graph user ID, and content
budget. Journal files are owner-only regular single-link files; unexpected
files, links, insecure permissions and another cooperating open are refused.
Use trusted local storage and trusted directory ancestors, not a network
filesystem, bind alias of a sync root, externally modified database, or an
untrusted imported journal. Do not rename the directory during use. A
directory descriptor flock serializes the cooperating CLI's access.
SQLite uses a private rollback journal (DELETE mode), FULL synchronous
transactions, a bounded database and schema/application identity checks. Retained baseline and all plan
records are revalidated before returning status or allowing another plan.
Opening may perform SQLite rollback recovery. No existing journal may be
overwritten by initialization. If initialization was interrupted and left
an incomplete database, stop and reconcile it rather than blindly retrying.

Baseline admission and planning read one private bounded bearer from stdin,
as for remote inventory. The expected Graph user ID must match authenticated
`/graph/v1.0/me` before and after remote enumeration. Local inventory is
repeated after remote enumeration; observed file changes invalidate the
result. Only freshly matching file path, SHA-256 and length inventories can
admit an initial baseline. A divergent or incomplete inventory is not
implicitly treated as a baseline; no imported JSON, fabricated receipt or
empty baseline is automatically admitted. The single initial baseline cannot
be overwritten or advanced in this checkpoint. Empty-directory names and
other unsupported metadata are not baseline evidence. The inventory pair
does not establish atomic cross-system consistency; all observations must
be refreshed before future transfer admission.

Each successful journal-plan transaction records one new generation of
advisory-only decisions tied to the stored baseline and digests of both
fresh serialized inventories. Prior generations are retained; the latest
plan can be read after reopening, with no server access. Digests detect
accidental data inconsistency, not malicious database modification, nor do
they substitute for the original inventories or authorize an operation.
The journal stores no bearer token, capability URL, file contents or
transfer credentials. It does store sensitive profile and path metadata.
Status exposes counts and the profile ID; plan output includes private
filenames. Do not publish them. Plans contain at most the existing planner
limits and are bounded to eight retained generations; exhaustion refuses
further plans, with no silent pruning or replacement. The database is
bounded to 128 MiB at a 4 KiB page size. No transfer claim, apply operation,
automatic retry, baseline advance, daemon, or transfer queue execution is
introduced. This is durable advisory planning state, not the finished
Continuity operation journal. No automatic migration or deletion is
available. Back up private state while closed using a reviewed recovery
procedure before any future schema migration.

The implementation retains existing read-only standalone inventory and
plan commands. Production credentials, enrollment, persistent volume
identity, atomic snapshots, power-loss/disk-full behavior, database backup
and restoration, dependency security, actual deployment, and MIPS
qualification remain outstanding. Rollback is a reviewed source revert;
do not discard or reinterpret a journal created by a newer schema.

Verification: the Linux/cgo synchronization suite (19 top-level scenario
tests plus the subprocess crash helper) passed ten race-enabled repetitions.
The focused journal CLI admission/reopen test, non-cgo suite including
explicit unsupported-journal refusal, focused Go vet, and existing
integrity package passed. Disposable tests cover account changes,
private state admission, concurrent open refusal, immutable baselines,
transaction refusal/rollback, process interruption and restart, retained
record corruption, capacity exhaustion and unknown schema refusal.
The previous exact inventory revision 0ab16cdf passed all three hosted
checks including compiled CLI smoke tests (run 49100553777). The expanded
workflow now includes the journal and compiled command tests. The full
local server rebuild was omitted because the development host was at
96% disk utilization; full executable qualification is delegated to CI.

## Fourth checkpoint: durable create-only operation intents

New journals use SQLite schema version 2. Existing version-one journals
remain available for the prior baseline, status and advisory plan
operations, with queue commands refusing them. No automatic migration,
backup, downgrade or imported database admission is introduced. A version-2
journal must not be opened with a version-1 executable; use a reviewed
backup/recovery procedure before any future migration.

The following commands extend the same private journal:

    goreecloud-drive sync queue-plan --state-dir /private/disposable/state
    goreecloud-drive sync queue-status --state-dir /private/disposable/state
    goreecloud-drive sync queue-reconcile --state-dir /private/disposable/state

Queue admission and reconciliation consume the same private stdin bearer
used by the profile journal. Status performs no network access. The
commands do not accept credentials or operation receipts through arguments.
The explicit queue-plan command requires an admitted baseline, an existing
persisted advisory plan with no review-required decisions, and a newly
scanned pair of inventories matching the exact serialized inventory digests
and plan decisions. Profile identity and the exact plan generation/digest
are bound to the persisted queue. The source path, digest and length are
recorded per operation; remote downloads also bind the observed resource
ID and strong ETag. Destination absence is a prior observation, never an
authorization or atomic create precondition by itself. The future executor
must revalidate the exact scope, actor, source and destination and enforce
conditional creation at the actual mutation boundary.

The current batch supports at most 128 root-level upload-create and
download-create intents in a profile with flat local and remote roots.
Any directory, review-required decision, incompatible source metadata,
unsupported upload size (empty or more than 32 MiB), changed inventory
or stale plan refuses the entire admission. Downloads may be empty and
remain subject to the existing profile inventory budget. A queue with
no create decisions is refused. One durable batch is allowed per journal;
existing batches cannot be overwritten, replayed, superseded by a new
plan, cleared or automatically pruned. The generation and profile
digests and each operation's permitted action, state and metadata are
revalidated on read; the queue's serialized bytes and digest are updated
by a transactional compare-and-swap. The local database is trusted
private state, not tamper-proof or proof of remote authorization.

The internal claim transition is tested, but **not exposed as a CLI
operation or wired to a transfer executor**. One queued operation can
be fenced in-flight only after fresh reconciliation and refusal of
outstanding review/attempt states. A subsequent journal open with
exclusive lock changes an abandoned in-flight record to interrupted;
opening a journal may therefore write this recovery state, even when
the intended command is inspection. Process death after a committed
claim does not imply that any transfer happened. Reconciliation uses
fresh scoped inventory and preserves terminal review states; it never
automatically retries, promotes a matching destination to success,
advances the baseline, or attributes a write to a prior attempt.

| State | Meaning |
| --- | --- |
| queued | Intent retained; no attempt dispatched |
| in-flight | Internal durable attempt fence; no production dispatcher exists |
| interrupted | Prior claim survived reopening; attempt outcome unknown |
| review | Source changed, destination present, matching but unattributed destination, absent destination after interruption, conflicting plan, or non-flat scope |

Missing, failed or ambiguous observations refuse reconciliation without
updating the queue. Unrelated review-required changes fence otherwise
unchanged queued intents. Case-fold collisions and ambiguous file paths
are refused by the existing reconciliation core. Readback matching the
expected digest is not enough to prove operation ownership or safe retry.

This checkpoint adds durable intent and restart fencing, not synchronization
execution. No create, overwrite, delete, upload, download publication,
automatic baseline advance, transfer-capability persistence or daemon
activation is available. The next executor checkpoint must establish
source revalidation, atomic local non-replacing publication, conditional
remote initiation, receipt and resource identity validation, verified
content readback, durable outcome recording, and restart reconciliation
before exposing any run command. The full inventory observation pair
is still not retained as a separate artifact; source fingerprints and
plan/observation digests are retained. Power-loss, disk-full, real
backend integration, real credential enrollment and stable volume
identity remain unqualified.

Previous hosted regression: exact revision eef296db (run 49101343874)
compiled the backend and passed web/Android jobs, but its sync race-test
step failed journal initialization. The same failure was reproduced on the
development host by changing the test subprocess umask from 0077 to 0022.
Go testing.TempDir creates its numbered child using 0777 before umask;
the original test assumed owner-private mode. The journal correctly
refused the resulting 0755 directory. The journal and command test
fixtures now explicitly set 0700, without changing production admission
or the existing insecure-permission negative tests. The compiled CLI
smoke already created its state directory with mode 0700.

## Fifth checkpoint: actual create-only development download

New journals use schema version 3. Versions 1 and 2 remain readable
for their previously supported commands; no automatic migration or
execution of a version-2 queue is provided. Use a reviewed backup and
migration procedure before moving existing private state to a new schema.
A schema-3 queue has mode create-only-development; its only dispatch
surface is the explicitly gated download command below.

    goreecloud-drive sync queue-run-download --state-dir /private/disposable/state --operation 1 --confirm-disposable

The operator must supply a private bearer on stdin, exactly as with
inventory and queue admission. The command requires explicit confirmation
of an isolated disposable test root and service, schema 3, one queued
download-create operation (ID 1), a literal HTTPS loopback IP
(127.0.0.1 or ::1), and an existing owner-private local root with mode
0700. No DNS loopback exception, insecure TLS, proxy, production tunnel,
upload dispatch, overwrite, delete, multi-operation batch execution or
background execution is allowed. A loopback address alone does not prove
isolation; never point this command at production or family storage.
The root and its ancestors must be trusted, stable and exclusively
controlled by the operator during the attempt. No device or service
installation or activation is implied.

The executor persists the in-flight claim after fresh profile-scoped
reconciliation, pins the local root and rechecks its runtime identity and
metadata. A conditional HTTPS DAV GET uses the queued resource ID, ETag,
size and digest; it refuses mismatching headers, ranges, encoding,
redirects, stale versions and wrong bytes. At most 32 MiB of content
is admitted, including empty downloads. The stream is staged into an
unnamed Linux O_TMPFILE inode on the enrolled filesystem; SHA-256 and
length are verified and the inode is synced before publication. No
named partial file is exposed. Unsupported filesystem behavior fails
closed, rather than falling back to a weaker publication mechanism.

Immediately before publication, complete scoped inventories are read
again (including authenticated Graph user verification), and must
match the original persisted plan's inventory digests. The root
descriptor and path must still select the same enrolled directory.
Publication uses a descriptor-relative atomic non-replacing linkat
from the unnamed inode via procfs. An existing file, directory or
symlink at the exact destination name is never overwritten. The
published inode and containing directory are synced. Independent
readback opens the published name with descriptor-relative link and
mount restrictions, verifies it is the staged inode, and verifies
exact SHA-256 and length again. A transactional compare-and-swap
then records a verified historical receipt containing local root
identity, inode identity, SHA-256 and bytes. The receipt is bound
through the queued operation to the exact remote resource ID, ETag
and plan/profile digests. It is not proof of the current file
contents or permission to repeat the operation.

Any uncertain failure after the claim remains fenced. Reopening
converts in-flight to interrupted; a subsequent observation can
require review but never silently requeues or treats matching bytes
as attributable completion. If publication succeeded but receipt
persistence or later verification failed, the published file is
preserved; no rollback deletion is attempted. A verified queue
cannot run again, nor does this checkpoint advance the baseline or
clear the queue. A five-minute cooperative outer budget and existing
per-request/scan limits apply; blocked filesystem I/O may still need
external interruption. There is no range resume for this download
candidate, scheduler, automatic retry, or operational recovery of
partially downloaded bytes.

Local atomic no-replace applies to the exact destination name only;
case-fold alias changes and root metadata changes are checked before
publication but hostile concurrent rename/alias races are not
qualified. Atomic publication and fsync are not proof of durability
through physical power loss, disk-full, network filesystem failure
or hostile same-user access. File/DB commit is not one cross-resource
atomic transaction. Tests exercise disposable Linux files and
synthetic HTTPS Graph/DAV services, including the real Cobra command
with standard TLS transport and an isolated process-only certificate
trust fixture. No host trust store was altered. Real deployed
backend/Identity interoperability, persistent mount enrollment,
power-loss/disk-full qualification, actual service lifecycle and
production execution remain outstanding.

Local verification includes six additional top-level executor scenarios,
positive and negative focused Cobra command tests with TLS, focused vet,
non-cgo fail-closed checks and existing integrity regressions. The initial
generated CLI test contained malformed newline literals; corrected before
the test run, with no relaxation of checks. The preceding exact queue
revision b8815880 passed all three hosted jobs (run 49101999504),
including the journal fixture permission correction. Full local executable
build is omitted due to observed 96% disk utilization; hosted CI retains
the full executable build and compiled CLI refusal smoke.

## Sixth checkpoint: actual create-only development upload

New journals use schema version 4. Versions 1–3 retain their previously
supported commands (including the schema-3 single development download);
no automatic migration or upload dispatch from older schemas is allowed.
Schema-4 retains the single-operation, flat-root development execution
constraint and adds a distinct historical upload receipt.

    goreecloud-drive sync queue-run-upload --state-dir /private/disposable/state --operation 1 --confirm-disposable

The same explicit isolated disposable profile admission, literal HTTPS
loopback origin, owner-private root, trusted ancestors and private stdin
bearer requirements apply as for downloads. No production tunnels,
credentials or family data are authorized. Only one queued upload-create
operation (ID 1), from 1 byte through 32 MiB, is eligible. No upload
overwrite, directory creation, deletion or multi-operation dispatch is
available.

The executor first claims the operation durably. It pins the enrolled
Linux root and regular source inode using descriptor-relative, no-link,
no-cross-mount opens; multiply linked files and reserved chunking names
are refused. A bounded in-memory snapshot must match the exact queued
length and SHA-256. Fresh authenticated local and remote inventories must
match both original persisted observation digests. Source inode and root
identity/metadata are rechecked before initiation, each transfer request
and receipt recording. Source snapshot clearing is best effort, not a
secure-erasure guarantee. The executor never edits or deletes the source.

The client uses the established exclusive Graph createUploadSession
contract (If-None-Match: *, conflictBehavior=fail) with exact selected
parent, name and byte count. A bounded JSON response with exactly the
three required fields, unique keys, expected length, protocol tus and a
relative /data/ three-segment capability is required. The same trusted
HTTPS origin is used throughout. Graph and DAV requests use the bearer;
the scoped TUS HEAD and PATCH requests do not. Neither bearer nor
capability is persisted in the journal or emitted in errors. The client
does not decode the capability as authorization; actual admission is
enforced by the server. Redirects and unexpected encoding are refused.

Initial TUS HEAD must return version 1.0.0, exact length and zero offset.
Sequential fixed-length PATCH bodies are at most 1 MiB. Each acknowledgment
must be HTTP 204 with exact expected offset and one consistent new
same-space resource ID not present in the admitted remote view or equal to
the selected root. No method overrides, application-level mutation retry,
automatic cancellation or capability renewal are used. Mutation request
bodies are not supplied with a replay function. This checkpoint uses
TUS chunking, **not durable resume**: a lost or invalid response, expiry,
or changed local source stops dispatch, leaves the attempt fenced and
requires reconciliation. Never infer success from a missing session or
matching destination bytes.

After the final acknowledgment a fresh, independent authenticated
Graph/DAV inventory revalidates the actor, scoped folder membership,
new file identity, strong ETag, exact length and streamed SHA-256.
The original remote inventory must match when the newly uploaded item
is removed from the observed result; the local inventory must also still
match the original plan. The verified historical upload receipt binds the
local root/inode identity, acknowledged remote ID/ETag and exact content
fingerprint and byte count. The journal compare-and-swap persists that
receipt only after readback. It is not proof of current state, remote
storage durability or permission to repeat an upload.

If a write may have happened but confirmation or journal persistence
fails, the next exclusive open fences the attempt as interrupted.
Reconciliation can record review evidence, but never retries or claims
unattributed content as its own completion. Staged data or a published
file may remain; no compensating deletion is performed. There is no
automatic baseline advance, queue clearing, multi-operation sequencing,
persistent capability, resumable restart or daemon. The five-minute
cooperative operation budget and existing per-request/scan budgets
apply. Blocking local I/O can require external interruption.

The implementation uses existing Go standard library, Linux descriptor
operations, SQLite and Graph/TUS contracts, with no added dependency.
Synthetic TLS Graph/TUS/DAV fixtures exercise actual HTTP upload and
readback, including a two-chunk transfer, scoped bearer separation,
malformed receipts, wrong offsets and identities, changed source,
conflicts, expiry, ambiguous initiation/final receipt and failed
completion transaction. The real Cobra command uses the standard HTTPS
transport with process-only fixture certificate trust. These are not
evidence of production proxy/backend/Identity integration or real
server crash durability. Hostile same-user concurrent changes, disk
full, power loss and actual production release qualification remain open.

Local verification includes four new top-level upload scenarios, the
positive standard-transport Cobra upload test, negative CLI admission,
non-cgo refusal, focused vet and integrity regressions. No full local
server rebuild was attempted because the development host was at 96%
disk utilization; the expanded hosted workflow retains the full backend
build and compiled upload refusal smoke test.

## Seventh checkpoint: ordered batches and verified baseline advancement

New journals use schema version 5. Versions 1–4 retain their previously
supported commands and original execution limits; no automatic migration,
downgrade or imported-database admission is provided. An explicitly
admitted schema-5 flat-root queue can execute its create-only intents
in deterministic path order (up to the existing 128-operation queue
limit). Each command still executes only one explicitly selected operation,
not a background or unattended batch. The existing disposable HTTPS
literal-loopback, owner-private stable local root, trusted ancestors,
private stdin bearer and explicit confirmation requirements remain.
No production tunnels, live family storage or real credentials are
authorized by this development feature.

    goreecloud-drive sync queue-run-download --state-dir /private/disposable/state --operation 1 --confirm-disposable
    goreecloud-drive sync queue-run-upload --state-dir /private/disposable/state --operation 2 --confirm-disposable
    goreecloud-drive sync batch-advance --state-dir /private/disposable/state --confirm-disposable
    goreecloud-drive sync batch-history --state-dir /private/disposable/state
    goreecloud-drive sync batch-read --state-dir /private/disposable/state --cycle 1

The operation numbers and actions above are illustrative; use the actual
private queue-status output and do not attempt a different action or
skip an operation. Only a contiguous verified prefix followed by the
next queued operation and queued tail permits execution. Review or
interruption blocks further attempts; no completed operation is replayed.
Every later dispatch uses fresh scoped observations. Previously verified
creations are excluded from the original inventory comparison only after
rechecking both file fingerprints, the recorded remote resource ID/ETag,
the actual named local inode identity and its independently read content.
All other observed inventory data must match the original plan. Upload
completion likewise verifies the expected view including its new receipt.
The existing atomic no-replace download publication and exclusive TUS
upload contracts remain unchanged. A matching hash after an inode
replacement is not sufficient to reuse a previous receipt. The checks
are conservative, not an atomic snapshot or protection from arbitrary
hostile concurrent changes.

An operator may explicitly advance a batch only when every operation has
a verified receipt, the freshly authenticated local and remote file
inventories are equal, and prior creation receipts and the exact
original observations still reconcile. The selected root is pinned
and revalidated. The completed record includes the previous and new
baseline tuples, every active plan generation and the exact completed
queue with its receipts. One SQLite transaction archives this record,
replaces the baseline, removes the archived active queue/plan rows,
and resets active plan generation numbering. These rows are not silently
discarded: their historical contents are retained in the completed
batch. The archive and current baseline are independently read back
after commit. Transaction refusal preserves the prior active baseline,
plans and queue. Failure after an uncertain commit must be reconciled
by opening and reading the journal, never blindly retried.

The cycle number distinguishes batches whose active plan generation
numbers restart at one. Batch-history returns summaries with baseline
and archive digests, counts and cycle numbers; batch-read returns one
full private archive including sensitive path and resource metadata.
Neither command requires network access. Opening still performs
cooperating-lock recovery of an abandoned active attempt. Archive records
are checked on reopening for canonical encoding, digest, profile,
bounded consecutive cycle numbers, plan/queue binding, completed
receipts, baseline continuity and consistency of old/new fingerprints
with decisions. The history chain detects accidental inconsistency;
it is not signed or tamper-proof.

The current bounds are four retained completed cycles per journal,
eight active plan generations per cycle, 8 MiB per archived record,
and the existing 128 MiB database limit. Queue admission checks the
projected combined file count/bytes, archive and serialized inventory
budgets before transfer, and refuses unsupported upload names or
oversized downloads. It refuses a fifth cycle's queue rather than
silently pruning history. SQLite or filesystem failures can still
prevent advancement; no existing evidence is discarded to make space.
The initial baseline remains a separate explicit matching-inventory
admission; batch advancement does not authorize overwrite, deletion,
directory synchronization or conflict resolution. Independently
converged content already present in the admitted original view is
retained, not treated as a transfer performed by this client.

Verification uses synthetic TLS Graph/TUS/DAV fixtures and disposable
Linux roots, including a mixed ordered download/upload batch, reopening
between operations, a second completed cycle, substituted prior inode,
drift before advancement, transaction failure after archive insertion,
baseline replacement and active queue deletion, retention exhaustion,
and corrupt history rejection. Focused actual Cobra TLS tests include
advance, archive history/read and a new plan against the advanced
baseline. Initial added historical tuple validation omitted UseNumber
and caused a disposable CLI advance readback failure; corrected and
moved validation before commit as well as readback. No production state
was affected. Existing schemas' operations remain covered. The prior
exact upload revision a98ec9f9 passed all three hosted checks
(run 49103274459). Local full executable build is omitted at 96% disk
utilization; hosted CI includes the expanded compiled command smoke.

No automatic scheduler, continuous synchronization, restart-resumable
transfer, pruning, database migration, persistent volume enrollment,
power-loss/disk-full qualification, real deployed backend/Identity,
MIPS or production service lifecycle is established by this checkpoint.

## Eighth checkpoint: restart-resumable download staging

New journals use schema version 6. Versions 1–5 retain their previously
supported operations; automatic migration and downgrade remain disabled.
This checkpoint adds an explicitly selected range-download executor for
a nonempty, queued create-only file of at most 32 MiB in the existing
flat-root, owner-private, disposable HTTPS literal-loopback profile.
It does not enable production execution or a scheduler.

    goreecloud-drive sync queue-resume-download --state-dir /private/disposable/state --operation 1 --confirm-disposable
    goreecloud-drive sync download-progress --state-dir /private/disposable/state

The operator supplies the bearer through private stdin for transfer;
progress inspection requires no network access or credential. The
operation ID is illustrative: use the next actual queued download.
Ordinary downloads, including empty files, retain the existing path
when there is no pending resumable staging.

Before requesting ranges on each invocation, fresh authenticated scoped
inventories must match the original admitted plan after accounting for
verified earlier receipts. The pinned local root and current remote
resource/version must remain eligible. Each range requests at most 1 MiB
with If-Match and an exact inclusive byte interval. Only HTTP 206 with
a single matching resource ID, strong ETag, exact Content-Range/total
and exact body length is admitted. Unexpected encoding, multipart
responses, redirects, full-body fallback, wrong ranges, expired
authorization and mismatched identity are refused.

Each complete admitted range and its SHA-256 are committed to the
private SQLite database before requesting the next range. The rows bind
the profile, plan, generation, operation, path, resource ID, ETag,
expected file length and whole-file digest. Reopening verifies bounded,
contiguous rows and their stored hashes. The status command returns
only the operation number, byte counts and chunk count; a count does
not imply whole-file integrity or successful publication. Incomplete
ranges are not committed. An explicit subsequent invocation can continue
from the last committed range, provided the operation remains queued and
the fresh original observations still match. It does not issue the
previously committed range requests again.

All file bytes must match the admitted whole-file SHA-256 before the
existing durable publication claim is taken. Durable staging bytes
are read back and verified into an unnamed local inode, with the same
fresh observation, non-replacing atomic publication, file/directory
sync and independent destination readback checks used by ordinary
downloads. Completion receipt persistence and deletion of the matching
staging rows occur in one database transaction. A competing destination
is not overwritten. Once publication is claimed, errors or interruption
remain fenced under the existing in-flight/interrupted protocol; a
matching published file does not justify automatic replay or attribution.
Receipt/cleanup transaction failure preserves published bytes and the
previous staging rows for investigation. Ordinary download dispatch is
refused while staging exists. Baseline advancement refuses pending
staging. Invalid or inconsistent complete staging has no automatic
reset, overwrite or deletion path.

**Private data handling change:** schema 6 stores partial file content,
not just metadata, in the owner-private SQLite journal. At most one
operation, 32 ranges and 32 MiB of staged content are admitted, subject
to the existing 128 MiB database cap; memory use and journal/rollback
storage overhead are additional. The operator must enroll a trusted
private local storage location. No bearer or transfer capability is
stored. SQLite secure_delete is enabled for schema 6 and buffers are
cleared on a best-effort basis, but this is not proof of secure erasure,
encryption at rest, removal from backups, or absence of residual disk
copies. Treat the journal and all backups as sensitive file content.
No production use is authorized. Database full or local I/O failure
may leave a recoverable prefix or a fenced attempt, and no storage
qualification for physical disk-full or power loss is implied.

This checkpoint proves continuation of range staging, not bandwidth
savings for the entire synchronization workflow: fresh inventory
verification still performs full authenticated file reads. Each
invocation is subject to a five-minute cooperative budget and existing
per-request limits. There is no automatic retry loop, durable TUS upload
resume, authenticated server-side session recovery, pause/cancel
workflow, migration, unattended scheduling or production daemon.
A failed complete digest requires explicit review. Real deployed
backend/proxy range interoperability, Identity, encrypted private
state, hostile same-user concurrency and MIPS qualification remain
outstanding.

Disposable tests cover actual HTTPS range requests and a subprocess
that exits without closing its journal after the second range fails.
Reopening retains the first range and fetches only the remainder before
verified publication and baseline advancement. Tests also cover ten
invalid range response types, incorrect whole-file digest, corrupt
stored chunk, changed destination, old-schema refusal and atomic
receipt/cleanup rollback. The real Cobra commands use standard TLS
transport with process-local fixture certificate trust. No host trust
store changes or live storage were used.

## Ninth checkpoint: durable upload evidence and final acknowledgment recovery

New journals use schema version 7. Versions 1–6 retain their previously
supported commands and execution limits; no automatic migration or
downgrade is provided. The existing exclusive create-only upload
executor now commits a private, bounded upload progress record for
each admitted attempt. This is evidence tracking and recovery of an
acknowledged final transfer, not general restart-resumable TUS upload.

    goreecloud-drive sync upload-progress --state-dir /private/disposable/state
    goreecloud-drive sync queue-confirm-upload --state-dir /private/disposable/state --operation 1 --confirm-disposable

Progress inspection requires no network access or bearer. Confirmation
requires the same explicit disposable literal HTTPS loopback service,
owner-private enrolled local root, stable trusted ancestors and private
stdin bearer as existing execution commands. The selected operation
must be the interrupted upload with a durable final acknowledgment;
operation number 1 is illustrative.

The record binds the exact plan, profile, generation, operation, path,
expected length and SHA-256 through its digest, plus the actual source
inode identity. The capability is never stored or printed; its SHA-256
fingerprint is retained after session issuance. The following states
are persisted with conditional transactional updates:

| Phase | Meaning |
| --- | --- |
| initiation-pending | Claim persisted before exclusive Graph POST; session outcome may be unknown |
| session-issued | Valid initiation response accepted; capability fingerprint retained |
| ready | Initial TUS HEAD confirmed zero offset and exact length |
| patch-pending | Exact next interval recorded before sending PATCH; outcome unknown |
| acknowledged | Valid non-final PATCH response received; acknowledged offset and resource ID retained |
| final-acknowledged | Valid final PATCH response retained with exact length and consistent new resource ID |

Acknowledged bytes are not inferred from the length of a request,
nor from the presence of a destination file. The pending end is
distinct from acknowledged progress. Each transition must conform to
the previous phase, fixed chunk boundary, binding, and resource ID.
Opening a journal validates the canonical record, digest and semantic
bounds. A malformed or unknown record fails closed. Records describe
local observations; they are not signed server receipts, storage
durability proofs or recoverable credentials.

After a final acknowledgement is persisted, the normal independent
Graph/DAV readback and local source verification may still fail. A
reopened journal fences the attempt as interrupted. The explicit
queue-confirm-upload command can then revalidate the exact source inode,
local SHA-256, actor, final acknowledged remote ID, strong ETag, remote
SHA-256, prior verified receipts and otherwise unchanged original
inventories. It sends no Graph POST, TUS HEAD/PATCH, cancellation or
other remote mutation. Successful readback persists the verified upload
receipt and deletes the matching progress row in one SQLite transaction.
Transaction failure retains both the interrupted state and progress.
A completed operation cannot be confirmed or executed again; baseline
advancement refuses an outstanding upload progress record.

A lost final response, lost initiation response, ambiguous partial
PATCH, mismatched acknowledgment, expired session or changed source
remains fenced; no automatic retry, session reissue, or inferred
success is allowed. Inspect upload-progress before queue-reconcile:
a queue already moved to review is not eligible for this confirmation
command. Recovery deliberately does not persist or reconstruct a bearer
capability. The current Graph exclusive endpoint returns the signed
capability only at initiation; the TUS endpoint supports an authenticated
capability-scoped HEAD but no actor-authenticated recovery/reissue
contract for this client. Implementing durable continuation of unfinished
uploads requires a qualified server recovery contract that binds actor,
parent, operation, exact source fingerprint, session identity, durable
offset and expiry, plus correct handling of partial writes and completion.
A capability fingerprint alone cannot provide this.

Tests use disposable HTTPS Graph/TUS/DAV fixtures, including
multi-chunk offset evidence, missing initiation and final responses,
an acknowledged final upload with failed receipt cleanup followed by
successful read-only confirmation after reopen, semantic corruption
with recomputed checksum, and actual Cobra standard TLS recovery after
a final readback failure. No host trust store changes were made.
The existing private SQLite state still includes sensitive metadata
and schema-six download staging; no encrypted-state, disk-full,
physical power-loss, production backend/Identity, durable TUS session
resumption or MIPS qualification is implied.

### Server recovery dependency checkpoint

The server now has versioned, authenticated internal gateway/provider
inspection RPCs for explicitly opted-in recoverable sessions, with
strict primary-user owner scope, tenant binding, exact destination
and locked prefix validation. They return observations only; no
session initiation, offset discovery or transfer capability is available
over this new RPC. Existing headless schema-seven behavior is unchanged.
Unfinished-session continuation remains blocked on the qualified
network initiation/reissue and offset reconciliation contracts.
See [Exclusive upload](EXCLUSIVE-UPLOAD.md).
