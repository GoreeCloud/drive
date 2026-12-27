// SPDX-License-Identifier: Apache-2.0

package drivedeploy

import (
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/opencloud-eu/opencloud/pkg/log"
	"github.com/opencloud-eu/opencloud/pkg/shared"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config/defaults"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/router"
	"gopkg.in/yaml.v2"
)

func valid() (*occfg.Config, *config.Config) {
	run := occfg.DefaultConfig()
	run.Commons = &shared.Commons{}
	run.OpenCloudURL = "https://drive.example.test"
	run.Runtime.Services = Services()
	run.Sharing.DisableNewPublicLinks = true
	run.Sharing.ProgramAccounts = []string{"0b1c2d3e-0000-4000-8000-0123456789ab"}
	run.WebDAV.Thumbnails.CacheBackend = "memory"
	run.Thumbnails.Thumbnail.MaxConcurrentRequests = 2
	run.Thumbnails.Thumbnail.MaxAnimationFrames = 1

	proxy := defaults.FullDefaultConfig()
	proxy.Policies = Policies()
	proxy.OIDC.Issuer = "https://id.example.test/application/o/drive/"
	proxy.OIDC.Audiences = []string{"drive"}
	proxy.OIDC.RewriteWellKnown = true
	proxy.AuthMiddleware.AllowAppAuth = false
	proxy.UserOIDCClaim = "sub"
	proxy.AutoProvisionClaims.Username = "sub"
	proxy.RoleAssignment.Driver = "oidc"
	return run, proxy
}

func TestCheckAcceptsReviewedConfiguration(t *testing.T) {
	if problems := Check(valid()); len(problems) != 0 {
		t.Fatal(problems)
	}
}

func TestCheckAcceptsTimesForVersions(t *testing.T) {
	for _, keep := range []string{"", "disabled", "1d", "90d", "9999d"} {
		run, proxy := valid()
		run.StorageUsers.RevisionsCleanup.Strategy = keep
		if problems := Check(run, proxy); len(problems) != 0 {
			t.Fatalf("%q: %v", keep, problems)
		}
	}
}

func TestCheckAcceptsDaysForTheTrash(t *testing.T) {
	for _, days := range []time.Duration{0, 1, 90, 9999} {
		run, proxy := valid()
		run.StorageUsers.Tasks.PurgeTrashBin.PersonalDeleteBefore = days * 24 * time.Hour
		run.StorageUsers.Tasks.PurgeTrashBin.ProjectDeleteBefore = days * 24 * time.Hour
		if problems := Check(run, proxy); len(problems) != 0 {
			t.Fatalf("%d days: %v", days, problems)
		}
	}
	for _, wrong := range [][2]time.Duration{{0, 24 * time.Hour}, {time.Second, time.Second}, {-24 * time.Hour, -24 * time.Hour}, {25 * time.Hour, 25 * time.Hour}, {10000 * 24 * time.Hour, 10000 * 24 * time.Hour}} {
		run, proxy := valid()
		run.StorageUsers.Tasks.PurgeTrashBin.PersonalDeleteBefore = wrong[0]
		run.StorageUsers.Tasks.PurgeTrashBin.ProjectDeleteBefore = wrong[1]
		if problems := Check(run, proxy); len(problems) == 0 {
			t.Fatalf("%v was admitted", wrong)
		}
	}
}

func TestCheckRefusesUpstreamDefaults(t *testing.T) {
	problems := strings.Join(Check(occfg.DefaultConfig(), defaults.FullDefaultConfig()), "\n")
	for _, want := range []string{
		"OC_RUN_SERVICES", "external provider", "PROXY_OIDC_AUDIENCES", "PROXY_ROLE_ASSIGNMENT_DRIVER",
		"immutable subject", "PROXY_ENABLE_APP_AUTH", "/konnect/",
	} {
		if !strings.Contains(problems, want) {
			t.Errorf("defaults not refused for %s", want)
		}
	}
}

