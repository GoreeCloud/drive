# Drive containers: backend and web

Portable container definition for the GoreeCloud Drive backend with an external
OpenID Connect provider, and for the first-party web client in front of it.
They contain no upstream browser UI, no office engine and no built-in identity
provider. **Development candidate:** passing the rehearsal is
not a release, a production qualification or permission to store real data.

You host it yourself, with your own origin, provider and storage. Nothing here
points to GoreeCloud infrastructure, and missing values stop the start.

## Start

1. Register a **public** client for Drive at your provider, with the
   authorization code flow, PKCE (S256) and the exact redirect and
   post-sign-out address `https://YOUR-DRIVE/explorer.html`.
   - For the [Android app](../../docs/ANDROID.md) also allow the redirect address
     `com.goreecloud.drive:/signed-in`. The renewal token's lifetime decides how long
     people stay signed in there. A client of its own for the app
     (`DRIVE_OIDC_ANDROID_CLIENT`) keeps long sessions out of the browser; its access
     tokens need the audience of the web client as well.
   - Its access tokens must be signed JWTs whose audience is the client ID.
   - The token or userinfo response must carry `sub`, `name` and a role claim.
   - The token endpoint must be on the issuer's origin and allow cross-origin
     requests from your Drive.
   - Allow `offline_access` if sessions should outlast one access token. The
     web client keeps the refresh token in memory only.
2. Copy `.env.example` to `.env` and replace every value.
3. Build and create the internal secrets once, then start:

       docker compose build --build-arg REVISION="$(git rev-parse HEAD)" --build-arg BUILT="$(date -u +%Y-%m-%dT%H:%M:%SZ)" backend web
       docker compose run --rm init
       docker compose up -d web

4. Attach your HTTPS reverse proxy to the `edge` network and forward your
   whole origin to `web:8080`. No host port is published. The proxy must set
   `X-Forwarded-Proto` and `X-Forwarded-For`. Connections behind it are not
   encrypted, so keep these networks private.

| Value in the role claim | Drive role |
| --- | --- |
| `driveAdmin` | administrator |
| `driveSpaceAdmin` | space administrator |
| `driveUser` | user |

An identity without one of these values is refused and gets no account.
Accounts are bound to `sub`, not to a user name that could later belong to
someone else.

## What is refused before start

`opencloud deployment check` evaluates the effective configuration, from files
and environment together. The entry point runs it before every start and offers
no way to skip it. It refuses, among others:

- a service selection other than the reviewed one, including misspelled names,
  which the runtime itself would silently ignore;
- an origin or issuer without HTTPS, a disabled certificate check, or Drive as
  its own issuer;
- an empty audience list, which would accept tokens issued to other
  applications of the same provider;
- password, app-token and guest sign-in, and role assignment that admits every
  identity of the provider;
- routes to services that are not selected, static backends, and any
  unauthenticated route besides status, client capabilities, the app list and
  signed transfer links;
- a route table without the transfer route, as versions before it created;
- previews that are written to the disk, made outside of this Drive, or made
  without the limits below.

## Previews of pictures

The backend makes small previews of JPEG, PNG, GIF, WebP, BMP and TIFF pictures.
Who may not download a picture gets no preview of it. The service which reads the
pictures checks no permissions itself, so it listens only inside the container.

- Previews are kept in memory, at most 128 MiB, and never on the disk. So they do
  not outlive a deleted picture for longer than the next restart, and do not get
  into backups.
- A picture is decoded completely before it is made smaller. At most two are
  worked on at once, up to 8200 pixels on each side and 50 MB. Two pictures of 50
  megapixels at once took 560 MB of memory and 3 seconds each on two processor
  cores; two of 12 megapixels took 155 MB and 0.7 seconds.
- Larger pictures, animations and other formats such as HEIC have no preview.

## Earlier versions

`DRIVE_VERSION_DAYS` sets after how many days an earlier version of a file is deleted
for good, counted from the moment its content was replaced. Empty keeps all of them;
they take up space which is not part of `DRIVE_SPACE_BYTES`.

