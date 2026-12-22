# Backend-only container

Portable container definition for the GoreeCloud Drive backend with an external
OpenID Connect provider. It contains no browser UI, no office engine and no
built-in identity provider. **Development candidate:** passing the rehearsal is
not a release, a production qualification or permission to store real data.

You host it yourself, with your own origin, provider and storage. Nothing here
points to GoreeCloud infrastructure, and missing values stop the start.

## Start

1. Register a client for Drive at your provider. Its access tokens must be
   signed JWTs whose audience is the client ID, and the token or userinfo
   response must carry `sub`, `name` and a role claim.
2. Copy `.env.example` to `.env` and replace every value.
3. Build and create the internal secrets once, then start:

       docker compose build --build-arg REVISION="$(git rev-parse HEAD)" backend
       docker compose run --rm init
       docker compose up -d backend

4. Attach your HTTPS reverse proxy to the `edge` network and forward your
   origin to `backend:9200`. No host port is published. The connection from the
   proxy to the backend is not encrypted, so keep that network private.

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
  unauthenticated route besides status, client capabilities and the app list.

Not selected and therefore unavailable: public links, guests, federation,
app tokens, thumbnails, notifications by mail, activity feeds and server-sent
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
uploads, a restart, and recovery of destroyed volumes from an archive.

Not covered: a real provider, HTTPS ingress, browser sign-in, quota and
capacity, concurrent load, upgrades, antivirus, vulnerability and license
review of the image, and the integration requirements for a Stable release.
