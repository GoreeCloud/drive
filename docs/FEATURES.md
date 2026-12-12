# Features

## Imported source capabilities (not independently verified)
The upstream source includes filesystem-backed storage, file sharing, WebDAV and graph APIs, revisions, search, previews, identity services and audit logging. Their presence does not establish operational readiness in GoreeCloud Drive.

## Independently implemented development candidate
Offline SHA-256 stream digest and verification CLI with bounded reads, failure handling and JSON output; see [Integrity](INTEGRITY.md). Hosted runtime verification is required before admission.

Web and Android local file integrity clients, immutable GC UI source integration, and a read-only content-only migration comparator. See [Clients](CLIENTS.md) and [Replacement qualification](REPLACEMENT.md). These are development capabilities, not complete cloud clients or migration certification.

Authenticated read-only web and Android Graph explorers for development tokens, discovered spaces and nested folder metadata; see [Graph explorer](GRAPH-EXPLORER.md). Synthetic HTTP/browser and JVM transport/unit qualification are distinct from production identity and server integration.

## Planned GoreeCloud implementation
Native front-end, resilient synchronization, resumable transfers, conflict resolution, private family spaces, independent backup and recovery, privacy controls, signature storage and integrity capabilities, platform integrations and accessibility. No claim of completion is made for these features.
