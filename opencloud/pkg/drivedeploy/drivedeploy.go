// SPDX-License-Identifier: Apache-2.0

// Package drivedeploy defines the reviewed backend-only service selection for
// GoreeCloud Drive with an external OpenID Connect provider, derives the proxy
// routes from it and refuses effective configurations that weaken it.
package drivedeploy

import (
	"fmt"
	"net"
	"net/url"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config/defaults"
	"gopkg.in/yaml.v2"
)

// services is the reviewed selection. The built-in identity provider, browser
// UI, office, federation, guest access, public links, password and app-token
// authentication are deliberately absent.
var services = []string{
	"activitylog",
	"app-registry",
	"auth-machine",
	"auth-service",
	"eventhistory",
	"frontend",
	"gateway",
	"graph",
	"groups",
	"idm",
	"nats",
	"ocs",
	"postprocessing",
	"proxy",
	"search",
	"settings",
	"sharing",
	"storage-shares",
	"storage-system",
	"storage-users",
	"thumbnails",
	"userlog",
	"users",
	"webdav",
	"webfinger",
}

// versionDays is the only admitted rule for deleting earlier versions of files.
var versionDays = regexp.MustCompile(`^[1-9][0-9]{0,3}d$`)

// Things stay in the trash for whole days.
const (
	day     = 24 * time.Hour
	maxDays = 9999
)

// accountID is the form of the account IDs which Drive gives out.
var accountID = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

// unprotected lists the only routes that may be reached without authentication.
var unprotected = []string{
	"/ocs/v[12].php/config",
	"/status",
	"/status.php",
	"/app/list",
	"/.well-known/webfinger",
}

// transfer admits requests with a signed transfer link. The data gateway of the
// proxy verifies the link and sets the destination before routing, and answers
// every other request below this path itself, so the named service is never used.
// Without a matching route the proxy fails such requests; upstream they match the
// catch-all route of the browser UI.
var transfer = config.Route{Endpoint: "/data/", Service: "eu.opencloud.web.frontend", Unprotected: true}

// isDiscovery identifies the route of the provider discovery document. The
// proxy answers it itself from the external provider, but refuses the path
// before that if no route matches. It is the only route that may name a
// service outside the selection.
func isDiscovery(r config.Route) bool {
	return r.Endpoint == "/.well-known/openid-configuration" && r.Service == "eu.opencloud.web.idp" && r.Backend == "" && r.Type == ""
}

func isTransfer(r config.Route) bool { return reflect.DeepEqual(r, transfer) }

// Services returns the reviewed service selection in a stable order.
func Services() []string { return slices.Clone(services) }

// Limits for previews. A picture is decoded completely before it is made
// smaller, so these three bound the memory that pictures can take together.
const (
	maxPreviewEdge    = 8200
	maxPreviewsAtOnce = 2
	maxPreviewFrames  = 1
)

// serviceOf returns the runtime service name of a registry name such as
// eu.opencloud.web.graph.
func serviceOf(registry string) string {
	return registry[strings.LastIndex(registry, ".")+1:]
}

// Policies returns the bundled default policies reduced to routes whose
// service is part of the selection, and the discovery route. Order and all
// fields are retained. The transfer route is added.
func Policies() []config.Policy {
	policies := defaults.DefaultPolicies()
	for i := range policies {
		policies[i].Routes = slices.DeleteFunc(policies[i].Routes, func(r config.Route) bool {
			return !slices.Contains(services, serviceOf(r.Service)) && !isDiscovery(r)
		})
		policies[i].Routes = append(policies[i].Routes, transfer)
	}
	return policies
}

// Roles maps the role values expected in the provider's role claim, from the
// most to the least privileged. It can only be set in the configuration file.
func Roles() []config.RoleMapping {
	return []config.RoleMapping{
		{RoleName: "admin", ClaimValue: "driveAdmin"},
		{RoleName: "spaceadmin", ClaimValue: "driveSpaceAdmin"},
		{RoleName: "user", ClaimValue: "driveUser"},
	}
}

// ProxyConfig renders the policies and the role mapping as a proxy.yaml document.
func ProxyConfig() ([]byte, error) {
	return yaml.Marshal(map[string]any{
		"policies": Policies(),
		"role_assignment": map[string]any{
			"oidc_role_mapper": map[string]any{"role_mapping": Roles()},
		},
	})
}

