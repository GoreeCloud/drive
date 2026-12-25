# GoreeCloud Drive

Independent, self-hosted file storage, sharing and synchronization for personal and family use.

**Classification:** Rebranded Import. **Status:** development import candidate; not a release or a production deployment.

GoreeCloud Drive is maintained independently by GoreeCloud, based on the Apache-2.0 OpenCloud server v9.3.0. It is not an official OpenCloud release. The original backend architecture, Go module path, configuration names and protocol interfaces are retained initially to avoid breaking clients, data or vendored dependencies. The independent web client signs in at the operator's identity provider and manages files of up to 2 GiB in one's own space. The native Android client is a read-only development version. Sharing, automatic synchronization and release qualification remain incomplete; the retained Go web and identity-provider services are backend compatibility components, not bundled user interfaces.

## Source and development

- [Import provenance and licensing](docs/IMPORT.md)
- [Architecture and component boundaries](docs/ARCHITECTURE.md)
- [Backend-only import boundary](docs/BACKEND-BOUNDARY.md)
- [Implemented features](docs/IMPLEMENTED%20FEATURES.md) · [Planned features](docs/PLANNED%20FEATURES.md) · [Roadmap](docs/ROADMAP.md)
- [Changelog](docs/CHANGELOGS.md) · [Integrations](docs/INTEGRATIONS.md) · [Objectives and alternatives](docs/COMPETITIVE-OBJECTIVES.md)
- [Run the backend and the web client in containers](deploy/backend/README.md)
- [Build and development](docs/BUILD.md) — includes reduced-profile executable measurement and native compatibility qualification
- [Offline integrity CLI](docs/INTEGRITY.md)
- [Security](SECURITY.md)
- [Upstream README](docs/upstream/README.md) · [Upstream contribution guidance](docs/upstream/CONTRIBUTING.md)

The source is licensed under [Apache License 2.0](LICENSE), with separate component and dependency licenses preserved where applicable. External deployments must use their own infrastructure, accounts, identity provider, storage, credentials and configuration. Public source access does not grant access to GoreeCloud's private services. No production migration, runtime qualification, Stable or Anchor status is claimed.

## First-party clients and replacement qualification

- [Android app](docs/ANDROID.md)
- [Web and Android development clients](docs/CLIENTS.md)
- [Web interface](docs/WEB-INTERFACE.md)
- [Read-only development Graph explorer](docs/GRAPH-EXPLORER.md)
- [File organization, nested search and verified previews](docs/ORGANIZATION.md)
- [OpenCloud replacement qualification](docs/REPLACEMENT.md)
