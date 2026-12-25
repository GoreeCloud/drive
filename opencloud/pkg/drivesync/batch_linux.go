// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"sort"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/driveintegrity"
)

// Remove only the attributable additions, after checking the actual current
// local inode, both content fingerprints and remote ID/ETag. All other
// observed metadata and content must still match the original plan.
func (j *Journal) checkExpectedObservations(ctx context.Context, root *os.File, q OperationQueue, p JournalPlan, a, b Inventory) error {
	if !flatInventory(a, b) {
		return ErrBatch
	}
	removeLocal, removeRemote := map[string]bool{}, map[string]bool{}
	for _, o := range q.Operations {
		if o.State != "verified" {
			continue
		}
		l, lf := entryAt(a.Entries, o.Path)
		r, rf := entryAt(b.Entries, o.Path)
		resource, found := resourceAt(b, o.Path)
		if !lf || !rf || !found || l.SHA256 != o.SHA256 || r.SHA256 != o.SHA256 || l.Size != o.Size || r.Size != o.Size || resource.Folder || resource.Size != o.Size {
			return ErrBatch
		}
		var inode, id, tag string
		switch o.Action {
		case "download-create":
			if o.Receipt == nil {
				return ErrBatch
			}
			inode, id, tag = o.Receipt.LocalFileIdentity, o.RemoteID, o.RemoteETag
			removeLocal[o.Path] = true
		case "upload-create":
			if o.UploadReceipt == nil {
				return ErrBatch
			}
			inode, id, tag = o.UploadReceipt.LocalFileIdentity, o.UploadReceipt.RemoteID, o.UploadReceipt.RemoteETag
			removeRemote[o.Path] = true
		default:
			return ErrBatch
		}
		if resource.ID != id || resource.ETag != tag {
			return ErrBatch
		}
		f, st, e := uploadSource(root, o)
		if e != nil {
			return ErrBatch
		}
		limit := o.Size
		if limit == 0 {
			limit = 1
		}
		result, e := driveintegrity.Verify(ctx, f, limit, o.SHA256)
		stable := sourceStillNamed(root, f, st, o)
		f.Close()
		if e != nil || result.Bytes != o.Size || rootIdentity(st) != inode || !stable {
			return ErrBatch
		}
	}
	normalize := func(v Inventory, remove map[string]bool) Inventory {
		old := v
		old.Entries = []InventoryEntry{}
		old.Resources = nil
		for _, f := range v.Entries {
			if remove[f.Path] {
				old.Bytes -= f.Size
			} else {
				old.Entries = append(old.Entries, f)
			}
		}
		for _, f := range v.Resources {
			if !remove[f.Path] {
				old.Resources = append(old.Resources, f)
			}
		}
		return old
	}
	left, e := json.Marshal(normalize(a, removeLocal))
	if e != nil || digestBytes(left) != p.LocalSHA256 {
		return ErrBatch
	}
	right, e := json.Marshal(normalize(b, removeRemote))
	if e != nil || digestBytes(right) != p.RemoteSHA256 {
		return ErrBatch
	}
	return nil
}

func (j *Journal) loadHistory(ctx context.Context) ([]CompletedBatch, []BatchSummary, error) {
	if j.version < 5 {
		return nil, nil, ErrBatch
	}
	var count, max int
	if j.db.QueryRowContext(ctx, "SELECT count(*),coalesce(max(cycle),0) FROM completed_batches").Scan(&count, &max) != nil || count != max || count > MaxCompletedBatches {
		return nil, nil, ErrBatch
	}
	records := []CompletedBatch{}
	summaries := []BatchSummary{}
	previous := ""
	for cycle := 1; cycle <= max; cycle++ {
		var raw []byte
		var hash string
		var record CompletedBatch
		if j.db.QueryRowContext(ctx, "SELECT data,digest FROM completed_batches WHERE cycle=? AND length(data)<=?", cycle, MaxManifestBytes).Scan(&raw, &hash) != nil || digestBytes(raw) != hash || json.Unmarshal(raw, &record) != nil || record.Cycle != cycle || record.ProfileSHA256 != j.profileDigest() || len(record.Plans) < 1 || len(record.Plans) > MaxJournalPlans {
			return nil, nil, ErrBatch
		}
		canonical, e := json.Marshal(record)
		if e != nil || !bytes.Equal(raw, canonical) {
			return nil, nil, ErrBatch
		}
		before, after := digestBytes(record.BaselineBefore), digestBytes(record.BaselineAfter)
		if previous != "" && before != previous {
			return nil, nil, ErrBatch
		}
		empty := Inventory{Entries: []InventoryEntry{}}
		for _, base := range []json.RawMessage{record.BaselineBefore, record.BaselineAfter} {
			if _, e := compare(ctx, base, empty, empty); e != nil {
				return nil, nil, ErrBatch
			}
		}
		for i, p := range record.Plans {
			if p.Generation != i+1 || p.ProfileID != j.profile.ID || p.Mode != "advisory-only" || p.BaselineSHA256 != before || !validDigest(p.LocalSHA256) || !validDigest(p.RemoteSHA256) || !validRecordedPlan(p.Plan) {
				return nil, nil, ErrBatch
			}
		}
		q, e := j.validateQueue(record.Queue, record.Plans[len(record.Plans)-1])
		if e != nil {
			return nil, nil, ErrBatch
		}
		for _, o := range q.Operations {
			if o.State != "verified" {
				return nil, nil, ErrBatch
			}
		}
		if !validArchivedBaseline(ctx, record) {
			return nil, nil, ErrBatch
		}

		records = append(records, record)
		summaries = append(summaries, BatchSummary{cycle, before, after, len(record.Plans), len(q.Operations), hash})
		previous = after
	}
	if previous != "" {
		_, hash, e := j.baseline(ctx)
		if e != nil || hash != previous {
			return nil, nil, ErrBatch
		}
	}
	return records, summaries, nil
}
func (j *Journal) BatchHistory(ctx context.Context) ([]BatchSummary, error) {
	_, s, e := j.loadHistory(ctx)
	return s, e
}
func (j *Journal) ReadBatch(ctx context.Context, cycle int) (CompletedBatch, error) {
	records, _, e := j.loadHistory(ctx)
	if e != nil || cycle < 1 || cycle > len(records) {
		return CompletedBatch{}, ErrBatch
	}
	return records[cycle-1], nil
}

