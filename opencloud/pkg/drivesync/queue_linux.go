// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"strings"
)

const queueSchemaSQL = `
CREATE TABLE operation_queue (id INTEGER PRIMARY KEY CHECK(id=1), data BLOB NOT NULL, digest TEXT NOT NULL);
CREATE TABLE completed_batches (cycle INTEGER PRIMARY KEY CHECK(cycle BETWEEN 1 AND 4), data BLOB NOT NULL, digest TEXT NOT NULL);
CREATE TABLE download_chunks (idx INTEGER PRIMARY KEY CHECK(idx BETWEEN 0 AND 31), binding TEXT NOT NULL, data BLOB NOT NULL, digest TEXT NOT NULL);
CREATE TABLE upload_progress (id INTEGER PRIMARY KEY CHECK(id=1), data BLOB NOT NULL, digest TEXT NOT NULL);
PRAGMA user_version=7;
`

func (j *Journal) queueMode() string {
	if j.version >= 3 {
		return "create-only-development"
	}
	return "create-only-not-executable"
}
func (j *Journal) profileDigest() string {
	raw, _ := json.Marshal(j.profile)
	return digestBytes(raw)
}
func (j *Journal) queue(ctx context.Context) (OperationQueue, error) {
	if j.version < 2 {
		return OperationQueue{}, ErrQueue
	}
	var q OperationQueue
	var raw []byte
	var hash string
	e := j.db.QueryRowContext(ctx, "SELECT data,digest FROM operation_queue WHERE id=1 AND length(data)<=?", MaxManifestBytes).Scan(&raw, &hash)
	if e == sql.ErrNoRows {
		var n int
		if j.db.QueryRowContext(ctx, "SELECT count(*) FROM operation_queue").Scan(&n) != nil || n != 0 {
			return q, ErrQueue
		}
		return q, nil
	}
	if e != nil || digestBytes(raw) != hash || json.Unmarshal(raw, &q) != nil {
		return OperationQueue{}, ErrQueue
	}
	canonical, e := json.Marshal(q)
	if e != nil || !bytes.Equal(raw, canonical) || q.Schema != 1 || q.Mode != j.queueMode() || q.ProfileSHA256 != j.profileDigest() || len(q.Operations) == 0 || len(q.Operations) > MaxQueuedOperations {
		return OperationQueue{}, ErrQueue
	}
	latest, e := j.latest(ctx)
	if e != nil || latest.Generation != q.Generation {
		return OperationQueue{}, ErrQueue
	}
	return j.validateQueue(q, latest)
}
func (j *Journal) validateQueue(q OperationQueue, latest JournalPlan) (OperationQueue, error) {
	if q.Schema != 1 || q.Mode != j.queueMode() || q.ProfileSHA256 != j.profileDigest() || q.Generation != latest.Generation || len(q.Operations) == 0 || len(q.Operations) > MaxQueuedOperations {
		return OperationQueue{}, ErrQueue
	}
	p, e := json.Marshal(latest)
	if e != nil || digestBytes(p) != q.PlanSHA256 || latest.Plan.ReviewCount != 0 {
		return OperationQueue{}, ErrQueue
	}
	actions := map[string]string{}
	for _, d := range latest.Plan.Decisions {
		if d.Action == "upload-create" || d.Action == "download-create" {
			actions[d.Path] = d.Action
		}
	}
	if len(actions) != len(q.Operations) {
		return OperationQueue{}, ErrQueue
	}
	prev := ""
	inFlight := 0
	interrupted := 0
	nonQueued := 0
	verified := 0
	pending := false
	for i, o := range q.Operations {
		if o.ID != i+1 || o.Path <= prev || !portable(o.Path) || strings.Contains(o.Path, "/") || actions[o.Path] != o.Action || !validDigest(o.SHA256) || o.Size < 0 || o.Size > j.profile.MaxBytes || !o.DestinationAbsent {
			return OperationQueue{}, ErrQueue
		}
		prev = o.Path
		if o.Action == "download-create" {
			if !goodID(j.profile.Space, o.RemoteID) || o.RemoteID == j.profile.Space || o.RemoteID == j.profile.RemoteRoot || !tagPattern.MatchString(o.RemoteETag) {
				return OperationQueue{}, ErrQueue
			}
		} else if o.RemoteID != "" || o.RemoteETag != "" || o.Size < 1 || o.Size > 32<<20 {
			return OperationQueue{}, ErrQueue
		}
		if o.State != "queued" {
			nonQueued++
		}
		if o.State == "in-flight" {
			inFlight++
		}
		if o.State == "interrupted" {
			interrupted++
		}
		if o.State != "verified" && (o.Receipt != nil || o.UploadReceipt != nil) {
			return OperationQueue{}, ErrQueue
		}
		if o.State != "verified" {
			pending = true
		}
		switch o.State {
		case "verified":
			if pending {
				return OperationQueue{}, ErrQueue
			}
			verified++
			if j.version < 3 || (j.version < 5 && len(q.Operations) != 1) || o.Observation != "" {
				return OperationQueue{}, ErrQueue
			}
			switch o.Action {
			case "download-create":
				if o.UploadReceipt != nil || o.Size > MaxDevelopmentDownloadBytes || o.Receipt == nil || o.Receipt.LocalRootIdentity != j.profile.LocalIdentity || !validLocalFileIdentity(o.Receipt.LocalFileIdentity) || o.Receipt.LocalFileIdentity == o.Receipt.LocalRootIdentity || o.Receipt.SHA256 != o.SHA256 || o.Receipt.Bytes != o.Size {
					return OperationQueue{}, ErrQueue
				}
			case "upload-create":
				r := o.UploadReceipt
				if j.version < 4 || o.Receipt != nil || r == nil || r.LocalRootIdentity != j.profile.LocalIdentity || !validLocalFileIdentity(r.LocalFileIdentity) || r.LocalFileIdentity == r.LocalRootIdentity || !goodID(j.profile.Space, r.RemoteID) || r.RemoteID == j.profile.Space || r.RemoteID == j.profile.RemoteRoot || !tagPattern.MatchString(r.RemoteETag) || r.SHA256 != o.SHA256 || r.Bytes != o.Size {
					return OperationQueue{}, ErrQueue
				}
			default:
				return OperationQueue{}, ErrQueue
			}
		case "queued", "in-flight":
			if o.Observation != "" || (j.version >= 5 && o.State == "in-flight" && i != verified) {
				return OperationQueue{}, ErrQueue
			}
		case "interrupted":
			if o.Observation != "attempt-outcome-unknown" || (j.version >= 5 && i != verified) {
				return OperationQueue{}, ErrQueue
			}
		case "review":
			switch o.Observation {
			case "source-changed", "destination-present", "destination-matches-unattributed", "destination-absent", "scope-not-flat", "plan-conflict":
			default:
				return OperationQueue{}, ErrQueue
			}
		default:
			return OperationQueue{}, ErrQueue
		}
	}
	if inFlight > 1 || interrupted > 1 || (inFlight == 1 && nonQueued-verified != 1) || (interrupted == 1 && nonQueued-verified != 1) {
		return OperationQueue{}, ErrQueue
	}
	return q, nil
}
func (j *Journal) ReadQueue(ctx context.Context) (OperationQueue, error) {
	q, e := j.queue(ctx)
	if e != nil || q.Generation == 0 {
		return OperationQueue{}, ErrQueue
	}
	return q, nil
}
func (j *Journal) storeQueue(ctx context.Context, old OperationQueue, next OperationQueue) error {
	return j.storeQueueWithCleanup(ctx, old, next, false)
}
func (j *Journal) storeQueueWithCleanup(ctx context.Context, old OperationQueue, next OperationQueue, cleanup bool) error {
	return j.storeQueueTransaction(ctx, old, next, cleanup, nil)
}
func (j *Journal) storeQueueTransaction(ctx context.Context, old, next OperationQueue, cleanup bool, upload *UploadProgress) error {

	raw, e := json.Marshal(next)
	if e != nil || len(raw) > MaxManifestBytes {
		return ErrQueue
	}
	tx, e := j.db.BeginTx(ctx, nil)
	if e != nil {
		return ErrQueue
	}
	defer tx.Rollback()
	if old.Generation == 0 {
		if _, e = tx.ExecContext(ctx, "INSERT INTO operation_queue VALUES(1,?,?)", raw, digestBytes(raw)); e != nil {
			return ErrQueue
		}
	} else {
		prior, e := json.Marshal(old)
		if e != nil {
			return ErrQueue
		}
		r, e := tx.ExecContext(ctx, "UPDATE operation_queue SET data=?,digest=? WHERE id=1 AND digest=?", raw, digestBytes(raw), digestBytes(prior))
		if e != nil {
			return ErrQueue
		}
		n, e := r.RowsAffected()
		if e != nil || n != 1 {
			return ErrQueue
		}
	}
	if cleanup {
		if j.version < 6 || len(old.Operations) != len(next.Operations) {
			return ErrQueue
		}
		var op Operation
		for i, o := range old.Operations {
			if o.State == "in-flight" && next.Operations[i].State == "verified" && o.Action == "download-create" {
				if op.ID != 0 {
					return ErrQueue
				}
				op = o
			}
		}
		if op.ID == 0 || op.Size < 1 || op.Size > MaxDevelopmentDownloadBytes {
			return ErrQueue
		}
		result, e := tx.ExecContext(ctx, "DELETE FROM download_chunks WHERE binding=?", progressBinding(old, op))
		if e != nil {
			return ErrQueue
		}
		n, e := result.RowsAffected()
		var remaining int
		if e != nil || n != (op.Size+rangeChunk-1)/rangeChunk || tx.QueryRowContext(ctx, "SELECT count(*) FROM download_chunks").Scan(&remaining) != nil || remaining != 0 {
			return ErrQueue
		}
	}

	if upload != nil {
		if j.version != 7 || upload.Phase != "final-acknowledged" {
			return ErrQueue
		}
		raw, e := json.Marshal(upload)
		if e != nil {
			return ErrQueue
		}
		r, e := tx.ExecContext(ctx, "DELETE FROM upload_progress WHERE id=1 AND digest=?", digestBytes(raw))
		if e != nil {
			return ErrQueue
		}
		n, e := r.RowsAffected()
		if e != nil || n != 1 {
			return ErrQueue
		}
	}
	if tx.Commit() != nil {
		return ErrQueue
	}
	return nil
}
func flatInventory(a, b Inventory) bool {
	if a.Directories != 0 || b.Directories != 0 || len(a.Resources) != 0 || len(b.Resources) != len(b.Entries) {
		return false
	}
	for _, e := range append(append([]InventoryEntry{}, a.Entries...), b.Entries...) {
		if strings.Contains(e.Path, "/") {
			return false
		}
	}
	return true
}
func entryAt(entries []InventoryEntry, path string) (InventoryEntry, bool) {
	for _, e := range entries {
		if e.Path == path {
			return e, true
		}
	}
	return InventoryEntry{}, false
}
func resourceAt(b Inventory, path string) (RemoteResource, bool) {
	var r RemoteResource
	found := false
	for _, e := range b.Resources {
		if e.Path == path {
			if found {
				return RemoteResource{}, false
			}
			r = e
			found = true
		}
	}
	return r, found
}
func (j *Journal) QueuePlan(ctx context.Context, token string) (OperationQueue, error) {
	if j.version >= 5 {
		history, e := j.BatchHistory(ctx)
		if e != nil || len(history) >= MaxCompletedBatches {
			return OperationQueue{}, ErrBatch
		}
	}
	old, e := j.queue(ctx)
	if e != nil || old.Generation != 0 {
		return OperationQueue{}, ErrQueue
	}
	p, e := j.ReadPlan(ctx)
	if e != nil || p.Plan.ReviewCount != 0 {
		return OperationQueue{}, ErrQueue
	}
	base, _, e := j.baseline(ctx)
	if e != nil || base == nil {
		return OperationQueue{}, ErrQueue
	}
	a, b, e := j.observations(ctx, token)
	if e != nil {
		return OperationQueue{}, e
	}
	if !flatInventory(a, b) {
		return OperationQueue{}, ErrQueue
	}
	left, e := json.Marshal(a)
	if e != nil || digestBytes(left) != p.LocalSHA256 {
		return OperationQueue{}, ErrQueue
	}
	right, e := json.Marshal(b)
	if e != nil || digestBytes(right) != p.RemoteSHA256 {
		return OperationQueue{}, ErrQueue
	}
	fresh, e := compare(ctx, base, a, b)
	if e != nil {
		return OperationQueue{}, e
	}
	raw, e := json.Marshal(fresh)
	if e != nil {
		return OperationQueue{}, ErrQueue
	}
	prior, _ := json.Marshal(p.Plan)
	if !bytes.Equal(raw, prior) {
		return OperationQueue{}, ErrQueue
	}
	planRaw, _ := json.Marshal(p)
	q := OperationQueue{Schema: 1, Mode: j.queueMode(), ProfileSHA256: j.profileDigest(), Generation: p.Generation, PlanSHA256: digestBytes(planRaw), Operations: []Operation{}}
	for _, d := range fresh.Decisions {
		if d.Action == "unchanged" || d.Action == "converged" {
			continue
		}
		if len(q.Operations) >= MaxQueuedOperations || strings.Contains(d.Path, "/") {
			return OperationQueue{}, ErrQueue
		}
		o := Operation{ID: len(q.Operations) + 1, Path: d.Path, Action: d.Action, DestinationAbsent: true, State: "queued"}
		var f InventoryEntry
		var ok bool
		switch d.Action {
		case "upload-create":
			f, ok = entryAt(a.Entries, d.Path)
			if _, exists := entryAt(b.Entries, d.Path); exists {
				return OperationQueue{}, ErrQueue
			}
			if _, exists := resourceAt(b, d.Path); exists {
				return OperationQueue{}, ErrQueue
			}
		case "download-create":
			f, ok = entryAt(b.Entries, d.Path)
			r, found := resourceAt(b, d.Path)
			if !found || r.Folder || r.Size != f.Size || !goodID(j.profile.Space, r.ID) || r.ID == j.profile.Space || r.ID == j.profile.RemoteRoot || !tagPattern.MatchString(r.ETag) {
				return OperationQueue{}, ErrQueue
			}
			o.RemoteID = r.ID
			o.RemoteETag = r.ETag
			if _, exists := entryAt(a.Entries, d.Path); exists {
				return OperationQueue{}, ErrQueue
			}
		default:
			return OperationQueue{}, ErrQueue
		}
		if !ok || !validDigest(f.SHA256) || f.Size < 0 || f.Size > j.profile.MaxBytes {
			return OperationQueue{}, ErrQueue
		}
		if o.Action == "upload-create" && (f.Size < 1 || f.Size > 32<<20) {
			return OperationQueue{}, ErrQueue
		}
		if j.version >= 5 && ((o.Action == "download-create" && f.Size > MaxDevelopmentDownloadBytes) || (o.Action == "upload-create" && chunkingName.MatchString(o.Path))) {
			return OperationQueue{}, ErrQueue
		}
		o.SHA256 = f.SHA256
		o.Size = f.Size
		q.Operations = append(q.Operations, o)
	}
	if len(q.Operations) == 0 {
		return OperationQueue{}, ErrQueue
	}
	if j.version >= 5 && j.checkArchiveCapacity(ctx, q, base, a, b) != nil {
		return OperationQueue{}, ErrBatch
	}
	if e = j.storeQueue(ctx, old, q); e != nil {
		return OperationQueue{}, e
	}
	return j.ReadQueue(ctx)
}

