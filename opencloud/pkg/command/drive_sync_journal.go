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
	var runDir string
	var operation int
	var confirmed bool
	run := &cobra.Command{Use: "queue-run-download", Short: "Execute one create-only download in an explicitly confirmed disposable HTTPS-loopback profile", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		if !confirmed || operation < 1 {
			return drivesync.ErrTransfer
		}
		j, err := drivesync.OpenJournal(cmd.Context(), runDir)
		if err != nil {
			return err
		}
		defer j.Close()
		token, err := drivesync.ReadToken(cmd.InOrStdin())
		if err != nil {
			return err
		}
		result, err := j.RunDevelopmentDownload(cmd.Context(), token, operation)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	run.Flags().StringVar(&runDir, "state-dir", "", "Explicit private profile journal directory")
	run.Flags().IntVar(&operation, "operation", 0, "Next exact queued operation ID (older schema: only 1)")
	run.Flags().BoolVar(&confirmed, "confirm-disposable", false, "Confirm isolated local root and disposable HTTPS loopback service, never a production tunnel")
	for _, flag := range []string{"state-dir", "operation", "confirm-disposable"} {
		_ = run.MarkFlagRequired(flag)
	}
	root.AddCommand(run)
	var resumeDir string
	var resumeID int
	var resumeConfirmed bool
	resume := &cobra.Command{Use: "queue-resume-download", Short: "Resume private range staging and publish one confirmed disposable download", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		if !resumeConfirmed || resumeID < 1 {
			return drivesync.ErrResume
		}
		j, err := drivesync.OpenJournal(cmd.Context(), resumeDir)
		if err != nil {
			return err
		}
		defer j.Close()
		token, err := drivesync.ReadToken(cmd.InOrStdin())
		if err != nil {
			return err
		}
		result, err := j.RunResumableDownload(cmd.Context(), token, resumeID)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	resume.Flags().StringVar(&resumeDir, "state-dir", "", "Explicit private profile journal directory")
	resume.Flags().IntVar(&resumeID, "operation", 0, "Next exact queued download operation ID")
	resume.Flags().BoolVar(&resumeConfirmed, "confirm-disposable", false, "Confirm isolated disposable HTTPS loopback service and local root")
	for _, flag := range []string{"state-dir", "operation", "confirm-disposable"} {
		_ = resume.MarkFlagRequired(flag)
	}
	root.AddCommand(resume)
	var progressDir string
	progress := &cobra.Command{Use: "download-progress", Short: "Inspect durable download staging counts without network access", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		j, err := drivesync.OpenJournal(cmd.Context(), progressDir)
		if err != nil {
			return err
		}
		defer j.Close()
		result, err := j.DownloadProgress(cmd.Context())
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	progress.Flags().StringVar(&progressDir, "state-dir", "", "Explicit private profile journal directory")
	_ = progress.MarkFlagRequired("state-dir")
	root.AddCommand(progress)
	var uploadDir string
	var uploadOperation int
	var uploadConfirmed bool
	upload := &cobra.Command{Use: "queue-run-upload", Short: "Execute one exclusive TUS upload in an explicitly confirmed disposable HTTPS-loopback profile", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		if !uploadConfirmed || uploadOperation < 1 {
			return drivesync.ErrUpload
		}
		j, err := drivesync.OpenJournal(cmd.Context(), uploadDir)
		if err != nil {
			return err
		}
		defer j.Close()
		token, err := drivesync.ReadToken(cmd.InOrStdin())
		if err != nil {
			return err
		}
		result, err := j.RunDevelopmentUpload(cmd.Context(), token, uploadOperation)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	upload.Flags().StringVar(&uploadDir, "state-dir", "", "Explicit private profile journal directory")
	upload.Flags().IntVar(&uploadOperation, "operation", 0, "Next exact queued operation ID (older schema: only 1)")
	upload.Flags().BoolVar(&uploadConfirmed, "confirm-disposable", false, "Confirm isolated local root and disposable HTTPS loopback service, never a production tunnel")
	for _, flag := range []string{"state-dir", "operation", "confirm-disposable"} {
		_ = upload.MarkFlagRequired(flag)
	}
	root.AddCommand(upload)
	var uploadProgressDir string
	uploadProgress := &cobra.Command{Use: "upload-progress", Short: "Inspect retained non-secret upload evidence without network access", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		j, err := drivesync.OpenJournal(cmd.Context(), uploadProgressDir)
		if err != nil {
			return err
		}
		defer j.Close()
		result, err := j.UploadProgress(cmd.Context())
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	uploadProgress.Flags().StringVar(&uploadProgressDir, "state-dir", "", "Explicit private profile journal directory")
	_ = uploadProgress.MarkFlagRequired("state-dir")
	root.AddCommand(uploadProgress)
	var confirmDir string
	var confirmID int
	var confirmDisposable bool
	confirm := &cobra.Command{Use: "queue-confirm-upload", Short: "Reverify an interrupted final-acknowledged upload without remote writes", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		if !confirmDisposable || confirmID < 1 {
			return drivesync.ErrUpload
		}
		j, err := drivesync.OpenJournal(cmd.Context(), confirmDir)
		if err != nil {
			return err
		}
		defer j.Close()
		token, err := drivesync.ReadToken(cmd.InOrStdin())
		if err != nil {
			return err
		}
		result, err := j.ConfirmAcknowledgedUpload(cmd.Context(), token, confirmID)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	confirm.Flags().StringVar(&confirmDir, "state-dir", "", "Explicit private profile journal directory")
	confirm.Flags().IntVar(&confirmID, "operation", 0, "Exact interrupted upload operation ID")
	confirm.Flags().BoolVar(&confirmDisposable, "confirm-disposable", false, "Confirm disposable HTTPS loopback service and private local root")
	for _, flag := range []string{"state-dir", "operation", "confirm-disposable"} {
		_ = confirm.MarkFlagRequired(flag)
	}
	root.AddCommand(confirm)
	var advanceDir string
	var advanceConfirmed bool
	advance := &cobra.Command{Use: "batch-advance", Short: "Archive a fully verified disposable batch and advance its matching baseline", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		if !advanceConfirmed {
			return drivesync.ErrBatch
		}
		j, err := drivesync.OpenJournal(cmd.Context(), advanceDir)
		if err != nil {
			return err
		}
		defer j.Close()
		token, err := drivesync.ReadToken(cmd.InOrStdin())
		if err != nil {
			return err
		}
		result, err := j.AdvanceBaseline(cmd.Context(), token)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	advance.Flags().StringVar(&advanceDir, "state-dir", "", "Explicit private profile journal directory")
	advance.Flags().BoolVar(&advanceConfirmed, "confirm-disposable", false, "Confirm isolated local root and disposable HTTPS loopback service")
	_ = advance.MarkFlagRequired("state-dir")
	_ = advance.MarkFlagRequired("confirm-disposable")
	root.AddCommand(advance)
	var historyDir string
	history := &cobra.Command{Use: "batch-history", Short: "Inspect retained completed-batch summaries without network access", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		j, err := drivesync.OpenJournal(cmd.Context(), historyDir)
		if err != nil {
			return err
		}
		defer j.Close()
		result, err := j.BatchHistory(cmd.Context())
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	history.Flags().StringVar(&historyDir, "state-dir", "", "Explicit private profile journal directory")
	_ = history.MarkFlagRequired("state-dir")
	root.AddCommand(history)
	var readDir string
	var cycle int
	read := &cobra.Command{Use: "batch-read", Short: "Read one retained private completed batch and its historical receipts", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		j, err := drivesync.OpenJournal(cmd.Context(), readDir)
		if err != nil {
			return err
		}
		defer j.Close()
		result, err := j.ReadBatch(cmd.Context(), cycle)
		if err != nil {
			return err
		}
		return json.NewEncoder(cmd.OutOrStdout()).Encode(result)
	}}
	read.Flags().StringVar(&readDir, "state-dir", "", "Explicit private profile journal directory")
	read.Flags().IntVar(&cycle, "cycle", 0, "Completed cycle number")
	_ = read.MarkFlagRequired("state-dir")
	_ = read.MarkFlagRequired("cycle")
	root.AddCommand(read)
	for _, name := range []string{"journal-status", "journal-baseline", "journal-plan", "journal-read-plan", "queue-plan", "queue-status", "queue-reconcile"} {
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
			case "queue-status":
				result, err = j.ReadQueue(cmd.Context())
			case "queue-plan", "queue-reconcile":
				token, e := drivesync.ReadToken(cmd.InOrStdin())
				if e != nil {
					return e
				}
				if name == "queue-plan" {
					result, err = j.QueuePlan(cmd.Context(), token)
				} else {
					result, err = j.ReconcileQueue(cmd.Context(), token)
				}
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
		case "queue-plan":
			cmd.Short = "Persist bounded create-only intents from a fresh matching plan (no execution)"
		case "queue-status":
			cmd.Short = "Read durable operation intents"
		case "queue-reconcile":
			cmd.Short = "Observe operation preconditions without transferring data"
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
