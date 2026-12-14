// SPDX-License-Identifier: Apache-2.0

package driverouting

import (
	"bytes"
	"net/http/httptest"
	"reflect"
	"testing"
	"testing/fstest"

	"github.com/opencloud-eu/opencloud/pkg/config/binder"
	"github.com/opencloud-eu/opencloud/pkg/log"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config/defaults"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config/parser"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/router"
	"gopkg.in/yaml.v2"
)

func TestCandidate(t *testing.T) {
	for _, tc := range []struct {
		profile string
		removed []string
		count   int
	}{
		{"no-office", []string{"eu.opencloud.web.collaboration"}, 2},
		{"no-web", []string{"eu.opencloud.web.web"}, 3},
		{"no-legacy-ui", []string{"eu.opencloud.web.web", "eu.opencloud.web.collaboration"}, 5},
	} {
		t.Run(tc.profile, func(t *testing.T) {
			original := defaults.DefaultPolicies()
			data, err := Candidate(tc.profile)
			if err != nil {
				t.Fatal(err)
			}
			again, err := Candidate(tc.profile)
			if err != nil || !bytes.Equal(data, again) {
				t.Fatal("candidate not deterministic", err)
			}
			var cfg config.Config
			if err := yaml.UnmarshalStrict(data, &cfg); err != nil {
				t.Fatal(err)
			}
			actual := defaults.DefaultConfig()
			if err := binder.BindSourcesToStructsFS(fstest.MapFS{"proxy.yaml": &fstest.MapFile{Data: data}}, "proxy.yaml", "proxy", actual); err != nil {
				t.Fatal(err)
			}
			defaults.Sanitize(actual)
			if tc.profile == "no-legacy-ui" {
				if err := parser.ValidateCompiledRoutes(actual); err != nil {
					t.Fatal(err)
				}
			}
			if !reflect.DeepEqual(actual.Policies, cfg.Policies) {
				t.Fatal("proxy binder changed candidate policies")
			}
			if len(cfg.Policies) != len(original) {
				t.Fatal("policy count changed")
			}
			removed := 0
			for i, p := range original {
				var expected []config.Route
				for _, r := range p.Routes {
					omit := false
					for _, service := range tc.removed {
						if r.Service == service {
							omit = true
						}
					}
					if omit {
						removed++
						continue
					}
					expected = append(expected, r)
				}
				if p.Name != cfg.Policies[i].Name || !reflect.DeepEqual(expected, cfg.Policies[i].Routes) {
					t.Fatal("retained routes changed")
				}
			}
			if removed != tc.count {
				t.Fatalf("review required: expected %d removed routes, got %d", tc.count, removed)
			}
			if !reflect.DeepEqual(original, defaults.DefaultPolicies()) {
				t.Fatal("bundled defaults mutated")
			}
			rt := router.New(nil, actual.PolicySelector, actual.Policies, log.NewLogger())
			for _, r := range []struct {
				method, path, service string
				public                bool
			}{
				{"GET", "/graph/v1.0/me", "eu.opencloud.web.graph", false},
				{"PROPFIND", "/dav/spaces/fixture", "eu.opencloud.web.frontend", false},
				{"GET", "/status.php", "eu.opencloud.web.frontend", true},
				{"GET", "/.well-known/openid-configuration", "eu.opencloud.web.idp", true},
			} {
				info, ok := rt.Route(httptest.NewRequest(r.method, r.path, nil))
				if !ok || info.Service() != r.service || info.IsRouteUnprotected() != r.public {
					t.Fatalf("retained route changed: %s", r.path)
				}
			}
			if tc.profile != "no-office" {
				for _, path := range []string{"/", "/branding/logo", "/announcement", "/unmatched-fixture"} {
					if _, ok := rt.Route(httptest.NewRequest("GET", path, nil)); ok {
						t.Fatalf("unexpected route: %s", path)
					}
				}
			}
			if tc.profile == "no-legacy-ui" {
				for _, path := range []string{"/wopi", "/collaboration"} {
					if _, ok := rt.Route(httptest.NewRequest("GET", path, nil)); ok {
						t.Fatalf("unexpected office route: %s", path)
					}
				}
			}
		})
	}
	for _, profile := range []string{"", "unknown", "full"} {
		if data, err := Candidate(profile); err == nil || len(data) != 0 {
			t.Fatal("invalid profile accepted")
		}
	}
}
