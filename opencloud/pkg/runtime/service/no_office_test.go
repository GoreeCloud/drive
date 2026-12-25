// SPDX-License-Identifier: Apache-2.0
//go:build drive_no_office

package service

import (
	"context"
	"strings"
	"testing"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/opencloud-eu/opencloud/pkg/shared"
)

func TestNoOfficeRegistration(t *testing.T) {
	for _, tt := range []struct {
		name                           string
		services, additional, disabled []string
		reject                         bool
	}{
		{name: "default"},
		{name: "explicit office", services: []string{"collaboration"}, reject: true},
		{name: "additional office", additional: []string{"collaboration"}, reject: true},
		{name: "explicit overrides disabled", services: []string{"collaboration"}, disabled: []string{"collaboration"}, reject: true},
		{name: "excluded additional", additional: []string{"collaboration"}, disabled: []string{"collaboration"}},
		{name: "explicit ignores additional", services: []string{"gateway"}, additional: []string{"collaboration"}},
		{name: "explicit empty ignores additional", services: []string{}, additional: []string{"collaboration"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			cfg := occfg.DefaultConfig()
			cfg.Log = &shared.Log{}
			cfg.Runtime.Services, cfg.Runtime.Additional, cfg.Runtime.Disabled = tt.services, tt.additional, append(append([]string(nil), tt.disabled...), cfg.Web.Service.Name)
			s, err := NewService(context.Background(), WithConfig(cfg))
			if tt.reject {
				if err == nil || !strings.Contains(err.Error(), "drive_no_office") || s != nil {
					t.Fatalf("expected unavailable service refusal, got %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if _, ok := s.Additional[cfg.Collaboration.Service.Name]; ok {
				t.Fatal("office service present")
			}
			for _, group := range s.Services {
				if _, ok := group[cfg.Collaboration.Service.Name]; ok {
					t.Fatal("office service present in default group")
				}
			}
		})
	}
}
