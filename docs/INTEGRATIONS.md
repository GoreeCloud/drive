# Integrations

What Drive works with, where the boundaries are, and what is missing. An
integration counts only after it was tested; a plan is marked as a plan. Every
installation uses its own accounts, addresses and keys. None are in this source.

## GoreeCloud platform systems

All six have to be verified, or shown not to apply, before Drive can become Anchor.
That is not the case today.

| System | Use in Drive | State |
| --- | --- | --- |
| GoreeCloud UI | Colors, controls, menus and icons of the web and Android clients | **In use.** The source is copied with its revision and digests, and the checks refuse an outdated copy. Android was looked at on one phone |
| GoreeCloud Identity | Accounts, sign-in and permissions | **Partly.** The web client and the Android app sign in with GoreeCloud Identity and a passkey, and only people with permission get in. Rehearsed with separate copies and made-up people on December 24, 2026. Identity has no release yet |
| GoreeCloud Mesh | Finding and using Drive from other services | **Planned.** No connection exists |
| Open Sync | Optional personal settings such as folder colors | **Planned.** File content will never be copied there |
| Wardveil | Security events such as mass changes | **Planned.** No events are sent |
| GoreeShield | Consent and data minimization | **Planned.** Drive collects no usage data, so nothing depends on it yet |

## Other GoreeCloud services

| Service | Use | State |
| --- | --- | --- |
| Backup | Independent, encrypted copies | The container's data can be saved and restored as described in the [deployment guide](../deploy/backend/README.md). No built-in connection |
| Notify | Messages about shares, transfers and space | Planned |
| GoreeCloud AI | Optional help with search and tags | Planned; off by default |

## Interfaces and third-party parts

| Interface or part | Use | Boundary |
| --- | --- | --- |
| OpenCloud v9.3.0 server with Reva | Storage, permissions, Graph and WebDAV | Included source, Apache-2.0. Changes are listed in [Server consistency](SERVER-CONSISTENCY.md), [Exclusive upload](EXCLUSIVE-UPLOAD.md) and [Workspace](WORKSPACE.md). See [Import](IMPORT.md) |
| OpenID Connect provider | Sign-in of the web client | Chosen by the operator. Drive sees no password. Tokens stay in the page's memory |
| Graph and WebDAV | The only way in which the clients reach files | Every request is authorized by the server. The clients never touch the storage |
| tus | Resumable uploads | Create-only sessions with checks of size and identity |
| Search index in the server (Bleve) | Starred and Recent pages, search window | Stays on the server. File content is not indexed |
| Preview service of the server | Small pictures | Reachable only inside the container, in memory only, with limits |
| Caddy | HTTPS and one address for the web client and the backend | Part of the web container. A route table names every allowed path |

Not part of the build: the upstream web interface, office and collaboration
services, content extraction with Tika, external storage providers.

There is no telemetry. The clients load nothing from other servers.

See [Architecture](ARCHITECTURE.md) and [Backend boundary](BACKEND-BOUNDARY.md).
