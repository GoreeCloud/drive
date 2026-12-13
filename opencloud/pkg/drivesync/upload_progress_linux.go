// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"time"
)

func (j *Journal) validUploadProgress(q OperationQueue, p UploadProgress) bool {
	if p.Operation < 1 || p.Operation > len(q.Operations) {
		return false
	}
	o := q.Operations[p.Operation-1]
	if o.Action != "upload-create" || (o.State != "in-flight" && o.State != "interrupted" && o.State != "review") || p.Binding != progressBinding(q, o) || p.Total != o.Size || !validLocalFileIdentity(p.SourceIdentity) || p.SourceIdentity == j.profile.LocalIdentity || p.Acknowledged < 0 || p.Acknowledged > p.Total || p.PendingEnd < p.Acknowledged || p.PendingEnd > p.Total {
		return false
	}
	if p.Acknowledged != p.Total && p.Acknowledged%uploadChunk != 0 {
		return false
	}
	if p.Acknowledged == 0 {
		if p.RemoteID != "" {
			return false
		}
	} else if !goodID(j.profile.Space, p.RemoteID) || p.RemoteID == j.profile.Space || p.RemoteID == j.profile.RemoteRoot {
		return false
	}
	if p.Phase == "initiation-pending" {
		return p.CapabilitySHA256 == "" && p.Acknowledged == 0 && p.PendingEnd == 0
	}
	if !validDigest(p.CapabilitySHA256) {
		return false
	}
	switch p.Phase {
	case "session-issued", "ready":
		return p.Acknowledged == 0 && p.PendingEnd == 0
	case "patch-pending":
		return p.Acknowledged < p.Total && p.PendingEnd == min(p.Acknowledged+uploadChunk, p.Total)
	case "acknowledged":
		return p.Acknowledged > 0 && p.Acknowledged < p.Total && p.PendingEnd == p.Acknowledged
	case "final-acknowledged":
		return p.Acknowledged == p.Total && p.PendingEnd == p.Total
	default:
		return false
	}
}
func (j *Journal) UploadProgress(ctx context.Context) (UploadProgress, error) {
	if j.version != 7 {
		return UploadProgress{}, ErrUpload
	}
	var p UploadProgress
	var raw []byte
	var hash string
	e := j.db.QueryRowContext(ctx, "SELECT data,digest FROM upload_progress WHERE id=1 AND length(data)<=4096 AND length(digest)=64").Scan(&raw, &hash)
	if e == sql.ErrNoRows {
		var n int
		if j.db.QueryRowContext(ctx, "SELECT count(*) FROM upload_progress").Scan(&n) != nil || n != 0 {
			return p, ErrUpload
		}
		return p, nil
	}
	if e != nil || digestBytes(raw) != hash || json.Unmarshal(raw, &p) != nil {
		return UploadProgress{}, ErrUpload
	}
	canonical, e := json.Marshal(p)
	if e != nil || !bytes.Equal(raw, canonical) {
		return UploadProgress{}, ErrUpload
	}
	q, e := j.ReadQueue(ctx)
	if e != nil || !j.validUploadProgress(q, p) {
		return UploadProgress{}, ErrUpload
	}
	return p, nil
}
func (j *Journal) writeUploadProgress(ctx context.Context, old, next UploadProgress) error {
	q, e := j.ReadQueue(ctx)
	if e != nil || !j.validUploadProgress(q, next) {
		return ErrUpload
	}
	if old.Operation != 0 {
		if old.Operation != next.Operation || old.Binding != next.Binding || old.Total != next.Total || old.SourceIdentity != next.SourceIdentity || (old.CapabilitySHA256 != "" && old.CapabilitySHA256 != next.CapabilitySHA256) || (old.RemoteID != "" && old.RemoteID != next.RemoteID) {
			return ErrUpload
		}
		ok := false
		switch old.Phase {
		case "initiation-pending":
			ok = next.Phase == "session-issued"
		case "session-issued":
			ok = next.Phase == "ready"
		case "ready", "acknowledged":
			ok = next.Phase == "patch-pending" && next.Acknowledged == old.Acknowledged
		case "patch-pending":
			ok = (next.Phase == "acknowledged" || next.Phase == "final-acknowledged") && next.Acknowledged == old.PendingEnd
		}
		if !ok {
			return ErrUpload
		}
	} else if next.Phase != "initiation-pending" {
		return ErrUpload
	}
	raw, e := json.Marshal(next)
	if e != nil || len(raw) > 4096 {
		return ErrUpload
	}
	if old.Operation == 0 {
		if _, e = j.db.ExecContext(ctx, "INSERT INTO upload_progress VALUES(1,?,?)", raw, digestBytes(raw)); e != nil {
			return ErrUpload
		}
	} else {
		previous, e := json.Marshal(old)
		if e != nil {
			return ErrUpload
		}
		r, e := j.db.ExecContext(ctx, "UPDATE upload_progress SET data=?,digest=? WHERE id=1 AND digest=?", raw, digestBytes(raw), digestBytes(previous))
		if e != nil {
			return ErrUpload
		}
		n, e := r.RowsAffected()
		if e != nil || n != 1 {
			return ErrUpload
		}
	}
	return nil
}

// ConfirmAcknowledgedUpload performs only authenticated readback and local
// receipt persistence. It never reissues POST/PATCH or infers success from
// a pending final write. No capability is required or reconstructed.
func (j *Journal) ConfirmAcknowledgedUpload(ctx context.Context, token string, id int) (OperationQueue, error) {

	if j.version != 7 || !developmentOrigin(j.profile.Origin) || !goodToken(token) {
		return OperationQueue{}, ErrUpload
	}
	p, e := j.UploadProgress(ctx)
	if e != nil || p.Operation != id || id < 1 || p.Phase != "final-acknowledged" {
		return OperationQueue{}, ErrUpload
	}
	q, e := j.ReadQueue(ctx)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	o := q.Operations[id-1]
	if o.State != "interrupted" {
		return OperationQueue{}, ErrUpload
	}
	root, initial, e := downloadRoot(j.profile)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	defer root.Close()
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	source, st, e := uploadSource(root, o)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	defer source.Close()
	if rootIdentity(st) != p.SourceIdentity {
		return OperationQueue{}, ErrUpload
	}
	content, e := io.ReadAll(io.LimitReader(source, o.Size+1))
	defer clear(content)
	if e != nil || int64(len(content)) != o.Size || digestBytes(content) != o.SHA256 {
		return OperationQueue{}, ErrUpload
	}
	guard := func() bool {
		return ctx.Err() == nil && checkDownloadRoot(j.profile, root, initial, true) == nil && sourceStillNamed(root, source, st, o)
	}
	plan, e := j.ReadPlan(ctx)
	if e != nil || !guard() {
		return OperationQueue{}, ErrUpload
	}
	return j.confirmUpload(ctx, token, q, o, root, st, plan, p.RemoteID, guard, &p)
}
