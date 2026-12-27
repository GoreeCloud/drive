# Drive as a folder on a computer

`apps/folder/drive-folder` shows one Drive as a folder on a Linux computer of yours,
such as a home server. The computer gets a key of its own instead of a password. It
sees only the one Drive whose owner let it in, and you can end it alone.

It needs Python 3.11, OpenSSL, `fusermount3` and [rclone](https://rclone.org) 1.76 or
newer. It has no other parts.

## Set it up

1. **Make the key** on that computer. The private half stays there, in
   `~/.config/goreecloud/drive-folder`, readable for you only. The public half is
   printed; it is no secret.

   ```sh
   drive-folder key drive-home-server --drive https://drive.example.org \
     --identity https://identity.example.org/realms/personal > drive-home-server.json
   ```

2. **Connect it** in GoreeCloud Identity: put that file into an empty folder and run
   `identity.py connect drive --host drive.example.org --keys FOLDER --yes` there.
3. **Let it sign in once:** `drive-folder check` names its account in Drive.
4. **Let it in** as the owner of the Drive. See
   [Programs in a whole space](../deploy/backend/README.md#programs-in-a-whole-space).
5. **Choose the Drive:** `drive-folder use SPACE`. It refuses one that nobody opened
   for it.
6. **Show it:** `drive-folder open ~/Drive`, or start it with the computer:
   `apps/folder/drive-folder.service` is an example for `systemctl --user`.

## What to expect

- You read, write, move and delete as usual. A file is sent when it is closed.
- **Deleted files go to the trash of the Drive.** The computer cannot empty it.
- Replacing a file keeps the earlier version.
- Changes of others show after about half a minute. When two write the same file at
  the same time, the last one wins and the other is an earlier version.
- Files on their way wait in rclone's own folder, `~/.cache/rclone`, until they are
  sent. When the connection breaks or the computer stops, they are sent afterwards.
- The log of the computer never holds a token or the code of an upload.
- A token lasts five minutes. rclone asks for a new one by itself.

## End it

There are two switches. Each ends only this computer.

- **In Drive, at once:** as the owner, end its access. See
  [Programs in a whole space](../deploy/backend/README.md#programs-in-a-whole-space).
- **In Identity, for good:** `identity.py disconnect drive --program drive-home-server --yes`.
  Its key gets no new token. The last one still works until it ends, for up to five
  minutes.

**When the computer is lost or stolen, do both, first in Drive.** Then sign in on a
trusted computer and look into the trash and the earlier versions.

Your files are not touched by either. The folder on that computer becomes empty or
shows errors.