- A version is deleted when its file changes again, or by the regular run
  (`DRIVE_TIDY_SECONDS`, every six hours), which also reaches files that no longer change.
- The present content is never touched. The content that a restore replaced stays as
  long as the file has the restored content.
- To see what would be deleted, without deleting it:

      docker compose exec backend opencloud storage-users revisions cleanup --all --dry-run

- A backup made before still has the version.

## Trash

`DRIVE_TRASH_DAYS` sets after how many days something in the trash is deleted for good.
Empty keeps everything until a person deletes it. The regular run (`DRIVE_TIDY_SECONDS`)
does it, so it can take some hours longer. A folder goes with everything in it, counted
from the day on which the folder was deleted.

- **The rule also counts for what is in the trash already.** Look at the oldest items
  before you set it, and make a backup.
- The page of the trash tells everybody the rule, and how many days each item has left.
- A backup made before still has the item.

## Programs in a whole space

A backup, a script or an assistant of yours can work in your whole personal space,
with an account of its own at your identity provider. By default nobody can be let
into a personal space.

1. Let the program sign in once, so that it gets an account. `GET /graph/v1.0/me` with
   its token names the ID.
2. Put the ID into `DRIVE_PROGRAM_ACCOUNTS`. If other people use this server too, put
   your own account ID into `DRIVE_PROGRAM_OWNER`; then nobody else can let your
   programs in. Start the backend again.
3. As the owner of the space, open Settings, Programs, and let it in.

- The program can read, change, move and delete, and see and restore the trash.
- It cannot let anybody in, change its own rights, or empty the trash.
- The owner sees it and ends it on the same page. It is out at once.
- Without the page: `GET /graph/v1beta1/me/drive/programs` lists whom you can let in,
  `POST /graph/v1beta1/drives/{space}/root/invite` lets one in, and
  `GET` and `DELETE .../root/permissions/{id}` show and end it.
- Taking the ID out of the list lets no new access begin. It does not end one that exists.
- Keep a space that programs can open free of everything they are not meant to read.

## Upgrade

Routes belong to the version. After building a newer image, create them again
before the start; this keeps the internal secrets and replaces `proxy.yaml`:

    docker compose run --rm init routes
    docker compose up -d web

Not selected and therefore unavailable: public links, guests, federation,
app tokens, notifications by mail and server-sent
events. Selecting more services requires a reviewed change of
`opencloud/pkg/drivedeploy`, not an environment variable.

## Back up

Stop the backend and archive the `config` and `data` volumes together,
**including extended attributes**: file identities, versions and permissions
live there. `config` holds the internal secrets; treat the archive as a secret
and encrypt it. `rehearse.sh` shows the exact commands and proves that they
restore. It does not replace an independent, encrypted, off-host backup.

## Rehearse

    deploy/backend/rehearse.sh

Uses a synthetic provider on a network without any outside connection, creates
its own volumes and removes them afterwards. It covers the refusals above,
rejected tokens (audience, issuer, expiry, signature, unsigned), isolation
between two users, invitation, read-only access and revocation, conditional
uploads, eight simultaneous uploads of one name of which exactly one succeeds, a
restart, and recovery of destroyed volumes from an archive. A real browser signs
in through the web container over HTTPS, cancels, is refused without a role,
browses, goes back, outlasts its access token, looks at a photo and a text, creates a folder, pauses, resumes and cancels
uploads, uploads several files at once and by dropping them, uploads a folder from
the disk and fills it up by dropping it again, moves a 100 MiB file both ways
across a cut connection, is refused existing names and files beyond the space
limit, renames, moves, deletes and restores items, deletes one item for good and
empties the trash (which must free the space on the disk),
downloads what it uploaded, also after the recovery, restores a deleted folder
from the recovered trash, replays a used response, reloads and signs out. It also downloads a folder and several items as ZIP files,
which Python unpacks and compares. It needs Node 24, Python 3 and Chrome or Chromium (`GC_CHROME_BIN`).

Not covered: a real provider, your HTTPS proxy, other browsers, storage
capacity, concurrent load, upgrades, antivirus, vulnerability and license
review of the image, and the integration requirements for a Stable release.
