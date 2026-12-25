// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"reflect"
	"testing"
)

func queueObservations(p SyncProfile, left, right []InventoryEntry) inventoryScan {
	return func(ctx context.Context, p2 SyncProfile, token string) (Inventory, Inventory, error) {
		l, r, e := fakeObservations(p, left, right)(ctx, p2, token)
		for i, f := range right {
			r.Resources = append(r.Resources, RemoteResource{Path: f.Path, ID: testSpace + "!fixture-" + string(rune('a'+i)), ETag: testTag, Size: f.Size})
		}
		return l, r, e
	}
}
func queuedFixture(t *testing.T) (string, SyncProfile, *Journal) {
	t.Helper()
	ctx := context.Background()
	dir, p := journalFixture(t)
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	j.scan = queueObservations(p, []InventoryEntry{}, []InventoryEntry{})
	if _, e = j.AdmitBaseline(ctx, testBearer); e != nil {
		j.Close()
		t.Fatal(e)
	}
	return dir, p, j
}
func TestQueuePlanAndRestart(t *testing.T) {
	ctx := context.Background()
	dir, p, j := queuedFixture(t)
	left := []InventoryEntry{{"upload", a, 3}}
	right := []InventoryEntry{{"download", b, 4}}
	j.scan = queueObservations(p, left, right)
	if _, e := j.QueuePlan(ctx, testBearer); e == nil {
		t.Fatal("queue without plan")
	}
	if _, e := j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	j.scan = queueObservations(p, []InventoryEntry{{"upload", c, 3}}, right)
	if _, e := j.QueuePlan(ctx, testBearer); e == nil {
		t.Fatal("stale source admitted")
	}
	j.scan = queueObservations(p, left, right)
	q, e := j.QueuePlan(ctx, testBearer)
	if e != nil {
		t.Fatal(e)
	}
	if q.Generation != 1 || len(q.Operations) != 2 || q.Operations[0].Action != "download-create" || q.Operations[0].SHA256 != b || q.Operations[0].RemoteETag != testTag || q.Operations[0].RemoteID == "" || q.Operations[1].Action != "upload-create" || q.Operations[1].SHA256 != a || q.Operations[1].State != "queued" {
		t.Fatalf("wrong queue %+v", q)
	}
	if _, e = j.QueuePlan(ctx, testBearer); e == nil {
		t.Fatal("duplicate batch")
	}
	if _, e = j.RecordPlan(ctx, testBearer); e == nil {
		t.Fatal("superseded queued plan")
	}
	j.Close()
	j, e = OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	recovered, e := j.ReadQueue(ctx)
	if e != nil || !reflect.DeepEqual(recovered, q) {
		t.Fatal("restart changed queue", e)
	}
	j.scan = queueObservations(p, left, right)
	unchanged, e := j.ReconcileQueue(ctx, testBearer)
	if e != nil || !reflect.DeepEqual(unchanged, q) {
		t.Fatal("unchanged queue changed", e)
	}
	j.scan = queueObservations(p, []InventoryEntry{{"download", b, 4}, {"upload", a, 3}}, right)
	changed, e := j.ReconcileQueue(ctx, testBearer)
	if e != nil || changed.Operations[0].State != "review" || changed.Operations[0].Observation != "destination-matches-unattributed" || changed.Operations[1].State != "queued" {
		t.Fatalf("unexpected observation %+v %v", changed, e)
	}
	j.scan = queueObservations(p, left, right)
	stuck, e := j.ReconcileQueue(ctx, testBearer)
	if e != nil || stuck.Operations[0].State != "review" {
		t.Fatal("review reset", e)
	}
	if _, e = j.claimOperation(ctx, testBearer, 2); e == nil {
		t.Fatal("claim with outstanding review")
	}
}
func TestQueueAdmissionRefusals(t *testing.T) {
	ctx := context.Background()
	for _, mode := range []string{"conflict", "nested", "directory", "zero-upload", "large-upload", "remote-id", "remote-etag", "failed-scan", "transaction"} {
		t.Run(mode, func(t *testing.T) {
			_, p, j := queuedFixture(t)
			defer j.Close()
			left, right := []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{}
			switch mode {
			case "conflict":
				right = []InventoryEntry{{"upload", b, 1}}
			case "nested":
				left = []InventoryEntry{{"folder/file", a, 1}}
			case "zero-upload":
				left[0].Size = 0
			case "large-upload":
				// The profile budget itself is 100 bytes; over-budget must refuse.
				left[0].Size = 32<<20 + 1
			case "remote-id", "remote-etag":
				left = []InventoryEntry{}
				right = []InventoryEntry{{"download", b, 1}}
			}
			j.scan = queueObservations(p, left, right)
			scan := j.scan
			if mode == "directory" || mode == "remote-id" || mode == "remote-etag" {
				j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
					a, b, e := scan(ctx, p, token)
					switch mode {
					case "directory":
						a.Directories = 1
					case "remote-id":
						b.Resources[0].ID = "other$space!id"
					case "remote-etag":
						b.Resources[0].ETag = "W/\"weak\""
					}
					return a, b, e
				}
			}
			_, e := j.RecordPlan(ctx, testBearer)
			if mode == "large-upload" {
				if e == nil {
					t.Fatal("oversize plan admitted")
				}
				return
			}
			if e != nil {
				t.Fatal(e)
			}
			if mode == "failed-scan" {
				j.scan = func(context.Context, SyncProfile, string) (Inventory, Inventory, error) {
					return Inventory{}, Inventory{}, ErrInventory
				}
			}
			if mode == "transaction" {
				if _, e = j.db.Exec("CREATE TRIGGER refuse_queue BEFORE INSERT ON operation_queue BEGIN SELECT RAISE(ABORT,'fixture failure'); END"); e != nil {
					t.Fatal(e)
				}
			}
			if _, e = j.QueuePlan(ctx, testBearer); e == nil {
				t.Fatal("unsafe queue admitted")
			}
			if _, e = j.ReadQueue(ctx); e == nil {
				t.Fatal("partial queue persisted")
			}
		})
	}
}
func TestQueueRemoteVersionAndDestinationReconciliation(t *testing.T) {
	ctx := context.Background()
	_, p, j := queuedFixture(t)
	defer j.Close()
	left, right := []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{{"download", b, 1}}
	j.scan = queueObservations(p, left, right)
	if _, e := j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e := j.QueuePlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	scan := queueObservations(p, left, []InventoryEntry{{"download", b, 1}, {"upload", c, 1}})
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		a, b, e := scan(ctx, p, token)
		b.Resources[0].ETag = `"new-version"`
		return a, b, e
	}
	q, e := j.ReconcileQueue(ctx, testBearer)
	if e != nil || q.Operations[0].Observation != "source-changed" || q.Operations[1].Observation != "destination-present" {
		t.Fatalf("wrong reconciliation %+v %v", q, e)
	}
}
func TestQueueCrashChild(t *testing.T) {
	dir := os.Getenv("GC_DRIVE_QUEUE_CRASH_FIXTURE")
	if dir == "" {
		return
	}
	j, e := OpenJournal(context.Background(), dir)
	if e != nil {
		os.Exit(41)
	}
	j.scan = queueObservations(j.profile, []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{})
	if _, e = j.claimOperation(context.Background(), testBearer, 1); e != nil {
		os.Exit(42)
	}
	// Durable claim committed; no file or server mutation was attempted.
	os.Exit(0)
}
func TestQueueInterruptedClaimNeverRetries(t *testing.T) {
	ctx := context.Background()
	dir, p, j := queuedFixture(t)
	j.scan = queueObservations(p, []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{})
	if _, e := j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e := j.QueuePlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	j.Close()
	cmd := exec.Command(os.Args[0], "-test.run=^TestQueueCrashChild$")
	cmd.Env = append(os.Environ(), "GC_DRIVE_QUEUE_CRASH_FIXTURE="+dir)
	if out, e := cmd.CombinedOutput(); e != nil {
		t.Fatalf("child: %v %s", e, out)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	q, e := j.ReadQueue(ctx)
	if e != nil || q.Operations[0].State != "interrupted" {
		t.Fatal("durable claim not fenced", e)
	}
	j.scan = queueObservations(p, []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{})
	if _, e = j.claimOperation(ctx, testBearer, 1); e == nil {
		t.Fatal("reclaimed interrupted attempt")
	}
	q, e = j.ReconcileQueue(ctx, testBearer)
	if e != nil || q.Operations[0].Observation != "destination-absent" || q.Operations[0].State != "review" {
		t.Fatal("absence treated as retry authority", e)
	}
}
func TestQueueSchemaCompatibilityAndCorruption(t *testing.T) {
	ctx := context.Background()
	dir, p, j := queuedFixture(t)
	if _, e := j.db.Exec("DROP TABLE operation_queue; PRAGMA user_version=1"); e != nil {
		t.Fatal(e)
	}
	j.Close()
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal("old journal unreadable", e)
	}
	j.scan = queueObservations(p, []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{})
	if _, e = j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e = j.QueuePlan(ctx, testBearer); !errors.Is(e, ErrQueue) {
		t.Fatal("old schema auto-upgraded", e)
	}
	j.Close()
	dir, p, j = queuedFixture(t)
	j.scan = queueObservations(p, []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{})
	if _, e = j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	q, e := j.QueuePlan(ctx, testBearer)
	if e != nil {
		t.Fatal(e)
	}
	q.Operations[0].Action = "delete"
	raw, _ := json.Marshal(q)
	if _, e = j.db.Exec("UPDATE operation_queue SET data=?,digest=?", raw, digestBytes(raw)); e != nil {
		t.Fatal(e)
	}
	j.Close()
	if j, e = OpenJournal(ctx, dir); e == nil {
		j.Close()
		t.Fatal("invalid operation admitted even with recomputed digest")
	}
}

