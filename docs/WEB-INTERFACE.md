# Web interface

What people see when they open Drive in a browser. How files are transferred and
changed is described in [Workspace](WORKSPACE.md), and sign-in in
[Clients](CLIENTS.md).

## Screens

- **Sign-in** has one button. It leads to the operator's own sign-in page.
- **Dashboard** opens right after sign-in. **My files**, **Recent**, **Starred** and
  **Shared** are next to it: at the bottom on phones, at the side on wider screens.
  **Spaces** appears only if there are other spaces. **Settings** are at the bottom
  of the side, and on a phone under the account. Details are [below](#dashboard).
- **The search bar** is always at the top, with **Sort** and **Filter** inside it and
  the account to the right. The bar at the side or at the bottom tells where one is,
  so My files and the lists have no title of their own.
  Details are [below](#sort-and-filter).
- **New** creates a folder and uploads files or a folder. Files can also be
  dropped on the page.
- **⋯** (or a right click) holds what can be done with one item. On phones it
  opens from the bottom.
- Files are shown as a list or as tiles, with a symbol for each kind, the date of
  the last change and the size.
- Pictures have a small preview, in the list and larger in the tiles. The server
  makes it ([limits](../deploy/backend/README.md#previews-of-pictures)). Only what
  is on the screen is loaded, two at a time, and kept in memory until sign-out.
- **Starred** lists the starred items of all spaces with the folder they are in.
  Stars are kept on the server for each person; nobody else sees them in this
  client. The list holds up to 500 items. It comes from the server's search, which
  learns about a change a moment later; changes made on the page show at once.
- **Recent** lists the 100 files that were changed last, newest first, with the
  folder they are in. It comes from the same search. What counts is the date of
  the last change, not when somebody opened a file. That is known only to the
  browser it was opened in, for the dashboard and for sorting.
- **Several items** can be starred, moved or moved to the trash together. The
  button at the top, a long press on a touch screen, or a click with Control
  begins to choose; a click with Shift takes everything in between. What a filter
  hides is not chosen. Each item is changed on its own: one that is refused stays
  where it is and is named with the reason. If the connection breaks, the rest is
  not tried. In Recent and Starred only the stars can be changed.
- **Download** in the ⋯ menu or for chosen items saves a file as it is, and a
  folder or several items as one ZIP file. The browser builds it from single
  downloads, which are checked like any other. The server makes no archive and
  gets no temporary copy. Together they may have 2 GB, 2,000 files and 2,000
  folders. If one file cannot be read, nothing is saved. Characters that some
  systems refuse in names become "_", and names that meet get a number.
- **Share…** in the ⋯ menu gives people with an account access to a file or
  folder. They "can view" or "can change"; both can be changed or taken back at any
  time. Nothing is shared unless somebody does this, and there are no links.
  Details are [below](#sharing).
- **Details** in the ⋯ menu, or the ⓘ button above the files on a wide screen,
  shows a picture, when the file was changed, its earlier versions and its size.
  On a wide screen the details stay beside the files: the first click shows an item
  there and the second opens it. The keyboard opens at once. On a phone they are a
  page of their own. The browser remembers only if they were open.
- **Who can open this** in the details names every person, on which folder they
  come in, and when that was shared. Details are [below](#who-can-open-this).
- **Upload new version…** gives a file new content. It keeps its name, place,
  shares and stars. **Earlier versions…** lists what it had before, to download or
  to restore. Details are [below](#earlier-versions).
- **Shared** lists what others share **with me**, with their name and what one may
  do, and what is shared **by me**, with whom.
- The **Trash** is a page of the settings. Several items can be brought back or
  deleted forever together.
  If the operator set `DRIVE_TRASH_DAYS`, the page says how long things stay and how
  many days each of them has left; the server deletes them after that.
  Folders are restored before what was in them. Deleting forever asks first and
  names what is lost.
- The search field filters the open folder while typing. Enter also searches the
  folders inside it. On a phone it opens the search window instead.
- Uploads have a panel of their own. It closes by itself when everything arrived.
- The space in use is shown at the side, and under the account on phones.
- When the network changes, for example to another Wi-Fi, the browser drops what is
  under way. Lists, searches and stars are then asked for again, twice at most. A
  change is never sent twice: Drive looks into the folder to see what happened.

## Waiting and no connection

- **While files load,** their outlines stand where they will be: lines, tiles, or the
  cards of the dashboard. They appear only after a moment, so a fast answer does not
  make them flash. The search bar and the navigation are real from the start.
- **A list that cannot be read** because nothing was reached gives way to a page that
  says so. "You are offline" means that the browser has no network. "Drive does not
  answer" means that it has one and still gets no answer. An answer that says no,
  such as a missing right, is told as before.
- **Drive tries again by itself:** when the network is back, and otherwise after 3, 10,
  30 and then every 60 seconds. The page stays still meanwhile.
- **What is on the screen stays there.** An open list is never replaced because a later
  request fails.
- **Opening Drive without a connection** shows the same page instead of the one of the
  browser. A service worker keeps six files for it, which are the same for everybody
  and hold nothing private. It steps in only when a page of Drive cannot be opened, or
  when the web server answers 502 or 504.
- **Taking it back:** build with `WITHDRAW_OFFLINE=1`. Each device then deletes what it
  kept the next time it opens Drive.
- With less movement set on the device, all of it is still.

## Dashboard

- **Pick up where you left off** shows the three files that were opened in this
  browser or changed last.
- **What happened** tells who added, changed, moved, renamed, deleted or shared what in
  the own files, newest first. The same with several files of one folder within an hour
  is one line. The server keeps up to 6,000 such notes for a folder; who only looked at
  a file is not recorded. Without the server's record, the files changed last are
  named here.
- **Pinned folders** are chosen here, or with **Pin to the dashboard** in the ⋯ menu
  of a folder. Up to 24 folders of the own files can be pinned. The server keeps them
  as a property of the person's own space, so they are the same on every device.
  Folders that others share cannot be pinned yet.
- **Start something new** makes a folder or uploads into My files.

## Profile

**Settings, Profile** shows the name from the sign-in page and lets a person choose a
photo for Drive, or none. The browser cuts it to a square of 512 pixels and draws it
anew, and the server does so again, so the place where it was taken and other hidden
details are gone. A photo may have up to 1 MB and 1,024 pixels on each side when it
arrives. Everybody who can sign in to this Drive can see it; only the person can change
or remove it.

**Analytics** in the settings shows how the own files use the space: what each kind of
file takes, the space used in each month, the largest files, and files whose content is
exactly the same. The server does the counting (`GET /graph/v1beta1/me/drive/analytics`),
for the signed-in person and that person's own space only. It answers 202 while it counts,
keeps the result in memory and writes it nowhere. Drive notes the space of the present
month when it is opened, as a property of the person's own space. It never guesses earlier
months, and deletes nothing by itself.

## Writing a text

**New, Text or Markdown** asks for a kind and a name and opens an empty page. **Edit** in
the ⋯ menu, or in the window that shows a file, opens a text that is there: files such as
`.txt`, `.md`, `.gmd`, `.csv` and source code, in UTF-8 and up to 1 MB. Markdown and
GoreeMark are shown as a page, see below.

- What is written is stored 15 seconds after the last key, with Ctrl+S, and when the page
  is left, also with Back or a click elsewhere in Drive. Every time, the file gets a new
  version; the one before stays in **Earlier versions**.
- A new file exists once something is written in it. If its name is taken by then, it
  gets a number.
- If somebody else changed the file meanwhile, nothing is replaced. **Save mine as a
  copy** keeps both. A star or a color does not count as a change.
- If Drive cannot store the text, it says so, and leaving asks first. If the sign-in ends
  before the text is stored, the browser downloads it, so it is not lost.
- Line ends and the mark at the beginning of a file stay as they were. A file with signs
  that would be lost is not opened for writing.

## GoreeMark and Markdown as a page

**New, GoreeMark document** begins a document. Files ending in `.gmd` and `.md` open as a
page right away; **Source** shows the text behind it. GoreeMark's own library reads them, as
WebAssembly in the browser: Drive has no parser of its own. The module imports nothing, so
it cannot reach the page, the network or files. Nothing from a document becomes HTML.

- A click on a part changes it in place. Its signs, such as the fences of a chart, stay out
  of the way, and the rest of the file stays byte for byte. Escape or a click elsewhere
  shows the page again. Enter begins a new part or the next item of a list.
- A tick box is ticked right on the page. The tools add bold and italic words, links, lists
  of things to do, tables, charts and sums. Ctrl+Z on the page takes back a change.
- A chart or sum that does not fit yet stays open and says how it is written. A document
  with a mistake says in which line it is.
- Web and mail addresses open in a new tab. A link to a file leads to it from the folder of
  the document. Other addresses lead nowhere.
- What somebody enters in a form of a document is not saved in it.
- Where a document cannot be changed, for example in a folder shared for viewing, or in
  Recent, it is shown for reading only. **Edit** leads to its folder first, if it is one's
  own.
- Up to 256 KB. Pictures are named, not shown yet: they belong to `.gmdx` packages, which
  Drive does not open.

## Sort and filter

- **Sort** puts a list in order by name, last change, last opening, size, kind, folder
  color, or the number of people an item is shared with. **Other way round** turns the
  order. What is not known, such as the size of a folder, comes last either way.
- **Put in groups** adds headings by kind or by date.
- An order counts for every folder. With **Only for this folder** a folder has one of
  its own. Recent, Starred and Shared always have their own.
- **Filter** shows one kind of file, or only what is starred. On the dashboard it opens
  the search window. A filter ends when another folder is opened.

## Colors and signs of folders

**Color and icon…** in the ⋯ menu gives a folder one of 20 colors and one of 144
icons. They are in 12 groups, and **Find an icon** looks for them by name and by other
words. Folders named Documents, Pictures, Photos, Music, Videos, Scans or Archive get
an icon by themselves until somebody chooses one. Everybody who can open the folder sees them, and whoever may change what is in
the folder can change them. The server keeps them as the WebDAV property `look` in the
namespace `http://goreecloud.com/ns/drive`, for example `green home`. Names that are not
known here count as no look. Names are added and never change their meaning.

The icons come from [Phosphor Icons](https://phosphoricons.com) (MIT License).
`third_party/phosphor/make.mjs` writes them for the web page and the Android app at once,
and the build stops when one of the two files was changed by hand.

## Search window

Ctrl+K, or ⌘+K on a Mac, opens it from everywhere. It looks for names in all of
Drive and in what others share, or only in the open folder and below it.

- **Words** may stand anywhere in a name, and all of them must be there. Quotes
  find exact words. A minus leaves words out.
- **Any type** and **Any date** narrow it down, also without a word.
- The arrow keys choose a line and Enter opens it. A file opens in its folder.
- **Do something** shares the first file that was found, or shows who can open it.
  It is there only for spaces the person manages.
- **Keep this search** remembers words, type and date in this browser. Kept
  searches are shown when the window opens. At most 20.

The server's index gives the answer, with at most 100 items. It learns of a change
a moment later, and does not know what is written inside files. It answers only
with what the person may open. What is found is opened through the ordinary
listing of its folder, which is where rights are checked again.

## Settings

The button beside the account opens them; on a phone they are in the account menu.
They lie over the files. Back leads out one step at a time. "Find a setting" also
finds what a setting is called elsewhere.

- **Files and folders:** list or tiles, space between rows, the usual order, folders
  first, and whether the end of a file name is shown. Only the end of a known kind is
  left out, and a screen reader still says it. Drive can also ask before something
  goes to the trash.
- **When a name exists already** decides what an upload does. As a rule the file
  becomes a new version of the one that is there, which is kept as an earlier version.
  It can also be kept under a second name, such as "Plan (2).pdf", or left out. A file
  up to 32 MB whose SHA-1 is the same as on the server is not sent again.
- **Programs** shows which programs may work in the whole Drive. The owner lets each one
  in, to read or also to change, and ends it here; it is out at once. The page is there
  only for whoever can let a program in, or has one inside. What the server says after a
  change decides what is shown. See "Programs" in `deploy/backend/README.md`.
- **AI** says that Drive has no AI features yet. It asks for no address and no key.
- **Support:** a report of a problem, the first steps, answers and known problems. The
  report is shown before it is saved. It holds what was written and, if wanted, the
  revision and what the browser calls itself. Drive does not send it yet.
- **About:** the revision, whether the server has a newer page, what is new, licenses,
  and whether the server answers.

The other parts of the approved drawings are left out until they work.

## First use

- A setup guide opens at the first sign-in of an account in a browser: what Drive is,
  list or tiles, who can see files, and the first files. Four steps; it can be skipped.
  An interrupted guide goes on where it was. Escape and Back lead one step back.
- Then three tips appear, each at its real control and only when that control can be
  used: New, the ⋯ menu, and who can open an item. Using the control answers the tip.
  "No more tips" ends them.
- Both can be seen again from the settings, under Support. That changes no
  setting and no file.
- The browser keeps the step and the tips that were seen, for each account under the
  start of a fingerprint. The account is not named, and nothing is sent.

## Two folders side by side

A button above the files shows a second folder beside the open one, on pages at least
1,100 pixels wide.

- The side with the dot is the active one. New, uploads and the search belong to it.
- Items are chosen on one side at a time and go to the other one. While something is
  chosen, the other side can be browsed for the right place. Without a choice, using a
  side makes it the active one.
- **Copy.** A file with the same name there gets the content as a new version, so the
  content before is kept as an earlier version. The page says so first, and afterwards
  whether it found that version. Nothing is put over a folder with the same name,
  because the server would delete that folder.
- **Move** works within a space. Onto a file with the same name, the content goes as a
  new version, and the item goes to the trash as soon as that is certain.
- The answer of the server is not enough, because it can skip parts of a folder. The
  copy is read again and compared by names and sizes. If a part is missing, it is said.
- One item may hold 2 GB, 2,000 files and folders, and 64 levels. Folders from others
  can be a source, and a destination if the person may change them.
- **Rename** gives several chosen items new names: a text in front, other words, or a name
  with numbers. All new names are shown and checked first. While one of them is taken or
  does not work, nothing starts. The end of a file name stays.
- **Compare folders** lists what is only on one side, what differs, and what is the same.
  Names, sizes and dates are compared. Files with the same size and another date are
  compared by the SHA-1 which the server keeps. Folders with the same name are compared
  with everything in them, up to 300 folders at a time, and can be opened on both sides.
  What is missing or newer is chosen for copying at first. Nothing is deleted.
- Back returns to the step before, on both sides. The view is not remembered after a
  reload.

## Sharing

- People are found by at least three letters of their name. The server knows only
  people who signed in to Drive once, and tells nothing about them but the name.
- "Can view" is to look and download. "Can change" is also to upload, create,
  rename, move and delete inside the folder. Only the owner can share further.
- A folder is shared with everything in it. For an item inside of a shared folder
  the dialog names the people who can open it through that folder.
- After each change the list is read from the server again, and only this is
  shown. If a connection breaks, the list decides whether the change was made.
- Whoever loses access cannot open the item from the next request on. Copies that
  were downloaded before remain.
- What somebody deletes in a shared folder goes to the owner's trash. Only the
  owner can bring it back.
- Shared folders open by themselves: where they are at the owner's stays hidden.
  They cannot be starred, and do not appear in Recent and Starred.
- The page offers only what the person may do. This is a convenience; the server
  checks every request by itself.
- Not offered yet: an end date, groups, leaving a share, and messages about new
  shares. An end date or a right that was set elsewhere is shown.

## Who can open this

- The page reads the rights of the item and of each folder above it, and shows
  where each person comes in. What it shows is what the server enforces.
- **Stop sharing** names the folder or file it ends and what follows from it, and
  asks first. If somebody can still open the item in another way, it says so.
- The people who can open the present folder are shown beside its name.
- In a space of several people it says "Everyone in" that space. It does not name
  them.
- In what others share, only who shares it and what one may do is shown.
- If the rights cannot be read, it says that, and never that nobody else has access.
- The person who runs the server can reach the files stored on it. The page says
  that too.
- Not shown yet: who changed a file, and whether it is in a backup. The server does
  not tell this.

## Earlier versions

- The server keeps the content that a new version, a restore or another program
  replaces. The operator sets for how many days; the page says so. The days count from
  the moment the content was replaced. After that the version is deleted for good.
- Restoring a version keeps the present content as an earlier version, so it can be
  undone. Nothing in this page deletes a version.
- A new version must be the same kind of file. If the file was changed since it
  appeared on the screen, the upload is refused. If it changes during the upload,
  both contents are kept and the page says so.
- A downloaded version has its date in the name. Up to 32 MiB it is compared with
  the checksum of the server.
- Only people who own the file or manage its space see its versions. Someone who
  can edit a shared file can upload a new one, and the owner can bring back the old.
- Versions take up space on the server, but do not count toward the space of the
  person.
- One version stays longer: the content that a restore replaced is kept as long as the
  file still has the restored content.

Common images, audio and video of up to 32 MiB and plain text of up to 64 KiB
are shown when they are opened. They are downloaded for this and checked like a
download. Text is never treated as markup. SVG and PDF files are not shown.

## Browser history

Each folder is an entry in the browser's history, so Back returns to the folder
before. When a menu, a photo or a question is open or items are chosen, Back
ends that first. The entries hold only numbers, no names and no identifiers.

## What stays in the browser

| Where | What | Until |
| --- | --- | --- |
| Session storage | The values one sign-in needs | The answer arrives |
| Session storage | A mark that this tab was signed in | Sign-out, or the tab closes |
| Local storage | "Tiles", if chosen | The list is chosen again |
| Local storage | Settings that differ from the usual ones, for everybody who uses this browser | They are set back |
| Local storage | The order of folders that have one of their own, by their identity, at most 200 | It is set back |
| Local storage | When files were opened, by their identity, at most 300 | Sign-out |
| Cache of the service worker | The page for a broken connection: six files without anything private | A new version replaces it |
| Local storage | Searches the person chose to keep, for each account | They are removed there |

Tokens and files are never stored. After a reload the mark makes Drive open the
provider's page by itself; if the provider still knows the person, the files are
back without a tap.

## Icon

The page, the browser tab and the installed web app show
[Drive's own icon](../third_party/brand-assets/README.md): a box with Drive's cloud
on it and files going in. Small places show simpler drawings of it. `/favicon.ico`
is for programs that ask for nothing else.

## Tests

Run `sh third_party/goreemark/get.sh` once before: it builds GoreeMark's module from its
pinned source and compares its fingerprint. `--docker` does it without Rust.

`browser-smoke.mjs`, `details-smoke.mjs`, `pair-smoke.mjs`,
`find-smoke.mjs`, `settings-smoke.mjs`, `dash-smoke.mjs`, `writer-smoke.mjs` and `waiting-smoke.mjs` in `apps/web/test` check the page in Chromium with made-up data.
It also checks that on a phone the page stays still and only the frame scrolls, so
that the browser cannot move the navigation bar.
The [rehearsal](../deploy/backend/README.md#rehearse) uses it against the real
backend. Colors of text have a contrast of at least 4.5, and controls are at
least 44 pixels high, in light and dark. Not checked: Safari, real screen
readers, and browsers older than those that support `:has()` and popovers
(Chrome 114, Firefox 125, Safari 17).
