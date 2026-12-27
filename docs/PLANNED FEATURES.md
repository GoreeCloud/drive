# Planned features

Nothing on this page works yet unless it says so. What works is in
[Implemented features](IMPLEMENTED%20FEATURES.md). The order of the work is in the
[Roadmap](ROADMAP.md). The task records of the project decide what is worked on
next; this page is not a second task list.

Priority 1 is needed before Drive can replace another file service. Priority 2 makes
daily use better. Priority 3 comes later.

| Priority | Feature | Depends on | Done when |
| --- | --- | --- | --- |
| 1 | End dates for shares, groups, leaving a share, messages about new shares; links stay off by default | Identity, server permissions, Notify | Access ends on the day it should; a member who leaves the group loses it at once; nobody learns more than was shared |
| 2 | The space that earlier versions take, shown to the person | Server revisions | The numbers equal the space on the disk |
| 1 | Synchronization that runs by itself on Linux servers and desktops | [Headless synchronization](HEADLESS-SYNC.md) | It survives restarts, outages and full disks; both sides of a conflict are kept; nothing is deleted without a rule |
| 1 | Android: files without a connection, transfers in the background, several items at once | Identity, device tests | Tested on real devices with interrupted transfers and a changed account |
| 1 | Migration from an existing installation, with a way back | [Replacement](REPLACEMENT.md) | Content, metadata, trash and permissions are equal in an independent comparison |
| 2 | Search by size and, where allowed, by what is written in files; the search window in the Android app | Server index | No result, count or preview reveals something the person may not open |
| 2 | Previews of HEIC pictures, PDF files and videos | Isolated decoders | Harmful files cannot affect the server; limits are documented |
| 2 | Moves between spaces | Server | Interrupted moves leave one complete copy |
| 2 | Settings that are kept | Identity, Open Sync | Kept for each person, never changes the folder for others, can be removed |
| 2 | Tags, kept searches on every device | Server index | Works without sending names or content elsewhere |
| 2 | Settings for the look, transfers, storage, sharing, notifications, privacy and backup; the same settings on every device | Drawings, Open Sync | Every setting works, or is not shown |
| 2 | Sending a report of a problem to the person who runs the server | Server | It arrives, or the page says that it did not |
| 1 | GoreeMark documents and Markdown shown and written as a finished page; new documents and spreadsheets | GoreeMark core, a qualified editor | What is stored opens elsewhere; nothing that a page does not know is lost |
| 3 | Editing documents together, comments, mentions | A qualified editor | Simultaneous changes are never lost silently |
| 3 | Clients for Windows, macOS and iOS | Shared synchronization core | Installed, updated and removed on real devices |
| 3 | Optional private space with end-to-end encryption | Reviewed library and threat model | Keys can be recovered by the owner; limits for search and previews are explained |
| 3 | Optional assistant for search, tags and summaries | Local models first | Off by default; nothing is changed or sent without consent |

## Not planned for Drive

Backing up the photos and videos of a phone. That is the purpose of GoreeCloud Photos,
a separate product that is being planned. Drive still stores, shows and shares
pictures like any other file.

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
