# Import provenance

| Field | Value |
| --- | --- |
| Product | GoreeCloud Drive |
| Classification | Rebranded Import |
| Owner | GoreeCloud |
| Upstream | https://github.com/opencloud-eu/opencloud |
| Release | v9.3.0 (2026-12-08) |
| Commit | c7e987da9836e5542db0efd81ea54cc2ccba8b4d |
| Git tree | 825683c679a8535926673049acb3bf7e08126347 |
| Source license | Apache-2.0 |
| Import method | Tracked source snapshot from exact release commit; independent Git history |
| State | Development candidate; no release or deployment |

Preserve upstream license, copyright headers, dependency licenses, historical changelog and source identity. Upstream Git history remains accessible at the pinned commit. The Go module path is a compatibility identity, not a claim that GoreeCloud is the upstream project. Original GitHub automation is archived under docs/upstream/github and is not active. The source tree is not a complete distributable binary; the upstream web and React login UI acquisition has been removed from the maintained tree (see [backend boundary](BACKEND-BOUNDARY.md)). Independently supplied UI and identity assets and their licenses require qualification before distribution. Historical upstream material remains in the original Git revision for provenance. No upstream trademarks or logos are adopted as the new product identity.

The initial redacted source scan reported 12 potential matches in public upstream documentation examples, test fixtures and example comments. Test fixtures are preserved; illustrative documentation tokens are not production credentials. No GoreeCloud private source or credentials are imported. A full security, dependency and license qualification remains required before release.

## Maintained downstream vendor changes

The initial exact upstream snapshot remains the provenance baseline. GoreeCloud now maintains a scoped patch to the vendored Reva WebDAV download handler and data-transfer helper for explicit conditional requests. Preserve original copyright notices, include regression tests, review the patch when refreshing vendor dependencies, and retain the limitations in [Server consistency](SERVER-CONSISTENCY.md). No upstream version or license is changed.

The downstream Reva changes also carry exclusive upload conditions through WebDAV/CS3, upload coordination and the separate-blob preparation path. See [Exclusive upload](EXCLUSIVE-UPLOAD.md). Maintain these patches and tests on future imports; no upstream license or protocol replacement is implied.
