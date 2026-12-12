# Features

## Imported source capabilities (not independently verified)
The upstream source includes filesystem-backed storage, file sharing, WebDAV and graph APIs, revisions, search, previews, identity services and audit logging. Their presence does not establish operational readiness in GoreeCloud Drive.

## Independently implemented development candidate
Offline SHA-256 stream digest and verification CLI with bounded reads, failure handling and JSON output; see [Integrity](INTEGRITY.md). Hosted runtime verification is required before admission.

Web and Android local file integrity clients, immutable GC UI source integration, and a read-only content-only migration comparator. See [Clients](CLIENTS.md) and [Replacement qualification](REPLACEMENT.md). These are development capabilities, not complete cloud clients or migration certification.

Authenticated read-only web and Android Graph explorers for development tokens, discovered spaces and nested folder metadata; see [Graph explorer](GRAPH-EXPLORER.md). Synthetic HTTP/browser and JVM transport/unit qualification are distinct from production identity and server integration.

Verified web and Android downloads of eligible files (up to 32 MiB on web and 16 MiB on Android), with explicit trusted SHA-256 comparison, identity and length checks, no save on mismatch, and session-scoped save link. See [Graph explorer](GRAPH-EXPLORER.md). Android explicit document-provider saving is implemented; real-server and physical-device qualification remain pending.

## Planned GoreeCloud implementation
Native front-end, resilient synchronization, resumable transfers, conflict resolution, private family spaces, independent backup and recovery, privacy controls, signature storage and integrity capabilities, platform integrations and accessibility. No claim of completion is made for these features.

### Drive Continuity (development)
Session-only web range resume, explicit pause/retry, exact range and strong ETag validation, and mandatory whole-file integrity verification are implemented. See [Continuity](CONTINUITY.md). Durable checkpoints, large streaming transfers and Android resume remain pending.

### File organization and verified previews (development)
Both first-party clients support folder-scoped filename search, category filters, deterministic sorting, session favorites and literal verified UTF-8 previews (64 KiB maximum). See [Organization](ORGANIZATION.md). These are local views of authorized listings; no persistent favorites, global indexing, rich media viewer or end-to-end encryption is claimed.
