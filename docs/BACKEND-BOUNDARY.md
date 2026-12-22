# Backend-only import boundary

Drive owns its first-party frontend under `apps/`; the upstream OpenCloud
v9.3.0 import supplies storage and protocol engines, not the product UI.

This first extraction removes the upstream React identity application source,
translations, UI build scripts and Node manifests, the bundled OpenCloud web
theme, and automatic upstream web downloads. The Go IDP implementation,
storage, CS3/Graph/WebDAV, proxy, search, transfer, sharing, permissions and
other service implementations, vendored libraries, licenses, and tests are
retained. The service named `frontend` is a protocol engine, not a browser app.
No file history is rewritten; the original upstream revision is documented
in IMPORT.md.

## Build and runtime boundary

The empty embedded asset directories are required by the current Go embed
contracts. The IDP and web Makefile node generation targets no longer
download or build upstream UI. The root Dockerfile no longer uses the Node
generation stage; it remains an unqualified development image recipe.
No production runtime or container image is claimed.

The Go web service retains API/configuration, branding and external asset
interfaces. Compatible UI assets can be supplied explicitly through
WEB_ASSET_CORE_PATH, WEB_ASSET_APPS_PATH and WEB_ASSET_THEMES_PATH; no
bundled OpenCloud theme is supplied. Do not treat the old theme URL as
a valid first-party UI. The first-party web and Android clients remain
unchanged.

The built-in identity provider requires reviewed compatible identifier
assets including identifier/index.html under IDP_ASSET_PATH. Without them,
its existing startup checks fail closed. Do not start the default all-service
configuration as a deployment. A qualified external OIDC provider and
explicit service configuration must be validated before a backend-only
runtime is accepted. Preserve issuer, audience, authentication and
authorization checks; do not enable insecure or demo authentication.
The legacy scanner retains its runtime checks and now requires locally
staged reviewed identity assets; it has not been requalified. No production
credentials, data or services are used.

## Verification and remaining work

Test the exact backend compile, focused backend tests, existing first-party
client tests, external asset behavior, and the new source boundary check.
The full runtime, container builds, external identity, license inventory,
complete service dependency closure, and all MIPS release gates remain
separate. In particular, do not delete services, vendored packages, schema,
or compatibility tests merely on the basis of their name. Remove additional
services only after dependency and behavior evidence supports it.

Rollback: reviewed revert of this scoped commit on the development branch.
No production cutover or change to the authoritative OpenCloud store.

## Legacy deployment example removal

Removed the imported bare-metal demo downloader/installer, the unmaintained
full OpenCloud Compose and multi-tenancy examples, their frontend extension
definitions and Keycloak visual theme, and the LDAP Compose addon specific
to the removed examples. The standalone multi-tenancy example Go helper
is not part of the server command. Historical ADRs, LDAP schemas, service
policy fixtures, API acceptance suites and backend services remain.
A repository reference review found no active consumers outside the
removed examples and their removed LDAP Compose addon. No installation
script or example deployment was executed. This is source cleanup, not a
service shutdown or a replacement of a working installation.

The deployment and runtime qualification gates remain unchanged; no
minimum service set or reduced vendor closure is asserted. Production
configuration must use independently reviewed identity and storage
settings and must not inherit demo credentials or insecure defaults.

## Opt-in office-free compiled development profile

The upstream WOPI collaboration service was already optional at runtime.
The `drive_no_office` Go build tag now omits its command and supervised
service registration from the executable. The ordinary build retains the
existing registrations and default runtime composition.

Use the existing offline development build procedure with
`-tags disable_crypt,drive_no_office` instead of `-tags disable_crypt`.
This is not a qualified production binary. The runtime refuses an effective
explicit request for collaboration before binding the listener or launching
services; an explicitly excluded additional service is not a request.
Configuration schemas and the office source remain for compatibility.
Storage, Graph, WebDAV, authorization, policy and other engines are not
changed. A source-level dependency inventory (Go 1.27.5, Linux amd64)
found 2,411 packages in the ordinary closure and 2,395 in the reduced
closure, with exactly 16 collaboration implementation packages absent
and no added dependencies. This is not a binary size, memory or performance
measurement, nor proof of a complete minimal service composition.

Independent hosted checks compile the reduced profile, test full and reduced
runtime registration, check the dependency boundary and exercise offline
CLI behavior. External identity, complete runtime behavior, cryptographic
production build and release acceptance remain required. Roll back by using
the ordinary build or a reviewed revert; no storage migration is implied.

## Opt-in legacy web-free compiled development profile

The `drive_no_web` build tag omits the upstream Go web-serving engine,
including its static asset, theme, application and announcement handlers.
It does not omit the distinct CS3 protocol service named `frontend`.
The ordinary build keeps the web command and its existing runtime
registration. The reduced binary deliberately refuses the default runtime
service selection and explicit requests for web. An explicit service list
without web or an explicit exclusion in the default selection is required.
That selection is not sufficient to qualify a deployment: the upstream
proxy still has routes to the legacy web service and clients may depend on
its configuration/branding interfaces. Separately qualify first-party
frontend hosting, API routing and Identity before runtime use. No proxy,
permission or authentication checks have been removed or relaxed.

The tag can be combined with `drive_no_office`. Offline Linux amd64
Go 1.27.5 dependency inventory: standard 2,411 (unchanged), no web 2,398,
no office 2,395, combined 2,382. Web removal excludes 11 upstream web
packages and two HTML parser packages, while office removal excludes the
same 16 collaboration packages. No new dependencies. The source and
configuration schemas remain for compatibility. The notification service
and invitation manager remain available; do not omit guest access
delivery or security notifications without a qualified replacement.
The development build retains `disable_crypt`; no production build or
performance qualification is implied. Roll back by using the normal build
or a reviewed revert.

