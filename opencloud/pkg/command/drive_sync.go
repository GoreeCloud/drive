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
// activation or mutation is available. Inventory is explicit and read-only.
func DriveSyncCommand(_ *config.Config) *cobra.Command {
	root := &cobra.Command{Use: "sync", Short: "GoreeCloud Drive inventory and advisory synchronization journal tools", GroupID: CommandGroupStorage}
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
	var path, expected, origin, space, remoteRoot string
	var localLimit, remoteLimit int64
	identify := &cobra.Command{Use: "root-info", Short: "Inspect explicit Linux root identity", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		id, err := drivesync.LocalRootIdentity(path)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(map[string]string{"root_identity": id})
	}}
	identify.Flags().StringVar(&path, "root", "", "Absolute canonical local directory")
	_ = identify.MarkFlagRequired("root")
	local := &cobra.Command{Use: "inventory-local", Short: "Hash an explicitly enrolled Linux root (read-only)", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		result, err := drivesync.LocalInventory(cmd.Context(), path, expected, localLimit)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	local.Flags().StringVar(&path, "root", "", "Absolute canonical local directory")
	local.Flags().StringVar(&expected, "root-identity", "", "Previously inspected runtime root identity")
	local.Flags().Int64Var(&localLimit, "max-bytes", drivesync.MaxInventoryBytes, "Total content byte limit")
	_ = local.MarkFlagRequired("root")
	_ = local.MarkFlagRequired("root-identity")
	remote := &cobra.Command{Use: "inventory-remote", Short: "Read-only scoped Graph/DAV inventory; bearer from private stdin", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		token, err := drivesync.ReadToken(cmd.InOrStdin())
		if err != nil {
			return err
		}
		result, err := drivesync.RemoteInventory(cmd.Context(), origin, space, remoteRoot, token, remoteLimit)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	remote.Flags().StringVar(&origin, "origin", "", "Explicit operator HTTPS origin")
	remote.Flags().StringVar(&space, "space", "", "Explicit drive space ID")
	remote.Flags().StringVar(&remoteRoot, "root-id", "", "Explicit root resource ID")
	remote.Flags().Int64Var(&remoteLimit, "max-bytes", drivesync.MaxInventoryBytes, "Total content byte limit")
	_ = remote.MarkFlagRequired("origin")
	_ = remote.MarkFlagRequired("space")
	_ = remote.MarkFlagRequired("root-id")
	root.AddCommand(identify, local, remote)
	addJournalCommands(root)
	return root
}

func init() { register.AddCommand(DriveSyncCommand) }
