// SPDX-License-Identifier: Apache-2.0
//go:build !drive_no_office

package service

import (
	"context"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	collaboration "github.com/opencloud-eu/opencloud/services/collaboration/pkg/command"
)

func registerOffice(cfg *occfg.Config, register func(string, func(context.Context, *occfg.Config) error)) error {
	register(cfg.Collaboration.Service.Name, func(ctx context.Context, cfg *occfg.Config) error {
		cfg.Collaboration.Context = ctx
		cfg.Collaboration.Commons = cfg.Commons
		return collaboration.Execute(cfg.Collaboration)
	})
	return nil
}
