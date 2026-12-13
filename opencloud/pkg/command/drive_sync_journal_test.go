// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package command

import (
	"bytes"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/drivesync"
	"github.com/spf13/cobra"
)

func TestJournalCommandAdmissionAndRestart(t *testing.T) {
	rootPath, state := t.TempDir(), t.TempDir()
	if err := os.Chmod(state, 0700); err != nil {
		t.Fatal(err)
	}
	id, err := drivesync.LocalRootIdentity(rootPath)
	if err != nil {
		t.Fatal(err)
	}
	run := func(input string, args ...string) (string, error) {
		root := &cobra.Command{Use: "sync", SilenceUsage: true, SilenceErrors: true}
		addJournalCommands(root)
		var out bytes.Buffer
		root.SetOut(&out)
		root.SetErr(&out)
		root.SetIn(strings.NewReader(input))
		root.SetArgs(args)
		err := root.Execute()
		return out.String(), err
	}
	status, err := run("", "journal-init", "--state-dir", state, "--profile", "fixture", "--root", rootPath, "--root-identity", id, "--origin", "https://fixture.invalid", "--space", "storage$space", "--root-id", "storage$space", "--actor", "fixture-user", "--max-bytes", "3")
	var got drivesync.JournalStatus
	if err != nil || json.Unmarshal([]byte(status), &got) != nil || got.ProfileID != "fixture" || got.Baseline || got.Generation != 0 {
		t.Fatal("init command failed", err)
	}
	output, err := run("", "journal-status", "--state-dir", state)
	var reopened drivesync.JournalStatus
	if err != nil || json.Unmarshal([]byte(output), &reopened) != nil || got != reopened {
		t.Fatal("status command changed durable state", err)
	}
	for _, args := range [][]string{
		{"journal-read-plan", "--state-dir", state},
		{"queue-status", "--state-dir", state},
		{"queue-plan", "--state-dir", state},
		{"queue-reconcile", "--state-dir", state},
		{"journal-plan", "--state-dir", state},
		{"journal-status"},
		{"journal-baseline", "--state-dir", state, "--token", "fixture"},
	} {
		if output, err := run("fixture.test-token\n", args...); err == nil || output != "" {
			t.Fatalf("unexpected command result: %v %q", err, output)
		}
	}
}
