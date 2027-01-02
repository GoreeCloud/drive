# Implemented features

What works today, how it was shown to work, and where it ends. Plans are in
[Planned features](PLANNED%20FEATURES.md).

Everything here is a development version. There is no release, and nothing is
qualified for production. "Rehearsal" means the
[full test](../deploy/backend/README.md#rehearse) of the real backend and the web
client in Chromium with made-up accounts and files.

| Platform | State |
| --- | --- |
| Server | Runs as a container without the upstream user interfaces and office services |
| Web client | Complete for daily work with own files, and sharing with single people. Chromium and Firefox; not checked in Safari |
| Android | Daily work with own files, version 0.9.0-dev, with a dashboard, sharing, earlier versions, a setup guide and tips. Tested on one phone with made-up files; signed in there with a real account, daily use not recorded yet |
| Linux command line | Checks and synchronization commands for test servers only |
| Windows, macOS, iOS, Linux desktop | No client. The web client works in their browsers |

## Web client

| Feature | Limits | Evidence |
| --- | --- | --- |
| Sign-in at the operator's identity provider; tokens stay in memory | Needs a provider with OpenID Connect discovery | Rehearsal, unit tests |
| **Outlines** while files load, and a page of its own for a broken connection, also when Drive is opened without one; tries again by itself | A device keeps that page only, no files. Not checked: Safari, a real phone | Unit tests, Chromium |
| **Dashboard** with the last files, pinned folders and what happened, first in the bar and shown at the start | 24 folders of the own files. When a file was opened is known only in one browser | Rehearsal, unit tests, Chromium |
| Folders, list and tiles, path, Back button | 5,000 items per folder | Rehearsal, Chromium and Firefox |
| **Sorting** in seven ways, groups by kind or date, an order for a single folder, and filters, inside the search bar | Kept in one browser | Unit tests, Chromium |
| Upload of files and whole folders, with pause and resume | 2 GiB per file, 2,000 files at once. The page has to stay open | Rehearsal, with real interruptions |
| Download, compared with the server's checksum | 2 GiB per file | Rehearsal |
| Download of a folder or several items as one ZIP file | 2 GB, 2,000 files and 2,000 folders together. The page has to stay open | Rehearsal, Chromium and Firefox, unpacked with Python |
| Rename, move, delete, restore, delete forever | Within one space. Nothing is replaced | Rehearsal, unit tests |
| Two folders side by side: copy and move from one to the other. A file with the same name gets a new version | Wide screens. Copies up to 2 GB and 2,000 items each; moves within one space | Rehearsal with two people, unit tests, Chromium |
| New names for several items at once, shown and checked before anything changes | In two folders side by side | Rehearsal, unit tests, Chromium |
| Two folders compared, with copying of what is missing or newer in either direction | Up to 300 folders inside them at a time | Rehearsal, unit tests, Chromium |
| Several items at once: star, move, delete, restore, delete forever | Listed items only | Rehearsal, Chromium and Firefox |
| Setup guide at the first sign-in, and three tips at their real controls. Both can be skipped and seen again | Kept in the browser, for each account | Rehearsal with real sign-ins, unit tests, Chromium with keyboard, phone and dark |
| **Details** of a file or folder, and **Who can open this** with the reason for each person and an end to it | Own spaces, 32 folders deep. Not who changed a file, and not if it is in a backup | Rehearsal with two people, unit tests, Chromium |
| Sharing with single people who can view or change; **Shared** page with both directions | People who signed in once. No end date, groups or links | Rehearsal with two people, unit tests, Chromium and Firefox |
| New versions of a file; list, download and restore of earlier ones | Same kind of file. Only owners and managers see versions. Deleted after the number of days that the operator sets, or kept | Rehearsal, also after a backup was restored; driver and unit tests; Chromium and Firefox |
| Viewer for images, audio, video and plain text | 32 MiB; text 64 KiB. No SVG, PDF or office files | Rehearsal |
| Previews of pictures | JPEG, PNG, GIF, WebP, BMP and TIFF up to 50 MB. No HEIC, PDF or video | Rehearsal |
| Stars kept for each person, **Starred** and **Recent** pages | 500 starred items, 100 recent files | Rehearsal |
| **Settings**: files and folders, trash, AI, support and about | Kept in one browser. No AI features yet. A report is saved as a file, not sent | Rehearsal, unit tests, Chromium |
| **Writing** plain text, Markdown and other text files, and new ones | UTF-8, up to 1 MB. One person at a time; a change by somebody else is noticed and both are kept. See the next line for documents | Rehearsal, unit tests, Chromium |
| **GoreeMark and Markdown as a page**, changed in place, with ticks, tables, charts, sums, quizzes and forms | Up to 256 KB, read by GoreeMark's own engine. No pictures and no `.gmdx` packages yet | Rehearsal, unit tests, Chromium |
| **Analytics**: kinds of files, months, largest files, files with the same content | The own files only, up to 500,000. Months are noted from the first use on, when Drive is opened | Rehearsal, Go and unit tests, Chromium |
| **Profile** with a photo of one's own, cut to fit | JPEG, PNG and what the browser can read. The photo of GoreeCloud Identity cannot be used yet | Rehearsal with two people, unit tests, Chromium |
| **Search window** (Ctrl+K) for all of Drive and what others share, by words, type, date and folder; searches can be kept | Names only, not what is written in files. 100 results. Kept in one browser | Rehearsal with two people, unit tests, Chromium |
| Search in the open folder and below it | File names only; 32 folders, 100 matches | Rehearsal, unit tests |
| **Colors and signs for folders**, kept on the server and seen by everybody who can open the folder | 20 colors, 144 icons with a search. Also in the Android app | Rehearsal with two people, unit tests, Chromium |

See [Web interface](WEB-INTERFACE.md), [Workspace](WORKSPACE.md),
[Clients](CLIENTS.md) and [Organization](ORGANIZATION.md).

## Server

| Feature | Limits | Evidence |
| --- | --- | --- |
| Backend-only container that checks its configuration before it starts | One server, local storage | Rehearsal with refused configurations |
| **Deleting from the trash by age**, if the operator wants it | One rule for all, in whole days. Off by default | Rehearsal, Go and unit tests |
| Space limit for each person, also for spaces that exist already | The trash is not counted | Rehearsal |
| Uploads, moves and restores never replace a file that appeared meanwhile | `posix` storage driver | Tests with simultaneous writers |
| Invitation of another person to a folder, read-only access and its end | Through the server's interface only; the clients do not offer it | Rehearsal |
| Removal of expired unfinished uploads | At intervals set by the operator | Rehearsal |
| Backup, destruction and restore of all data | Offline copy of the volumes | Rehearsal |

The upstream source also contains links, revisions, app tokens, notifications and
audit logging. They are part of the import, but the clients do not offer them and
they were not verified here.

## Android

| Feature | Limits | Evidence |
| --- | --- | --- |
| Sign-in in the phone's browser; the session survives a restart and is encrypted on the phone; signing out ends it at the provider too | The provider has to know the app's redirect address | Unit tests, real server with the test provider |
| **Dashboard** with what was opened or changed last and the pinned folders; a search bar that is always there, with order and filter | No "what happened" yet | Unit tests, real server, drawn screens, one phone |
| **Icon and color of folders**, the same as on the web | 20 colors, 144 icons with a search | Unit tests, real server with two people, drawn screens |
| **Files without a connection:** a file or folder is kept on the phone and stays up to date | Files up to 2 GB, only on Wi-Fi at first, to be read and not changed. A right that was taken away takes the copy along | Unit tests, real server with two people, drawn screens |
| **Viewer** for photos and videos over the whole screen, with sharing, star, keep offline, details and trash | What Android can show. Videos piece by piece from the server | Unit tests, real server, drawn screens |
| **Player** for music and recordings: pause, the next one, behind other apps, with headphones and on the locked screen | What Android can play. Piece by piece from the server, or from the copy on the phone | Unit tests, real server, drawn screens |
| **Badges** for every file and folder, and a page that shows what is on its way | Pause, go on, try again | Unit tests, drawn screens |
| **Uploads in the background** | One after another. They go on while another app is open, not after Android ended Drive | Drawn screens |
| My files, Recent, Starred, Shared and Trash, with previews, sorting and search by name | 5,000 items per folder | Unit tests, real server, one phone |
| **Details** of a file or folder, and **Who can open this** with the reason for each person and an end to it | Own spaces, 32 folders deep. No sharing with someone new yet; earlier versions are only counted | Unit tests, real server, one phone |
| New folder, rename, move, star, trash, restore, delete forever | One item at a time | Unit tests, real server |
| Uploads and saving to the phone that continue after a lost connection, compared with the server's checksum | 2 GiB per file. The app has to stay open | Unit tests, real server with broken connections, one phone |
| Choice for screenshots, reporting a problem, first steps | Reports go through an app that the person chooses | One phone |

See [Android app](ANDROID.md).

## Tools without an interface

- [Offline integrity check](INTEGRITY.md) with SHA-256.
- [Comparison of two file inventories](REPLACEMENT.md#migration-evidence) for a
  migration, and a recovery drill with made-up data.

## Server transfer rules in detail

### Conditional server downloads (development)
The downstream WebDAV/data-transfer path now forwards explicit version preconditions and evaluates returned storage metadata before responding; stale If-Match is rejected and stale If-Range does not produce partial content. This is not atomic-snapshot qualification. See [Server consistency](SERVER-CONSISTENCY.md).

### Exclusive upload admission (development)
The downstream backend carries explicit create-only WebDAV upload conditions through CS3 and the coordinator, restricts admission to the separate-blob exclusive-creation path, and refuses occupied placeholders before cleanup registration. See [Exclusive upload](EXCLUSIVE-UPLOAD.md). Real disposable local-driver concurrent creation, rejected-node/blob cleanup, quota refusal and truncated-source rejection have passed. Uploads of the web client use this path since December 22, 2026.

### Persisted exclusive upload sessions (development)
Actual coordinator and local disk-store tests cover competing preinitiated uploads, checksum and permission denial, bounded simple upload lengths, and resumable adapter offset recovery after store reconstruction. The common finish path now checks staged byte length before exclusive publication. Uploads of the web client use this path since December 22, 2026.

### Transfer gateway admission (development)
The gateway requires the existing HS256 transfer-token algorithm, audience, expiry and issued-at contract, rejects duplicate token headers, and omits raw rejected tokens from its explicit rejection log. Actual loopback HTTP tests cover request-size refusal and exclusive concurrent upload completion. See [Exclusive upload](EXCLUSIVE-UPLOAD.md); production Identity and full WebDAV/TUS lifecycle remain unqualified.

### HTTP TUS resume qualification (development)
Real loopback TUS HEAD/PATCH tests verify persisted offset recovery after receiver reconstruction, invalid-token refusal, stale-offset and excess-chunk rejection, final resource identity and SHA-256 readback, session cleanup and completed-session replay refusal. Production user authentication remains unqualified.

## Headless synchronization in detail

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