## Reduced-profile proxy configuration admission

Both reduced build tags now refuse to start the proxy if its effective
routing policies still reference the corresponding omitted registry
service (eu.opencloud.web.web or eu.opencloud.web.collaboration). The
check runs after the normal proxy configuration parser and before the
proxy starts. It covers the default and additional policies resolved by
the parser, including other named policies. The standard build is
unchanged. This deliberately makes the default upstream routing policies
incompatible with either reduced build, even when the runtime service
selection is otherwise valid. Use a separately reviewed routing
configuration that does not reference the omitted engines.

Routes are not automatically removed or rewritten: doing so could
change prefix matching, authentication, header forwarding, or fallback
behavior. The check does not verify arbitrary static backends, alternate
registry identities, route completeness, authorization or frontend
hosting. The positive test fixtures are not deployment recipes. All
normal proxy configuration validation continues to run first. The
reduced profiles remain development candidates; external identity,
complete authenticated request routing and storage behavior need
independent qualification.

## Offline routing policy candidate

The `routing candidate --profile no-legacy-ui` CLI prints a review-only
`proxy.yaml` policy fragment to stdout, with a review notice on stderr.
It works without reading installed config, contacting services or
writing a file. The other explicit profiles are `no-web` and
`no-office`. No default profile is selected. This tool uses the bundled
upstream policy defaults, not an existing installation's customized
configuration. It is not a migration or deployment tool.

The combined candidate excludes exactly five original routes to the
omitted web and office registry services. It preserves the order and all
fields of every retained route, including authentication and token
forwarding flags. No root fallback is added to the web-free candidate.
Unmatched paths are refused by the existing router (its middleware
currently returns HTTP 500, not a first-party 404 page). Frontend
assets must be served by a separately qualified host. Preserve custom
policies and configuration outside this fragment; do not overwrite an
existing proxy.yaml wholesale. The candidate does not resolve services
or qualify external identity, full authentication, custom routes,
network topology, data access or production deployment.

Tests cover deterministic YAML, the real configuration binder,
retained-route field parity, router selection for Graph, WebDAV,
status and discovery, and absence of omitted routes in the combined
profile. Runtime proxy admission is independently tested.

## Remaining engine dependency assessment

At extraction head 415e202d3ee8ed400d46d11ef7153479b4ef79f2,
offline Go 1.27.5 Linux amd64 inventories contain 2,412 standard and
2,383 combined packages. The new comparison helper reports exact added
and removed package paths and per-service namespace counts. It runs
alongside the existing CI closure checks, without replacing them.
The combined profile retains two web and two collaboration packages
for configuration compatibility; their service commands are excluded.
These are compile-time package counts, not a list of running services.

The app-provider and app-registry namespaces each retain six packages.
Keep both engines for now. The gateway configuration explicitly references
the app registry and its retained Reva implementation delegates provider
discovery and MIME-type selection to that service. The protocol frontend
advertises /app/list and retains the app-provider HTTP adapter. Removing
either service requires explicit capability and behavioral qualification
rather than treating it as legacy browser UI.

OCM retains six packages. Its service documentation describes federated
sharing, invitation and trust handling; the frontend config explicitly
distinguishes advertised federation capability from backend behavior.
Graph also supports OCM sharee inclusion. Keep OCM until federation,
sharing and compatibility requirements and their runtime behavior have
been assessed. Do not interpret a disabled client-facing capability as
proof that its backend is safely removable.

The combined profile retains the frontend, gateway, Graph and WebDAV
namespace counts (6, 6, 20 and 19 respectively). No service, route,
authorization rule or dependency version is changed by the inventory
helper. Runtime availability, feature coverage, license review and MIPS
qualification remain distinct.

## Portable container with an external identity provider

[deploy/backend](../deploy/backend/README.md) packages the reduced native
profile with an explicit service selection. `opencloud/pkg/drivedeploy` is the
single source of that selection, its proxy routes and its role mapping, and
`opencloud deployment check` refuses a weaker effective configuration before
every start. The root Dockerfile remains an unqualified development recipe.

The isolated rehearsal established the following, with synthetic identities
and data only:

- 22 services are sufficient for sign-in, spaces, WebDAV, conditional
  uploads, invitations and revocation. The proxy answers the provider discovery
  document itself, but its router refuses the path unless a route matches, so
  that one route to the omitted identity service must stay.
- Auto-provisioning created an account before the role claim was checked, so a
  refused identity left an account behind. The account resolver now checks the
  claim first when the role assigner derives roles from claims. The default
  assigner is unaffected.
- Without public link storage, link creation succeeded for links that could
  never be opened. The deployment requires OC_DISABLE_NEW_PUBLIC_LINKS.
- A finished upload is processed asynchronously and answers 425 until then.
  Both clients now wait up to ten seconds during their readback and otherwise
  stay resumable. The headless sync client reports such an upload as
  unconfirmed and still needs `queue-confirm-upload`; it does not wait yet.
- Destroyed volumes were restored from an archive with extended attributes,
  with the same accounts, spaces, content and access boundaries.

Unmatched paths still answer HTTP 500. A real provider, HTTPS ingress, browser
sign-in, load, upgrades and image vulnerability review remain outstanding.