// Check returns every reason why the effective configuration must not be
// started. It reads configuration only; it contacts no service and does not
// establish that a deployment is qualified.
func Check(run *occfg.Config, proxy *config.Config) []string {
	var problems []string
	refuse := func(bad bool, format string, args ...any) {
		if bad {
			problems = append(problems, fmt.Sprintf(format, args...))
		}
	}

	// The runtime silently skips unknown names, so a typo would start an
	// incomplete backend. Require the reviewed selection exactly.
	for _, name := range services {
		refuse(!slices.Contains(run.Runtime.Services, name), "OC_RUN_SERVICES: required service %q is missing", name)
	}
	for _, name := range run.Runtime.Services {
		refuse(!slices.Contains(services, name), "OC_RUN_SERVICES: %q is not part of the reviewed selection", name)
	}

	refuse(!isOrigin(run.OpenCloudURL), "OC_URL: an https origin without credentials, path or query is required")
	issuer := proxy.OIDC.Issuer
	refuse(!isHTTPS(issuer), "OC_OIDC_ISSUER: an https issuer URL is required")
	refuse(sameHost(issuer, run.OpenCloudURL), "OC_OIDC_ISSUER: must be an external provider, not this Drive")

	refuse(proxy.OIDC.Insecure, "PROXY_OIDC_INSECURE / OC_INSECURE: provider certificates must be verified")
	refuse(proxy.InsecureBackends, "PROXY_INSECURE_BACKENDS: must be false")
	refuse(proxy.OIDC.AccessTokenVerifyMethod != config.AccessTokenVerificationJWT, "PROXY_OIDC_ACCESS_TOKEN_VERIFY_METHOD: must be jwt")
	refuse(len(proxy.OIDC.Audiences) == 0, "PROXY_OIDC_AUDIENCES: at least one audience is required; an empty list accepts tokens issued to other applications")
	refuse(!proxy.OIDC.RewriteWellKnown, "PROXY_OIDC_REWRITE_WELLKNOWN: must be true for client discovery of the external provider")
	refuse(proxy.EnableBasicAuth, "PROXY_ENABLE_BASIC_AUTH: must be false")
	refuse(proxy.AuthMiddleware.AllowAppAuth, "PROXY_ENABLE_APP_AUTH: must be false, the auth-app service is not selected")
	refuse(run.Commons != nil && run.Commons.EnableGuestLinks, "OC_ENABLE_GUEST_LINKS: must be false, the auth-guest service is not selected")

	refuse(run.Sharing == nil || !run.Sharing.DisableNewPublicLinks, "OC_DISABLE_NEW_PUBLIC_LINKS: must be true, the storage-publiclink service is not selected")

	if run.Sharing != nil {
		for _, id := range run.Sharing.ProgramAccounts {
			refuse(!accountID.MatchString(id), "DRIVE_PROGRAM_ACCOUNTS: only full account IDs are allowed")
		}
		owner := run.Sharing.ProgramOwner
		refuse(owner != "" && !accountID.MatchString(owner), "DRIVE_PROGRAM_OWNER: only a full account ID is allowed")
		refuse(owner != "" && slices.Contains(run.Sharing.ProgramAccounts, owner), "DRIVE_PROGRAM_OWNER: a program cannot own the programs")
	}

	if run.StorageUsers == nil {
		refuse(true, "versions: the configuration of the storage-users service is missing")
	} else {
		keep := run.StorageUsers.RevisionsCleanup
		refuse(keep.Strategy != "" && keep.Strategy != "disabled" && !versionDays.MatchString(keep.Strategy),
			"STORAGE_USERS_REVISIONS_CLEANUP_STRATEGY: must be empty or a number of days from 1d to 9999d; other rules can delete new versions at once")
		refuse(keep.StrategyPersonal != "" || keep.StrategyProject != "", "STORAGE_USERS_REVISIONS_CLEANUP_STRATEGY_PERSONAL and _PROJECT: must be empty, one rule applies to all spaces")
		gone := run.StorageUsers.Tasks.PurgeTrashBin
		refuse(gone.PersonalDeleteBefore != gone.ProjectDeleteBefore, "STORAGE_USERS_PURGE_TRASH_BIN_*_DELETE_BEFORE: one rule applies to the trash of all spaces, set DRIVE_TRASH_DAYS")
		refuse(gone.PersonalDeleteBefore < 0 || gone.PersonalDeleteBefore%day != 0 || gone.PersonalDeleteBefore > maxDays*day, "DRIVE_TRASH_DAYS: must be empty or a whole number of days up to %d; anything else can delete at once", maxDays)
	}

	if run.Thumbnails == nil || run.WebDAV == nil {
		refuse(true, "previews: the configuration of the thumbnails or webdav service is missing")
	} else {
		generator, limits, previews := run.Thumbnails.HTTP.Addr, run.Thumbnails.Thumbnail, run.WebDAV.Thumbnails
		refuse(!isLoopback(generator), "THUMBNAILS_HTTP_ADDR: must stay on the loopback address, the service checks no permissions")
		refuse(previews.GeneratorURL != "http://"+generator, "WEBDAV_THUMBNAILS_GENERATOR_URL: must be the thumbnails service of this Drive, pictures must not leave it")
		refuse(run.WebDAV.TikaURL != "", "OC_TIKA_URL / WEBDAV_TIKA_URL: must be empty, an external converter is not reviewed")
		refuse(previews.CacheBackend != "memory", "WEBDAV_THUMBNAILS_CACHE_BACKEND: must be memory; previews on the disk would outlive deleted pictures and end up in backups")
		refuse(limits.MaxConcurrentRequests < 1 || limits.MaxConcurrentRequests > maxPreviewsAtOnce, "THUMBNAILS_MAX_CONCURRENT_REQUESTS: must be between 1 and %d", maxPreviewsAtOnce)
		refuse(limits.MaxInputWidth < 1 || limits.MaxInputWidth > maxPreviewEdge || limits.MaxInputHeight < 1 || limits.MaxInputHeight > maxPreviewEdge, "THUMBNAILS_MAX_INPUT_WIDTH / THUMBNAILS_MAX_INPUT_HEIGHT: must be between 1 and %d", maxPreviewEdge)
		refuse(limits.MaxAnimationFrames < 1 || limits.MaxAnimationFrames > maxPreviewFrames, "THUMBNAILS_MAX_ANIMATION_FRAMES: must be %d", maxPreviewFrames)
		size, err := limits.MaxInputBytes()
		refuse(err != nil || size == 0, "OC_THUMBNAILS_MAX_INPUT_IMAGE_FILE_SIZE: a limit is required")
	}

	refuse(proxy.UserOIDCClaim != "sub" || proxy.UserCS3Claim != "username" || proxy.AutoProvisionClaims.Username != "sub",
		"accounts must be bound to the immutable subject: PROXY_USER_OIDC_CLAIM=sub, PROXY_USER_CS3_CLAIM=username, PROXY_AUTOPROVISION_CLAIM_USERNAME=sub")
	refuse(proxy.RoleAssignment.Driver != "oidc", "PROXY_ROLE_ASSIGNMENT_DRIVER: must be oidc; the default driver admits every identity of the provider")
	mapper := proxy.RoleAssignment.OIDCRoleMapper
	refuse(mapper.RoleClaim == "", "PROXY_ROLE_ASSIGNMENT_OIDC_CLAIM: a role claim is required")
	refuse(len(mapper.RolesMap) == 0, "role mapping: at least one mapping is required")
	for _, m := range mapper.RolesMap {
		refuse(m.RoleName == "" || strings.TrimSpace(m.ClaimValue) == "", "role mapping: empty role name or claim value")
	}

	refuse(len(proxy.Policies) == 0, "proxy policies: reviewed routes are required")
	for _, policy := range proxy.Policies {
		refuse(!slices.ContainsFunc(policy.Routes, isTransfer), "route %q is missing, uploads would fail: create proxy.yaml again", transfer.Endpoint)
		for _, r := range policy.Routes {
			if isDiscovery(r) || isTransfer(r) {
				continue
			}
			refuse(r.Backend != "", "route %q: static backends are not reviewed", r.Endpoint)
			refuse(!slices.Contains(services, serviceOf(r.Service)), "route %q: service %q is not selected", r.Endpoint, r.Service)
			refuse(r.Unprotected && !slices.Contains(unprotected, r.Endpoint), "route %q: must require authentication", r.Endpoint)
		}
	}
	return problems
}

func isLoopback(address string) bool {
	host, _, err := net.SplitHostPort(address)
	return err == nil && net.ParseIP(host).IsLoopback()
}

func isHTTPS(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.RawQuery == "" && u.Fragment == ""
}

func isOrigin(raw string) bool {
	u, err := url.Parse(raw)
	return isHTTPS(raw) && err == nil && (u.Path == "" || u.Path == "/")
}

func sameHost(a, b string) bool {
	ua, errA := url.Parse(a)
	ub, errB := url.Parse(b)
	return errA == nil && errB == nil && ua.Host != "" && strings.EqualFold(ua.Host, ub.Host)
}
