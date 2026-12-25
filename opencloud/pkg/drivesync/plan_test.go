// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
	"testing"
)

var a = strings.Repeat("a", 64)
var b = strings.Repeat("b", 64)
var c = strings.Repeat("c", 64)

type row []any

func manifest(base, local, remote []row) string {
	if base == nil {
		base = []row{}
	}
	if local == nil {
		local = []row{}
	}
	if remote == nil {
		remote = []row{}
	}
	raw, err := json.Marshal(map[string]any{"schema": 1, "baseline": base, "local": local, "remote": remote})
	if err != nil {
		panic(err)
	}
	return string(raw)
}
func TestThreeWayPlan(t *testing.T) {
	in := manifest(
		[]row{{"unchanged", a, 1}, {"local-update", a, 1}, {"remote-update", a, 1}, {"both-update", a, 1}, {"conflict", a, 1}, {"local-delete", a, 1}, {"remote-delete", a, 1}, {"both-delete", a, 1}, {"delete-edit", a, 1}},
		[]row{{"local-create", a, 1}, {"same-create", a, 1}, {"collision", a, 1}, {"unchanged", a, 1}, {"local-update", b, 1}, {"remote-update", a, 1}, {"both-update", b, 1}, {"conflict", b, 1}, {"remote-delete", a, 1}},
		[]row{{"remote-create", a, 1}, {"same-create", a, 1}, {"collision", b, 1}, {"unchanged", a, 1}, {"local-update", a, 1}, {"remote-update", b, 1}, {"both-update", b, 1}, {"conflict", c, 1}, {"local-delete", a, 1}, {"delete-edit", b, 1}},
	)
	got, err := Reconcile(context.Background(), strings.NewReader(in))
	if err != nil {
		t.Fatal(err)
	}
	want := []Decision{
		{"both-delete", "both-absent-review", true}, {"both-update", "converged", false}, {"collision", "conflict", true}, {"conflict", "conflict", true}, {"delete-edit", "conflict", true},
		{"local-create", "upload-create", false}, {"local-delete", "local-deletion-review", true}, {"local-update", "upload-update-review", true},
		{"remote-create", "download-create", false}, {"remote-delete", "remote-deletion-review", true}, {"remote-update", "download-update-review", true}, {"same-create", "converged", false}, {"unchanged", "unchanged", false},
	}
	if got.Schema != 1 || got.Mode != "dry-run-only" || got.ReviewCount != 8 || !reflect.DeepEqual(got.Decisions, want) {
		t.Fatalf("wrong plan: %+v", got)
	}
}
func TestAmbiguousPathsFailClosed(t *testing.T) {
	for _, p := range []string{"../escape", "/absolute", "a//b", "a/./b", "a/../b", "a/", "a\\b", "NUL.txt", " x", "x.", "a%2fb", "a\u200db", "e\u0301", ""} {
		if got, err := Reconcile(context.Background(), strings.NewReader(manifest(nil, []row{{p, a, 1}}, nil))); !errors.Is(err, ErrPaths) || len(got.Decisions) != 0 {
			t.Fatalf("accepted bad path %q: %v", p, err)
		}
	}
	for _, in := range []string{
		manifest(nil, []row{{"a", a, 1}, {"a", a, 1}}, nil),
		manifest(nil, []row{{"A", a, 1}}, []row{{"a", a, 1}}),
		manifest(nil, []row{{"Dir/a", a, 1}}, []row{{"dir/b", a, 1}}),
		manifest([]row{{"dir", a, 1}}, []row{{"dir/file", a, 1}}, nil),
		manifest(nil, []row{{"straße", a, 1}}, []row{{"STRASSE", a, 1}}),
	} {
		if _, err := Reconcile(context.Background(), strings.NewReader(in)); !errors.Is(err, ErrPaths) {
			t.Fatalf("ambiguous path accepted: %v", err)
		}
	}
}
func TestManifestAdmission(t *testing.T) {
	for _, in := range []string{
		"", "{}", `{"schema":1,"baseline":[],"local":[]}`, `{"schema":1,"baseline":[],"local":[],"local":[],"remote":[]}`,
		`{"schema":1,"baseline":null,"local":[],"remote":[]}`, `{"schema":2,"baseline":[],"local":[],"remote":[]}`,
		`{"schema":1,"baseline":[],"local":[],"remote":[],"unknown":0}`,
		manifest(nil, []row{{"file", a, nil}}, nil), manifest(nil, []row{{"file", a, -1}}, nil), manifest(nil, []row{{"file", a, MaxFileBytes + 1}}, nil),
		manifest(nil, []row{{"file", "bad", 1}}, nil), manifest(nil, []row{{"file", strings.ToUpper(a), 1}}, nil), manifest(nil, []row{{"file", a, 1, "extra"}}, nil),
		manifest(nil, nil, nil) + "{}", strings.Repeat(" ", MaxManifestBytes+1),
	} {
		if got, err := Reconcile(context.Background(), strings.NewReader(in)); err == nil || len(got.Decisions) != 0 {
			t.Fatal("invalid manifest admitted")
		}
	}
	rows := make([]row, MaxEntries+1)
	for i := range rows {
		rows[i] = row{strings.Repeat("x", 1) + string(rune(0x4e00+i)), a, 1}
	}
	if _, err := Reconcile(context.Background(), strings.NewReader(manifest(nil, rows, nil))); err == nil {
		t.Fatal("entry limit not enforced")
	}
}
func TestCancellationAndDeterminism(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Reconcile(ctx, strings.NewReader(manifest(nil, nil, nil))); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	in := manifest(nil, []row{{"z", a, 0}, {"a", b, 1}}, nil)
	first, err := Reconcile(context.Background(), strings.NewReader(in))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		got, err := Reconcile(context.Background(), strings.NewReader(in))
		if err != nil || !reflect.DeepEqual(first, got) {
			t.Fatal("nondeterministic plan")
		}
	}
	empty, err := Reconcile(context.Background(), strings.NewReader(manifest(nil, nil, nil)))
	if err != nil || empty.Decisions == nil || len(empty.Decisions) != 0 {
		t.Fatal("invalid empty plan")
	}
}

