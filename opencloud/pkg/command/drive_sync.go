// SPDX-License-Identifier: Apache-2.0
package command

import (
	"encoding/json"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/drivesync"
	"github.com/opencloud-eu/opencloud/opencloud/pkg/register"
	"github.com/opencloud-eu/opencloud/pkg/config"
	"github.com/spf13/cobra"
)

// DriveSyncCommand is the first headless sync surface. No apply, service
// activation, credentials, storage scanning or remote access is available.
func DriveSyncCommand(_ *config.Config) *cobra.Command {
	root := &cobra.Command{Use: "sync", Short: "GoreeCloud Drive read-only synchronization tools", GroupID: CommandGroupStorage}
	root.AddCommand(&cobra.Command{
		Use: "plan", Short: "Compare complete baseline, local and remote manifests from standard input (dry run only)",
		Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
			plan, err := drivesync.Reconcile(cmd.Context(), cmd.InOrStdin())
			if err != nil {
				return err
			}
			return json.NewEncoder(cmd.OutOrStdout()).Encode(plan)
		},
	})
	return root
}

func init() { register.AddCommand(DriveSyncCommand) }
