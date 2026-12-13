// SPDX-License-Identifier: Apache-2.0
package command

import (
	"encoding/json"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/drivesync"
	"github.com/spf13/cobra"
)

func addJournalCommands(root *cobra.Command) {
	var state string
	var p drivesync.SyncProfile
	init := &cobra.Command{Use: "journal-init", Short: "Initialize an empty private profile journal (no sync execution)", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		status, err := drivesync.InitJournal(cmd.Context(), state, p)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(status)
	}}
	init.Flags().StringVar(&state, "state-dir", "", "Existing empty owner-private local directory")
	init.Flags().StringVar(&p.ID, "profile", "", "Explicit profile identifier")
	init.Flags().StringVar(&p.LocalRoot, "root", "", "Absolute canonical local root")
	init.Flags().StringVar(&p.LocalIdentity, "root-identity", "", "Previously verified local root identity")
	init.Flags().StringVar(&p.Origin, "origin", "", "Explicit HTTPS origin")
	init.Flags().StringVar(&p.Space, "space", "", "Remote drive space ID")
	init.Flags().StringVar(&p.RemoteRoot, "root-id", "", "Remote root resource ID")
	init.Flags().StringVar(&p.Actor, "actor", "", "Expected authenticated Graph user ID")
	init.Flags().Int64Var(&p.MaxBytes, "max-bytes", drivesync.MaxInventoryBytes, "Maximum scanned content bytes per side")
	for _, flag := range []string{"state-dir", "profile", "root", "root-identity", "origin", "space", "root-id", "actor"} {
		_ = init.MarkFlagRequired(flag)
	}
	root.AddCommand(init)
	for _, name := range []string{"journal-status", "journal-baseline", "journal-plan", "journal-read-plan"} {
		name := name
		var dir string
		cmd := &cobra.Command{Use: name, Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
			j, err := drivesync.OpenJournal(cmd.Context(), dir)
			if err != nil {
				return err
			}
			defer j.Close()
			var result any
			switch name {
			case "journal-status":
				result, err = j.Status(cmd.Context())
			case "journal-read-plan":
				result, err = j.ReadPlan(cmd.Context())
			case "journal-baseline", "journal-plan":
				token, e := drivesync.ReadToken(cmd.InOrStdin())
				if e != nil {
					return e
				}
				if name == "journal-baseline" {
					result, err = j.AdmitBaseline(cmd.Context(), token)
				} else {
					result, err = j.RecordPlan(cmd.Context(), token)
				}
			}
			if err != nil {
				return err
			}
			return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
		}}
		switch name {
		case "journal-status":
			cmd.Short = "Inspect durable profile and plan status"
		case "journal-baseline":
			cmd.Short = "Admit matching fresh inventories once; bearer from private stdin"
		case "journal-plan":
			cmd.Short = "Record a fresh advisory-only reconciliation plan; bearer from private stdin"
		case "journal-read-plan":
			cmd.Short = "Read the latest persisted advisory plan"
		}
		cmd.Flags().StringVar(&dir, "state-dir", "", "Explicit private profile journal directory")
		_ = cmd.MarkFlagRequired("state-dir")
		root.AddCommand(cmd)
	}
}
