# Android app

Kotlin and Jetpack Compose with the Material 3 Expressive components of
GoreeCloud UI. The version line 0.2 replaces the read-only development client of
version 0.1.0-dev, which worked with pasted tokens and fingerprints.

It is a development version. There is no release.

## What it does

| Area | Works | Limits |
| --- | --- | --- |
| Sign-in | In the phone's own browser, at the provider that this Drive names. The app never sees the password | Needs a browser. Someone who is already signed in there does not type anything |
| Staying signed in | The session renews itself and survives closing the app and restarting the phone | As long as the provider allows. Signing out also ends it at the provider |
| Dashboard | Opens first: what was opened or changed last, the pinned folders, and what changed lately. Pins are kept on the server and are the same on the web | 24 pinned folders. Not yet what other people did |
| Search bar | Always at the top, with the order and the filter in it. In a folder it searches there, everywhere else in all of Drive | Names only |
| Order | Name, last changed, last opened, size, kind, color of the folder; the other way round, with or without folders first, and for one folder alone | No "date added" and no "shared with most people" |
| Filter | Folders, documents, pictures, music and video, archives, or what has a star | One at a time |
| Icon and color of a folder | 20 colors and 144 icons in 12 groups with a search, kept on the server and seen by everybody who can open the folder | Only who may change the folder can choose |
| Files | Folders, search by name in the open folder and below, previews of pictures | 5,000 items per folder; 64 folders and 200 results per search |
| Pages | Home, Drive, Media, Starred and Menu in the bar. Recent and Shared are in Menu, the trash is in the settings and says how many days are left | 100 recent files, 500 starred items, the newest 500 each of photos, videos and sound |
| Layouts | List, compact list, tiles and large pictures, for every list | The same for all folders |
| Files without a connection | **Keep offline** in the menu. A folder comes with everything in it. The copies follow every change in Drive: on opening the app, when a list shows something newer, and about every four hours | Files up to 2 GB and at most 50,000 of them. Only on Wi-Fi at first. They can be read, not changed. 300 MB of the phone stay free |
| Photos and videos | Open over the whole screen; a swipe shows the next one. Photos can be made larger, videos play piece by piece from the server or from the copy on the phone | What Android can show. A large photo is fetched only when somebody makes it larger. Pictures over 80 MB open in another app |
| Music and recordings | Play in Drive, one after the other, from the copy on the phone or piece by piece from the server. They go on behind other apps, and headphones and the locked screen can pause them and choose the next one | What Android can play |
| Badges and Syncing | Each file and folder says where it is. **Syncing** in Menu shows what is on its way | Pause, go on and try again for each one, or for all |
| Details | Picture, last change, number of earlier versions, size, and where an item is | Not who changed it |
| Earlier versions | A list with time and size. Save one as a copy with its date in the name, or restore it after a question; what the file had is kept | Kept as long as the server is set to |
| Who can open this | Each person, on which folder they come in, since when, and an end to that share after a question | Own spaces, 32 folders deep |
| Share with someone | Find a person by name and let them view or change a file or folder | People who have signed in to this Drive once. No open links, no groups |
| First use | A setup guide of three steps, which goes on where it was interrupted, and three tips at their real controls. Both can be skipped, and seen again from **Account and settings** | Kept on the phone |
| Changes | New folder, rename, move, star, trash, restore, delete forever. Hold a file to choose several | Within one space. Nothing is replaced. Several go at once, up to six at a time; a problem stops the rest |
| Upload | Up to 200 files at once from any app that offers files; continues after a lost connection and while another app is open | 2 GiB per file. Not after Android ended Drive |
| Save to phone, open with another app | Continues after a lost connection, compared with the server's checksum | 2 GiB per file |

Not in the app yet: a photo of one's own, analytics, what other people did, writing
documents and ZIP downloads. The web client has them. Planned are scanning paper, a private
vault, and sending new photos and videos to Drive, which will be off at
first, because GoreeCloud Photos is made for that.

## Sign-in and what is stored

OpenID Connect with the authorization code flow and PKCE. The server names provider,
client ID and scopes through WebFinger with `platform=android`; the operator can give the
app a client of its own, so that only the phone stays signed in for long. The provider returns
to `com.goreecloud.drive:/signed-in`, which has to be registered there as a redirect
address. Another app could claim this address as well; the code in it is worthless
without the secret that stays in Drive.

| Stored on the phone | Where | Removed |
| --- | --- | --- |
| Address of the Drive, name, renewal token | One file, encrypted with a key that never leaves the Android Keystore | At sign-out |
| State of a sign-in that is under way | The same | When the answer arrives, or after ten minutes |
| Copies of files that were opened with another app | The app's own cache | When Drive starts again, and at sign-out |
| Files that are kept offline, and the list of them with names | The app's own storage, which no other app can read and no backup contains. Another app gets a file only when the person opens it there | When it is set to “Online only”, when it was deleted or the right to open it ended (at the next look at Drive), at sign-out, when another person signs in, and seven days after the session ended by itself |
| Sort order, screenshot choice, server address | The app's settings | With the app |
| When a file was opened here (up to 200, by identity, without names), and orders for single folders | The same. Never sent | At sign-out |

