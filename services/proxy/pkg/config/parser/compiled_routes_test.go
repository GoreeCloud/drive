// SPDX-License-Identifier: Apache-2.0

package parser

import (
	"reflect"
	"strings"
	"testing"

	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config/defaults"
)

func TestCompiledRouteAdmission(t *testing.T) {
	for _, tt := range []struct {
		name    string
		service string
		reject  bool
		tag     string
	}{
		{"legacy web", "eu.opencloud.web.web", omitLegacyWeb, "drive_no_web"},
		{"office", "eu.opencloud.web.collaboration", omitOffice, "drive_no_office"},
		{"protocol frontend", "eu.opencloud.web.frontend", false, ""},
		{"Graph", "eu.opencloud.web.graph", false, ""},
		{"WebDAV", "eu.opencloud.web.webdav", false, ""},
		{"unrelated", "eu.opencloud.web.other", false, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			route := config.Route{Endpoint: "/fixture", Service: tt.service, Method: "GET", Unprotected: false, SkipXAccessToken: false}
			cfg := &config.Config{Policies: []config.Policy{
				{Name: "first", Routes: []config.Route{{Endpoint: "/graph/", Service: "eu.opencloud.web.graph"}}},
				{Name: "second", Routes: []config.Route{route}},
			}}
			err := ValidateCompiledRoutes(cfg)
			if tt.reject {
				if err == nil || !strings.Contains(err.Error(), tt.tag) {
					t.Fatalf("expected profile refusal, got %v", err)
				}
			} else if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(cfg.Policies[1].Routes[0], route) {
				t.Fatal("route changed")
			}
		})
	}

	t.Run("defaults", func(t *testing.T) {
		cfg := defaults.FullDefaultConfig()
		before := defaults.DefaultPolicies()
		err := ValidateCompiledRoutes(cfg)
		if (err != nil) != (omitLegacyWeb || omitOffice) {
			t.Fatalf("unexpected default admission: %v", err)
		}
		if !reflect.DeepEqual(cfg.Policies, before) {
			t.Fatal("default routes changed")
		}
	})

	t.Run("additional policies", func(t *testing.T) {
		cfg := defaults.DefaultConfig()
		cfg.AdditionalPolicies = []config.Policy{{Name: "extra", Routes: []config.Route{{Endpoint: "/fixture", Service: "eu.opencloud.web.web"}}}}
		defaults.Sanitize(cfg)
		err := ValidateCompiledRoutes(cfg)
		if (err != nil) != (omitLegacyWeb || omitOffice) {
			t.Fatalf("unexpected merged admission: %v", err)
		}
	})

	t.Run("missing effective policies", func(t *testing.T) {
		err := ValidateCompiledRoutes(&config.Config{})
		if (err != nil) != (omitLegacyWeb || omitOffice) {
			t.Fatalf("unexpected missing policy admission: %v", err)
		}
	})
}
