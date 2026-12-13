// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func journalFixture(t *testing.T) (string, SyncProfile) {
	t.Helper()
	root := t.TempDir()
	state := t.TempDir()
	// testing.TempDir child mode is affected by runner umask. Enroll a private fixture explicitly.
	if err := os.Chmod(state, 0700); err != nil {
		t.Fatal(err)
	}
	id, e := LocalRootIdentity(root)
	if e != nil {
		t.Fatal(e)
	}
	return state, SyncProfile{ID: "fixture", LocalRoot: root, LocalIdentity: id, Origin: "https://fixture.invalid", Space: testSpace, RemoteRoot: testRoot, Actor: "fixture-user", MaxBytes: 100}
}
func fakeObservations(p SyncProfile, local, remote []InventoryEntry) inventoryScan {
	return func(_ context.Context, got SyncProfile, token string) (Inventory, Inventory, error) {
		if got != p || token != testBearer {
			return Inventory{}, Inventory{}, ErrJournal
		}
		a := Inventory{Schema: 1, Mode: "local-read-only", RootIdentity: p.LocalIdentity, Entries: local}
		b := Inventory{Schema: 1, Mode: "remote-read-only", RootIdentity: p.remoteIdentity(), Entries: remote}
		for _, e := range local {
			a.Bytes += e.Size
		}
		for _, e := range remote {
			b.Bytes += e.Size
		}
		return a, b, nil
	}
}
func TestJournalProfileBaselinePlanRestart(t *testing.T) {
	ctx := context.Background()
	dir, p := journalFixture(t)
	status, e := InitJournal(ctx, dir, p)
	if e != nil || status.ProfileID != p.ID || status.Baseline || status.Generation != 0 {
		t.Fatalf("init: %+v %v", status, e)
	}
	if _, e = InitJournal(ctx, dir, p); e == nil {
		t.Fatal("overwrote existing journal")
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	base := []InventoryEntry{{"a", a, 1}}
	j.scan = fakeObservations(p, base, []InventoryEntry{{"a", b, 1}})
	if _, e = j.AdmitBaseline(ctx, testBearer); !errors.Is(e, ErrBaseline) {
		t.Fatalf("divergent baseline: %v", e)
	}
	if _, e = j.RecordPlan(ctx, testBearer); e == nil {
		t.Fatal("planned without baseline")
	}
	j.scan = fakeObservations(p, base, base)
	if status, e = j.AdmitBaseline(ctx, testBearer); e != nil || !status.Baseline {
		t.Fatalf("baseline: %+v %v", status, e)
	}
	if _, e = j.AdmitBaseline(ctx, testBearer); e == nil {
		t.Fatal("baseline overwritten")
	}
	j.scan = fakeObservations(p, []InventoryEntry{{"a", b, 1}, {"new", a, 1}}, base)
	plan, e := j.RecordPlan(ctx, testBearer)
	if e != nil || plan.Generation != 1 || plan.Mode != "advisory-only" || plan.Plan.ReviewCount != 1 || len(plan.Plan.Decisions) != 2 || plan.Plan.Decisions[0].Action != "upload-update-review" || plan.Plan.Decisions[1].Action != "upload-create" {
		t.Fatalf("plan: %+v %v", plan, e)
	}
	if second, e := OpenJournal(ctx, dir); e == nil {
		second.Close()
		t.Fatal("concurrent open admitted")
	}
	j.Close()
	j, e = OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	got, e := j.ReadPlan(ctx)
	if e != nil || !reflect.DeepEqual(got, plan) {
		t.Fatal("restart changed durable plan", e)
	}
	j.scan = fakeObservations(p, base, base)
	next, e := j.RecordPlan(ctx, testBearer)
	if e != nil || next.Generation != 2 || next.BaselineSHA256 != plan.BaselineSHA256 || next.Plan.Decisions[0].Action != "unchanged" {
		t.Fatal("baseline changed", e)
	}
	j.scan = func(context.Context, SyncProfile, string) (Inventory, Inventory, error) {
		return Inventory{}, Inventory{}, ErrInventory
	}
	if _, e = j.RecordPlan(ctx, testBearer); e == nil {
		t.Fatal("failed scan recorded")
	}
	if status, e = j.Status(ctx); e != nil || status.Generation != 2 {
		t.Fatal("failed scan altered journal", e)
	}
}
func TestJournalPrivateStateAndScope(t *testing.T) {
	ctx := context.Background()
	for _, mode := range []string{"permissions", "symlink", "nonempty", "wrong-root", "inside-root", "invalid-profile", "same-root"} {
		t.Run(mode, func(t *testing.T) {
			dir, p := journalFixture(t)
			switch mode {
			case "permissions":
				if e := os.Chmod(dir, 0755); e != nil {
					t.Fatal(e)
				}
			case "symlink":
				link := filepath.Join(t.TempDir(), "link")
				if e := os.Symlink(dir, link); e != nil {
					t.Fatal(e)
				}
				dir = link
			case "nonempty":
				writeFixture(t, filepath.Join(dir, "foreign"), "unchanged")
			case "wrong-root":
				p.LocalIdentity = "linux:invalid"
			case "inside-root":
				dir = filepath.Join(p.LocalRoot, "journal")
				if e := os.Mkdir(dir, 0700); e != nil {
					t.Fatal(e)
				}
			case "same-root":
				dir = p.LocalRoot
			case "invalid-profile":
				p.Actor = "bad actor"
			}
			if _, e := InitJournal(ctx, dir, p); e == nil {
				t.Fatal("unsafe initialization")
			}
			if _, e := os.Stat(filepath.Join(dir, journalName)); !os.IsNotExist(e) {
				t.Fatal("unexpected DB creation")
			}
		})
	}
	dir, p := journalFixture(t)
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		a, b, e := fakeObservations(p, []InventoryEntry{}, []InventoryEntry{})(ctx, p, token)
		b.RootIdentity = "other"
		return a, b, e
	}
	if _, e = j.AdmitBaseline(ctx, testBearer); e == nil {
		t.Fatal("wrong remote root admitted")
	}
	j.Close()
	db := filepath.Join(dir, journalName)
	st, e := os.Stat(db)
	if e != nil || st.Mode().Perm() != 0600 {
		t.Fatal("wrong DB permissions", e)
	}
	if e = os.Chmod(db, 0644); e != nil {
		t.Fatal(e)
	}
	if j, e = OpenJournal(ctx, dir); e == nil {
		j.Close()
		t.Fatal("insecure database admitted")
	}
	if e = os.Chmod(db, 0600); e != nil {
		t.Fatal(e)
	}
	if e = os.Symlink(db, db+"-journal"); e != nil {
		t.Fatal(e)
	}
	if j, e = OpenJournal(ctx, dir); e == nil {
		j.Close()
		t.Fatal("symlink sidecar admitted")
	}
}
func TestJournalBoundAndCorruption(t *testing.T) {
	ctx := context.Background()
	dir, p := journalFixture(t)
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	j.scan = fakeObservations(p, []InventoryEntry{}, []InventoryEntry{})
	if _, e = j.AdmitBaseline(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	for i := 1; i <= MaxJournalPlans; i++ {
		plan, e := j.RecordPlan(ctx, testBearer)
		if e != nil || plan.Generation != i {
			t.Fatal(e)
		}
	}
	if _, e = j.RecordPlan(ctx, testBearer); e == nil {
		t.Fatal("journal bound ignored")
	}
	if _, e = j.db.Exec("UPDATE plans SET data=? WHERE generation=?", []byte("{}"), 1); e != nil {
		t.Fatal(e)
	}
	j.Close()
	if j, e = OpenJournal(ctx, dir); e == nil {
		j.Close()
		t.Fatal("corrupt receipt admitted")
	}
}
func TestJournalActorBoundLiveFixture(t *testing.T) {
	ctx := context.Background()
	dir, p := journalFixture(t)
	s := remoteFixture(t, "")
	defer s.Close()
	p.Origin = s.URL
	writeFixture(t, filepath.Join(p.LocalRoot, "file.txt"), "abc")
	if e := os.Mkdir(filepath.Join(p.LocalRoot, "nested"), 0700); e != nil {
		t.Fatal(e)
	}
	writeFixture(t, filepath.Join(p.LocalRoot, "nested", "empty"), "")
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		local, e := LocalInventory(ctx, p.LocalRoot, p.LocalIdentity, p.MaxBytes)
		if e != nil {
			return Inventory{}, Inventory{}, e
		}
		remote, e := remoteInventoryForActor(ctx, p.Origin, p.Space, p.RemoteRoot, token, p.Actor, p.MaxBytes, s.Client().Transport)
		return local, remote, e
	}
	if st, e := j.AdmitBaseline(ctx, testBearer); e != nil || !st.Baseline {
		t.Fatal("fixture baseline not admitted", e)
	}
	writeFixture(t, filepath.Join(p.LocalRoot, "file.txt"), "abd")
	plan, e := j.RecordPlan(ctx, testBearer)
	if e != nil || plan.Plan.ReviewCount != 1 || plan.Plan.Decisions[0].Action != "upload-update-review" {
		t.Fatal("fixture plan mismatch", e)
	}
	// The persisted receipt never contains bearer credentials.
	raw, e := json.Marshal(plan)
	if e != nil || strings.Contains(string(raw), testBearer) {
		t.Fatal("credential in receipt")
	}
}
func TestJournalCrashChild(t *testing.T) {
	dir := os.Getenv("GC_SYNC_JOURNAL_CRASH_FIXTURE")
	if dir == "" {
		return
	}
	j, e := OpenJournal(context.Background(), dir)
	if e != nil {
		os.Exit(31)
	}
	tx, e := j.db.Begin()
	if e != nil {
		os.Exit(32)
	}
	if _, e = tx.Exec("INSERT INTO plans VALUES(1,?,?)", []byte("{}"), "uncommitted"); e != nil {
		os.Exit(33)
	}
	// Bypass Close, rollback and defers to simulate termination midtransaction.
	os.Exit(0)
}
func TestJournalProcessInterruption(t *testing.T) {
	ctx := context.Background()
	dir, p := journalFixture(t)
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	j.scan = fakeObservations(p, []InventoryEntry{}, []InventoryEntry{})
	if _, e = j.AdmitBaseline(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	j.Close()
	child := exec.Command(os.Args[0], "-test.run=^TestJournalCrashChild$")
	child.Env = append(os.Environ(), "GC_SYNC_JOURNAL_CRASH_FIXTURE="+dir)
	if out, e := child.CombinedOutput(); e != nil {
		t.Fatalf("crash fixture: %v %s", e, out)
	}
	j, e = OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	st, e := j.Status(ctx)
	if e != nil || !st.Baseline || st.Generation != 0 {
		t.Fatal("uncommitted mutation survived interruption", e)
	}
	var count int
	if e = j.db.QueryRow("SELECT count(*) FROM plans").Scan(&count); e != nil || count != 0 {
		t.Fatal("uncommitted rows survived")
	}
	j.scan = fakeObservations(p, []InventoryEntry{}, []InventoryEntry{})
	if _, e = j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal("journal recovery failed", e)
	}
}
func TestJournalTransactionRefusal(t *testing.T) {
	ctx := context.Background()
	dir, p := journalFixture(t)
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	j.scan = fakeObservations(p, []InventoryEntry{}, []InventoryEntry{})
	if _, e := j.AdmitBaseline(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e := j.db.Exec("CREATE TRIGGER refuse_plan BEFORE INSERT ON plans BEGIN SELECT RAISE(ABORT,'fixture failure'); END"); e != nil {
		t.Fatal(e)
	}
	if _, e := j.RecordPlan(ctx, testBearer); e == nil {
		t.Fatal("failed transaction reported success")
	}
	st, e := j.Status(ctx)
	if e != nil || st.Generation != 0 || !st.Baseline {
		t.Fatal("failed transaction changed state", e)
	}
	if _, e = j.db.Exec("DROP TRIGGER refuse_plan"); e != nil {
		t.Fatal(e)
	}
	if plan, e := j.RecordPlan(ctx, testBearer); e != nil || plan.Generation != 1 {
		t.Fatal("transaction recovery failed", e)
	}
}
func TestJournalUnknownSchema(t *testing.T) {
	ctx := context.Background()
	dir, p := journalFixture(t)
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	db, e := sql.Open("sqlite3", filepath.Join(dir, journalName))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec("PRAGMA user_version=99"); e != nil {
		t.Fatal(e)
	}
	db.Close()
	if j, e := OpenJournal(ctx, dir); e == nil {
		j.Close()
		t.Fatal("unknown schema admitted")
	}
}
