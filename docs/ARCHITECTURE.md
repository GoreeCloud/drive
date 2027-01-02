# Architecture and component boundaries

Preserve the tested upstream directory and Go package relationships during initial import. Keep native client work separate from storage and authorization internals. Avoid wholesale renaming of module paths, environment variables, on-disk formats and protocol identifiers until compatibility and migration tests justify the change.

| Component | Responsibility |
| --- | --- |
| opencloud/ | Server command and composition |
| services/ | Storage, sharing, identity, WebDAV, graph, proxy, search and other upstream service implementations |
| pkg/, internal/, protogen/ | Shared server libraries, internal implementation and generated protocol bindings |
| vendor/ | Vendored Go dependencies and notices |
| tests/ | Existing upstream test suites and fixtures |
| scripts/, devtools/ | Retained developer support and policy/schema fixtures; no upstream demo deployment recipes |
| apps/web/ and apps/android/ | Independent native client development foundations |
| apps/folder/ | One Drive as a folder on a computer of the owner, with a key instead of a password |
| third_party/gc-ui/ | Immutable shared UI sources and original license |
| third_party/phosphor/ | The icons of folders and files, generated for the web page and the Android app from Phosphor Icons, with its license, version and digests |
| third_party/brand-assets/ | Unchanged copies of Drive's icon, pinned by revision and digest |
| scripts/drive/ | Offline migration and shared UI source verification |
| docs/ | GoreeCloud architecture and product documentation plus retained upstream ADRs |
| docs/upstream/ | Original README, contribution guidance and inactive GitHub configuration |

The initial native clients have local file integrity functionality. Future connected capabilities consume authenticated service APIs (WebDAV, graph and supported sharing/transfer contracts), never access storage internals directly. Preserve authorization at the service boundary and test client interoperability. The upstream web theme, automatic upstream UI acquisition and React login application have been removed. Go asset interfaces and identity/protocol services remain for explicit, independently qualified integration; see [backend boundary](BACKEND-BOUNDARY.md). The independent clients are development candidates, not production-qualified cloud clients.

## Mandatory Integrated Platform Systems

All six require qualification before Anchor eligibility. GoreeCloud UI applies to future native and web experiences; Mesh to scoped interoperability and service discovery; Identity to authentication and authorization; Open Sync to applicable application state, without duplicating file synchronization authority; Wardveil to cybersecurity and vulnerability management; GoreeShield to privacy and data protection. Shared UI source integration exists for both local client foundations; visual and device acceptance remain pending. The other five MIPS are not yet qualified.

External installations must be independently configured. Do not embed private endpoints, credentials, family data or production service access.

## Headless client

The required headless server sync client and future Linux desktop client
share the first-party Go reconciliation core in
`opencloud/pkg/drivesync`. The offline planner and explicit read-only inventory commands are
registered in the existing Drive binary. The private Linux/cgo SQLite
profile journal persists an initial matching file baseline and bounded
advisory reconciliation generations. Future daemon and transport work must use
authorized service APIs and a local durable journal, not storage internals
or an alternate cloud application-state backend. See
[Headless sync](HEADLESS-SYNC.md) for planned boundaries and qualification.
