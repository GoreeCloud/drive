# Planned features

Nothing on this page works yet unless it says so. What works is in
[Implemented features](IMPLEMENTED%20FEATURES.md). The order of the work is in the
[Roadmap](ROADMAP.md). The task records of the project decide what is worked on
next; this page is not a second task list.

Priority 1 is needed before Drive can replace another file service. Priority 2 makes
daily use better. Priority 3 comes later.

| Priority | Feature | Depends on | Done when |
| --- | --- | --- | --- |
| 1 | Sharing with family members: invitations, roles, expiry, revocation; links off by default | Identity, server permissions | Another person sees exactly what was shared; access ends at once when it is revoked; nested permissions are tested |
| 1 | Restore of earlier versions of a file | Server revisions | A changed file can be compared and brought back without losing the newer one |
| 1 | Synchronization that runs by itself on Linux servers and desktops | [Headless synchronization](HEADLESS-SYNC.md) | It survives restarts, outages and full disks; both sides of a conflict are kept; nothing is deleted without a rule |
| 1 | Android: sign-in, uploads, changes, camera upload, offline files | Identity, device tests | Tested on a real device with interrupted transfers and a changed account |
| 1 | Migration from an existing installation, with a way back | [Replacement](REPLACEMENT.md) | Content, metadata, trash and permissions are equal in an independent comparison |
| 2 | Search in all spaces by name, type, date, size and, where allowed, content | Server index | No result, count or preview reveals something the person may not open |
| 2 | Previews of HEIC pictures, PDF files and videos | Isolated decoders | Harmful files cannot affect the server; limits are documented |
| 2 | Moves and copies between spaces | Server | Interrupted moves leave one complete copy |
| 2 | Download of several files or a folder together | Server | Size limits and names are checked; no temporary copy remains |
| 2 | Folder colors and settings that are kept | Identity, Open Sync | Kept for each person, never changes the folder for others, can be removed |
| 2 | Tags, saved searches, duplicate finder | Server index | Works without sending names or content elsewhere |
| 3 | Editing documents together, comments, mentions | A qualified editor | Simultaneous changes are never lost silently |
| 3 | Clients for Windows, macOS and iOS | Shared synchronization core | Installed, updated and removed on real devices |
| 3 | Optional private space with end-to-end encryption | Reviewed library and threat model | Keys can be recovered by the owner; limits for search and previews are explained |
| 3 | Optional assistant for search, tags and summaries | Local models first | Off by default; nothing is changed or sent without consent |

## Signature features

These names are working titles. None is implemented except where noted.

| Name | Idea |
| --- | --- |
| Drive Continuity | Transfers that continue after an interruption. Partly implemented: see [Continuity](CONTINUITY.md) |
| Drive Resolve | Three-way comparison and conflict resolution. The read-only planner exists: see [Headless synchronization](HEADLESS-SYNC.md) |
| Drive Guardian | Notices unusual mass changes and holds them for a decision |
| Drive Time Machine | Browse and restore earlier states of files, folders and spaces |
| Drive Access Lens | Explains who can open an item, and why |
| Drive Portability | Export of the original files with metadata, checksums and versions in an open format |
| Drive Bridge | Imports from other services, with a trial run first |

Requirements for colors, search, sharing and collaboration are described in
[Organize, search, share and collaborate](ORGANIZE-SEARCH-SHARE-COLLABORATE.md).