// AdvanceBaseline archives the exact old baseline, all active plans and
// verified queue in the same SQLite transaction as baseline replacement.
// The batch remains historical evidence; never implicitly dispatch writes.
func (j *Journal) AdvanceBaseline(ctx context.Context, token string) (BatchSummary, error) {
	if j.version < 5 || !developmentOrigin(j.profile.Origin) || !goodToken(token) {
		return BatchSummary{}, ErrBatch
	}
	if j.version >= 6 {
		if progress, _, e := j.readDownloadProgress(ctx); e != nil || progress.Bytes != 0 {
			return BatchSummary{}, ErrBatch
		}
	}
	if j.version == 7 {
		if progress, e := j.UploadProgress(ctx); e != nil || progress.Operation != 0 {
			return BatchSummary{}, ErrBatch
		}
	}
	history, e := j.BatchHistory(ctx)
	if e != nil || len(history) >= MaxCompletedBatches {
		return BatchSummary{}, ErrBatch
	}
	q, e := j.ReadQueue(ctx)
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	for _, o := range q.Operations {
		if o.State != "verified" {
			return BatchSummary{}, ErrBatch
		}
	}
	p, e := j.ReadPlan(ctx)
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	root, st, e := downloadRoot(j.profile)
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	defer root.Close()
	a, b, e := j.observations(ctx, token)
	if e != nil || !sameEntries(a.Entries, b.Entries) || j.checkExpectedObservations(ctx, root, q, p, a, b) != nil || checkDownloadRoot(j.profile, root, st, true) != nil {
		return BatchSummary{}, ErrBatch
	}
	old, oldHash, e := j.baseline(ctx)
	if e != nil || old == nil {
		return BatchSummary{}, ErrBatch
	}
	after, e := json.Marshal(a.Entries)
	if e != nil || len(after) > MaxManifestBytes {
		return BatchSummary{}, ErrBatch
	}
	if _, e = compare(ctx, after, a, b); e != nil {
		return BatchSummary{}, ErrBatch
	}
	record := CompletedBatch{Cycle: len(history) + 1, ProfileSHA256: j.profileDigest(), BaselineBefore: old, BaselineAfter: after, Plans: []JournalPlan{}, Queue: q}
	for i := 1; i <= p.Generation; i++ {
		var raw []byte
		var hash string
		var plan JournalPlan
		if j.db.QueryRowContext(ctx, "SELECT data,digest FROM plans WHERE generation=? AND length(data)<=?", i, MaxManifestBytes).Scan(&raw, &hash) != nil || digestBytes(raw) != hash || json.Unmarshal(raw, &plan) != nil {
			return BatchSummary{}, ErrBatch
		}
		record.Plans = append(record.Plans, plan)
	}
	if !validArchivedBaseline(ctx, record) {
		return BatchSummary{}, ErrBatch
	}
	raw, e := json.Marshal(record)
	if e != nil || len(raw) > MaxManifestBytes {
		return BatchSummary{}, ErrBatch
	}
	qraw, e := json.Marshal(q)
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	if ctx.Err() != nil || checkDownloadRoot(j.profile, root, st, true) != nil {
		return BatchSummary{}, ErrBatch
	}
	tx, e := j.db.BeginTx(ctx, nil)
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	defer tx.Rollback()
	if _, e = tx.ExecContext(ctx, "INSERT INTO completed_batches VALUES(?,?,?)", record.Cycle, raw, digestBytes(raw)); e != nil {
		return BatchSummary{}, ErrBatch
	}
	change, e := tx.ExecContext(ctx, "UPDATE baseline SET entries=?,digest=? WHERE id=1 AND digest=?", after, digestBytes(after), oldHash)
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	n, e := change.RowsAffected()
	if e != nil || n != 1 {
		return BatchSummary{}, ErrBatch
	}
	change, e = tx.ExecContext(ctx, "DELETE FROM operation_queue WHERE id=1 AND digest=?", digestBytes(qraw))
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	n, e = change.RowsAffected()
	if e != nil || n != 1 {
		return BatchSummary{}, ErrBatch
	}
	change, e = tx.ExecContext(ctx, "DELETE FROM plans")
	if e != nil {
		return BatchSummary{}, ErrBatch
	}
	n, e = change.RowsAffected()
	if e != nil || n != int64(len(record.Plans)) {
		return BatchSummary{}, ErrBatch
	}
	if tx.Commit() != nil {
		return BatchSummary{}, ErrBatch
	}
	summary, e := j.BatchHistory(ctx)
	if e != nil || len(summary) != record.Cycle {
		return BatchSummary{}, ErrBatch
	}
	if status, e := j.Status(ctx); e != nil || !status.Baseline || status.Generation != 0 {
		return BatchSummary{}, ErrBatch
	}
	if queue, e := j.queue(ctx); e != nil || queue.Generation != 0 {
		return BatchSummary{}, ErrBatch
	}
	return summary[len(summary)-1], nil
}

