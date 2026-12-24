# Objectives and alternatives

## Purpose

Establish an independently owned source baseline, retain open-source provenance, preserve file and metadata integrity, protect private family data, and provide secure, maintainable API contracts for native clients. Build and test independently; maintain compatibility and recovery until replacement readiness is demonstrated. Preserve existing storage authority until explicit acceptance of a qualified Stable replacement.

Drive is a private family service and a learning project, not a business. It has no
advertising, no tracking and no paid tiers.

## Alternatives

These are goals. They do not say that Drive is better or even equal today.

| Alternative | What it does well | Goal for Drive | Drive today |
| --- | --- | --- | --- |
| [Dropbox](https://help.dropbox.com/en-us/sync/selective-sync-overview) | Selective synchronization, offline files, version history | Reliable synchronization that shows its real state, and recovery of many files at once | No automatic synchronization. Version history in the web client, for one file at a time |
| [Google Drive](https://support.google.com/drive/answer/2375012) | Search, offline access, working on documents together | Search and previews that stay on one's own server; qualified editors | Search by name only, no editors, no offline files |
| [OpenCloud](https://docs.opencloud.eu/docs/admin/features/) | Self-hosting, spaces, WebDAV and other open interfaces | Keep these interfaces and add first-party clients and stricter protection against lost files | Based on its v9.3.0 server. Sharing with single people in the web client, without groups, end dates and links |
| [MEGA](https://play.google.com/store/apps/details?id=mega.privacy.android.app) | Encryption controlled by the person | An optional private space whose keys the owner can recover | Not implemented |

## How the goals are measured

| Goal | Measure | State |
| --- | --- | --- |
| No file is lost or replaced silently | Simultaneous writers, lost connections and restarts leave every complete file in place | Met in the tests of uploads, moves and restores in one space. Open for synchronization |
| A transfer survives an outage | A 2 GiB file arrives unchanged after several interruptions | Met in the web client. On Android with 23 MB; 2 GiB is open |
| Everything can be recovered | A restored server is identical in files, attributes and accounts | Met with made-up data. Open for a complete migration |
| People see the real state | "Done" appears only after the server's content was read again | Met for changes in the web client and on Android. Open for synchronization |
| Nobody sees more than allowed | A second account gets no name, count, preview or content | Met for separate spaces and for sharing between two people in the web client, and for viewing on Android. Open for groups |
| Everybody can use it | Keyboard, contrast of 4.5, controls of 44 pixels, 320 pixel wide screens | Met in the web client by measurement. Screen readers are not tested |

## Known gaps

The largest gaps to every alternative above are automatic synchronization
and finished apps for phones and desktops. No benchmark against
another product has been run. A claim of parity or superiority needs one, with the
versions, devices and steps written down.

See [Planned features](PLANNED%20FEATURES.md) and
[Replacement](REPLACEMENT.md#competitive-acceptance-objectives).
