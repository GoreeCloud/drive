# GoreeCloud Drive — headless server sync client

**Requirement:** Founder-directed, December 13, 2026 CST. Deliver a first-party
headless server synchronization client as a required Drive component, not an
optional GUI extension. This document is repository engineering evidence and
design direction, not the canonical project dossier or a replacement for Plane.

## Architecture

Use a shared Go reconciliation and transfer core for the headless Linux client
and the future native desktop client. Reuse the authenticated Graph, DAV and
TUS contracts, not server filesystem internals or a second storage authority.
Integrate commands in the existing Drive executable; qualify UCLI discovery
and Server Tools provisioning rather than creating a competing tool platform.
The production service lifecycle is proposed as a least-privilege systemd
service with explicit profile enrollment and an operator-controlled local
management surface. No GUI or desktop session should be required.

Existing Plane work items #4 (resumable transfer), #9 (Continuity sync engine),
#10 (Resolve conflicts and Guardian), #12 (Linux desktop and tray agent),
#17 (MIPS) and #26 (release gates) are relevant. Reuse these records; track
headless-specific acceptance there after authorized write admission. No task
closure, fleet enrollment or new deployment is implied.

## Implemented first checkpoint: offline reconciliation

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
There are no network calls, file-tree scanning, server credentials, daemon
activation, profile or journal persistence, or apply command. JSON success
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

All rows except the offline classifier describe planned capabilities and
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