// Preflight the bounded future archive before admitting a batch. The union
// is the only eligible post-batch file inventory; reserve more than the
// maximum serialized receipt size per operation. Database/storage failure
// remains possible and does not authorize dropping records.
func (j *Journal) checkArchiveCapacity(ctx context.Context, q OperationQueue, base json.RawMessage, a, b Inventory) error {
	union := map[string]InventoryEntry{}
	for _, e := range append(append([]InventoryEntry{}, a.Entries...), b.Entries...) {
		if old, ok := union[e.Path]; ok && old != e {
			return ErrBatch
		}
		union[e.Path] = e
	}
	if len(union) > MaxEntries {
		return ErrBatch
	}
	entries := make([]InventoryEntry, 0, len(union))
	var total int64
	for _, e := range union {
		if e.Size < 0 || e.Size > j.profile.MaxBytes-total {
			return ErrBatch
		}
		total += e.Size
		entries = append(entries, e)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Path < entries[j].Path })
	final, e := json.Marshal(entries)
	if e != nil {
		return ErrBatch
	}
	var planBytes int
	if j.db.QueryRowContext(ctx, "SELECT coalesce(sum(length(data)),0) FROM plans").Scan(&planBytes) != nil {
		return ErrBatch
	}
	raw, e := json.Marshal(q)
	if e != nil || 3*len(final)+128 > MaxManifestBytes || len(raw)+len(base)+len(final)+planBytes+4096+len(q.Operations)*2048 > MaxManifestBytes {
		return ErrBatch
	}
	// Both sides must fit their existing inventory budget after the batch.
	// Reserve bounded metadata for newly uploaded remote resources.
	la, e := json.Marshal(a)
	if e != nil {
		return ErrBatch
	}
	rb, e := json.Marshal(b)
	if e != nil {
		return ErrBatch
	}
	if len(la)+len(final) > MaxManifestBytes || len(rb)+len(final)+len(q.Operations)*2048 > MaxManifestBytes {
		return ErrBatch
	}
	return nil
}

// Validate that retained before/after fingerprints agree with the final
// advisory decisions and every verified create receipt. The archived
// original inventory digests remain evidence, not a signed observation.
func validArchivedBaseline(ctx context.Context, r CompletedBatch) bool {
	decoder := json.NewDecoder(bytes.NewReader(r.BaselineBefore))
	decoder.UseNumber()
	before, e := readSnapshot(ctx, decoder)
	if e != nil {
		return false
	}
	decoder = json.NewDecoder(bytes.NewReader(r.BaselineAfter))
	decoder.UseNumber()
	after, e := readSnapshot(ctx, decoder)
	if e != nil {
		return false
	}
	p := r.Plans[len(r.Plans)-1].Plan
	if len(after) != len(p.Decisions) {
		return false
	}
	operations := map[string]Operation{}
	for _, o := range r.Queue.Operations {
		operations[o.Path] = o
	}
	seen := map[string]bool{}
	for _, d := range p.Decisions {
		current, ok := after[d.Path]
		if !ok {
			return false
		}
		prior, exists := before[d.Path]
		seen[d.Path] = true
		switch d.Action {
		case "unchanged":
			if !exists || current != prior {
				return false
			}
		case "converged":
			if exists && current == prior {
				return false
			}
		case "download-create", "upload-create":
			o, ok := operations[d.Path]
			if exists || !ok || current != (fingerprint{o.SHA256, o.Size}) {
				return false
			}
		default:
			return false
		}
	}
	for path := range before {
		if !seen[path] {
			return false
		}
	}
	return true
}