func TestCheckRefusesEachWeakening(t *testing.T) {
	type (
		run   = *occfg.Config
		proxy = *config.Config
	)
	for name, tc := range map[string]struct {
		change func(run, proxy)
		want   string
	}{
		"no selection":       {func(r run, _ proxy) { r.Runtime.Services = nil }, "is missing"},
		"misspelled service": {func(r run, _ proxy) { r.Runtime.Services[0] = "app-registy" }, `"app-registy" is not part`},
		"built-in provider":  {func(r run, _ proxy) { r.Runtime.Services = append(r.Runtime.Services, "idp") }, `"idp" is not part`},
		"guest links":        {func(r run, _ proxy) { r.Commons.EnableGuestLinks = true }, "OC_ENABLE_GUEST_LINKS"},
		"program by name":    {func(r run, _ proxy) { r.Sharing.ProgramAccounts = []string{"somebody"} }, "DRIVE_PROGRAM_ACCOUNTS"},
		"owner by name":      {func(r run, _ proxy) { r.Sharing.ProgramOwner = "somebody" }, "DRIVE_PROGRAM_OWNER"},
		"program as owner": {func(r run, _ proxy) {
			r.Sharing.ProgramOwner = "0a1b2c3d-1111-4111-8111-0123456789ab"
			r.Sharing.ProgramAccounts = []string{r.Sharing.ProgramOwner}
		}, "DRIVE_PROGRAM_OWNER"},
		"every program": {func(r run, _ proxy) { r.Sharing.ProgramAccounts = []string{""} }, "DRIVE_PROGRAM_ACCOUNTS"},
		"public links":  {func(r run, _ proxy) { r.Sharing.DisableNewPublicLinks = false }, "OC_DISABLE_NEW_PUBLIC_LINKS"},
		"other idp route": {func(_ run, p proxy) {
			p.Policies[0].Routes = append(p.Policies[0].Routes, config.Route{Endpoint: "/konnect/", Service: "eu.opencloud.web.idp", Unprotected: true})
		}, "is not selected"},
		"cleartext url":        {func(r run, _ proxy) { r.OpenCloudURL = "http://drive.example.test" }, "OC_URL"},
		"url with path":        {func(r run, _ proxy) { r.OpenCloudURL += "/drive" }, "OC_URL"},
		"cleartext issuer":     {func(_ run, p proxy) { p.OIDC.Issuer = "http://id.example.test" }, "https issuer"},
		"issuer credentials":   {func(_ run, p proxy) { p.OIDC.Issuer = "https://a:b@id.example.test" }, "https issuer"},
		"self issued":          {func(r run, p proxy) { p.OIDC.Issuer = r.OpenCloudURL }, "external provider"},
		"insecure provider":    {func(_ run, p proxy) { p.OIDC.Insecure = true }, "PROXY_OIDC_INSECURE"},
		"insecure backends":    {func(_ run, p proxy) { p.InsecureBackends = true }, "PROXY_INSECURE_BACKENDS"},
		"unverified token":     {func(_ run, p proxy) { p.OIDC.AccessTokenVerifyMethod = "none" }, "VERIFY_METHOD"},
		"any audience":         {func(_ run, p proxy) { p.OIDC.Audiences = nil }, "PROXY_OIDC_AUDIENCES"},
		"no discovery":         {func(_ run, p proxy) { p.OIDC.RewriteWellKnown = false }, "REWRITE_WELLKNOWN"},
		"basic auth":           {func(_ run, p proxy) { p.EnableBasicAuth = true }, "PROXY_ENABLE_BASIC_AUTH"},
		"app auth":             {func(_ run, p proxy) { p.AuthMiddleware.AllowAppAuth = true }, "PROXY_ENABLE_APP_AUTH"},
		"reassignable name":    {func(_ run, p proxy) { p.UserOIDCClaim = "preferred_username" }, "immutable subject"},
		"provisioned by name":  {func(_ run, p proxy) { p.AutoProvisionClaims.Username = "email" }, "immutable subject"},
		"everyone is a user":   {func(_ run, p proxy) { p.RoleAssignment.Driver = "default" }, "admits every identity"},
		"no role claim":        {func(_ run, p proxy) { p.RoleAssignment.OIDCRoleMapper.RoleClaim = "" }, "role claim is required"},
		"no role mapping":      {func(_ run, p proxy) { p.RoleAssignment.OIDCRoleMapper.RolesMap = nil }, "at least one mapping"},
		"empty mapping":        {func(_ run, p proxy) { p.RoleAssignment.OIDCRoleMapper.RolesMap[0].ClaimValue = " " }, "empty role name"},
		"previews on the disk": {func(r run, _ proxy) { r.WebDAV.Thumbnails.CacheBackend = "file" }, "WEBDAV_THUMBNAILS_CACHE_BACKEND"},
		"pictures elsewhere":   {func(r run, _ proxy) { r.WebDAV.Thumbnails.GeneratorURL = "http://imagor.example.test" }, "must not leave"},
		"pictures to tika":     {func(r run, _ proxy) { r.WebDAV.TikaURL = "http://127.0.0.1:9998" }, "OC_TIKA_URL"},
		"open generator": {func(r run, _ proxy) {
			r.Thumbnails.HTTP.Addr = "0.0.0.0:9186"
			r.WebDAV.Thumbnails.GeneratorURL = "http://0.0.0.0:9186"
		}, "THUMBNAILS_HTTP_ADDR"},
		"generator by name":  {func(r run, _ proxy) { r.Thumbnails.HTTP.Addr = "localhost:9186" }, "THUMBNAILS_HTTP_ADDR"},
		"unlimited previews": {func(r run, _ proxy) { r.Thumbnails.Thumbnail.MaxConcurrentRequests = 0 }, "MAX_CONCURRENT"},
		"many previews":      {func(r run, _ proxy) { r.Thumbnails.Thumbnail.MaxConcurrentRequests = 3 }, "MAX_CONCURRENT"},
		"wide pictures":      {func(r run, _ proxy) { r.Thumbnails.Thumbnail.MaxInputWidth = 8201 }, "MAX_INPUT_WIDTH"},
		"high pictures":      {func(r run, _ proxy) { r.Thumbnails.Thumbnail.MaxInputHeight = 0 }, "MAX_INPUT_WIDTH"},
		"animations":         {func(r run, _ proxy) { r.Thumbnails.Thumbnail.MaxAnimationFrames = 0 }, "ANIMATION_FRAMES"},
		"files of any size":  {func(r run, _ proxy) { r.Thumbnails.Thumbnail.MaxInputImageFileSize = "" }, "FILE_SIZE"},
		"no preview service": {func(r run, _ proxy) { r.Thumbnails = nil }, "previews"},
		"versions at once":   {func(r run, _ proxy) { r.StorageUsers.RevisionsCleanup.Strategy = "0d" }, "REVISIONS_CLEANUP_STRATEGY"},
		"versions by number": {func(r run, _ proxy) { r.StorageUsers.RevisionsCleanup.Strategy = "3" }, "REVISIONS_CLEANUP_STRATEGY"},
		"versions in hours":  {func(r run, _ proxy) { r.StorageUsers.RevisionsCleanup.Strategy = "5h" }, "REVISIONS_CLEANUP_STRATEGY"},
		"versions by space":  {func(r run, _ proxy) { r.StorageUsers.RevisionsCleanup.StrategyPersonal = "1d" }, "one rule applies"},
		"no storage":         {func(r run, _ proxy) { r.StorageUsers = nil }, "storage-users"},
		"no routes":          {func(_ run, p proxy) { p.Policies = nil }, "reviewed routes"},
		"public graph": {func(_ run, p proxy) {
			p.Policies[0].Routes = append(p.Policies[0].Routes, config.Route{Endpoint: "/graph/x", Service: "eu.opencloud.web.graph", Unprotected: true})
		}, "must require authentication"},
		"static backend": {func(_ run, p proxy) {
			p.Policies[0].Routes = append(p.Policies[0].Routes, config.Route{Endpoint: "/x", Backend: "http://127.0.0.1:1"})
		}, "static backends"},
	} {
		t.Run(name, func(t *testing.T) {
			run, proxy := valid()
			tc.change(run, proxy)
			if problems := strings.Join(Check(run, proxy), "\n"); !strings.Contains(problems, tc.want) {
				t.Fatalf("want %q, got %q", tc.want, problems)
			}
		})
	}
}

