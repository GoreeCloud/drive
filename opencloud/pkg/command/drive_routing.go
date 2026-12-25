// SPDX-License-Identifier: Apache-2.0

package command

import (
	"fmt"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/driverouting"
	"github.com/opencloud-eu/opencloud/opencloud/pkg/register"
	"github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/spf13/cobra"
)

// DriveRoutingCommand generates review-only policy fragments offline.
func DriveRoutingCommand(_ *config.Config) *cobra.Command {
	root := &cobra.Command{
		Use:     "routing",
		Short:   "GoreeCloud Drive offline routing policy tools",
		GroupID: CommandGroupServer,
	}
	var profile string
	candidate := &cobra.Command{
		Use:   "candidate",
		Short: "Print a review-only proxy.yaml policy fragment from bundled defaults",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			data, err := driverouting.Candidate(profile)
			if err != nil {
				return err
			}
			if _, err := fmt.Fprintln(cmd.ErrOrStderr(), "Review-only policy fragment; not an installed or qualified runtime configuration."); err != nil {
				return err
			}
			_, err = cmd.OutOrStdout().Write(data)
			return err
		},
	}
	candidate.Flags().StringVar(&profile, "profile", "", "Explicit profile: no-office, no-web, no-legacy-ui")
	_ = candidate.MarkFlagRequired("profile")
	root.AddCommand(candidate)
	return root
}

func init() { register.AddCommand(DriveRoutingCommand) }
