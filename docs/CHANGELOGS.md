# Changelog

There is no release yet. Every entry is a development change.
"Test instance" means a private test installation, not a release. Dates are US
Central time. Each change passed the hosted checks for its exact revision unless
noted. Details are in the linked documents and in the pull requests.

## Unreleased

| Date | Change |
| --- | --- |
| January 2, 2027 | **Outlines while files load, and a page of Drive's own without a connection**, in the web app. Drive tries again by itself. A device keeps that page and nothing else of Drive ([details](WEB-INTERFACE.md#waiting-and-no-connection)). |
| December 27, 2026 | **GoreeMark documents and Markdown are pages now**, and are changed right on the page. New GoreeMark documents begin in the New menu. |
| December 27, 2026 | If the connection breaks while Drive is loading, the page loads itself again instead of staying at “Loading…”. |
| December 27, 2026 | A click in the moment in which an open folder brings itself up to date is not lost any more. |
| December 27, 2026 | **The trash can empty itself by age**, with `DRIVE_TRASH_DAYS`. The page tells the rule and how many days each item has left. |
| December 27, 2026 | **Text and Markdown can be written in Drive.** New files and existing ones, stored by themselves as new versions; a change by somebody else is never overwritten. |
| December 27, 2026 | **Analytics** in the settings: what takes the space by kind, the space used in each month, the largest files and files that are here more than once. The server counts; nobody else sees it. |
| December 27, 2026 | **What happened** on the dashboard, and a **profile page** with a photo of one's own. The server records activities now and draws every photo anew, so nothing hidden in it is kept. |
| December 27, 2026 | **Dashboard, search bar and folder looks** in the web app. Drive opens with the last files and the pinned folders. The search bar is always at the top, with Sort and Filter inside it; there are more ways to sort, groups, and an order for a single folder. Folders have colors and signs that the server keeps. The trash is a page of the settings. |
| December 27, 2026 | Server and web image: packages with repaired security problems, golang.org/x/net 0.64.0 with the versions it needs, and current OpenSSL and BusyBox in the web image. Nothing changes for people. |
| December 27, 2026 | The web app has no Refresh button any more. An open folder keeps itself up to date: when you come back to the page, when the network is back, and once a minute. Nothing jumps, and filters and focus stay. |
| December 27, 2026 | Follows the current GoreeCloud UI (ed63fb2e). None of the files that Drive uses changed. |
| December 27, 2026 | Settings, **Programs**: the owner lets a program into the whole Drive, to read or also to change, sees it there and ends it. `DRIVE_PROGRAM_OWNER` names the one person who can do that where several people use a server. |
| December 26, 2026 | New: [Drive as a folder](FOLDER.md) on a computer of yours, with a key of its own that is made there and can be ended alone. |
| December 26, 2026 | Web client and Android app 0.4.1-dev: Drive has a **new icon**, a box with its cloud on the front and files going in. The browser tab and the header show simpler drawings of it, and home screens get versions for their own shapes. |
| December 26, 2026 | Takes over the current GoreeCloud UI (917c489e). It can keep AI connections per account on Android, which Drive does not use yet. |
| December 26, 2026 | Web client: a link to one item also opens what somebody **shares with this person**, down from the shared folder. What the folder is in stays hidden. |
| December 26, 2026 | Web client: a **link to one item**, `/f/<ID>`, opens it where it is today, also after it was moved or renamed, and after the sign-in. The ID gives no right. |
| December 26, 2026 | Server: the owner of a personal space can let a **program account** into the whole space, see it and end it. Only accounts that the operator names in `DRIVE_PROGRAM_ACCOUNTS` can be let in. They cannot let anybody in or empty the trash. |
| December 26, 2026 | Server: **emptying the trash** of a space now needs the right to delete for good. Before, everybody with the right to edit a whole space could empty its trash. |
| December 25, 2026 | Web client: **Settings** with files and folders, AI, support and about. An uploaded file whose name exists already now becomes a new version of it, or is kept under a second name or left out, as chosen. The same content is not sent twice. The page says which revision it is, and when the server has a newer one. |
| December 25, 2026 | Web client: a list, a search or a star no longer fails when the network changes at that moment. Chromium drops all requests of a secure connection then; it was also why single requests were lost in the rehearsal. |
| December 25, 2026 | Web client: a **search window** (Ctrl+K) that finds names in all of Drive and in what others share, by words, type, date and folder. It opens the result, shares it or shows who can open it. Searches can be kept in this browser. It cannot look inside files yet. |
| December 25, 2026 | Takes over the current GoreeCloud UI (9bb55128). It changes the sidebar for Android, which Drive does not use. |
| December 25, 2026 | Web client, in two folders side by side: **Rename** for several items at once, with all new names shown first, and **Compare folders**, with copying of what is missing or newer in either direction. |
| December 25, 2026 | Web client: **Two folders side by side**, with copying and moving from one to the other. A file with the same name gets a new version, and what it had is kept. Copies are compared afterwards. |
| December 25, 2026 | Web client: a single request that is lost while the page opens no longer leaves it without a way to sign in. |
| December 25, 2026 | Android 0.4.0-dev: **Share with someone** and **Earlier versions**, which can be saved as a copy or restored. A new setup guide and three tips replace the welcome steps. |
| December 25, 2026 | Web client: a setup guide at the first sign-in, and tips at the controls they are about. Both can be skipped, and seen again from the account menu. |
| December 25, 2026 | Takes over the current GoreeCloud UI (8288795). Its new sidebar for phones is not used: on a phone, Drive has its bar at the bottom. |
| December 25, 2026 | Android 0.3.0-dev: **Details** in the menu of a file or folder, and **Who can open this**, as in the web client. A share can be ended there after a question. |
| December 25, 2026 | Web client: **Details** beside the files, with a picture, when a file was changed, its earlier versions and its size. **Who can open this** shows on which folder each person comes in, why, and ends that share after a question. The people who can open a folder are shown beside its name. The right to change something is now called "Can change" everywhere. |
| December 25, 2026 | The import and all work on the server and the clients are on `main`. |
| December 25, 2026 | Takes over the current GoreeCloud UI (2b80ab4). Drive looks and behaves as before: the new frosted glass and the shared AI settings are not used yet. |
| December 25, 2026 | Web client on phones: the navigation bar at the bottom keeps its place while the list scrolls. The page itself no longer scrolls, only the frame above the bar does, so the browser cannot stretch the bar or push it with its address bar. |
| December 25, 2026 | Android 0.2.1-dev: the navigation bar stays at the bottom when the keyboard opens and closes. Before, it slid up onto the keyboard and back. The keyboard closes after a search and when the list is scrolled, and Back and Next keep their place in the welcome steps. |
| December 24, 2026 | The Android app can have a client of its own at the provider (`DRIVE_OIDC_ANDROID_CLIENT`), so that only the phone stays signed in for long. Rehearsed with GoreeCloud Identity. |
| December 24, 2026 | New Android app: sign-in in the browser, all lists of the web client, changes, uploads and downloads that continue after a lost connection. It replaces the read-only development client. The server also names the sign-in scopes for Android. |
| December 23, 2026 | Earlier versions can be deleted after a number of days that the operator sets (`DRIVE_VERSION_DAYS`). The page says how long they are kept. |
| December 23, 2026 | An upload starts again by itself if the connection breaks before anything was sent. Back no longer needs a second press after something was closed. |
| December 23, 2026 | A file can get a new version; earlier versions can be downloaded and restored. Fixed in the server: earlier versions had the checksum of the present content, and a wrong date after a restore. |
| December 23, 2026 | Files and folders can be shared with other people, to view or to edit. The Shared page lists both directions. Fixed: the page did not open for a person with whom something was shared. |
| December 23, 2026 | A folder or several items can be downloaded together as one ZIP file. Downloads below 32 MiB show their progress. |
| December 23, 2026 | Several items in the trash can be restored or deleted forever together. Shared UI source updated. The six documents that every GoreeCloud repository keeps are complete. |
| December 23, 2026 | Drive shows its own icon. |
| December 22, 2026 | Several items can be starred, moved or moved to the trash together. New **Recent** page. |
| December 22, 2026 | **Fixed (server):** a search answer never expired for a client that asked more than once a second. |
| December 22, 2026 | Previews of pictures in the list and the tiles. Stars are kept on the server, with a **Starred** page. |
| December 22, 2026 | New web interface and sign-in page: navigation, New button, item menus, tiles, viewer for images, audio, video and text, space in use, working Back button. |
| December 22, 2026 | **Fixed (server):** the space limit that is enforced is also the one that is reported. |
| December 22, 2026 | Upload of whole folders, and up to 2,000 files at once. Items in the trash can be deleted forever after a question. |
| December 22, 2026 | Files of up to 2 GiB. Uploads and large downloads continue after a lost connection. A space limit for spaces that already exist. Expired unfinished uploads are removed. |
| December 22, 2026 | Up to 200 files at once, also by dropping them on the page. |
| December 22, 2026 | Rename, move, delete to the trash and restore in the web client. |
| December 22, 2026 | Folders, uploads and downloads after sign-in at the operator's identity provider. |
| December 21, 2026 | Web sign-in with OpenID Connect and PKCE, and one web container in front of the backend. |
| December 21, 2026 | Container for the backend alone, which refuses to start with an unsafe configuration. |
| Until December 17, 2026 | Import of OpenCloud v9.3.0, removal of its user interfaces, first web and Android development clients, headless synchronization commands. |

