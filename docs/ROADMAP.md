# Roadmap

The order of the work and what has to be true before the next step. There are no
dates, because each step depends on evidence. This is not a second task list; the
project's task records are kept outside of this repository.

| Phase | Result | State on December 25, 2026 |
| --- | --- | --- |
| 1. Source | Pinned import with licenses, protected branches, build and tests | Done. On `main` since December 25, 2026 |
| 2. Server | Storage, permissions and transfers tested in isolation; backup and restore | Container, uploads, moves, sharing between two people, versions and recovery are tested. Groups are open |
| 3. Web client | Complete file management with sign-in | In use on a test instance. Content search is open |
| 4. Synchronization | Headless client for Linux servers, then the shared core for the desktop | Planner, journal and single transfers for test servers. No service yet |
| 5. Android | Sign-in, changes, offline files | Sign-in, changes and transfers are built and tested against the real server. Files can be kept on the phone for reading; changing them there is open |
| 6. Desktop and iOS | Clients on the same core | Not started |
| 7. Working together | Comments, editors, notifications | Not started |
| 8. Platform systems | All six [integrations](INTEGRATIONS.md) verified | GoreeCloud UI in use, Identity partly, others not started |
| 9. Replacement | Migration, trial run, way back, acceptance | Tools for comparison and a recovery drill exist |

## Before a release

- `main` holds the exact revision of the release, with all required checks passed.
- Every feature of the release is tested on the platforms it names, including
  accessibility with a real screen reader and Safari for the web client.
- Dependencies, licenses and known vulnerabilities are reviewed for the exact
  revision.
- A backup of that revision was restored somewhere else and compared.
- All six files that every GoreeCloud repository keeps in `docs/` are correct.

## Before Drive replaces another service

All steps in [Replacement](REPLACEMENT.md#required-cutover-gates-not-yet-satisfied),
all platform systems, and the founder's explicit acceptance. Until then the
existing service stays in charge of the files.

## Fixed requirements

- A [headless client](HEADLESS-SYNC.md) for servers in addition to the graphical
  clients. It shares its core with the Linux desktop client and includes durable
  recovery, selective synchronization, protection against conflicts, operation as a
  service, and advanced, intelligent and optional AI features.
- [Folder colors, advanced search, secure sharing and collaboration](ORGANIZE-SEARCH-SHARE-COLLABORATE.md).

What each step contains is in [Planned features](PLANNED%20FEATURES.md).
