// SPDX-License-Identifier: Apache-2.0

package command

import (
	"errors"
	"fmt"
	"strings"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/drivedeploy"
	"github.com/opencloud-eu/opencloud/opencloud/pkg/register"
	"github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/opencloud-eu/opencloud/pkg/config/configlog"
	"github.com/opencloud-eu/opencloud/pkg/config/parser"
	proxyparser "github.com/opencloud-eu/opencloud/services/proxy/pkg/config/parser"
	sharingparser "github.com/opencloud-eu/opencloud/services/sharing/pkg/config/parser"
	thumbnailsparser "github.com/opencloud-eu/opencloud/services/thumbnails/pkg/config/parser"
	webdavparser "github.com/opencloud-eu/opencloud/services/webdav/pkg/config/parser"
	"github.com/spf13/cobra"
)

// DriveDeploymentCommand describes and checks the reviewed backend-only
// deployment with an external OpenID Connect provider.
func DriveDeploymentCommand(cfg *config.Config) *cobra.Command {
	root := &cobra.Command{
		Use:     "deployment",
		Short:   "GoreeCloud Drive backend-only deployment tools for an external identity provider",
		GroupID: CommandGroupServer,
	}
	root.AddCommand(
		&cobra.Command{
			Use:   "services",
			Short: "Print the reviewed service selection as a value for OC_RUN_SERVICES",
			Args:  cobra.NoArgs,
			RunE: func(cmd *cobra.Command, _ []string) error {
				_, err := fmt.Fprintln(cmd.OutOrStdout(), strings.Join(drivedeploy.Services(), ","))
				return err
			},
		},
		&cobra.Command{
			Use:   "proxy-config",
			Short: "Print the proxy.yaml routes and role mapping of the reviewed service selection",
			Args:  cobra.NoArgs,
			RunE: func(cmd *cobra.Command, _ []string) error {
				data, err := drivedeploy.ProxyConfig()
				if err != nil {
					return err
				}
				_, err = cmd.OutOrStdout().Write(data)
				return err
			},
		},
		&cobra.Command{
			Use:          "check",
			Short:        "Refuse an effective configuration that weakens the reviewed deployment",
			Args:         cobra.NoArgs,
			SilenceUsage: true,
			PreRunE: func(_ *cobra.Command, _ []string) error {
				if err := parser.ParseConfig(cfg, false); err != nil {
					return configlog.ReturnError(err)
				}
				cfg.Sharing.Commons = cfg.Commons
				if err := sharingparser.ParseConfig(cfg.Sharing); err != nil {
					return configlog.ReturnError(err)
				}
				cfg.Thumbnails.Commons = cfg.Commons
				if err := thumbnailsparser.ParseConfig(cfg.Thumbnails); err != nil {
					return configlog.ReturnError(err)
				}
				cfg.WebDAV.Commons = cfg.Commons
				if err := webdavparser.ParseConfig(cfg.WebDAV); err != nil {
					return configlog.ReturnError(err)
				}
				cfg.Proxy.Commons = cfg.Commons
				return configlog.ReturnError(proxyparser.ParseConfig(cfg.Proxy))
			},
			RunE: func(cmd *cobra.Command, _ []string) error {
				problems := drivedeploy.Check(cfg, cfg.Proxy)
				for _, p := range problems {
					if _, err := fmt.Fprintln(cmd.ErrOrStderr(), "refused: "+p); err != nil {
						return err
					}
				}
				if len(problems) > 0 {
					return errors.New("deployment configuration refused")
				}
				_, err := fmt.Fprintln(cmd.ErrOrStderr(), "deployment configuration accepted")
				return err
			},
		},
	)
	return root
}

func init() { register.AddCommand(DriveDeploymentCommand) }
