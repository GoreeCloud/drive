# OpenCloud replacement qualification

Drive will replace a functioning self-hosted OpenCloud installation only after independent Stable qualification and explicit founder acceptance. This development repository must contain no production endpoints, credentials, volume paths, backups or personal inventory. Exact source environment and migration evidence belong to authorized private canonical records.

## Migration evidence

An offline read-only content parity comparator is implemented:

    python3 -B scripts/drive/migration_compare.py source.json target.json

Each independently collected, complete file inventory must use schema 1 with a files array; each record has path (exact relative POSIX path), size (nonnegative integer bytes), sha256 (64 lowercase hex). Example fictional manifest:

    {"schema":1,"files":[{"path":"example.txt","size":3,"sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}]}

The utility rejects duplicate fields and paths, invalid path segments, invalid digest/size, oversized inventories and malformed schema. It outputs aggregate counts only and exits 0 for content parity, 1 for differences, 2 for invalid/unreadable inputs. It does not generate inventories, establish their completeness, scan live data, verify directories, symlinks, ACLs, owners, IDs, links, revisions, trash, timestamps or metadata. Matching two empty/incomplete inventories is not a successful migration. Use independently collected frozen-source and restored-target inventories, private immutable evidence, and separately verify all metadata and recovery gates. For a large inventory beyond limits, design independently validated partition/coverage reconciliation before use.

## Required cutover gates (not yet satisfied)

1. Inventory actual deployment and dependencies, storage format, version compatibility, authentication, app tokens, permissions, external integrations, backups and restoration rights; do not change live storage.
2. Build fully packaged independently branded server, including required generated assets and supported cryptographic build configuration; audit dependencies, licenses, vulnerabilities and secrets. Validate both new native clients and existing integrations.
3. Create independent encrypted backup and prove restoration into a separate environment. Use a consistent point-in-time snapshot with preserved storage ownership, metadata, revisions, trash, permissions, identities and sharing semantics. Never mount the live data volume read-write from a candidate.
4. Rehearse version transition in an isolated, non-public environment; independently verify full file content and metadata, auth denial, identity/permission boundaries, user-visible behavior, transfers, concurrency, recovery, performance and all six MIPS.
5. Verify rollback including handling of writes after cutover. Keep old authoritative service and recovery snapshots until approved controlled maintenance window; freeze or reconcile writers, repeat parity, prove restored access and monitor. Separate explicit founder acceptance changes canonical authority. Retirement/destruction is a separate exact-target authorization; no automatic deletion.

## Competitive acceptance objectives

These are engineering objectives, not unsupported claims of superiority.

- Dropbox documents selective sync, offline files and version recovery: https://help.dropbox.com/en-us/sync/selective-sync-overview and https://help.dropbox.com/delete-restore/version-history-overview. Require explicit offline state, never silently delete local files to resolve sync and test independently recoverable conflicts.
- Google Drive documents offline access and version history: https://support.google.com/drive/answer/2375012 and https://support.google.com/drive/answer/2409045. Require predictable offline and account separation with visible recovery state and safe content portability.
- OpenCloud documents Spaces, WebDAV and other interoperability protocols: https://docs.opencloud.eu/docs/admin/features/. Preserve practical feature compatibility and test upgrades and migration rather than replacing working protocol contracts.
- MEGA's published app describes user-controlled encryption and recovery-key dependence: https://play.google.com/store/apps/details?id=mega.privacy.android.app. Require a reviewed private-space threat model and recoverable, opt-in end-to-end encryption based on established libraries/protocols, never homemade cryptography.

Measure improvements with reproducible workloads: large files, interrupted transfer recovery, simultaneous updates, selective sync, offline reopen, full restore, storage overhead, client responsiveness, access-control negatives and accessibility. No advertising, tracking or artificial feature paywalls. Actual hardware/storage limits and optional encryption tradeoffs remain explicit.

## Collect a content inventory from an isolated restoration

Linux/POSIX development qualification only. On a separately restored, trusted,
quiescent file tree (not a live provider volume), use a read-only/no-atime
snapshot or mount and explicitly bound the total bytes to hash. Keep output
outside both trees in a new owner-private directory:

    umask 077
    set -o noclobber
    python3 -B scripts/drive/migration_inventory.py /path/to/isolated/source --max-bytes 1073741824 > source.json
    python3 -B scripts/drive/migration_inventory.py /path/to/isolated/restore --max-bytes 1073741824 > target.json
    python3 -B scripts/drive/migration_compare.py source.json target.json

Check each inventory exit status before using its output. A rejected collection
returns 2 with a generic error and no manifest bytes; shell redirection may
leave an empty output file. Never overwrite earlier evidence. The collector
streams SHA-256 with a 1 MiB buffer, emits schema 1 only after traversal,
limits files (100,000), entries (200,000), depth (64), manifest size (32 MiB)
and caller-selected total content bytes. It uses directory-relative file
descriptors, refuses symlinks, hard links, special files and different-device
mounts, and checks file and directory metadata before and after traversal.
Paths are exact case-sensitive names; unsupported paths fail closed.
The manifest contains filenames and fingerprints: keep it private.

These checks catch observed changes, not an atomic filesystem snapshot.
Same-device bind mounts, concurrent changes after a file is checked, changes
hidden by a filesystem and completeness of the selected root are not proven.
Use a frozen independently verified mount namespace and source/target scope;
reading an ordinary writable filesystem may update access times. Directory
metadata, empty directory parity, ACLs, ownership, revisions, identity,
sharing and recovery completeness remain separate gates. Never use this
utility to traverse provider internals or to authorize a cutover.

## Opt-in POSIX metadata verification (schema 2)

For the same trusted frozen-tree scope, append `--metadata` to both inventory
commands and the comparator. Schema 1 remains the default and is unchanged.
Schema 2 contains a root directory record (empty relative path), every
directory including empty directories, and every regular file with SHA-256 and
size, plus numeric UID/GID, permission and special mode bits, and nanosecond
modification time. The comparator validates explicit directory ancestry and
rejects mixed schemas, duplicate paths, missing root/parents and invalid
metadata. It reports aggregate missing, extra, type, content and metadata
difference counts (content and metadata counts can overlap). Exit 0 means
only POSIX parity for the supplied manifests, 1 difference, 2 refusal.
Numeric ownership must match exactly; do not infer identity equivalence across
hosts with different UID/GID mappings. Preserve manifests privately.
ACLs, extended attributes, access/creation times, platform identities,
application-level revisions, sharing and snapshot completeness remain outside
this contract. Metadata mode does not make a changing filesystem a snapshot.
Do not grant broader access, change ownership or repair files automatically.
Root input containing a parent traversal component is now rejected before
opening anything, avoiding lexical normalization of a symlink/parent path.

## Opt-in Linux visible extended attributes and POSIX ACLs (schema 3)

Use --xattrs instead of --metadata for both collectors and the comparator.
Schema 3 includes schema 2 fields plus a sorted inventory of every extended
attribute visible to the invoking Linux identity, with byte length and SHA-256
of its raw value; raw values are never printed. Linux access/default POSIX ACL
xattrs are compared byte-for-byte, not translated into a different identity
namespace. The aggregate report separately counts entries with changed
attributes and entries with changed POSIX ACL attributes; these counts overlap.
Exit 0 requires visible_metadata_parity, not merely posix_parity. Missing attributes are reported as differences. Failed reads, reported unsupported
filesystem operations, duplicate names and resource budget violations refuse
collection or comparison. Bounds: 128 attributes per
entry, 64 KiB per value and 64 MiB aggregate raw attribute bytes, in addition
to existing manifest and content limits. Keep attribute names and hashes
private; hashes are not encryption and may reveal low-entropy values.

Linux can hide namespaces from unprivileged callers, and an empty listing is
not proof that all security/trusted attributes are absent. Establish equivalent
authorized identities and filesystem capabilities independently; do not elevate
privilege merely to run this tool. This does not verify effective access,
application ACLs, security policy behavior or all backup metadata. Tests use
disposable synthetic Linux xattrs and native POSIX ACLs; no live volume writes.

## Disposable encrypted recovery drill

Run from a reviewed Linux checkout with Bubblewrap and the independently
qualified Kopia 0.23.1 binary (SHA-256 pinned in the script):

    python3 -B scripts/drive/kopia_recovery_drill.py --kopia-binary /path/to/qualified/kopia

The drill accepts no source, restore or repository path. It uses a separate
network/PID/IPC/user namespace, read-only code/binary/system-library binds,
a cleared environment and disposable tmpfs for all test data, credentials,
config, cache and logs. It generates a random repository password in memory,
does not persist credentials, and checks AES256-GCM-HMAC-SHA256 status. It
creates two distinct historical snapshots, checks expected complete inventory,
rejects an incorrect password with the authentication-specific failure,
reconnects through a fresh read-only configuration and restores to absent
destinations. It independently compares schemas 1–3, detects deliberate
corruption and checks unchanged encrypted repository file contents. It emits
aggregate results only. Exit 0 requires all gates, 1 indicates qualification
differences, 2 indicates an execution/refusal error. This is a manually
invoked local qualification, not a CI or production backup job.

Observed on Linux with the pinned binary: both historical snapshots restored
three files and three directories (including root), all content hashes and
sizes matched, UID/GID and mode matched, incorrect password was denied and
encrypted repository content remained unchanged. Both restores had one
mtime discrepancy and one entry with changed xattrs including the access ACL.
Strict schema 3 parity failed (exit 1). The synthetic fixture uses the
mapped UID in the sandbox ACL; it does not qualify arbitrary identity maps.
This is a release-blocking recovery gap, not a claim about every Kopia
filesystem or configuration. Do not normalize away mismatches or substitute
content parity. Qualify a reviewed metadata-preservation mechanism, including
effective access checks, before relying on this path for full recovery.
The local drill measures small-fixture operation duration only, not real
RPO/RTO, offsite independence, application consistency, or key custody.

## Metadata-preserving archive candidate

The same disposable drill supports an opt-in GNU tar PAX archive transport:

    python3 -B scripts/drive/kopia_recovery_drill.py --kopia-binary /path/to/qualified/kopia --archive

The unchanged direct Kopia mode remains a negative control. Archive mode
creates a bounded PAX archive of the fixed synthetic source with ACLs,
visible xattrs and numeric ownership enabled, checks the SHA-256 of each
archive independently before uploading it into its distinct encrypted
historical snapshot, and verifies the corresponding digest before extraction.
Extraction only accepts the archive generated in this invocation, into a
fresh staging parent, with no-overwrite, exact permissions and delayed
directory restoration. The root is archived as a named directory rather than
a precreated extraction root, preserving its nanosecond mtime. Strict schemas
1–3 verify the resulting restored tree independently; no timestamp tolerance
or metadata normalization is used. A wrong-revision archive and a mutated
archive must both be rejected before extraction. Archive data and digests
remain in disposable memory-backed storage during this exercise.

This candidate is intentionally not a general archive extractor or a
production backup service. The independent expected archive digest is held
in memory for the synthetic invocation, not in an independently durable
authenticated recovery catalog. Before production use qualify archive
provenance, durable revision binding, resource limits at realistic scale,
effective permissions, hostile archive handling, coherent provider/database
capture, independent credentials and off-host restore. Do not extract
untrusted archives or replace an existing destination. GNU tar 1.35 and the
pinned Kopia 0.23.1 were used in the local qualification; no new runtime
dependency is installed by this script.

## Independently recorded recovery totals

For any existing schema (content, POSIX or visible xattrs), optionally
supply both --expected-files and --expected-bytes with independently
recorded frozen-source file count and logical byte total. The comparator
requires both supplied inventories to match those totals in addition
to their normal parity gate. Directory sizes are excluded; zero-byte
files still count as files. Matching incomplete inventories can now
fail the totals gate. The result includes aggregate counts only; no
file names or content are emitted. Exit 1 includes a totals mismatch;
exit 2 includes incomplete or invalid expected arguments. Existing
output and behavior without these options are unchanged.

Obtain expected totals separately, not by copying numbers from either
manifest being compared. Even matching totals cannot prove inventory
completeness, snapshot identity, application metadata, successful
restoration or authorization to migrate. No live tree is scanned.

### Independent fixture totals in the encrypted drill

The disposable two-revision drill now derives expected file counts and
logical byte totals from the fixed fixture design, not from the manifest
or backup output. All three source and restored inventory schemas must
match the independently known totals (three files; 1,048,590 and 1,048,591
bytes respectively). The direct snapshot summary uses the same known
values. The archive transport retains its separate archive-byte and digest
checks. A totals mismatch is an additional qualification failure; existing
content, metadata, history and repository-integrity gates remain mandatory.
This is synthetic recovery evidence, not a production recovery guarantee.

### Sandbox runtime admission

The recovery drill refuses to launch a workload unless the fixed
/usr/bin/bwrap version probe succeeds with an unambiguous release version
of at least 0.12.0. This conservative minimum follows the current
GoreeCloud sandbox qualification hold. The version check is necessary,
not sufficient: independently verify the installed runtime provenance,
security status and actual isolation before any positive recovery run.
No unsandboxed fallback, alternative executable lookup or automatic host
upgrade is provided. Historical synthetic results do not qualify a
runtime currently below the minimum.
