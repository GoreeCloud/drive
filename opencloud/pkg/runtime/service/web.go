// SPDX-License-Identifier: Apache-2.0
//go:build !drive_no_web

package service

import (
	"context"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
	web "github.com/opencloud-eu/opencloud/services/web/pkg/command"
)

func registerLegacyWeb(cfg *occfg.Config, register func(int, string, func(context.Context, *occfg.Config) error)) error {
	register(3, cfg.Web.Service.Name, func(ctx context.Context, cfg *occfg.Config) error {
		cfg.Web.Context = ctx
		cfg.Web.Commons = cfg.Commons
		return web.Execute(cfg.Web)
	})
	return nil
}
