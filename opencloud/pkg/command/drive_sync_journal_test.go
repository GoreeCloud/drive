// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package command

import (
	"bytes"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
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
		{"queue-confirm-upload", "--state-dir", state, "--operation", "1"},
		{"queue-confirm-upload", "--state-dir", state, "--operation", "1", "--confirm-disposable"},
		{"queue-resume-download", "--state-dir", state, "--operation", "1"},
		{"queue-resume-download", "--state-dir", state, "--operation", "1", "--confirm-disposable=false"},
		{"queue-resume-download", "--state-dir", state, "--operation", "1", "--confirm-disposable"},
		{"batch-advance", "--state-dir", state},
		{"batch-advance", "--state-dir", state, "--confirm-disposable=false"},
		{"batch-advance", "--state-dir", state, "--confirm-disposable"},
		{"batch-read", "--state-dir", state, "--cycle", "1"},
		{"queue-run-upload", "--state-dir", state, "--operation", "1"},
		{"queue-run-upload", "--state-dir", state, "--operation", "1", "--confirm-disposable=false"},
		{"queue-run-upload", "--state-dir", state, "--operation", "1", "--confirm-disposable"},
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
	t.Run("ordinary", func(t *testing.T) { testDevelopmentDownloadCommandTLS(t, false) })
	t.Run("resumable", func(t *testing.T) { testDevelopmentDownloadCommandTLS(t, true) })
}
func testDevelopmentDownloadCommandTLS(t *testing.T, resumable bool) {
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
	var reads, ranges atomic.Int32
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
			if rangeValue := r.Header.Get("Range"); rangeValue != "" {
				if !resumable || rangeValue != "bytes=0-2" {
					t.Error("unexpected range")
					w.WriteHeader(400)
					return
				}
				ranges.Add(1)
				w.Header().Set("Content-Range", "bytes 0-2/3")
				w.WriteHeader(206)
			}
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
	command := "queue-run-download"
	wantReads := int32(3)
	wantRanges := int32(0)
	if resumable {
		command = "queue-resume-download"
		wantReads = 4
		wantRanges = 1
	}
	args := []string{command, "--state-dir", state, "--operation", "1", "--confirm-disposable"}
	out, err := run("fixture.test-token\n", args...)
	var got drivesync.OperationQueue
	if err != nil || json.Unmarshal([]byte(out), &got) != nil || len(got.Operations) != 1 || got.Operations[0].State != "verified" || got.Operations[0].Receipt == nil || got.Operations[0].Receipt.Bytes != 3 || reads.Load() != wantReads || ranges.Load() != wantRanges {
		t.Fatal("CLI verified download failed", err)
	}
	if raw, err := os.ReadFile(filepath.Join(rootPath, "test.txt")); err != nil || string(raw) != "abc" {
		t.Fatal("local file mismatch", err)
	}
	if out, err = run("fixture.test-token\n", args...); err == nil || out != "" || reads.Load() != wantReads || ranges.Load() != wantRanges {
		t.Fatal("duplicate CLI download")
	}
	out, err = run("", "queue-status", "--state-dir", state)
	if err != nil || !strings.Contains(out, `"state":"verified"`) {
		t.Fatal("persistent receipt not read back", err)
	}
	out, err = run("", "download-progress", "--state-dir", state)
	var progress drivesync.DownloadProgress
	if err != nil || json.Unmarshal([]byte(out), &progress) != nil || progress.Bytes != 0 {
		t.Fatal("CLI progress", err)
	}
}

