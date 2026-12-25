// SPDX-License-Identifier: Apache-2.0
//go:build !drive_no_office

package command

import (
	"github.com/opencloud-eu/opencloud/opencloud/pkg/register"
	"github.com/opencloud-eu/opencloud/pkg/config"
	collaboration "github.com/opencloud-eu/opencloud/services/collaboration/pkg/command"
	"github.com/spf13/cobra"
)

func officeServiceCommands() []register.Command {
	return []register.Command{func(cfg *config.Config) *cobra.Command {
		return ServiceCommand(cfg, cfg.Collaboration.Service.Name, collaboration.GetCommands(cfg.Collaboration), func(c *config.Config) {
			cfg.Collaboration.Commons = cfg.Commons
		})
	}}
}
