// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package command

import (
	"bytes"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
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
		{"queue-run-download", "--state-dir", state, "--operation", "1"},
		{"queue-run-download", "--state-dir", state, "--operation", "1", "--confirm-disposable=false"},
		{"queue-run-download", "--state-dir", state, "--operation", "1", "--confirm-disposable"},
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

// Run the real command and its standard HTTPS transport using the isolated
// test process trust configuration, not a host certificate-store mutation.
func TestDevelopmentDownloadCommandTLS(t *testing.T) {
	rootPath, state := t.TempDir(), t.TempDir()
	for _, dir := range []string{rootPath, state} {
		if err := os.Chmod(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	const space = "storage$space"
	const item = space + "!file"
	const tag = `"fixture-v1"`
	var present atomic.Bool
	var reads atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer fixture.test-token" || r.Header.Get("Cookie") != "" {
			t.Error("unexpected request")
			w.WriteHeader(403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		send := func(v any) {
			if json.NewEncoder(w).Encode(v) != nil {
				t.Error("response encoding")
			}
		}
		switch r.URL.Path {
		case "/graph/v1.0/me":
			send(map[string]any{"id": "fixture-user"})
		case "/graph/v1.0/drives/" + space + "/items/" + space:
			send(map[string]any{"id": space, "name": "fixture", "eTag": tag, "size": 3, "folder": map[string]any{}})
		case "/graph/v1.0/drives/" + space + "/items/" + space + "/children":
			entries := []any{}
			if present.Load() {
				entries = append(entries, map[string]any{"id": item, "name": "test.txt", "eTag": tag, "size": 3, "file": map[string]any{}})
			}
			send(map[string]any{"value": entries})
		case "/dav/spaces/" + item:
			if r.Header.Get("If-Match") != tag {
				t.Error("conditional read missing")
				w.WriteHeader(412)
				return
			}
			reads.Add(1)
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("ETag", tag)
			w.Header().Set("OC-FileId", item)
			w.Header().Set("Content-Length", "3")
			fmt.Fprint(w, "abc")
		default:
			t.Error("unexpected route")
			w.WriteHeader(404)
		}
	}))
	defer server.Close()
	cert := filepath.Join(t.TempDir(), "fixture-ca.pem")
	if err := os.WriteFile(cert, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SSL_CERT_FILE", cert)
	t.Setenv("SSL_CERT_DIR", t.TempDir())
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
	if _, err = run("", "journal-init", "--state-dir", state, "--profile", "fixture", "--root", rootPath, "--root-identity", id, "--origin", server.URL, "--space", space, "--root-id", space, "--actor", "fixture-user", "--max-bytes", "3"); err != nil {
		t.Fatal(err)
	}
	if _, err = run("fixture.test-token\n", "journal-baseline", "--state-dir", state); err != nil {
		t.Fatal(err)
	}
	present.Store(true)
	for _, command := range []string{"journal-plan", "queue-plan"} {
		if _, err = run("fixture.test-token\n", command, "--state-dir", state); err != nil {
			t.Fatal(command, err)
		}
	}
	reads.Store(0)
	args := []string{"queue-run-download", "--state-dir", state, "--operation", "1", "--confirm-disposable"}
	out, err := run("fixture.test-token\n", args...)
	var got drivesync.OperationQueue
	if err != nil || json.Unmarshal([]byte(out), &got) != nil || len(got.Operations) != 1 || got.Operations[0].State != "verified" || got.Operations[0].Receipt == nil || got.Operations[0].Receipt.Bytes != 3 || reads.Load() != 3 {
		t.Fatal("CLI verified download failed", err)
	}
	if raw, err := os.ReadFile(filepath.Join(rootPath, "test.txt")); err != nil || string(raw) != "abc" {
		t.Fatal("local file mismatch", err)
	}
	if out, err = run("fixture.test-token\n", args...); err == nil || out != "" || reads.Load() != 3 {
		t.Fatal("duplicate CLI download")
	}
	out, err = run("", "queue-status", "--state-dir", state)
	if err != nil || !strings.Contains(out, `"state":"verified"`) {
		t.Fatal("persistent receipt not read back", err)
	}
}
