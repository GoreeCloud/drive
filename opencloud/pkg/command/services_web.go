// SPDX-License-Identifier: Apache-2.0
//go:build !drive_no_web

package command

import (
	"github.com/opencloud-eu/opencloud/opencloud/pkg/register"
	"github.com/opencloud-eu/opencloud/pkg/config"
	web "github.com/opencloud-eu/opencloud/services/web/pkg/command"
	"github.com/spf13/cobra"
)

func legacyWebServiceCommands() []register.Command {
	return []register.Command{func(cfg *config.Config) *cobra.Command {
		return ServiceCommand(cfg, cfg.Web.Service.Name, web.GetCommands(cfg.Web), func(c *config.Config) {
			cfg.Web.Commons = cfg.Commons
		})
	}}
}