Access tokens and passwords are never written. Nothing is included in Android
backups or transfers to a new phone. Drive may use the internet, see what kind of
connection there is, go on with files or music while another app is open, look for
changes after a restart, and show a notice meanwhile if the person agrees. The notice
about files has no names in it. The one of the player shows the title, on the locked
screen only if the phone shows such things there. Drive
has no access to photos, files, contacts or the place of the phone.
Unencrypted connections and redirects are refused. Files are chosen and saved through
Android's own picker, so the app sees only what was chosen.

Each renewal token is kept before it is used, because a provider may accept each one
only once. If the server refuses a renewed token as well, the session ends.

## Changes and transfers

A change is sent once. If the answer gets lost, the app looks at the folder and says
what happened, or that it could not be confirmed. An upload never replaces a file,
and "Uploaded" appears only after the server's checksum was compared. The rules are
those of the [web client](WORKSPACE.md).

For files that are kept offline, Drive compares the tag of a folder, which changes with
everything in it, and reads only folders in which something changed. A new content takes
the place of the old one when it is complete and its checksum is right. An interrupted
download goes on where it stopped. What was moved or renamed is not downloaded again.

## Screenshots

Drive starts with screenshots blocked, because it shows private files. In the settings
people can block them, allow them until they leave the app, or always allow them. It
also covers recording and sharing the screen. The picture in recent apps has its own
choice from Android 13 on.

## Build

JDK 17 or newer, Gradle 9.4.1, Android SDK 37.1; Android 8.0 and later.

    gradle -p apps/android :app:testDebugUnitTest :app:assembleDebug
    gradle -p apps/android :app:assembleRelease -PdriveServer=drive.example.org

`driveServer` is the address that the sign-in page suggests. Without it, people type
it once. No address, credential or signing key is part of the source.

Debug builds contain `FixtureActivity`, which shows all screens with made-up files and
without a server. Release builds do not contain it.

## Tests

- Unit tests use an in-memory Drive (`FixtureDrive`) that loses requests and answers,
  refuses tokens and returns changed files.
- `RealServerTest` runs the same client against the real backend and the test
  provider of [the rehearsal](../deploy/backend/README.md#rehearse), with two people.
  It is skipped unless `DRIVE_REHEARSAL` names the address.
  With `DRIVE_REHEARSAL_BROWSER` another program does the sign-in in a browser. That is how
  the app is tested with GoreeCloud Identity and a passkey.

| Checked on December 24, 2026 | Result |
| --- | --- |
| Client against the real server: sign-in, a 23 MB upload with four broken connections, download, names, moves, stars, search, preview, a share to view, trash, renewal, sign-out | Passed |
| The same client with a separate copy of GoreeCloud Identity and a passkey: sign-in in Chromium, the files of the web client, a restart, signing out of the web client, permission taken away, sign-out | Passed |
| Screens on a phone with Android 17 (API 37) and made-up files: light, dark, landscape, large text, no connection | Looked at |
| On that phone: upload through Android's picker, rename, save back; 25 MB identical | Passed |
| Screenshots blocked on that phone | The picture is black |
| Client against the real server, December 25: finding a person, sharing to view, saving an earlier version, restoring one while the answer is lost | Passed |
| Setup guide, tips, sharing and earlier versions on that phone, December 25: interrupted and resumed, light and dark, landscape, large text | Looked at |
| Client against the real server, January 1, 2027: looks and pins with a lost answer, what another person may not change, one item by its identity, the days of the trash | Passed |
| Dashboard, search bar, order, filter, looks, pins and trash with made-up files, January 1, 2027: drawn from the app's own code in light, dark, landscape, tablet size, with large text and for an empty Drive | Looked at |
| The same pages on a phone with Android 17, January 1, 2027, with made-up files: a look saved, the order, the trash, the search with the keyboard | Looked at |
| A trash with 90 folders against the real server, January 2, 2027: 40 deleted one by one, 40 several at once, the other ten untouched | Passed |
| Media, moving, deleting and refusals for several at once against the real server, January 2, 2027 | Passed |
| The new pages with made-up files, January 2, 2027: drawn from the app's own code in light, dark, landscape, tablet size, with large text and for an empty Drive, while files are chosen, shared, moved and deleted | Looked at |
| Sign-in on a phone with a real account | Done. Daily use is not recorded yet |
| Screen reader, tablets, Android 8 to 16 | Not done |