## Security changes

| Date | Change |
| --- | --- |
| January 2, 2027 | **Android 0.9.0-dev: photos and videos open in Drive.** Over the whole screen, one after the other with a swipe. Two fingers or a double tap make a photo larger, and then the photo itself is fetched so that it stays sharp. Videos play without waiting for the whole file, with ten seconds back and on, sound off and full screen. Share, star, keep offline, details and trash are below. The details show when a photo was taken and say if it holds the place. |
| January 2, 2027 | **Android 0.8.0-dev: a player for music and recordings.** They play in Drive without waiting for the whole file, go on behind other apps and with the screen off, and obey headphones and the locked screen. Sound stops for calls and when the headphones are pulled out. Swiping the player away ends it. “Open with another app” is still in the menu. |
| January 2, 2027 | **Android 0.7.0-dev: files without a connection, badges and Syncing.** “Keep offline” brings a file or folder with everything in it to the phone and keeps it up to date, only on Wi-Fi unless that is changed. Without a connection Drive shows what is kept. Every file and folder has a badge: only in Drive, on this phone, downloading, uploading, syncing, waiting, paused or did not work. The page Syncing shows what is on its way, with pause, go on and try again. Uploads and downloads go on while another app is open, with a notice that names no file. Signing out removes everything from the phone. |
| January 2, 2027 | **Android 0.6.0-dev: a new bar, Media, layouts and choosing several.** The bar has Home, Drive, Media, Starred and Menu; Recent, Shared and the settings are in Menu. Media shows photos and videos by day, folders with photos as albums, videos and sound. Files are shown as a list, a compact list, tiles or large pictures. Hold a file to choose several, and share, move, star or delete them together. Share is first in the menu of a file or folder. |
| January 2, 2027 | **New folders (web and Android):** redrawn, with 20 colors and 144 icons in 12 groups, and a search for them. Documents, Pictures, Photos, Music, Videos, Scans and Archive get an icon by themselves. The icons are from Phosphor (MIT License). Looks chosen before keep their meaning; an older app or page shows a folder with a new color or icon as a plain one. |
| January 2, 2027 | **Fixed (web and Android 0.5.1-dev):** emptying a full trash looked frozen. Each item waited for the answer to the one before, and its line stayed until all were gone; the phone did not even say how far it was. Up to six items now go at once, each line disappears when the server has confirmed it, and the phone counts and can be told to stop. Whoever leaves the page and comes back sees what is left. Only the items that were listed are deleted, as before. |
| January 1, 2027 | Android 0.5.0-dev: opens with a dashboard. The search bar is always at the top, with the order and a filter in it. Folders have the colors and signs of the web client, and can be pinned. Six ways to sort, the other way round, and an order for one folder alone. The trash moved into the settings and says how many days are left. Files have the filled icons of the web client. |
| January 1, 2027 | **Security:** `go-chi/chi` 5.5.0 and `gobwas/ws` 1.6.1. The versions before have known weaknesses (GO-2026-6824, GO-2026-6940, GO-2026-7150) in parts that Drive does not call. |
| January 1, 2027 | **Security:** updates the libraries behind ten warnings of GitHub. `go-jose/v3`, which has no fixed release, is gone: `lico` 0.70.0 and `oidc-go` 1.3.0 use `go-jose/v4` 4.1.9. The OpenTelemetry exporters are 1.48.0 (traces) and 0.24.0 (logs); `crewjam/saml` is 0.6.3 and `goxmldsig` 1.6.1. The bundled sign-in service, which Drive does not start, now refuses a lookup without a session or for somebody else. Stored data does not change. |
| January 1, 2027 | **Fixed (web):** signing out while Analytics was still counting left an unhandled error in the browser. |
| January 1, 2027 | **Fixed (web):** the trash, opened while Drive was still reading a list, said that Drive is busy and stayed empty. It now waits for the list, at most nine seconds. |
| December 29, 2026 | Protected-main MOVE preflight checks reviewed source ETags before touching the destination; no-overwrite collisions refuse competing destination publication in the storage tree. Source atomicity is not established. |
| December 26, 2026 | Updates the compression library klauspost/compress from 1.20.1 to 1.20.2. A damaged Zstandard file could make the program that reads it stop (GHSA-fpmh-frq8-7rj8). Only this package was replaced. The changes that Drive made to its other server libraries stay as they are. |
| December 22, 2026 | **Fixed (server):** a move or a restore could silently replace a file that was created at the same moment. Both now refuse. See [Workspace](WORKSPACE.md). |
| December 22, 2026 | The service that makes previews checks no permissions itself, so the admission check refuses a configuration that makes it reachable from outside. Previews are never written to the disk. |
| Until December 17, 2026 | Conditional downloads and create-only uploads are enforced by the server. See [Server consistency](SERVER-CONSISTENCY.md) and [Exclusive upload](EXCLUSIVE-UPLOAD.md). |

## Changes that need an action from operators

| Date | Action |
| --- | --- |
| December 27, 2026 | New setting `DRIVE_TRASH_DAYS`. Without it nothing changes: things stay in the trash until somebody deletes them. |
| December 22, 2026 | `deploy/backend/compose.yaml` has new settings for previews. The backend refuses to start without them. |
| December 27, 2026 | The route table has to be created again (`init routes`) for what happened. Without it the dashboard shows the files changed last instead. |
| December 22, 2026 | The route table has to be created again (`init routes`) for uploads. See the [deployment guide](../deploy/backend/README.md). |