type stalledReader struct{}

func (stalledReader) Read([]byte) (int, error) { return 0, nil }

type cancelReader struct{ cancel context.CancelFunc }

func (r cancelReader) Read(p []byte) (int, error) { r.cancel(); return copy(p, "{"), nil }
func TestBoundedReadAndPrefixExpansion(t *testing.T) {
	if _, err := Reconcile(context.Background(), stalledReader{}); !errors.Is(err, ErrManifest) {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	if _, err := Reconcile(ctx, cancelReader{cancel}); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	rows := make([]row, 1000)
	for i := range rows {
		rows[i] = row{fmt.Sprintf("folder-%04d/", i) + strings.Repeat("a/", 62) + "file", a, 1}
	}
	if _, err := Reconcile(context.Background(), strings.NewReader(manifest(nil, rows, nil))); !errors.Is(err, ErrManifest) {
		t.Fatal("prefix expansion was not refused", err)
	}
	if _, err := Reconcile(context.Background(), io.MultiReader(strings.NewReader(manifest(nil, nil, nil)), strings.NewReader(" "))); err != nil {
		t.Fatal(err)
	}
}

// TestResolveDecisionMatrix exhaustively checks the three-way decision contract
// for absence and three distinct fingerprints. The tables are explicit policy
// expectations rather than a second implementation of Reconcile.
func TestResolveDecisionMatrix(t *testing.T) {
	type outcome struct {
		action string
		review bool
	}
	// Rows are local state, columns remote state. The absent-baseline
	// matrix uses absence, A, B, C; the present-baseline matrix uses
	// absence, baseline, different version 1, different version 2.
	absent := [4][4]outcome{
		{{"", false}, {"download-create", false}, {"download-create", false}, {"download-create", false}},
		{{"upload-create", false}, {"converged", false}, {"conflict", true}, {"conflict", true}},
		{{"upload-create", false}, {"conflict", true}, {"converged", false}, {"conflict", true}},
		{{"upload-create", false}, {"conflict", true}, {"conflict", true}, {"converged", false}},
	}
	present := [4][4]outcome{
		{{"both-absent-review", true}, {"local-deletion-review", true}, {"conflict", true}, {"conflict", true}},
		{{"remote-deletion-review", true}, {"unchanged", false}, {"download-update-review", true}, {"download-update-review", true}},
		{{"conflict", true}, {"upload-update-review", true}, {"converged", false}, {"conflict", true}},
		{{"conflict", true}, {"upload-update-review", true}, {"conflict", true}, {"converged", false}},
	}
	versions := []string{"", a, b, c}
	snapshotFor := func(digest string) []row {
		if digest == "" {
			return nil
		}
		return []row{{"document.txt", digest, 1}}
	}
	for baselineIndex, baseline := range versions {
		states := versions
		table := absent
		if baseline != "" {
			states = []string{"", baseline}
			for _, digest := range versions[1:] {
				if digest != baseline {
					states = append(states, digest)
				}
			}
			table = present
		}
		for localIndex, local := range states {
			for remoteIndex, remote := range states {
				name := fmt.Sprintf("baseline=%d/local=%d/remote=%d", baselineIndex, localIndex, remoteIndex)
				t.Run(name, func(t *testing.T) {
					got, err := Reconcile(context.Background(), strings.NewReader(
						manifest(snapshotFor(baseline), snapshotFor(local), snapshotFor(remote))))
					if err != nil {
						t.Fatal(err)
					}
					want := table[localIndex][remoteIndex]
					expected := []Decision{}
					reviews := 0
					if want.action != "" {
						expected = append(expected, Decision{Path: "document.txt", Action: want.action, Review: want.review})
					}
					if want.review {
						reviews = 1
					}
					if got.Schema != 1 || got.Mode != "dry-run-only" || got.ReviewCount != reviews ||
						!reflect.DeepEqual(got.Decisions, expected) {
						t.Fatalf("got %+v, want decisions %+v and %d reviews", got, expected, reviews)
					}
				})
			}
		}
	}
}

func TestResolveSizeMetadataDisagreement(t *testing.T) {
	// A digest alone is not sufficient to declare metadata convergence.
	// These synthetic manifests are not evidence of actual file bytes.
	cases := []struct {
		name       string
		localSize  int64
		remoteSize int64
		wantAction string
		wantReview bool
	}{
		{"local-size-change", 2, 1, "upload-update-review", true},
		{"remote-size-change", 1, 2, "download-update-review", true},
		{"both-differ", 2, 3, "conflict", true},
		{"same-metadata-change", 2, 2, "converged", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := manifest([]row{{"document.txt", a, 1}},
				[]row{{"document.txt", a, tc.localSize}},
				[]row{{"document.txt", a, tc.remoteSize}})
			got, err := Reconcile(context.Background(), strings.NewReader(in))
			if err != nil {
				t.Fatal(err)
			}
			want := []Decision{{Path: "document.txt", Action: tc.wantAction, Review: tc.wantReview}}
			reviews := 0
			if tc.wantReview {
				reviews = 1
			}
			if got.Mode != "dry-run-only" || got.ReviewCount != reviews || !reflect.DeepEqual(got.Decisions, want) {
				t.Fatalf("got %+v, want %+v with %d reviews", got, want, reviews)
			}
		})
	}
}
