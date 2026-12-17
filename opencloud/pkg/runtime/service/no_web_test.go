// SPDX-License-Identifier: Apache-2.0
//go:build drive_no_web

package service

import (
	"context"
	"strings"
	"testing"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/opencloud-eu/opencloud/pkg/shared"
)

func TestNoWebRegistration(t *testing.T) {
	for _, tt := range []struct {
		name                           string
		services, additional, disabled []string
		reject                         bool
	}{
		{name: "default refuses", reject: true},
		{name: "unrelated exclusion refuses", disabled: []string{"ocm"}, reject: true},
		{name: "additional web refuses", additional: []string{"web"}, reject: true},
		{name: "explicit web refuses", services: []string{"web"}, reject: true},
		{name: "explicit overrides exclusion", services: []string{"web"}, disabled: []string{"web"}, reject: true},
		{name: "default excluded", disabled: []string{"web"}},
		{name: "additional excluded", additional: []string{"web"}, disabled: []string{"web"}},
		{name: "explicit backend only", services: []string{"gateway", "graph", "webdav"}},
		{name: "explicit ignores additional", services: []string{"gateway"}, additional: []string{"web"}},
		{name: "explicit empty", services: []string{}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			cfg := occfg.DefaultConfig()
			cfg.Log = &shared.Log{}
			cfg.Runtime.Services, cfg.Runtime.Additional, cfg.Runtime.Disabled = tt.services, tt.additional, tt.disabled
			s, err := NewService(context.Background(), WithConfig(cfg))
			if tt.reject {
				if err == nil || !strings.Contains(err.Error(), "drive_no_web") || s != nil {
					t.Fatalf("expected unavailable web refusal, got %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if _, ok := s.Additional[cfg.Web.Service.Name]; ok {
				t.Fatal("web present in optional set")
			}
			for _, group := range s.Services {
				if _, ok := group[cfg.Web.Service.Name]; ok {
					t.Fatal("web present in default set")
				}
			}
			for _, name := range []string{"gateway", "graph", "webdav", "storage-users", "proxy"} {
				found := false
				for _, group := range s.Services {
					if group[name] != nil {
						found = true
					}
				}
				if !found {
					t.Fatalf("backend registration missing: %s", name)
				}
			}
		})
	}
}
