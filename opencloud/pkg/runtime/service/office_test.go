// SPDX-License-Identifier: Apache-2.0
//go:build !drive_no_office

package service

import (
	"context"
	"testing"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/opencloud-eu/opencloud/pkg/shared"
)

func TestOfficeRegistration(t *testing.T) {
	cfg := occfg.DefaultConfig()
	cfg.Log = &shared.Log{}
	cfg.Runtime.Additional = []string{cfg.Collaboration.Service.Name}
	cfg.Runtime.Disabled = []string{cfg.Web.Service.Name}
	s, err := NewService(context.Background(), WithConfig(cfg))
	if err != nil {
		t.Fatal(err)
	}
	if s.Additional[cfg.Collaboration.Service.Name] == nil {
		t.Fatal("optional office service missing from full build")
	}
	for _, group := range s.Services {
		if _, ok := group[cfg.Collaboration.Service.Name]; ok {
			t.Fatal("office must remain opt-in")
		}
	}
}
