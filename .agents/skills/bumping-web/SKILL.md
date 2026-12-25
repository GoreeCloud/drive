---
name: bumping-web
description: Retired upstream web-asset acquisition; maintain the first-party Drive UI boundary instead.
---

# Upstream web asset acquisition retired

Do not apply the former upstream web download or version-bump procedure.
Use the first-party clients in `apps/` and the shared UI source verification
described in `docs/CLIENTS.md`. The backend service and asset interfaces
remain in scope; follow `docs/BACKEND-BOUNDARY.md`.

Historical instructions are available in the original Git revision.