func TestSelectionIsStable(t *testing.T) {
	if !slices.IsSorted(services) || len(slices.Compact(Services())) != len(services) {
		t.Fatal("selection must be sorted and unique")
	}
	Services()[0] = "changed"
	if services[0] == "changed" {
		t.Fatal("selection is mutable")
	}
}

func TestProxyConfig(t *testing.T) {
	data, err := ProxyConfig()
	if err != nil {
		t.Fatal(err)
	}
	var parsed config.Config
	if err := yaml.UnmarshalStrict(data, &parsed); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(parsed.Policies, Policies()) {
		t.Fatal("rendered policies differ")
	}
	if !reflect.DeepEqual(parsed.RoleAssignment.OIDCRoleMapper.RolesMap, Roles()) {
		t.Fatal("rendered role mapping differs")
	}

	// Every retained route is an unchanged bundled route in its original order,
	// followed by the transfer route.
	bundled := defaults.DefaultPolicies()[0].Routes
	next := 0
	routes := parsed.Policies[0].Routes
	if last := len(routes) - 1; !isTransfer(routes[last]) {
		t.Fatal("transfer route is not the last one")
	}
	for _, r := range routes[:len(routes)-1] {
		i := slices.IndexFunc(bundled[next:], func(b config.Route) bool { return reflect.DeepEqual(b, r) })
		if i < 0 {
			t.Fatalf("route %q changed or reordered", r.Endpoint)
		}
		next += i + 1
	}

	_, proxy := valid()
	rt := router.New(nil, proxy.PolicySelector, parsed.Policies, log.NewLogger())
	for path, public := range map[string]bool{
		"/graph/v1.0/me":           false,
		"/dav/spaces/x":            false,
		"/remote.php/dav/spaces/x": false,
		"/ocs/v1.php/cloud/user":   false,
		"/graph/v1beta1/extensions/org.libregraph/activities": false,
		"/api/v0/settings/x": false,
		"/archiver":          false,
		"/graph/v1beta1/extensions/org.libregraph/guestLinks": false, // falls back to the graph route
		"/status.php":                       true,
		"/data/tus/x":                       true,
		"/.well-known/webfinger":            true,
		"/.well-known/openid-configuration": true,
	} {
		info, ok := rt.Route(httptest.NewRequest("GET", path, nil))
		if !ok || info.IsRouteUnprotected() != public {
			t.Errorf("%s: unexpected routing", path)
		}
	}
	for _, path := range []string{
		"/", "/konnect/v1/token", "/signin/v1/x", "/ocm/shares", "/sciencemesh/discover",
		"/.well-known/ocm", "/wopi", "/collaboration", "/auth-app/tokens",
	} {
		if _, ok := rt.Route(httptest.NewRequest("GET", path, nil)); ok {
			t.Errorf("%s must not be routed", path)
		}
	}
}

func TestCheckRefusesMissingOrChangedTransferRoute(t *testing.T) {
	run, proxy := valid()
	routes := proxy.Policies[0].Routes
	proxy.Policies[0].Routes = slices.Clone(routes[:len(routes)-1])
	if problems := Check(run, proxy); len(problems) != 1 || !strings.Contains(problems[0], `"/data/" is missing`) {
		t.Fatalf("missing route: %q", problems)
	}
	for _, change := range []func(*config.Route){
		func(r *config.Route) { r.Service = "eu.opencloud.web.graph" },
		func(r *config.Route) { r.Backend = "http://127.0.0.1:1" },
		func(r *config.Route) { r.RemoteUserHeader = "X-User" },
	} {
		changed := slices.Clone(routes)
		change(&changed[len(changed)-1])
		proxy.Policies[0].Routes = append(changed, transfer)
		if len(Check(run, proxy)) == 0 {
			t.Fatal("changed transfer route accepted")
		}
	}
}