// Mark an abandoned attempt as uncertain, never queued again. The executor
// will own the transition into in-flight; no CLI exposes that transition.
func (j *Journal) recoverQueue(ctx context.Context) error {
	if j.version < 2 {
		return nil
	}
	old, e := j.queue(ctx)
	if e != nil {
		return e
	}
	next := old
	next.Operations = append([]Operation{}, old.Operations...)
	changed := false
	for i, o := range next.Operations {
		if o.State == "in-flight" {
			next.Operations[i].State = "interrupted"
			next.Operations[i].Observation = "attempt-outcome-unknown"
			changed = true
		}
	}
	if changed {
		return j.storeQueue(ctx, old, next)
	}
	return nil
}

// This read-only reconciliation
// does not infer a successful write merely from matching destination bytes.
func (j *Journal) ReconcileQueue(ctx context.Context, token string) (OperationQueue, error) {
	old, e := j.ReadQueue(ctx)
	if e != nil {
		return OperationQueue{}, e
	}
	a, b, e := j.observations(ctx, token)
	if e != nil {
		return OperationQueue{}, e
	}
	base, _, e := j.baseline(ctx)
	if e != nil || base == nil {
		return OperationQueue{}, ErrQueue
	}
	fresh, e := compare(ctx, base, a, b)
	if e != nil {
		return OperationQueue{}, e
	}
	next := old
	next.Operations = append([]Operation{}, old.Operations...)
	for i, o := range next.Operations {
		if o.State == "in-flight" {
			return OperationQueue{}, ErrQueue
		}
		if o.State == "review" || o.State == "verified" {
			continue
		}
		observation := ""
		if !flatInventory(a, b) {
			observation = "scope-not-flat"
		} else {
			src, dst := a.Entries, b.Entries
			if o.Action == "download-create" {
				src, dst = b.Entries, a.Entries
			}
			f, found := entryAt(src, o.Path)
			same := found && f.SHA256 == o.SHA256 && f.Size == o.Size
			if o.Action == "download-create" {
				r, ok := resourceAt(b, o.Path)
				same = same && ok && !r.Folder && r.ID == o.RemoteID && r.ETag == o.RemoteETag && r.Size == o.Size
			}
			// Case-fold aliases must not be treated as missing destinations.
			if !same {
				observation = "source-changed"
			} else if f, exists := entryAt(dst, o.Path); exists {
				observation = "destination-present"
				if f.SHA256 == o.SHA256 && f.Size == o.Size {
					observation = "destination-matches-unattributed"
				}
			} else if o.State == "interrupted" {
				observation = "destination-absent"
			}
		}
		if observation == "" && fresh.ReviewCount > 0 {
			observation = "plan-conflict"
		}
		if observation != "" {
			next.Operations[i].State = "review"
			next.Operations[i].Observation = observation
		}
	}
	if e = j.storeQueue(ctx, old, next); e != nil {
		return OperationQueue{}, e
	}
	return j.ReadQueue(ctx)
}