func TestDevelopmentUploadCommandTLS(t *testing.T) {
	t.Run("ordinary", func(t *testing.T) { testDevelopmentUploadCommandTLS(t, false) })
	t.Run("recover-final", func(t *testing.T) { testDevelopmentUploadCommandTLS(t, true) })
}
func testDevelopmentUploadCommandTLS(t *testing.T, recoverFinal bool) {
	rootPath, state := t.TempDir(), t.TempDir()
	for _, dir := range []string{rootPath, state} {
		if err := os.Chmod(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	const space = "storage$space"
	const item = space + "!uploaded"
	const tag = `"fixture-v1"`
	const cap = "/data/fixture.header.signature"
	var present, refuseRead atomic.Bool
	refuseRead.Store(recoverFinal)
	var posts, patches, reads atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		want := "Bearer fixture.test-token"
		if r.URL.Path == cap {
			want = ""
		}
		if r.Header.Get("Authorization") != want || r.Header.Get("Cookie") != "" {
			t.Error("wrong credential scope")
			w.WriteHeader(403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		send := func(v any) {
			if json.NewEncoder(w).Encode(v) != nil {
				t.Error("fixture encode")
			}
		}
		base := "/graph/v1.0/drives/" + space + "/items/" + space
		switch r.URL.Path {
		case "/graph/v1.0/me":
			send(map[string]any{"id": "fixture-user"})
		case base:
			send(map[string]any{"id": space, "name": "fixture", "eTag": tag, "size": 3, "folder": map[string]any{}})
		case base + "/children":
			entries := []any{}
			if present.Load() {
				entries = append(entries, map[string]any{"id": item, "name": "test.txt", "eTag": tag, "size": 3, "file": map[string]any{}})
			}
			send(map[string]any{"value": entries})
		case base + "/createUploadSession":
			if r.Method != "POST" || r.Header.Get("If-None-Match") != "*" {
				t.Error("exclusive POST required")
				w.WriteHeader(400)
				return
			}
			posts.Add(1)
			send(map[string]any{"uploadUrl": cap, "protocol": "tus", "uploadLength": 3})
		case cap:
			if r.Header.Get("Tus-Resumable") != "1.0.0" {
				t.Error("TUS version")
				w.WriteHeader(400)
				return
			}
			w.Header().Set("Tus-Resumable", "1.0.0")
			switch r.Method {
			case "HEAD":
				w.Header().Set("Upload-Offset", "0")
				w.Header().Set("Upload-Length", "3")
			case "PATCH":
				body, err := io.ReadAll(io.LimitReader(r.Body, 4))
				if err != nil || string(body) != "abc" || r.Header.Get("Upload-Offset") != "0" {
					t.Error("incorrect PATCH")
					w.WriteHeader(400)
					return
				}
				patches.Add(1)
				present.Store(true)
				w.Header().Set("Upload-Offset", "3")
				w.Header().Set("OC-FileId", item)
				w.WriteHeader(204)
			default:
				t.Error("unexpected transfer method")
				w.WriteHeader(400)
			}
		case "/dav/spaces/" + item:
			if !present.Load() || r.Method != "GET" || r.Header.Get("If-Match") != tag {
				t.Error("invalid readback")
				w.WriteHeader(412)
				return
			}
			if refuseRead.Load() {
				w.WriteHeader(503)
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
	if err = os.WriteFile(filepath.Join(rootPath, "test.txt"), []byte("abc"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, command := range []string{"journal-plan", "queue-plan"} {
		if _, err = run("fixture.test-token\n", command, "--state-dir", state); err != nil {
			t.Fatal(command, err)
		}
	}
	args := []string{"queue-run-upload", "--state-dir", state, "--operation", "1", "--confirm-disposable"}
	out, err := run("fixture.test-token\n", args...)
	if recoverFinal {
		if err == nil || out != "" {
			t.Fatal("readback failure not fenced")
		}
		out, err = run("", "upload-progress", "--state-dir", state)
		var evidence drivesync.UploadProgress
		if err != nil || json.Unmarshal([]byte(out), &evidence) != nil || evidence.Phase != "final-acknowledged" || evidence.Acknowledged != 3 || strings.Contains(out, cap) {
			t.Fatal("final evidence unavailable", err)
		}
		refuseRead.Store(false)
		out, err = run("fixture.test-token\n", "queue-confirm-upload", "--state-dir", state, "--operation", "1", "--confirm-disposable")
	}
	var got drivesync.OperationQueue
	if err != nil || json.Unmarshal([]byte(out), &got) != nil || len(got.Operations) != 1 || got.Operations[0].State != "verified" || got.Operations[0].UploadReceipt == nil || got.Operations[0].UploadReceipt.RemoteID != item || posts.Load() != 1 || patches.Load() != 1 || reads.Load() != 1 {
		t.Fatal("CLI verified upload failed", err)
	}
	if out, err = run("fixture.test-token\n", args...); err == nil || out != "" || posts.Load() != 1 {
		t.Fatal("duplicate upload")
	}
	out, err = run("", "queue-status", "--state-dir", state)
	if err != nil || !strings.Contains(out, `"state":"verified"`) || strings.Contains(out, cap) {
		t.Fatal("receipt readback invalid", err)
	}

	out, err = run("fixture.test-token\n", "batch-advance", "--state-dir", state, "--confirm-disposable")
	var summary drivesync.BatchSummary
	if err != nil || json.Unmarshal([]byte(out), &summary) != nil || summary.Cycle != 1 || summary.VerifiedOperations != 1 {
		t.Fatal("batch advance command", err)
	}
	out, err = run("", "batch-history", "--state-dir", state)
	var history []drivesync.BatchSummary
	if err != nil || json.Unmarshal([]byte(out), &history) != nil || len(history) != 1 || history[0] != summary {
		t.Fatal("batch history command", err)
	}
	out, err = run("", "batch-read", "--state-dir", state, "--cycle", "1")
	var record drivesync.CompletedBatch
	if err != nil || json.Unmarshal([]byte(out), &record) != nil || record.Cycle != 1 || len(record.Queue.Operations) != 1 || record.Queue.Operations[0].UploadReceipt == nil || strings.Contains(out, cap) {
		t.Fatal("batch receipt read", err)
	}
	out, err = run("fixture.test-token\n", "journal-plan", "--state-dir", state)
	var plan drivesync.JournalPlan
	if err != nil || json.Unmarshal([]byte(out), &plan) != nil || len(plan.Plan.Decisions) != 1 || plan.Plan.Decisions[0].Action != "unchanged" || plan.BaselineSHA256 != summary.BaselineAfterSHA256 {
		t.Fatal("advanced baseline not used", err)
	}
}
