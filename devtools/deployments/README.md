# Retained backend development fixtures

The upstream demo installer, full Compose example and multi-tenancy
deployment example have been removed from the maintained Drive source.
They provision OpenCloud or unrelated optional components rather than the
first-party Drive backend. Historical copies remain in the original import.

Service-policy fixtures and LDAP schema definitions are retained for
compatibility review; they are not a deployment or a recommendation to run
an independent directory service. See [backend boundary](../../docs/BACKEND-BOUNDARY.md).