// claimOperation is internal. An executor must acquire this durable fence
// before an attempt, independently revalidate, and conditionally create the
// destination. This transition is not an authorization receipt.
func (j *Journal) claimOperation(ctx context.Context, token string, id int) (Operation, error) {
	before, e := j.ReadQueue(ctx)
	if e != nil {
		return Operation{}, e
	}
	if id < 1 || id > len(before.Operations) {
		return Operation{}, ErrQueue
	}
	if !j.readyOperation(before, id) {
		return Operation{}, ErrQueue
	}
	q, e := j.ReconcileQueue(ctx, token)
	if e != nil {
		return Operation{}, e
	}
	if !j.readyOperation(q, id) {
		return Operation{}, ErrQueue
	}
	next := q
	next.Operations = append([]Operation{}, q.Operations...)
	next.Operations[id-1].State = "in-flight"
	if e = j.storeQueue(ctx, q, next); e != nil {
		return Operation{}, e
	}
	persisted, e := j.ReadQueue(ctx)
	if e != nil || persisted.Operations[id-1].State != "in-flight" {
		return Operation{}, ErrQueue
	}
	return persisted.Operations[id-1], nil
}

// readyOperation permits only the next ordered operation after a verified
// prefix. Older journals retain their original claim semantics.
func (j *Journal) readyOperation(q OperationQueue, id int) bool {
	if id < 1 || id > len(q.Operations) {
		return false
	}
	for i, o := range q.Operations {
		want := "queued"
		if j.version >= 5 && i < id-1 {
			want = "verified"
		}
		if o.State != want {
			return false
		}
	}
	return true
}