func TestQueueCapacityAndConflictFence(t *testing.T) {
	ctx := context.Background()
	_, p, j := queuedFixture(t)
	defer j.Close()
	left := make([]InventoryEntry, MaxQueuedOperations+1)
	for i := range left {
		left[i] = InventoryEntry{fmt.Sprintf("file-%03d", i), a, 0}
	}
	// Empty remote downloads are allowed; exercise capacity with zero-length
	// remote files and unique valid remote identities instead of uploads.
	j.scan = func(ctx context.Context, p2 SyncProfile, token string) (Inventory, Inventory, error) {
		l, r, e := fakeObservations(p, []InventoryEntry{}, left)(ctx, p2, token)
		for i, f := range left {
			r.Resources = append(r.Resources, RemoteResource{Path: f.Path, ID: fmt.Sprintf("%s!id-%d", testSpace, i), ETag: testTag, Size: 0})
		}
		return l, r, e
	}
	if _, e := j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e := j.QueuePlan(ctx, testBearer); e == nil {
		t.Fatal("operation bound ignored")
	}
	j.scan = queueObservations(p, []InventoryEntry{{"upload", a, 1}}, []InventoryEntry{})
	if _, e := j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	if _, e := j.QueuePlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	j.scan = queueObservations(p, []InventoryEntry{{"other", a, 1}, {"upload", a, 1}}, []InventoryEntry{{"other", b, 1}})
	q, e := j.ReconcileQueue(ctx, testBearer)
	if e != nil || q.Operations[0].Observation != "plan-conflict" {
		t.Fatal("new unrelated conflict did not fence queue", e)
	}
}
func TestQueueRealLocalAndTLSFixture(t *testing.T) {
	ctx := context.Background()
	dir, p := journalFixture(t)
	s := remoteFixture(t, "flat")
	defer s.Close()
	p.Origin = s.URL
	writeFixture(t, p.LocalRoot+"/file.txt", "abc")
	if _, e := InitJournal(ctx, dir, p); e != nil {
		t.Fatal(e)
	}
	j, e := OpenJournal(ctx, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer j.Close()
	j.scan = func(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
		l, e := LocalInventory(ctx, p.LocalRoot, p.LocalIdentity, p.MaxBytes)
		if e != nil {
			return Inventory{}, Inventory{}, e
		}
		r, e := remoteInventoryForActor(ctx, p.Origin, p.Space, p.RemoteRoot, token, p.Actor, p.MaxBytes, s.Client().Transport)
		return l, r, e
	}
	if _, e = j.AdmitBaseline(ctx, testBearer); e != nil {
		t.Fatal("real fixture baseline", e)
	}
	writeFixture(t, p.LocalRoot+"/new.txt", "abc")
	if _, e = j.RecordPlan(ctx, testBearer); e != nil {
		t.Fatal(e)
	}
	q, e := j.QueuePlan(ctx, testBearer)
	if e != nil || len(q.Operations) != 1 || q.Operations[0].Action != "upload-create" || q.Operations[0].Path != "new.txt" || q.Operations[0].Size != 3 || q.Operations[0].SHA256 != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatal("real fixture queue", e)
	}
	// No sync write: the original file and newly selected source are intact.
	for _, name := range []string{"file.txt", "new.txt"} {
		raw, e := os.ReadFile(p.LocalRoot + "/" + name)
		if e != nil || string(raw) != "abc" {
			t.Fatal("source modified")
		}
	}
}
