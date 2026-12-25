// SPDX-License-Identifier: Apache-2.0
//go:build !drive_no_web

package service

import (
	"context"
	"testing"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/opencloud-eu/opencloud/pkg/shared"
)

func TestLegacyWebRegistration(t *testing.T) {
	cfg := occfg.DefaultConfig()
	cfg.Log = &shared.Log{}
	s, err := NewService(context.Background(), WithConfig(cfg))
	if err != nil {
		t.Fatal(err)
	}
	if s.Services[3][cfg.Web.Service.Name] == nil {
		t.Fatal("default web registration missing")
	}
}
