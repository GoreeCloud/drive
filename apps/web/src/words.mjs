// SPDX-License-Identifier: Apache-2.0
// Longer texts of the settings. Each part is a title with sentences. Only what is true
// for this version belongs here; the change log and the documents say more.
export const QUESTIONS=[
  ["Who can open my files?","Only you, until you share one with somebody. “Who can open this” in the details of a file lists each person and why, and lets you stop it."],
  ["What happens to what I delete?","It goes to the trash, which is in the settings, and stays there until you delete it forever. Until then you can bring it back, and it takes up space."],
  ["How do I get an earlier version back?","Press the dots beside the file and choose “Earlier versions”. Restoring one keeps the present content as well."],
  ["How large may a file be?","Up to 2 GB for each file in the browser."],
  ["Which files can I look at here?","Pictures, sound, video and plain text. Other files, such as PDF and Word, are downloaded and opened by another program."],
  ["Why does the search not find words inside a file?","The server knows names, types and dates, but not what is written in files."],
  ["Is there a backup of my files?","The person who runs this server takes care of that. Drive cannot see it. This is a development version, so keep another copy of important files."],
  ["Do these settings follow me to other devices?","Not yet. They are kept in this browser. Your stars and what you share are kept on the server."],
];
export const STOPPED=[
  ["The connection was lost","Drive waits and goes on by itself, from where it stopped. If it gives up after some minutes, press Resume."],
  ["The page was closed, or the phone went to sleep","A transfer needs the page to stay open. Choose the same files again: what has already arrived with the same content is not sent twice, for files up to 32 MB."],
  ["“Not confirmed”","The last answer of the server got lost. Press “Check folder”. If the file is in the list, it arrived."],
  ["“There is not enough space left”","Delete something forever from the trash in the settings, or ask the person who runs this server for more space."],
  ["A download stopped","Start it again. Files over 32 MB go on from where they stopped while the page is open."],
];
export const PROBLEMS=[
  ["“Last opened” differs between devices","When you opened a file is kept only in the browser you used, until you sign out."],
  ["“Resource unavailable or access denied” right after signing in","The account has no right to use Drive yet. The person who runs this server can give it. The message will become clearer."],
  ["A change is reported as interrupted when the network changes at that moment","Drive never sends a change twice by itself. Look into the folder, and repeat the change if it did not happen."],
];
export const NEWS=[
  ["Profile","Give Drive a photo of yourself, in the settings. Others see it when you share something."],
  ["Dashboard","Drive opens with what you worked on last, the folders you pin, and what happened. The pinned folders are on it on every device."],
  ["Search bar","It is always at the top. Sort and Filter are inside it, with more ways to sort, groups, and an order of its own for a folder."],
  ["Colors and icons for folders","20 colors and 144 icons, with a search. They are kept on the server, so everybody who can open the folder sees them."],
  ["Trash in the settings","What you deleted is under Settings, Trash. You can still bring it back or delete it forever."],
  ["Programs","Let a program of yours work in your whole Drive, see it in the settings, and end it at any time."],
  ["Settings","How your files look, what happens when a name exists already, help, and what is in this version."],
  ["Search window","Ctrl+K finds names in all of Drive and in what others share with you."],
  ["Two folders side by side","Copy and move from one to the other, rename several files at once, and compare two folders."],
  ["Details and access","See who can open a file and why, and stop it there."],
  ["Earlier versions","A file can get new content. What it had before can be downloaded or restored."],
  ["A setup guide and tips","They show the first steps, and can be seen again under Support."],
];
export const LICENSES=[
  ["GoreeCloud Drive","Apache License 2.0. The web page and the changes to the server are made for GoreeCloud.","./LICENSE"],
  ["OpenCloud","Apache License 2.0. The server that keeps the files is built on OpenCloud by OpenCloud GmbH and its contributors. GoreeCloud is not connected with them.",null],
  ["GoreeCloud UI","MIT License. Buttons, menus, colors and icons.","./gc-ui/LICENSE"],
  ["GoreeMark","Apache License 2.0. It reads GoreeMark and Markdown documents. The libraries in it are under the MIT License.","./vendor/goreemark.NOTICES.txt"],
  ["Phosphor Icons","MIT License. The icons on folders and files.","./vendor/phosphor.LICENSE.txt"],
  ["oauth4webapi","MIT License, by Filip Skokan. It signs you in.","./vendor/oauth4webapi.LICENSE.md"],
  ["Caddy","Apache License 2.0. It delivers this page.",null],
];
